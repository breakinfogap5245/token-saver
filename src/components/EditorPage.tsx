import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PlayerRef } from "@remotion/player";
import { ArrowLeft, Download, Settings, FolderOpen, Languages, Loader2, Gauge } from "lucide-react";
import { api } from "../api";
import { PROJECT_LOADERS } from "../generated/projectRegistry";
import { VideoStage, type StageActionsHandle } from "./VideoStage";
import { Timeline, type TimelineLine, type TimelineScene } from "./Timeline";
import { RightPanel, type PanelTab } from "./RightPanel";
import { ExportModal } from "./ExportModal";
import {
  findOverrideForElement,
  getElementKey,
  type AudioLayersConfig,
  type ElementOverride,
  type Manifest,
  type ProjectSummary,
  type RenderJob,
  type ScriptData,
  type SelectedElement,
  type SfxPreset,
  type StudioSettings,
  type TtsJob,
} from "../types";

interface Props {
  project: ProjectSummary;
  settings: StudioSettings | null;
  onBack: () => void;
  onOpenSettings: () => void;
  onProjectUpdated: (p: ProjectSummary) => void;
}

function loadSavedEditorState(projectId: string, defaultLang: string) {
  try {
    const raw = sessionStorage.getItem(`vs_editor_${projectId}`);
    if (!raw) return { lang: defaultLang, frame: 0, tab: "subtitle" as PanelTab };
    const parsed = JSON.parse(raw);
    return {
      lang: parsed.lang || defaultLang,
      frame: typeof parsed.frame === "number" ? parsed.frame : 0,
      tab: (parsed.tab || "subtitle") as PanelTab,
    };
  } catch {
    return { lang: defaultLang, frame: 0, tab: "subtitle" as PanelTab };
  }
}

export const EditorPage: React.FC<Props> = ({
  project,
  settings,
  onBack,
  onOpenSettings,
  onProjectUpdated,
}) => {
  const initialSaved = useMemo(
    () => loadSavedEditorState(project.id, project.langs[0] || "zh"),
    [project.id]
  );

  const [lang, setLang] = useState<string>(
    project.langs.includes(initialSaved.lang) ? initialSaved.lang : project.langs[0] || "zh"
  );
  const [script, setScript] = useState<ScriptData | null>(null);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [allowSilentPreview, setAllowSilentPreview] = useState(false);
  const [EpisodeComp, setEpisodeComp] = useState<React.ComponentType<any> | null>(null);
  const [buildTimelineFn, setBuildTimelineFn] = useState<((m: Manifest) => any) | null>(null);
  const [videoDims, setVideoDims] = useState({ width: 1920, height: 1080, fps: 30 });

  const [currentFrame, setCurrentFrame] = useState(initialSaved.frame);
  const [selectedLineIndex, setSelectedLineIndex] = useState(0);
  const [selectedCueIndex, setSelectedCueIndex] = useState(0);
  const [selectedScene, setSelectedScene] = useState(project.scenes[0]?.name || "");
  const [selectedElements, setSelectedElements] = useState<SelectedElement[]>([]);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [fineSelectMode, setFineSelectMode] = useState(false);
  const [groupHistoryStack, setGroupHistoryStack] = useState<SelectedElement[]>([]);
  const [rightTab, setRightTab] = useState<PanelTab>(initialSaved.tab);
  const [audioVersion, setAudioVersion] = useState(1);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(project.playbackSpeed ?? 1);
  const [audioLayers, setAudioLayers] = useState<AudioLayersConfig>({ sfx: [], bgm: null });
  const [elementOverrides, setElementOverrides] = useState<ElementOverride[]>([]);
  const [sfxPresets, setSfxPresets] = useState<SfxPreset[]>([]);
  const [selectedSfxId, setSelectedSfxId] = useState<string | null>(null);
  const [busyMessage, setBusyMessage] = useState("");
  const [ttsJob, setTtsJob] = useState<TtsJob | null>(null);
  const [renderJob, setRenderJob] = useState<RenderJob | null>(null);
  const [exportDir, setExportDir] = useState<string>(settings?.videoExportOutputDir || "");
  const [errorBanner, setErrorBanner] = useState("");

  const playerRef = useRef<PlayerRef | null>(null);
  const stageActionsRef = useRef<StageActionsHandle | null>(null);
  const pendingRestoreFrameRef = useRef<number | null>(initialSaved.frame > 0 ? initialSaved.frame : null);
  const ovSaveTimerRef = useRef<number | null>(null);
  const latestOverridesRef = useRef<ElementOverride[]>([]);

  // Persist editor state across Vite HMR reloads so Gemini edits never lose position
  useEffect(() => {
    try {
      sessionStorage.setItem(
        `vs_editor_${project.id}`,
        JSON.stringify({ lang, frame: currentFrame, tab: rightTab })
      );
    } catch {
      // ignore
    }
  }, [project.id, lang, currentFrame, rightTab]);

  const loadEpisodeModule = useCallback(async () => {
    const loader = PROJECT_LOADERS[project.id];
    try {
      let mod: { Episode: any; buildTimeline: any; theme?: any };
      if (loader) {
        mod = await loader();
      } else {
        // Newly imported project before Vite HMR updated projectRegistry.ts: load directly from dev server
        const ts = Date.now();
        const [ep, theme] = await Promise.all([
          import(/* @vite-ignore */ `/projects/${encodeURIComponent(project.id)}/src/Episode.tsx?t=${ts}`),
          import(/* @vite-ignore */ `/projects/${encodeURIComponent(project.id)}/src/theme.ts?t=${ts}`).catch(
            () => undefined
          ),
        ]);
        mod = { Episode: ep.Episode, buildTimeline: ep.buildTimeline, theme };
      }
      setEpisodeComp(() => mod.Episode);
      setBuildTimelineFn(() => mod.buildTimeline);
      if (mod.theme) {
        setVideoDims({
          width: mod.theme.W || 1920,
          height: mod.theme.H || 1080,
          fps: mod.theme.FPS || 30,
        });
      }
      setErrorBanner("");
    } catch (e: any) {
      setErrorBanner(`加载画面代码失败：${e.message}（可尝试刷新浏览器重试）`);
    }
  }, [project.id]);

  useEffect(() => {
    loadEpisodeModule();
  }, [loadEpisodeModule]);

  // Load project SFX & BGM layers + built-in presets
  useEffect(() => {
    let cancelled = false;
    api
      .getAudioLayers(project.id)
      .then((res) => {
        if (cancelled) return;
        setAudioLayers(res.layers);
        setSfxPresets(res.presets);
      })
      .catch(() => {});
    api
      .getElementOverrides(project.id)
      .then((res) => {
        if (!cancelled) {
          const list = res.overrides || [];
          latestOverridesRef.current = list;
          setElementOverrides(list);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (ovSaveTimerRef.current !== null) {
        window.clearTimeout(ovSaveTimerRef.current);
        ovSaveTimerRef.current = null;
        api.saveElementOverrides(project.id, latestOverridesRef.current).catch(() => {});
      }
    };
  }, [project.id]);

  useEffect(() => {
    let cancelled = false;
    api
      .getScript(project.id, lang)
      .then((res) => {
        if (cancelled) return;
        setScript(res.script);
        setManifest(res.manifest);
        setSelectedElements([]);
        setGroupHistoryStack([]);
        const restore = pendingRestoreFrameRef.current;
        if (restore !== null) {
          pendingRestoreFrameRef.current = null;
          setCurrentFrame(restore);
          setTimeout(() => playerRef.current?.seekTo(restore), 120);
        } else {
          setSelectedLineIndex(0);
          setSelectedCueIndex(0);
          if (res.script?.lines?.[0]?.scene) {
            setSelectedScene(res.script.lines[0].scene);
          }
          setCurrentFrame(0);
        }
      })
      .catch((e) => !cancelled && setErrorBanner(e.message));

    // Re-attach to any running background TTS job (even after page refresh!)
    api
      .getTtsStatus(project.id, lang)
      .then(({ job }) => {
        if (!cancelled && job && job.status === "running") {
          setTtsJob(job);
        } else if (!cancelled) {
          setTtsJob(null);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [project.id, lang]);

  // Poll running TTS job until completion
  useEffect(() => {
    if (!ttsJob || ttsJob.status !== "running") return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const { job } = await api.getTtsStatus(project.id, lang);
        if (stopped || !job) return;
        setTtsJob(job);
        if (job.status === "done") {
          clearInterval(timer);
          const [scRes, projRes] = await Promise.all([
            api.getScript(project.id, lang),
            api.getProject(project.id),
          ]);
          if (stopped) return;
          if (scRes.script) setScript(scRes.script);
          if (scRes.manifest) setManifest(scRes.manifest);
          setAudioVersion((v) => v + 1);
          onProjectUpdated(projRes.project);
        } else if (job.status === "error") {
          clearInterval(timer);
          if (job.error) setErrorBanner(`配音生成失败：${job.error}`);
        }
      } catch {
        // ignore transient poll error
      }
    }, 700);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [ttsJob?.jobId, ttsJob?.status, project.id, lang]);

  const effectiveManifest = useMemo<Manifest | null>(() => {
    if (manifest) return manifest;
    if (allowSilentPreview) return { lang, lines: [] };
    return null;
  }, [manifest, allowSilentPreview, lang]);

  const timeline = useMemo(() => {
    if (!effectiveManifest) {
      return { total: 300, scenes: [] as TimelineScene[], lines: [] as TimelineLine[] };
    }
    if (buildTimelineFn) {
      const t = buildTimelineFn(effectiveManifest);
      const lines: TimelineLine[] = (t.lines || []).map((l: any, idx: number) => ({
        index: idx,
        scene: l.scene,
        speaker: l.speaker,
        text: l.text,
        from: l.from,
        frames: l.frames,
      }));
      const scenes: TimelineScene[] = (t.scenes || []).map((s: any) => ({
        name: s.name,
        from: s.from,
        to: s.to,
      }));
      return { total: t.total || 300, scenes, lines };
    }
    const fps = videoDims.fps;
    let tSec = 0.4;
    const lines: TimelineLine[] = effectiveManifest.lines.map((l, idx) => {
      const from = Math.round(tSec * fps);
      tSec += l.duration + l.gap;
      return {
        index: idx,
        scene: l.scene,
        speaker: l.speaker,
        text: l.text,
        from,
        frames: Math.round(l.duration * fps),
      };
    });
    const total = Math.round((tSec + 1.5) * fps);
    const scenes: TimelineScene[] = [];
    lines.forEach((l) => {
      const last = scenes[scenes.length - 1];
      if (!last || last.name !== l.scene) {
        scenes.push({ name: l.scene, from: scenes.length ? l.from : 0, to: total });
      }
    });
    scenes.forEach((s, i) => {
      s.to = i + 1 < scenes.length ? scenes[i + 1].from : total;
    });
    return { total, scenes, lines };
  }, [effectiveManifest, buildTimelineFn, videoDims.fps]);

  // Compute active cue index & text for the current frame
  const activeCueInfo = useMemo(() => {
    if (!manifest) return { lineIdx: 0, cueIdx: 0, text: "" };
    const lineObj = timeline.lines.find(
      (l) => currentFrame >= l.from && currentFrame < l.from + l.frames + 6
    );
    if (!lineObj) {
      const fallback = manifest.lines[selectedLineIndex];
      const cue = fallback?.cues?.[selectedCueIndex] || fallback?.cues?.[0];
      return { lineIdx: selectedLineIndex, cueIdx: selectedCueIndex, text: cue?.text || "" };
    }
    const mLine = manifest.lines[lineObj.index];
    const relSec = (currentFrame - lineObj.from) / videoDims.fps;
    let cueIdx = (mLine?.cues || []).findIndex((c) => relSec >= c.start && relSec < c.end + 0.2);
    if (cueIdx < 0) cueIdx = Math.max(0, (mLine?.cues?.length || 1) - 1);
    const cue = mLine?.cues?.[cueIdx];
    return { lineIdx: lineObj.index, cueIdx, text: cue?.text || "" };
  }, [manifest, timeline.lines, currentFrame, videoDims.fps, selectedLineIndex, selectedCueIndex]);

  const handleFrameChange = useCallback(
    (frame: number) => {
      setCurrentFrame(frame);
      const activeScene = timeline.scenes.find((s) => frame >= s.from && frame < s.to);
      if (activeScene) setSelectedScene(activeScene.name);
      const activeLine = timeline.lines.find((l) => frame >= l.from && frame < l.from + l.frames + 6);
      if (activeLine && manifest) {
        setSelectedLineIndex(activeLine.index);
        const mLine = manifest.lines[activeLine.index];
        const relSec = (frame - activeLine.from) / videoDims.fps;
        let cueIdx = (mLine?.cues || []).findIndex((c) => relSec >= c.start && relSec < c.end + 0.2);
        if (cueIdx < 0) cueIdx = Math.max(0, (mLine?.cues?.length || 1) - 1);
        setSelectedCueIndex(cueIdx);
      }
    },
    [timeline.scenes, timeline.lines, manifest, videoDims.fps]
  );

  const seekToFrame = (frame: number) => {
    const clamped = Math.max(0, Math.min(Math.max(0, timeline.total - 1), frame));
    setCurrentFrame(clamped);
    playerRef.current?.seekTo(clamped);
  };

  const handleSelectScene = (sceneName: string, startFrame: number) => {
    if (sceneName !== selectedScene) {
      setSelectedElements([]);
      setGroupHistoryStack([]);
    }
    setSelectedScene(sceneName);
    seekToFrame(startFrame);
    setRightTab("ai");
  };

  const handleSelectLine = (idx: number, startFrame?: number) => {
    setSelectedLineIndex(idx);
    setSelectedCueIndex(0);
    const lineObj = timeline.lines[idx];
    if (lineObj) {
      if (lineObj.scene !== selectedScene) {
        setSelectedElements([]);
        setGroupHistoryStack([]);
      }
      setSelectedScene(lineObj.scene);
      seekToFrame(startFrame ?? lineObj.from);
    } else if (script?.lines?.[idx]) {
      setSelectedScene(script.lines[idx].scene);
    }
  };

  const handleSelectCue = (cueIdx: number) => {
    setSelectedCueIndex(cueIdx);
    const lineObj = timeline.lines[selectedLineIndex];
    const cue = manifest?.lines?.[selectedLineIndex]?.cues?.[cueIdx];
    if (lineObj && cue) {
      seekToFrame(lineObj.from + Math.round((cue.start + 0.08) * videoDims.fps));
    }
  };

  const handleSelectCanvasElement = useCallback(
    (el: SelectedElement | null, additive = false) => {
      if (!el) {
        if (!additive) {
          setSelectedElements([]);
          setGroupHistoryStack([]);
        }
        return;
      }
      if (el.kind === "subtitle") {
        setSelectedElements([el]);
        setGroupHistoryStack([]);
        setMultiSelectMode(false);
        setSelectedLineIndex(activeCueInfo.lineIdx);
        setSelectedCueIndex(activeCueInfo.cueIdx);
        setRightTab("subtitle");
        return;
      }
      setRightTab("ai");
      if (additive) {
        setGroupHistoryStack([]);
        setSelectedElements((prev) => {
          const nonSub = prev.filter((p) => p.kind !== "subtitle");
          const key = getElementKey(el);
          const exists = nonSub.some((p) => getElementKey(p) === key);
          if (exists) {
            return nonSub.filter((p) => getElementKey(p) !== key);
          }
          return [...nonSub, el];
        });
      } else {
        setGroupHistoryStack([]);
        setSelectedElements([el]);
      }
    },
    [activeCueInfo.lineIdx, activeCueInfo.cueIdx]
  );

  const handleSelectLayerItem = useCallback((el: SelectedElement) => {
    setGroupHistoryStack([]);
    setSelectedElements([el]);
  }, []);

  const handleRemoveSelectedElement = useCallback((key: string) => {
    setSelectedElements((prev) => prev.filter((p) => getElementKey(p) !== key));
  }, []);

  const handleExpandParentGroup = useCallback(() => {
    const cur = selectedElements[0];
    if (!cur || cur.kind === "subtitle") return;
    const parentEl = stageActionsRef.current?.expandParent(cur);
    if (parentEl && getElementKey(parentEl) !== getElementKey(cur)) {
      setGroupHistoryStack((stack) => [...stack, cur]);
      setSelectedElements([parentEl]);
    }
  }, [selectedElements]);

  const handleShrinkParentGroup = useCallback(() => {
    setGroupHistoryStack((stack) => {
      if (stack.length === 0) return stack;
      const prevEl = stack[stack.length - 1];
      setSelectedElements([prevEl]);
      return stack.slice(0, -1);
    });
  }, []);

  const handleReSynthLine = async (idx: number, updatedScript: ScriptData) => {
    setBusyMessage("正在重配这一段...");
    try {
      const res = await api.runTts(project.id, lang, { script: updatedScript, lineIndex: idx });
      if (res.manifest) setManifest(res.manifest);
      setAudioVersion((v) => v + 1);
      if (res.project) onProjectUpdated(res.project);
    } finally {
      setBusyMessage("");
    }
  };

  const handleReSynthAll = async (updatedScript?: ScriptData) => {
    setErrorBanner("");
    const res = await api.runTts(project.id, lang, updatedScript ? { script: updatedScript } : undefined);
    if (res.job) {
      setTtsJob(res.job);
    } else if (res.manifest) {
      setManifest(res.manifest);
      setAudioVersion((v) => v + 1);
      if (res.project) onProjectUpdated(res.project);
    }
  };

  const handleChangeAudioLayers = async (next: AudioLayersConfig) => {
    setAudioLayers(next);
    const saved = await api.saveAudioLayers(project.id, next);
    setAudioLayers(saved.layers);
  };

  const flushElementOverridesSave = useCallback(async () => {
    if (ovSaveTimerRef.current !== null) {
      window.clearTimeout(ovSaveTimerRef.current);
      ovSaveTimerRef.current = null;
    }
    await api.saveElementOverrides(project.id, latestOverridesRef.current).catch(() => {});
  }, [project.id]);

  const handleChangeElementOverrides = useCallback(
    (next: ElementOverride[], immediate = false) => {
      latestOverridesRef.current = next;
      setElementOverrides(next);
      if (ovSaveTimerRef.current !== null) {
        window.clearTimeout(ovSaveTimerRef.current);
        ovSaveTimerRef.current = null;
      }
      if (immediate) {
        api.saveElementOverrides(project.id, next).catch(() => {});
      } else {
        ovSaveTimerRef.current = window.setTimeout(() => {
          ovSaveTimerRef.current = null;
          api.saveElementOverrides(project.id, latestOverridesRef.current).catch(() => {});
        }, 250);
      }
    },
    [project.id]
  );

  const handleDragElementsDelta = useCallback(
    (
      baseSnapshots: Array<{ el: SelectedElement; baseDx: number; baseDy: number }>,
      deltaX: number,
      deltaY: number
    ) => {
      const next = [...latestOverridesRef.current];
      for (const { el, baseDx, baseDy } of baseSnapshots) {
        const nextDx = Math.max(-1600, Math.min(1600, baseDx + deltaX));
        const nextDy = Math.max(-900, Math.min(900, baseDy + deltaY));
        const existing = findOverrideForElement(next, selectedScene, el);
        if (existing) {
          const idx = next.findIndex((o) => o.id === existing.id);
          next[idx] = {
            ...existing,
            matchIndex: existing.matchIndex ?? el.matchIndex,
            fingerprint: existing.fingerprint || el.fingerprint,
            dx: nextDx,
            dy: nextDy,
          };
        } else {
          next.push({
            id: `ov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            scene: selectedScene,
            label: el.label,
            selector: el.selector || "",
            matchText: el.matchText,
            matchIndex: el.matchIndex,
            fingerprint: el.fingerprint,
            hidden: false,
            dx: nextDx,
            dy: nextDy,
            scale: 1,
            opacity: 1,
          });
        }
      }
      handleChangeElementOverrides(next, false);
    },
    [selectedScene, handleChangeElementOverrides]
  );

  const handleSelectSfx = (id: string | null, frame?: number) => {
    setSelectedSfxId(id);
    if (id) {
      setRightTab("sfx");
      if (typeof frame === "number") seekToFrame(frame);
    }
  };

  useEffect(() => {
    setPlaybackSpeed(project.playbackSpeed ?? 1);
  }, [project.id]);

  useEffect(() => {
    if (settings?.videoExportOutputDir !== undefined) {
      setExportDir(settings.videoExportOutputDir || "");
    }
  }, [settings?.videoExportOutputDir]);

  const handlePickExportDir = async () => {
    try {
      const { folderPath } = await api.pickLocalFolder();
      if (folderPath) {
        setExportDir(folderPath);
        api.saveSettings({ videoExportOutputDir: folderPath }).catch(() => {});
      }
    } catch (e: any) {
      setErrorBanner(e.message || String(e));
    }
  };

  const handleChangePlaybackSpeed = useCallback(
    (nextSpeed: number) => {
      const clamped = Math.max(0.5, Math.min(2.5, Number(nextSpeed.toFixed(2))));
      setPlaybackSpeed(clamped);
      api.savePlaybackSpeed(project.id, clamped).catch(() => {});
    },
    [project.id]
  );

  const handleStartExport = async () => {
    setErrorBanner("");
    try {
      await flushElementOverridesSave();
      if (!manifest) {
        setErrorBanner("请先完成配音与字幕生成，再导出 MP4。");
        await handleReSynthAll(script || undefined);
        return;
      }
      const job = await api.startRender(project.id, lang, playbackSpeed, exportDir || undefined);
      setRenderJob(job);
    } catch (e: any) {
      setErrorBanner(e.message);
    }
  };

  const handleQuickUndoFromError = async () => {
    if (!selectedScene) return;
    try {
      await api.undoScene(project.id, selectedScene);
      setAudioVersion((v) => v + 1);
      loadEpisodeModule();
    } catch (e: any) {
      setErrorBanner(e.message);
    }
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#0e1015]">
      {/* Top Toolbar */}
      <header className="h-14 shrink-0 border-b border-white/10 bg-[#12151d] px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBack}
            className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回作品库
          </button>
          <div className="h-4 w-px bg-white/10" />
          <div className="truncate">
            <span className="font-semibold text-sm text-white">{project.title}</span>
            <span className="ml-2 text-xs text-slate-400 font-mono">{project.episode}</span>
          </div>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0e1015] p-1">
          <Languages className="w-3.5 h-3.5 text-slate-400 ml-2 mr-1" />
          {project.langs.map((l) => (
            <button
              key={l}
              onClick={() => setLang(l)}
              className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                lang === l ? "bg-amber-500 text-slate-950" : "text-slate-300 hover:text-white"
              }`}
            >
              {l === "zh" ? "中文版" : l === "en" ? "英文版" : l.toUpperCase()}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {/* Global whole-video speed control (preview + MP4 export synced, pitch preserved) */}
          <div
            title="全片整体倍速：画面、字幕、配音、音效同步加速/减速并保持原声调，实时预览且导出 MP4 自动生效"
            className={`flex items-center gap-1 rounded-xl border px-2 py-1 text-xs ${
              Math.abs(playbackSpeed - 1) >= 0.005
                ? "border-amber-400/50 bg-amber-500/15 text-amber-200"
                : "border-white/10 bg-white/5 text-slate-200"
            }`}
          >
            <Gauge className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="hidden md:inline text-[11px] text-slate-300">全片倍速</span>
            <button
              onClick={() => handleChangePlaybackSpeed(playbackSpeed - 0.05)}
              disabled={playbackSpeed <= 0.5}
              title="减慢 0.05x"
              className="rounded px-1 text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-30"
            >
              -
            </button>
            <select
              value={playbackSpeed}
              onChange={(e) => handleChangePlaybackSpeed(Number(e.target.value))}
              className="bg-transparent font-mono font-semibold text-xs focus:outline-none cursor-pointer"
            >
              {[0.75, 0.85, 0.9, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.75, 2].map((s) => (
                <option key={s} value={s} className="bg-[#12151d] text-slate-100">
                  {s === 1 ? "1.0x" : `${s.toFixed(2).replace(/0$/, "")}x`}
                </option>
              ))}
              {![0.75, 0.85, 0.9, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.75, 2].includes(
                playbackSpeed
              ) && (
                <option value={playbackSpeed} className="bg-[#12151d] text-slate-100">
                  {playbackSpeed.toFixed(2)}x
                </option>
              )}
            </select>
            <button
              onClick={() => handleChangePlaybackSpeed(playbackSpeed + 0.05)}
              disabled={playbackSpeed >= 2.5}
              title="加快 0.05x"
              className="rounded px-1 text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-30"
            >
              +
            </button>
          </div>
          {project.hasRenderedMp4[lang] && (
            <button
              onClick={() => api.openFolder(project.hasRenderedMp4[lang]!)}
              className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
              已有成片
            </button>
          )}
          <button
            onClick={onOpenSettings}
            className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
          >
            <Settings className="w-3.5 h-3.5" />
            设置
          </button>
          <button
            onClick={handlePickExportDir}
            title={
              exportDir
                ? `当前 MP4 导出位置：${exportDir}（点击更换）`
                : project.sourcePath
                ? `默认导出到原项目 out/ 目录（点击自选导出位置）`
                : "点击选择 MP4 导出文件夹（避免占 C 盘）"
            }
            className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 max-w-[160px]"
          >
            <FolderOpen className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
            <span className="truncate">
              {exportDir ? exportDir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || exportDir : "导出位置"}
            </span>
          </button>
          <button
            onClick={handleStartExport}
            disabled={!!busyMessage}
            className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 shadow-lg shadow-amber-500/15"
          >
            <Download className="w-3.5 h-3.5" />
            {Math.abs(playbackSpeed - 1) >= 0.005
              ? `导出 MP4 (${playbackSpeed.toFixed(2).replace(/0$/, "")}x)`
              : "导出 MP4"}
          </button>
        </div>
      </header>

      {errorBanner && (
        <div className="bg-red-500/15 border-b border-red-500/30 px-4 py-2 text-xs text-red-200 flex items-center justify-between">
          <span>{errorBanner}</span>
          <button onClick={() => setErrorBanner("")} className="underline ml-4">
            关闭
          </button>
        </div>
      )}

      {/* Top live TTS progress bar when regenerating audio on an existing video */}
      {manifest && ttsJob?.status === "running" && (
        <div className="bg-amber-500/10 border-b border-amber-400/30 px-4 py-2 flex items-center gap-3">
          <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="text-amber-200 truncate">{ttsJob.currentText}</span>
              <span className="font-mono text-amber-300 font-semibold shrink-0 ml-3">
                {ttsJob.completed}/{ttsJob.total} ({ttsJob.progress}%)
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-amber-400 transition-all duration-300"
                style={{ width: `${Math.max(4, ttsJob.progress)}%` }}
              />
            </div>
          </div>
          <button
            onClick={async () => {
              const { job } = await api.cancelTts(project.id, lang);
              setTtsJob(job);
            }}
            className="rounded-lg border border-red-500/30 bg-red-500/15 px-2.5 py-1 text-[11px] text-red-200 hover:bg-red-500/25 shrink-0"
          >
            取消
          </button>
        </div>
      )}

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <VideoStage
            playerRef={playerRef}
            stageActionsRef={stageActionsRef}
            EpisodeComp={EpisodeComp}
            width={videoDims.width}
            height={videoDims.height}
            fps={videoDims.fps}
            durationInFrames={timeline.total}
            currentFrame={currentFrame}
            lang={lang}
            episode={project.episode}
            manifest={effectiveManifest}
            audioLayers={audioLayers}
            elementOverrides={elementOverrides}
            scenes={timeline.scenes}
            audioVersion={audioVersion}
            currentSceneName={selectedScene}
            currentLineIndex={selectedLineIndex}
            currentCueIndex={selectedCueIndex}
            activeCueText={activeCueInfo.text}
            selectedElements={selectedElements}
            multiSelectMode={multiSelectMode}
            onToggleMultiSelectMode={() => setMultiSelectMode((v) => !v)}
            fineSelectMode={fineSelectMode}
            onToggleFineSelectMode={() => setFineSelectMode((v) => !v)}
            playbackSpeed={playbackSpeed}
            onChangePlaybackSpeed={handleChangePlaybackSpeed}
            generatingTts={!!busyMessage || ttsJob?.status === "running"}
            ttsJob={ttsJob}
            onGenerateAllTts={() => handleReSynthAll(script || undefined)}
            onSkipTtsPreview={() => setAllowSilentPreview(true)}
            onCancelTts={async () => {
              const { job } = await api.cancelTts(project.id, lang);
              setTtsJob(job);
            }}
            onSelectElement={handleSelectCanvasElement}
            onDragElementsDelta={handleDragElementsDelta}
            onFrameChange={handleFrameChange}
            onSeek={(f) => {
              const targetScene = timeline.scenes.find((s) => f >= s.from && f < s.to)?.name;
              if (targetScene && targetScene !== selectedScene) {
                setSelectedElements([]);
                setGroupHistoryStack([]);
              }
              seekToFrame(f);
            }}
            onPrevLine={() => handleSelectLine(Math.max(0, selectedLineIndex - 1))}
            onNextLine={() =>
              handleSelectLine(Math.min((timeline.lines.length || 1) - 1, selectedLineIndex + 1))
            }
            onUndoScene={handleQuickUndoFromError}
          />

          <Timeline
            totalFrames={timeline.total}
            fps={videoDims.fps}
            currentFrame={currentFrame}
            scenes={timeline.scenes}
            lines={timeline.lines}
            audioLayers={audioLayers}
            selectedScene={selectedScene}
            selectedLineIndex={selectedLineIndex}
            selectedSfxId={selectedSfxId}
            onSeek={(f) => {
              const targetScene = timeline.scenes.find((s) => f >= s.from && f < s.to)?.name;
              if (targetScene && targetScene !== selectedScene) {
                setSelectedElements([]);
                setGroupHistoryStack([]);
              }
              seekToFrame(f);
            }}
            onSelectScene={handleSelectScene}
            onSelectLine={handleSelectLine}
            onSelectSfx={(id, frame) => handleSelectSfx(id, frame)}
          />
        </div>

        <RightPanel
          projectId={project.id}
          lang={lang}
          activeTab={rightTab}
          onTabChange={setRightTab}
          script={script}
          manifest={manifest}
          selectedLineIndex={selectedLineIndex}
          selectedCueIndex={selectedCueIndex}
          selectedScene={selectedScene}
          selectedElements={selectedElements}
          multiSelectMode={multiSelectMode}
          onToggleMultiSelectMode={() => setMultiSelectMode((v) => !v)}
          fineSelectMode={fineSelectMode}
          onToggleFineSelectMode={() => setFineSelectMode((v) => !v)}
          onSelectLayerItem={handleSelectLayerItem}
          onRemoveSelectedElement={handleRemoveSelectedElement}
          onExpandParentGroup={handleExpandParentGroup}
          canShrinkGroup={groupHistoryStack.length > 0}
          onShrinkParentGroup={handleShrinkParentGroup}
          currentFrame={currentFrame}
          sceneStartFrame={timeline.scenes.find((s) => s.name === selectedScene)?.from || 0}
          activeCueText={activeCueInfo.text}
          fps={videoDims.fps}
          scenes={timeline.scenes}
          audioLayers={audioLayers}
          elementOverrides={elementOverrides}
          sfxPresets={sfxPresets}
          selectedSfxId={selectedSfxId}
          onSelectSfx={handleSelectSfx}
          onChangeAudioLayers={handleChangeAudioLayers}
          onChangeElementOverrides={handleChangeElementOverrides}
          settings={settings}
          onSelectLine={(idx) => handleSelectLine(idx)}
          onSelectCue={handleSelectCue}
          onClearSelectedElement={() => {
            setSelectedElements([]);
            setGroupHistoryStack([]);
            setMultiSelectMode(false);
          }}
          onUpdateScriptLocal={(next) => setScript(next)}
          onUpdateManifestAndScript={(nextManifest, nextScript) => {
            setManifest(nextManifest);
            if (nextScript) setScript(nextScript);
            setAudioVersion((v) => v + 1);
          }}
          onReSynthLine={handleReSynthLine}
          onReSynthAll={handleReSynthAll}
          onOpenSettings={onOpenSettings}
          onSceneCodeChanged={() => {
            setAudioVersion((v) => v + 1);
            loadEpisodeModule();
          }}
          busyMessage={
            busyMessage ||
            (ttsJob?.status === "running"
              ? `配音中 ${ttsJob.completed}/${ttsJob.total} (${ttsJob.progress}%)`
              : "")
          }
        />
      </div>

      <ExportModal
        job={renderJob}
        onClose={() => setRenderJob(null)}
        onCompleted={async () => {
          const { project: latest } = await api.getProject(project.id);
          onProjectUpdated(latest);
        }}
      />
    </div>
  );
};
