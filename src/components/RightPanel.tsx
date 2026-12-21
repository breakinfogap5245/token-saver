import React, { useEffect, useRef, useState } from "react";
import {
  Type,
  Sparkles,
  List,
  Volume2,
  RefreshCw,
  RotateCcw,
  Play,
  Loader2,
  CheckCircle2,
  Code2,
  Sliders,
  Crosshair,
  X,
  PenLine,
  Scissors,
  Trash2,
  GitMerge,
  Music,
  EyeOff,
  Eye,
  Clock,
  Layers,
  Maximize2,
  Undo2,
} from "lucide-react";
import { api } from "../api";
import { SfxPanel } from "./SfxPanel";
import {
  EDGE_VOICES,
  findOverrideForElement,
  formatSceneName,
  formatTime,
  getElementKey,
  type AudioLayersConfig,
  type ElementOverride,
  type Manifest,
  type ScriptData,
  type SelectedElement,
  type SfxPreset,
  type StudioSettings,
} from "../types";

export type PanelTab = "subtitle" | "ai" | "sfx" | "list";

interface Props {
  projectId: string;
  lang: string;
  activeTab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  script: ScriptData | null;
  manifest: Manifest | null;
  selectedLineIndex: number;
  selectedCueIndex: number;
  selectedScene: string;
  selectedElements: SelectedElement[];
  multiSelectMode: boolean;
  onToggleMultiSelectMode: () => void;
  fineSelectMode: boolean;
  onToggleFineSelectMode: () => void;
  onSelectLayerItem: (el: SelectedElement) => void;
  onRemoveSelectedElement: (key: string) => void;
  onExpandParentGroup: () => void;
  canShrinkGroup: boolean;
  onShrinkParentGroup: () => void;
  currentFrame: number;
  sceneStartFrame: number;
  activeCueText: string;
  fps: number;
  scenes: Array<{ name: string; from: number; to: number }>;
  audioLayers: AudioLayersConfig;
  elementOverrides: ElementOverride[];
  sfxPresets: SfxPreset[];
  selectedSfxId: string | null;
  onSelectSfx: (id: string | null, frame?: number) => void;
  onChangeAudioLayers: (next: AudioLayersConfig) => Promise<void>;
  onChangeElementOverrides: (next: ElementOverride[], immediate?: boolean) => void;
  settings: StudioSettings | null;
  onSelectLine: (idx: number) => void;
  onSelectCue: (cueIdx: number) => void;
  onClearSelectedElement: () => void;
  onUpdateScriptLocal: (next: ScriptData) => void;
  onUpdateManifestAndScript: (manifest: Manifest, script: ScriptData | null) => void;
  onReSynthLine: (idx: number, updatedScript: ScriptData) => Promise<void>;
  onReSynthAll: (updatedScript: ScriptData) => Promise<void>;
  onOpenSettings: () => void;
  onSceneCodeChanged: () => void;
  busyMessage: string;
}

const AI_QUICK_PROMPTS = [
  "把这个选中的元素放大并突出立体感",
  "把背景色调调得更温暖有电影感",
  "给这个元素增加柔和光晕和入场动效",
  "换一种更精致的矢量造型与配色",
];

export const RightPanel: React.FC<Props> = ({
  projectId,
  lang,
  activeTab,
  onTabChange,
  script,
  manifest,
  selectedLineIndex,
  selectedCueIndex,
  selectedScene,
  selectedElements,
  multiSelectMode,
  onToggleMultiSelectMode,
  fineSelectMode,
  onToggleFineSelectMode,
  onSelectLayerItem,
  onRemoveSelectedElement,
  onExpandParentGroup,
  canShrinkGroup,
  onShrinkParentGroup,
  currentFrame,
  sceneStartFrame,
  activeCueText,
  fps,
  scenes,
  audioLayers,
  elementOverrides,
  sfxPresets,
  selectedSfxId,
  onSelectSfx,
  onChangeAudioLayers,
  onChangeElementOverrides,
  settings,
  onSelectLine,
  onSelectCue,
  onClearSelectedElement,
  onUpdateScriptLocal,
  onUpdateManifestAndScript,
  onReSynthLine,
  onReSynthAll,
  onOpenSettings,
  onSceneCodeChanged,
  busyMessage,
}) => {
  // Single cue editing state
  const [cueText, setCueText] = useState("");
  const [savingCue, setSavingCue] = useState(false);
  const cueInputRef = useRef<HTMLInputElement | null>(null);

  // Full paragraph line editing state
  const [lineText, setLineText] = useState("");
  const [lineSpeaker, setLineSpeaker] = useState<"host" | "cohost">("host");
  const [lineGap, setLineGap] = useState(0.25);
  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const [localToast, setLocalToast] = useState("");
  const [localError, setLocalError] = useState("");

  // On-screen text direct editor state (e.g. "1900 年 3 月 · 罗布泊北")
  const [canvasTextOriginal, setCanvasTextOriginal] = useState("");
  const [canvasTextDraft, setCanvasTextDraft] = useState("");
  const [canvasTextFile, setCanvasTextFile] = useState<string | null>(null);
  const [canvasTextHistory, setCanvasTextHistory] = useState(0);
  const [savingCanvasText, setSavingCanvasText] = useState(false);

  // Gemini AI panel state
  const selectedElement = selectedElements[0] ?? null;
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [sceneMeta, setSceneMeta] = useState<{
    componentName: string;
    relPath: string;
    code: string;
    historyCount: number;
  } | null>(null);
  const [showCode, setShowCode] = useState(false);
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);

  const currentLine = script?.lines?.[selectedLineIndex] || null;
  const currentManifestLine = manifest?.lines?.[selectedLineIndex] || null;
  const cues = currentManifestLine?.cues || [];
  const activeCue = cues[selectedCueIndex] || cues[0] || null;
  const voiceList = lang === "en" ? EDGE_VOICES.en : EDGE_VOICES.zh;

  useEffect(() => {
    setCueText(activeCue ? activeCue.text : (currentLine?.text ?? ""));
  }, [selectedLineIndex, selectedCueIndex, activeCue?.text, currentLine?.text]);

  useEffect(() => {
    if (!currentLine) return;
    setLineText(currentLine.text);
    setLineSpeaker(currentLine.speaker);
    setLineGap(currentLine.gap ?? (currentLine.speaker === "cohost" ? 0.35 : 0.25));
  }, [selectedLineIndex, currentLine?.text, currentLine?.speaker, currentLine?.gap]);

  const loadSceneMeta = async () => {
    if (!selectedScene) return;
    try {
      const data = await api.getSceneSource(projectId, selectedScene);
      setSceneMeta(data);
    } catch {
      setSceneMeta(null);
    }
  };

  useEffect(() => {
    loadSceneMeta();
  }, [projectId, selectedScene]);

  // Resolve clicked on-screen text (e.g. "1900 年 3 月 · 罗布泊北") against src/labels.ts or scene file
  useEffect(() => {
    if (selectedElement?.kind !== "text" || !selectedElement.text) {
      setCanvasTextFile(null);
      setCanvasTextOriginal("");
      setCanvasTextDraft("");
      return;
    }
    let cancelled = false;
    setCanvasTextOriginal(selectedElement.text);
    setCanvasTextDraft(selectedElement.text);
    api
      .resolveCanvasText(projectId, selectedElement.text, lang, selectedScene)
      .then(({ match }) => {
        if (cancelled) return;
        if (match) {
          setCanvasTextFile(match.file);
          setCanvasTextOriginal(match.fullText);
          setCanvasTextDraft(match.fullText);
        } else {
          setCanvasTextFile(null);
        }
      })
      .catch(() => {
        if (!cancelled) setCanvasTextFile(null);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, lang, selectedScene, selectedElement]);

  const flashToast = (msg: string) => {
    setLocalToast(msg);
    setTimeout(() => setLocalToast(""), 2800);
  };

  const handleSaveSingleCueOnly = async () => {
    if (!activeCue) return;
    setSavingCue(true);
    setLocalError("");
    try {
      const res = await api.updateManifestCue(projectId, lang, selectedLineIndex, selectedCueIndex, cueText.trim());
      onUpdateManifestAndScript(res.manifest, res.script);
      flashToast("这句字幕已即时更新（未重新配音）！");
    } catch (e: any) {
      setLocalError(e.message);
    } finally {
      setSavingCue(false);
    }
  };

  const handleAdjustCueTiming = async (patch: { start?: number; end?: number }) => {
    if (!activeCue) return;
    setSavingCue(true);
    setLocalError("");
    try {
      const res = await api.updateManifestCue(projectId, lang, selectedLineIndex, selectedCueIndex, undefined, patch);
      onUpdateManifestAndScript(res.manifest, res.script);
      flashToast("字幕出现时间已即时调整！");
    } catch (e: any) {
      setLocalError(e.message);
    } finally {
      setSavingCue(false);
    }
  };

  const handleCueAction = async (
    action: "split" | "split-all" | "merge-next" | "delete-cue" | "delete-line"
  ) => {
    if (action === "delete-line") {
      if (!window.confirm(`确定要彻底删除「第 ${selectedLineIndex + 1} 段」（同时删除字幕和这段配音）吗？`)) return;
    }
    setSavingCue(true);
    setLocalError("");
    try {
      const splitPos =
        action === "split" && cueInputRef.current && typeof cueInputRef.current.selectionStart === "number"
          ? cueInputRef.current.selectionStart
          : undefined;
      const res = await api.cuesAction(projectId, {
        lang,
        action,
        lineIndex: selectedLineIndex,
        cueIndex: selectedCueIndex,
        text: action === "split" ? cueText : undefined,
        splitPos,
      });
      onUpdateManifestAndScript(res.manifest, res.script);
      if (action === "delete-line") {
        onSelectLine(Math.max(0, selectedLineIndex - 1));
        flashToast("已删除整段台词与配音！");
      } else if (action === "delete-cue") {
        flashToast("已删除这句字幕（保留配音）！");
      } else if (action === "split") {
        flashToast("已拆分成两小句字幕！");
      } else if (action === "merge-next") {
        flashToast("已与下一小句合并！");
      } else if (action === "split-all") {
        flashToast("全片字幕已按标点自动拆成短句！");
      }
    } catch (e: any) {
      setLocalError(e.message);
    } finally {
      setSavingCue(false);
    }
  };

  const handleSaveCueAndResynth = async () => {
    if (!script || !currentLine) return;
    setLocalError("");
    const oldCue = activeCue?.text || "";
    const newCue = cueText.trim();
    const updatedParagraph =
      oldCue && newCue && currentLine.text.includes(oldCue)
        ? currentLine.text.replace(oldCue, newCue)
        : lineText.trim() || currentLine.text;

    const nextLines = [...script.lines];
    nextLines[selectedLineIndex] = {
      ...currentLine,
      text: updatedParagraph,
      speaker: lineSpeaker,
      gap: lineGap,
    };
    const nextScript: ScriptData = { ...script, lines: nextLines };
    onUpdateScriptLocal(nextScript);
    try {
      await onReSynthLine(selectedLineIndex, nextScript);
      flashToast("已同步更新文字并重新生成这句配音！");
    } catch (e: any) {
      setLocalError(e.message);
    }
  };

  const handleSaveFullLineAndResynth = async () => {
    if (!script || !currentLine) return;
    setLocalError("");
    const nextLines = [...script.lines];
    nextLines[selectedLineIndex] = {
      ...currentLine,
      text: lineText.trim() || currentLine.text,
      speaker: lineSpeaker,
      gap: lineGap,
    };
    const nextScript: ScriptData = { ...script, lines: nextLines };
    onUpdateScriptLocal(nextScript);
    try {
      await onReSynthLine(selectedLineIndex, nextScript);
      flashToast("整段台词与配音已重新生成！");
    } catch (e: any) {
      setLocalError(e.message);
    }
  };

  const handleSaveCanvasText = async () => {
    if (!canvasTextOriginal || !canvasTextDraft.trim()) return;
    setSavingCanvasText(true);
    setLocalError("");
    try {
      const res = await api.updateCanvasText(
        projectId,
        canvasTextOriginal,
        canvasTextDraft.trim(),
        lang,
        selectedScene
      );
      setCanvasTextOriginal(canvasTextDraft.trim());
      setCanvasTextFile(res.file);
      setCanvasTextHistory(res.historyCount);
      onSceneCodeChanged();
      flashToast("画面文字已修改，左侧预览已实时更新！");
    } catch (e: any) {
      setLocalError(e.message);
    } finally {
      setSavingCanvasText(false);
    }
  };

  const handleUndoCanvasText = async () => {
    if (!canvasTextFile) return;
    setSavingCanvasText(true);
    setLocalError("");
    try {
      const res = await api.undoFile(projectId, canvasTextFile);
      setCanvasTextHistory(res.historyCount);
      onSceneCodeChanged();
      onClearSelectedElement();
      flashToast("已撤销画面文字修改！");
    } catch (e: any) {
      setLocalError(e.message);
    } finally {
      setSavingCanvasText(false);
    }
  };

  const handleVoiceChange = (role: "host" | "cohost", voiceId: string) => {
    if (!script) return;
    onUpdateScriptLocal({
      ...script,
      voices: { ...script.voices, [role]: voiceId },
    });
  };

  const handleRateChange = (rateNum: number) => {
    if (!script) return;
    onUpdateScriptLocal({ ...script, rate: `${rateNum >= 0 ? "+" : ""}${rateNum}%` });
  };

  const handlePreviewVoice = async (role: "host" | "cohost") => {
    if (!script) return;
    setLocalError("");
    setPreviewingVoice(role);
    try {
      const sample =
        lang === "en"
          ? "Hello! This is a quick voice preview for your video."
          : "你好，这是当前配音音色的实时试听效果。";
      const url = await api.previewVoice({
        text: sample,
        voice: script.voices?.[role] || voiceList[0].id,
        rate: script.rate || "+0%",
        speaker: role,
        lang,
      });
      if (audioPreviewRef.current) audioPreviewRef.current.pause();
      const audio = new Audio(url);
      audioPreviewRef.current = audio;
      await audio.play();
    } catch (e: any) {
      setLocalError(e.message);
    } finally {
      setPreviewingVoice(null);
    }
  };

  const handleGeminiEdit = async () => {
    if (!selectedScene || !aiPrompt.trim()) return;
    setAiLoading(true);
    setLocalError("");
    try {
      const res = await api.aiEditScene(
        projectId,
        selectedScene,
        aiPrompt.trim(),
        selectedElement && selectedElement.kind !== "subtitle" ? selectedElement : null,
        {
          lang,
          currentFrame,
          sceneStartFrame,
          activeCueText,
        }
      );
      setSceneMeta({
        componentName: res.componentName,
        relPath: res.relPath,
        code: res.code,
        historyCount: res.historyCount,
      });
      setAiPrompt("");
      onSceneCodeChanged();
      flashToast(res.repaired ? "Gemini 已自动修正语法并更新画面！" : "画面已更新，左侧预览已实时刷新！");
    } catch (e: any) {
      setLocalError(e.message);
    } finally {
      setAiLoading(false);
    }
  };

  const handleUndoScene = async () => {
    if (!selectedScene) return;
    setAiLoading(true);
    setLocalError("");
    try {
      const res = await api.undoScene(projectId, selectedScene);
      setSceneMeta((prev) =>
        prev ? { ...prev, code: res.code, historyCount: res.historyCount } : null
      );
      onSceneCodeChanged();
      flashToast("已恢复到修改前的画面版本！");
    } catch (e: any) {
      setLocalError(e.message);
    } finally {
      setAiLoading(false);
    }
  };

  const rateNumber = parseInt((script?.rate || "+0%").replace("%", ""), 10) || 0;

  return (
    <aside className="w-[385px] shrink-0 border-l border-white/10 bg-[#141720] flex flex-col min-h-0">
      {/* Tabs */}
      <div className="grid grid-cols-4 border-b border-white/10 bg-[#11141c]">
        <button
          onClick={() => onTabChange("subtitle")}
          className={`flex items-center justify-center gap-1 py-3 text-xs font-medium border-b-2 transition ${
            activeTab === "subtitle"
              ? "border-amber-400 text-amber-300 bg-white/[0.03]"
              : "border-transparent text-slate-400 hover:text-slate-200"
          }`}
        >
          <Type className="w-3.5 h-3.5" />
          字幕配音
        </button>
        <button
          onClick={() => onTabChange("ai")}
          className={`flex items-center justify-center gap-1 py-3 text-xs font-medium border-b-2 transition ${
            activeTab === "ai"
              ? "border-amber-400 text-amber-300 bg-white/[0.03]"
              : "border-transparent text-slate-400 hover:text-slate-200"
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          画面AI
        </button>
        <button
          onClick={() => onTabChange("sfx")}
          className={`flex items-center justify-center gap-1 py-3 text-xs font-medium border-b-2 transition ${
            activeTab === "sfx"
              ? "border-emerald-400 text-emerald-300 bg-white/[0.03]"
              : "border-transparent text-slate-400 hover:text-slate-200"
          }`}
        >
          <Music className="w-3.5 h-3.5" />
          音效
          {audioLayers.sfx.length > 0 && (
            <span className="rounded-full bg-emerald-500/20 px-1.5 text-[10px] text-emerald-300">
              {audioLayers.sfx.length}
            </span>
          )}
        </button>
        <button
          onClick={() => onTabChange("list")}
          className={`flex items-center justify-center gap-1 py-3 text-xs font-medium border-b-2 transition ${
            activeTab === "list"
              ? "border-amber-400 text-amber-300 bg-white/[0.03]"
              : "border-transparent text-slate-400 hover:text-slate-200"
          }`}
        >
          <List className="w-3.5 h-3.5" />
          台词
        </button>
      </div>

      {/* Notifications */}
      {(localError || localToast) && (
        <div className="px-4 pt-3">
          {localError && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300 whitespace-pre-wrap">
              {localError}
            </div>
          )}
          {localToast && (
            <div className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              {localToast}
            </div>
          )}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {activeTab === "subtitle" && script && (
          <>
            {/* Card 1: Single displayed cue editor */}
            {cues.length > 0 && (
              <div className="rounded-xl border border-amber-400/30 bg-[#191d28] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-300">
                    当前画面这句字幕（第 {selectedCueIndex + 1}/{cues.length} 小句）
                  </span>
                  <button
                    onClick={() => handleCueAction("split-all")}
                    disabled={savingCue || !!busyMessage}
                    title="一键把整条视频里带逗号/句号的字幕全部拆成独立短句（不重配音）"
                    className="flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 text-[11px] text-amber-300 hover:bg-amber-400/20 disabled:opacity-50 shrink-0"
                  >
                    <Scissors className="w-3 h-3" />
                    全片拆短句
                  </button>
                </div>

                {/* Cue pills for this paragraph */}
                {cues.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {cues.map((c, idx) => {
                      const hidden = !c.text?.trim();
                      return (
                        <button
                          key={idx}
                          onClick={() => onSelectCue(idx)}
                          className={`rounded-lg px-2 py-1 text-[11px] border transition truncate max-w-full ${
                            idx === selectedCueIndex
                              ? "border-amber-400 bg-amber-400/20 text-amber-200 font-medium"
                              : hidden
                                ? "border-white/5 bg-[#0e1015] text-slate-500 line-through"
                                : "border-white/10 bg-[#0e1015] text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          {idx + 1}. {hidden ? "(已删除字幕)" : `${c.text.slice(0, 14)}${c.text.length > 14 ? "…" : ""}`}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div>
                  <input
                    ref={cueInputRef}
                    type="text"
                    value={cueText}
                    onChange={(e) => setCueText(e.target.value)}
                    placeholder="输入字幕文字（把光标放到想断开的位置，点下方「拆分这句」）"
                    className="w-full rounded-xl border border-white/15 bg-[#0e1015] px-3 py-2.5 text-sm text-white focus:border-amber-400 focus:outline-none"
                  />
                  <div className="text-[10px] text-slate-500 mt-1">
                    提示：点「拆分这句」会优先在光标处拆开；未点光标时自动按逗号/句号拆开
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={handleSaveSingleCueOnly}
                    disabled={savingCue || !!busyMessage}
                    className="rounded-xl border border-white/15 bg-white/5 py-2 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50"
                  >
                    {savingCue ? "处理中..." : "仅改字幕（秒生效）"}
                  </button>
                  <button
                    onClick={handleSaveCueAndResynth}
                    disabled={!!busyMessage}
                    className="rounded-xl bg-amber-500 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                  >
                    {busyMessage ? "配音中..." : "改字并重配语音"}
                  </button>
                </div>

                {/* Subtitle timing adjustment (0 Token, instant) */}
                {activeCue && (
                  <div className="rounded-xl border border-white/10 bg-[#12151f] px-3 py-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300 font-medium">出现时间微调（秒生效）</span>
                      <span className="font-mono text-amber-300">
                        {activeCue.start.toFixed(2)}s ~ {activeCue.end.toFixed(2)}s
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAdjustCueTiming({ start: activeCue.start - 0.3 })}
                        disabled={savingCue || !!busyMessage}
                        title="让这句字幕提前 0.3 秒出现（自动无缝衔接上一句）"
                        className="rounded-lg border border-amber-400/30 bg-amber-500/10 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-40 cursor-pointer"
                      >
                        提前 0.3s
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdjustCueTiming({ start: activeCue.start - 0.1 })}
                        disabled={savingCue || !!busyMessage}
                        title="让这句字幕提前 0.1 秒出现"
                        className="rounded-lg border border-amber-400/30 bg-amber-500/10 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-40 cursor-pointer"
                      >
                        提前 0.1s
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdjustCueTiming({ start: activeCue.start + 0.1 })}
                        disabled={savingCue || !!busyMessage}
                        title="让这句字幕延后 0.1 秒出现"
                        className="rounded-lg border border-white/10 bg-white/5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                      >
                        延后 0.1s
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdjustCueTiming({ start: activeCue.start + 0.3 })}
                        disabled={savingCue || !!busyMessage}
                        title="让这句字幕延后 0.3 秒出现"
                        className="rounded-lg border border-white/10 bg-white/5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                      >
                        延后 0.3s
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-0.5">
                      <label className="flex items-center justify-between gap-1.5 text-[11px] text-slate-400">
                        <span>开始(s)</span>
                        <input
                          key={`s-${selectedLineIndex}-${selectedCueIndex}-${activeCue.start}`}
                          type="number"
                          step="0.05"
                          defaultValue={Number(activeCue.start.toFixed(2))}
                          onBlur={(e) => {
                            const v = parseFloat(e.target.value);
                            if (Number.isFinite(v) && Math.abs(v - activeCue.start) >= 0.01) {
                              handleAdjustCueTiming({ start: v });
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                          }}
                          className="w-20 rounded-lg border border-white/10 bg-[#0e1015] px-2 py-1 text-right font-mono text-[11px] text-white outline-none focus:border-amber-400"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-1.5 text-[11px] text-slate-400">
                        <span>结束(s)</span>
                        <input
                          key={`e-${selectedLineIndex}-${selectedCueIndex}-${activeCue.end}`}
                          type="number"
                          step="0.05"
                          defaultValue={Number(activeCue.end.toFixed(2))}
                          onBlur={(e) => {
                            const v = parseFloat(e.target.value);
                            if (Number.isFinite(v) && Math.abs(v - activeCue.end) >= 0.01) {
                              handleAdjustCueTiming({ end: v });
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                          }}
                          className="w-20 rounded-lg border border-white/10 bg-[#0e1015] px-2 py-1 text-right font-mono text-[11px] text-white outline-none focus:border-amber-400"
                        />
                      </label>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-white/10">
                  <button
                    onClick={() => handleCueAction("split")}
                    disabled={savingCue || !!busyMessage || !cueText.trim()}
                    className="flex items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/5 py-1.5 text-[11px] text-slate-200 hover:border-amber-400/40 hover:text-amber-200 disabled:opacity-40"
                  >
                    <Scissors className="w-3 h-3" />
                    拆分这句
                  </button>
                  <button
                    onClick={() => handleCueAction("merge-next")}
                    disabled={savingCue || !!busyMessage || selectedCueIndex >= cues.length - 1}
                    className="flex items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-40"
                  >
                    <GitMerge className="w-3 h-3" />
                    合并下句
                  </button>
                  <button
                    onClick={() => handleCueAction("delete-cue")}
                    disabled={savingCue || !!busyMessage}
                    title="隐藏/删除当前这句屏幕字幕，但保留配音声音"
                    className="flex items-center justify-center gap-1 rounded-lg border border-red-500/25 bg-red-500/10 py-1.5 text-[11px] text-red-300 hover:bg-red-500/20 disabled:opacity-40"
                  >
                    <Trash2 className="w-3 h-3" />
                    删此字幕
                  </button>
                </div>
              </div>
            )}

            {/* Card 2: Full paragraph editor & speaker/gap */}
            {currentLine ? (
            <div className="rounded-xl border border-white/10 bg-[#191d28] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">整段配音稿（第 {selectedLineIndex + 1} 段）</span>
                <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] text-slate-300">
                  {formatSceneName(currentLine?.scene || selectedScene)}
                </span>
              </div>

              <textarea
                rows={3}
                value={lineText}
                onChange={(e) => setLineText(e.target.value)}
                placeholder="编辑整段口播台词..."
                className="w-full rounded-xl border border-white/10 bg-[#0e1015] p-3 text-xs leading-relaxed text-slate-100 placeholder-slate-500 focus:border-amber-400 focus:outline-none"
              />

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">说话角色</label>
                  <select
                    value={lineSpeaker}
                    onChange={(e) => setLineSpeaker(e.target.value as "host" | "cohost")}
                    className="w-full rounded-lg border border-white/10 bg-[#0e1015] px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="host">主讲（Host）</option>
                    <option value="cohost">副播提问（Cohost）</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">句尾停顿 ({lineGap.toFixed(2)}秒)</label>
                  <input
                    type="range"
                    min={0}
                    max={1.2}
                    step={0.05}
                    value={lineGap}
                    onChange={(e) => setLineGap(parseFloat(e.target.value))}
                    className="w-full accent-amber-400 mt-2"
                  />
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  onClick={handleSaveFullLineAndResynth}
                  disabled={!!busyMessage}
                  className="flex-1 flex items-center justify-center gap-2 rounded-xl border border-amber-400/40 bg-amber-400/15 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-400/25 disabled:opacity-50 transition"
                >
                  {busyMessage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Volume2 className="w-3.5 h-3.5" />}
                  {busyMessage || "保存整段并重配语音"}
                </button>
                <button
                  onClick={() => handleCueAction("delete-line")}
                  disabled={savingCue || !!busyMessage}
                  title="删除整段台词（同时移除字幕和这段配音）"
                  className="flex items-center justify-center gap-1 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-300 hover:bg-red-500/20 disabled:opacity-40 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  删整段
                </button>
              </div>
            </div>
            ) : (
              <div className="rounded-xl border border-white/10 bg-[#191d28] p-4 text-xs text-slate-400 leading-relaxed">
                当前没有旁白配音台词，视频将直接从 00:00 播放画面与原声。
              </div>
            )}

            {/* Card 3: Global voice & rate settings */}
            <div className="rounded-xl border border-white/10 bg-[#191d28] p-4 space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Sliders className="w-3.5 h-3.5 text-amber-400" />
                  全局配音音色与语速
                </div>
                <button onClick={onOpenSettings} className="text-[11px] text-amber-300 hover:underline">
                  {settings?.ttsProvider === "custom" ? "自定义语音 API" : "Edge-TTS (切API)"}
                </button>
              </div>

              {(["host", "cohost"] as const).map((role) => (
                <div key={role} className="space-y-1">
                  <label className="block text-[11px] text-slate-400">
                    {role === "host" ? "主讲音色（Host）" : "副播音色（Cohost）"}
                  </label>
                  <div className="flex items-center gap-1.5">
                    {settings?.ttsProvider === "custom" ? (
                      <input
                        type="text"
                        value={script.voices?.[role] || ""}
                        onChange={(e) => handleVoiceChange(role, e.target.value)}
                        placeholder="输入自定义语音 API 的音色 ID"
                        className="flex-1 rounded-lg border border-white/10 bg-[#0e1015] px-2.5 py-1.5 text-xs text-white"
                      />
                    ) : (
                      <select
                        value={script.voices?.[role] || voiceList[0].id}
                        onChange={(e) => handleVoiceChange(role, e.target.value)}
                        className="flex-1 rounded-lg border border-white/10 bg-[#0e1015] px-2.5 py-1.5 text-xs text-white"
                      >
                        {voiceList.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      onClick={() => handlePreviewVoice(role)}
                      disabled={previewingVoice === role}
                      className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10 flex items-center gap-1 shrink-0"
                    >
                      {previewingVoice === role ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3 h-3 fill-current" />
                      )}
                      试听
                    </button>
                  </div>
                </div>
              ))}

              <div>
                <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                  <span>整体语速</span>
                  <span className="text-amber-300 font-mono">{script.rate || "+0%"}</span>
                </div>
                <input
                  type="range"
                  min={-25}
                  max={35}
                  step={1}
                  value={rateNumber}
                  onChange={(e) => handleRateChange(parseInt(e.target.value, 10))}
                  className="w-full accent-amber-400"
                />
              </div>

              <button
                onClick={async () => {
                  setLocalError("");
                  try {
                    await onReSynthAll(script);
                    flashToast("整条视频配音已按新音色全部重新生成！");
                  } catch (e: any) {
                    setLocalError(e.message);
                  }
                }}
                disabled={!!busyMessage}
                className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busyMessage ? "animate-spin" : ""}`} />
                应用新音色 / 语速到整条视频
              </button>
            </div>
          </>
        )}

        {activeTab === "ai" && (
          <>
            {/* Selected Canvas Text direct editor (e.g., top-left "1900 年 3 月 · 罗布泊北") */}
            {selectedElement?.kind === "text" && (
              <div className="rounded-xl border border-amber-400/40 bg-amber-500/[0.08] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                    <PenLine className="w-3.5 h-3.5" />
                    直接修改选中的画面文字
                  </div>
                  <button
                    onClick={onClearSelectedElement}
                    className="text-slate-400 hover:text-white"
                    title="取消选中"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <textarea
                  rows={2}
                  value={canvasTextDraft}
                  onChange={(e) => setCanvasTextDraft(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-[#0e1015] p-2.5 text-sm text-white focus:border-amber-400 focus:outline-none"
                />

                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={handleSaveCanvasText}
                    disabled={savingCanvasText || !canvasTextFile || canvasTextDraft === canvasTextOriginal}
                    className="flex-1 rounded-xl bg-amber-500 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                  >
                    {savingCanvasText ? "应用中..." : canvasTextFile ? "立即修改文字（免费 · 秒生效）" : "未在文字表中找到，请用下方 Gemini 改"}
                  </button>
                  {canvasTextHistory > 0 && (
                    <button
                      onClick={handleUndoCanvasText}
                      disabled={savingCanvasText}
                      className="rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10"
                    >
                      撤销
                    </button>
                  )}
                </div>
                {canvasTextFile && (
                  <div className="text-[11px] text-slate-400 font-mono">来源：{canvasTextFile}</div>
                )}
              </div>
            )}

            {/* Selected Element(s) 0-Token Direct Controls (Hide / Move / Scale / Timing / Multi-select) */}
            {selectedElements.filter((el) => el.kind !== "subtitle").length > 0 && (
              (() => {
                const activeEls = selectedElements.filter((el) => el.kind !== "subtitle");
                const isMulti = activeEls.length > 1;
                const primaryEl = activeEls[0];
                const primaryOv = findOverrideForElement(elementOverrides, selectedScene, primaryEl);
                const anyHasOv = activeEls.some((el) => Boolean(findOverrideForElement(elementOverrides, selectedScene, el)));

                const dx = primaryOv?.dx ?? 0;
                const dy = primaryOv?.dy ?? 0;
                const scale = primaryOv?.scale ?? 1;
                const opacity = primaryOv?.opacity ?? 1;
                const allHidden = activeEls.every((el) => Boolean(findOverrideForElement(elementOverrides, selectedScene, el)?.hidden));

                const applyToSelected = (
                  updater: (prev: ElementOverride, el: SelectedElement) => ElementOverride,
                  immediate = false
                ) => {
                  const next = [...elementOverrides];
                  for (const el of activeEls) {
                    const existing = findOverrideForElement(next, selectedScene, el);
                    if (existing) {
                      const idx = next.findIndex((o) => o.id === existing.id);
                      next[idx] = updater(
                        {
                          ...existing,
                          matchIndex: existing.matchIndex ?? el.matchIndex,
                          fingerprint: existing.fingerprint || el.fingerprint,
                        },
                        el
                      );
                    } else {
                      const base: ElementOverride = {
                        id: `ov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        scene: selectedScene,
                        label: el.label,
                        selector: el.selector || "",
                        matchText: el.matchText,
                        matchIndex: el.matchIndex,
                        fingerprint: el.fingerprint,
                        hidden: false,
                        dx: 0,
                        dy: 0,
                        scale: 1,
                        opacity: 1,
                      };
                      next.push(updater(base, el));
                    }
                  }
                  onChangeElementOverrides(next, immediate);
                };

                const upsertAll = (patch: Partial<ElementOverride>, immediate = false) => {
                  applyToSelected((prev) => ({ ...prev, ...patch }), immediate);
                };

                const resetSelected = () => {
                  const idsToRemove = new Set(
                    activeEls
                      .map((el) => findOverrideForElement(elementOverrides, selectedScene, el)?.id)
                      .filter(Boolean)
                  );
                  onChangeElementOverrides(
                    elementOverrides.filter((o) => !idsToRemove.has(o.id)),
                    true
                  );
                };

                return (
                  <div className="rounded-xl border border-sky-400/35 bg-sky-500/10 p-3.5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                          {isMulti ? (
                            <Layers className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                          ) : (
                            <Crosshair className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span className="truncate">
                            {isMulti ? `已同时选中 ${activeEls.length} 个元素` : `已选中：${primaryEl.label}`}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          <strong className="text-emerald-300">0 Token · 可直接在画面上拖动</strong>，导出 MP4 自动同步
                        </div>
                      </div>
                      <button
                        onClick={onClearSelectedElement}
                        className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white shrink-0"
                        title="取消选中"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Layer Granularity Breadcrumb (switch between whole group / hat / red X / individual path in 1 click!) */}
                    {!isMulti && primaryEl.layerChain && primaryEl.layerChain.length > 1 && (
                      <div className="rounded-lg bg-[#0e1015] border border-white/10 px-2.5 py-2 space-y-1.5">
                        <div className="text-[10px] text-slate-400">
                          图层粒度（点一下切到帽子/红叉等内部零件，或直接<strong className="text-sky-300">双击画面</strong>穿透）：
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {primaryEl.layerChain.map((layerItem, lIdx) => {
                            const isCurrent = getElementKey(layerItem) === getElementKey(primaryEl);
                            return (
                              <React.Fragment key={`${getElementKey(layerItem)}-${lIdx}`}>
                                {lIdx > 0 && <span className="text-[10px] text-slate-500">›</span>}
                                <button
                                  onClick={() =>
                                    onSelectLayerItem({
                                      ...layerItem,
                                      layerChain: primaryEl.layerChain,
                                    })
                                  }
                                  className={`rounded-md border px-2 py-0.5 text-[11px] transition ${
                                    isCurrent
                                      ? "border-amber-400 bg-amber-400/20 text-amber-200 font-semibold"
                                      : "border-white/10 bg-white/5 text-slate-300 hover:border-sky-400/50 hover:text-sky-200"
                                  }`}
                                >
                                  {layerItem.label}
                                </button>
                              </React.Fragment>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Group Expand & Multi-select Toolbar */}
                    <div className="flex flex-wrap gap-1.5">
                      {!isMulti && (
                        <button
                          onClick={onExpandParentGroup}
                          title="如果只点中了局部零件，点这里继续往外扩大一层组合"
                          className="flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-500/25 transition"
                        >
                          <Maximize2 className="w-3 h-3" />
                          选上一层组合
                        </button>
                      )}
                      {!isMulti && canShrinkGroup && (
                        <button
                          onClick={onShrinkParentGroup}
                          className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10 transition"
                        >
                          <Undo2 className="w-3 h-3" />
                          退回内层
                        </button>
                      )}
                      <button
                        onClick={onToggleFineSelectMode}
                        title="开启后单击画面直接选帽子、红叉等内部零件"
                        className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                          fineSelectMode
                            ? "border-sky-400 bg-sky-500/20 text-sky-200 font-medium"
                            : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        <Crosshair className="w-3 h-3" />
                        {fineSelectMode ? "细选零件：开" : "细选零件"}
                      </button>
                      <button
                        onClick={onToggleMultiSelectMode}
                        title="开启后连续点击多个元素即可一起移动（也可按住 Shift + 点击）"
                        className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                          multiSelectMode
                            ? "border-amber-400 bg-amber-400/20 text-amber-200 font-medium"
                            : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        <Layers className="w-3 h-3" />
                        {multiSelectMode ? "多选已开启" : "+ 多选"}
                      </button>
                    </div>

                    {/* Multi-selected pills */}
                    {isMulti && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {activeEls.map((el, i) => {
                          const key = getElementKey(el);
                          return (
                            <span
                              key={`${key}-${i}`}
                              className="inline-flex items-center gap-1 rounded-md border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 text-[10px] text-amber-200 max-w-[150px]"
                            >
                              <span className="font-bold">#{i + 1}</span>
                              <span className="truncate">{el.label}</span>
                              <button
                                onClick={() => onRemoveSelectedElement(key)}
                                className="text-amber-300/70 hover:text-white"
                                title="移出多选"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          upsertAll({ hidden: !allHidden }, true);
                          if (!allHidden) {
                            onClearSelectedElement();
                            flashToast(
                              isMulti
                                ? `已免费隐藏 ${activeEls.length} 个元素（随时可在下方恢复）`
                                : `已免费隐藏/删除「${primaryEl.label}」（随时可在下方恢复）`
                            );
                          }
                        }}
                        className="flex-1 flex items-center justify-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/15 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/25 transition"
                      >
                        {allHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        {allHidden
                          ? isMulti
                            ? `恢复显示这 ${activeEls.length} 个元素`
                            : "恢复显示此元素"
                          : isMulti
                            ? `隐藏 / 删除这 ${activeEls.length} 个元素（0 Token）`
                            : "隐藏 / 删除此元素（0 Token）"}
                      </button>
                      {anyHasOv && (
                        <button
                          onClick={() => {
                            resetSelected();
                            flashToast(isMulti ? `已还原 ${activeEls.length} 个元素默认状态` : "已还原此元素默认状态");
                          }}
                          className="rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10"
                        >
                          还原
                        </button>
                      )}
                    </div>

                    {!allHidden && (
                      <>
                        <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-white/10">
                          <div>
                            <div className="flex justify-between text-[11px] text-slate-300">
                              <span>左右移动 X</span>
                              <button
                                onClick={() => {
                                  const delta = -dx;
                                  applyToSelected((prev) => ({ ...prev, dx: prev.dx + delta }), true);
                                }}
                                title="点击归零"
                                className="font-mono text-sky-300 hover:text-amber-300"
                              >
                                {dx}px
                              </button>
                            </div>
                            <input
                              type="range"
                              min={-1600}
                              max={1600}
                              step={5}
                              value={Math.max(-1600, Math.min(1600, dx))}
                              onChange={(e) => {
                                const nextVal = Number(e.target.value);
                                const delta = nextVal - dx;
                                applyToSelected(
                                  (prev) => ({ ...prev, dx: Math.max(-1600, Math.min(1600, prev.dx + delta)) }),
                                  false
                                );
                              }}
                              className="w-full accent-sky-400"
                            />
                          </div>
                          <div>
                            <div className="flex justify-between text-[11px] text-slate-300">
                              <span>上下移动 Y</span>
                              <button
                                onClick={() => {
                                  const delta = -dy;
                                  applyToSelected((prev) => ({ ...prev, dy: prev.dy + delta }), true);
                                }}
                                title="点击归零"
                                className="font-mono text-sky-300 hover:text-amber-300"
                              >
                                {dy}px
                              </button>
                            </div>
                            <input
                              type="range"
                              min={-900}
                              max={900}
                              step={5}
                              value={Math.max(-900, Math.min(900, dy))}
                              onChange={(e) => {
                                const nextVal = Number(e.target.value);
                                const delta = nextVal - dy;
                                applyToSelected(
                                  (prev) => ({ ...prev, dy: Math.max(-900, Math.min(900, prev.dy + delta)) }),
                                  false
                                );
                              }}
                              className="w-full accent-sky-400"
                            />
                          </div>
                          <div>
                            <div className="flex justify-between text-[11px] text-slate-300">
                              <span>大小缩放</span>
                              <button
                                onClick={() => upsertAll({ scale: 1 }, true)}
                                title="点击恢复 1.00x"
                                className="font-mono text-sky-300 hover:text-amber-300"
                              >
                                {scale.toFixed(2)}x
                              </button>
                            </div>
                            <input
                              type="range"
                              min={0.1}
                              max={3}
                              step={0.05}
                              value={Math.max(0.1, Math.min(3, scale))}
                              onChange={(e) => upsertAll({ scale: Number(e.target.value) }, false)}
                              className="w-full accent-sky-400"
                            />
                          </div>
                          <div>
                            <div className="flex justify-between text-[11px] text-slate-300">
                              <span>透明度</span>
                              <button
                                onClick={() => upsertAll({ opacity: 1 }, true)}
                                title="点击恢复 100%"
                                className="font-mono text-sky-300 hover:text-amber-300"
                              >
                                {Math.round(opacity * 100)}%
                              </button>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.05}
                              value={opacity}
                              onChange={(e) => upsertAll({ opacity: Number(e.target.value) }, false)}
                              className="w-full accent-sky-400"
                            />
                          </div>
                        </div>

                        {/* 0-Token Show / Hide Timing Window */}
                        <div className="space-y-2 pt-2 border-t border-white/10">
                          <div className="flex items-center justify-between text-[11px] text-slate-300">
                            <span className="flex items-center gap-1 font-medium text-sky-200">
                              <Clock className="w-3 h-3" />
                              显示时间控制（推迟出现 / 提前消失）
                            </span>
                            {(typeof primaryOv?.showFromFrame === "number" ||
                              typeof primaryOv?.showToFrame === "number") && (
                              <button
                                onClick={() => upsertAll({ showFromFrame: null, showToFrame: null }, true)}
                                className="text-[10px] text-slate-400 hover:text-amber-300"
                              >
                                重置时间
                              </button>
                            )}
                          </div>

                          {/* Show From (delay appearance) */}
                          <div className="flex items-center justify-between gap-1.5 rounded-lg bg-[#0e1015] border border-white/10 px-2.5 py-1.5">
                            <span className="text-[11px] text-slate-400 shrink-0">出现时间</span>
                            <span className="text-[11px] font-mono text-amber-300">
                              {typeof primaryOv?.showFromFrame === "number"
                                ? `${(primaryOv.showFromFrame / fps).toFixed(2)}s`
                                : "默认"}
                            </span>
                            <div className="flex items-center gap-1">
                              {typeof primaryOv?.showFromFrame === "number" && (
                                <>
                                  <button
                                    onClick={() =>
                                      upsertAll(
                                        { showFromFrame: Math.max(0, primaryOv.showFromFrame! - Math.round(fps * 0.2)) },
                                        true
                                      )
                                    }
                                    className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-white/15"
                                  >
                                    -0.2s
                                  </button>
                                  <button
                                    onClick={() =>
                                      upsertAll({ showFromFrame: primaryOv.showFromFrame! + Math.round(fps * 0.2) }, true)
                                    }
                                    className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-white/15"
                                  >
                                    +0.2s
                                  </button>
                                </>
                              )}
                              <button
                                onClick={() => {
                                  upsertAll({ showFromFrame: currentFrame }, true);
                                  flashToast(`已设置从 ${formatTime(currentFrame / fps)} 才开始出现（之前隐藏）`);
                                }}
                                className="rounded bg-sky-500/20 border border-sky-400/30 px-2 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/35"
                              >
                                设当前帧({formatTime(currentFrame / fps)})
                              </button>
                            </div>
                          </div>

                          {/* Show To (early disappear) */}
                          <div className="flex items-center justify-between gap-1.5 rounded-lg bg-[#0e1015] border border-white/10 px-2.5 py-1.5">
                            <span className="text-[11px] text-slate-400 shrink-0">消失时间</span>
                            <span className="text-[11px] font-mono text-amber-300">
                              {typeof primaryOv?.showToFrame === "number"
                                ? `${(primaryOv.showToFrame / fps).toFixed(2)}s`
                                : "默认"}
                            </span>
                            <div className="flex items-center gap-1">
                              {typeof primaryOv?.showToFrame === "number" && (
                                <>
                                  <button
                                    onClick={() =>
                                      upsertAll(
                                        { showToFrame: Math.max(0, primaryOv.showToFrame! - Math.round(fps * 0.2)) },
                                        true
                                      )
                                    }
                                    className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-white/15"
                                  >
                                    -0.2s
                                  </button>
                                  <button
                                    onClick={() =>
                                      upsertAll({ showToFrame: primaryOv.showToFrame! + Math.round(fps * 0.2) }, true)
                                    }
                                    className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-white/15"
                                  >
                                    +0.2s
                                  </button>
                                </>
                              )}
                              <button
                                onClick={() => {
                                  upsertAll({ showToFrame: currentFrame }, true);
                                  flashToast(`已设置到 ${formatTime(currentFrame / fps)} 后消失`);
                                }}
                                className="rounded bg-sky-500/20 border border-sky-400/30 px-2 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/35"
                              >
                                设当前帧({formatTime(currentFrame / fps)})
                              </button>
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                );
              })()
            )}

            {/* List of current scene's 0-token overrides (easy restore for hidden elements!) */}
            {elementOverrides.filter((o) => o.scene === selectedScene).length > 0 && (
              <div className="rounded-xl border border-white/10 bg-[#191d28] p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">
                    本分镜免费隐藏 / 微调记录（0 Token）
                  </span>
                  <button
                    onClick={() =>
                      onChangeElementOverrides(
                        elementOverrides.filter((o) => o.scene !== selectedScene),
                        true
                      )
                    }
                    className="text-[11px] text-slate-400 hover:text-red-300"
                  >
                    全部还原
                  </button>
                </div>
                <div className="space-y-1.5">
                  {elementOverrides
                    .filter((o) => o.scene === selectedScene)
                    .map((ov) => (
                      <div
                        key={ov.id}
                        className="flex items-center justify-between rounded-lg bg-[#0e1015] border border-white/10 px-2.5 py-1.5 text-xs"
                      >
                        <div className="truncate pr-2 text-slate-300">
                          <span className="mr-1.5">
                            {ov.hidden
                              ? "🚫 已隐藏"
                              : typeof ov.showFromFrame === "number" || typeof ov.showToFrame === "number"
                                ? "⏱ 已调时间"
                                : "↔️ 已微调"}
                          </span>
                          {ov.label}
                          {typeof ov.showFromFrame === "number" && (
                            <span className="ml-1.5 text-[10px] font-mono text-amber-300">
                              {(ov.showFromFrame / fps).toFixed(1)}s起
                            </span>
                          )}
                          {typeof ov.showToFrame === "number" && (
                            <span className="ml-1 text-[10px] font-mono text-sky-300">
                              {(ov.showToFrame / fps).toFixed(1)}s止
                            </span>
                          )}
                        </div>
                        <button
                          onClick={() => {
                            onChangeElementOverrides(
                              elementOverrides.filter((x) => x.id !== ov.id),
                              true
                            );
                            flashToast(`已恢复「${ov.label}」`);
                          }}
                          className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] text-amber-300 hover:bg-white/20 shrink-0"
                        >
                          恢复
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* Gemini AI Edit Card */}
            <div className="rounded-xl border border-white/10 bg-[#191d28] p-4 space-y-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs text-slate-400">当前分镜</div>
                  <div className="text-sm font-semibold text-white mt-0.5">{formatSceneName(selectedScene)}</div>
                </div>
                <button
                  onClick={onOpenSettings}
                  title="点击切换 Gemini 模型"
                  className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[11px] font-mono text-amber-300 hover:bg-amber-400/20"
                >
                  {settings?.geminiModel || "未选模型"} · 切换
                </button>
              </div>

              {!settings?.geminiApiKey && (
                <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-200 flex items-center justify-between gap-2">
                  <span>尚未配置 Gemini API Key</span>
                  <button
                    onClick={onOpenSettings}
                    className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 shrink-0"
                  >
                    去填写
                  </button>
                </div>
              )}

              <div>
                <label className="block text-xs text-slate-300 mb-1.5">
                  {selectedElement && selectedElement.kind !== "subtitle"
                    ? `告诉 Gemini 怎么修改你选中的「${selectedElement.label}」：`
                    : "告诉 Gemini 你想怎么修改当前画面："}
                </label>
                <textarea
                  rows={4}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="例如：把选中的木柱画得更有沧桑感和木纹细节，或者把左上角文字字号放大并改成金色..."
                  className="w-full rounded-xl border border-white/10 bg-[#0e1015] p-3 text-sm leading-relaxed text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {AI_QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    onClick={() => setAiPrompt(q)}
                    className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300 hover:border-amber-400/40 hover:text-amber-200 transition"
                  >
                    {q}
                  </button>
                ))}
              </div>

              <button
                onClick={handleGeminiEdit}
                disabled={aiLoading || !aiPrompt.trim()}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 py-2.5 text-sm font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50 transition"
              >
                {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {aiLoading ? "Gemini 正在修改并校验代码..." : "让 Gemini 修改画面"}
              </button>

              <div className="flex items-center justify-between pt-2 border-t border-white/10">
                <span className="text-[11px] text-slate-400">
                  自动快照：{sceneMeta?.historyCount || 0} 个可回退版本
                </span>
                <button
                  onClick={handleUndoScene}
                  disabled={aiLoading || !sceneMeta?.historyCount}
                  className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  一键撤销
                </button>
              </div>
            </div>

            {sceneMeta && (
              <div className="rounded-xl border border-white/10 bg-[#191d28] overflow-hidden">
                <button
                  onClick={() => setShowCode(!showCode)}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-xs text-slate-300 hover:bg-white/5"
                >
                  <span className="flex items-center gap-1.5">
                    <Code2 className="w-3.5 h-3.5 text-slate-400" />
                    查看当前分镜源码（{sceneMeta.relPath}）
                  </span>
                  <span className="text-[11px] text-slate-500">{showCode ? "收起" : "展开"}</span>
                </button>
                {showCode && (
                  <pre className="max-h-72 overflow-auto border-t border-white/10 bg-[#0e1015] p-3 text-[11px] leading-relaxed text-slate-300 font-mono">
                    {sceneMeta.code}
                  </pre>
                )}
              </div>
            )}
          </>
        )}

        {activeTab === "sfx" && (
          <SfxPanel
            projectId={projectId}
            fps={fps}
            currentFrame={currentFrame}
            scenes={scenes}
            layers={audioLayers}
            presets={sfxPresets}
            selectedSfxId={selectedSfxId}
            onSelectSfx={onSelectSfx}
            onChangeLayers={onChangeAudioLayers}
          />
        )}

        {activeTab === "list" && script && (
          <div className="space-y-2">
            <div className="text-xs text-slate-400 mb-2">点击任意一句跳转到视频对应画面并编辑：</div>
            {script.lines.map((l, idx) => {
              const active = idx === selectedLineIndex;
              return (
                <button
                  key={idx}
                  onClick={() => {
                    onSelectLine(idx);
                    onTabChange("subtitle");
                  }}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    active
                      ? "border-amber-400 bg-amber-400/10"
                      : "border-white/5 bg-[#191d28] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="font-mono text-slate-400">
                      #{idx + 1} · {formatSceneName(l.scene)}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        l.speaker === "cohost"
                          ? "bg-amber-500/20 text-amber-300"
                          : "bg-white/10 text-slate-300"
                      }`}
                    >
                      {l.speaker === "cohost" ? "副播" : "主讲"}
                    </span>
                  </div>
                  <div className="text-xs text-slate-100 leading-relaxed">{l.text}</div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
