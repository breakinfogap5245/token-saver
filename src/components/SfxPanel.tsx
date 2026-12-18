import React, { useRef, useState } from "react";
import {
  Wand2,
  Play,
  Plus,
  Trash2,
  Music,
  Upload,
  Volume2,
  Loader2,
  CheckCircle2,
  Sparkles,
} from "lucide-react";
import { api } from "../api";
import { formatTime, type AudioLayersConfig, type SfxEvent, type SfxPreset } from "../types";

interface Props {
  projectId: string;
  fps: number;
  currentFrame: number;
  scenes: Array<{ name: string; from: number; to: number }>;
  layers: AudioLayersConfig;
  presets: SfxPreset[];
  selectedSfxId: string | null;
  onSelectSfx: (id: string | null, frame?: number) => void;
  onChangeLayers: (next: AudioLayersConfig) => Promise<void>;
}

export const SfxPanel: React.FC<Props> = ({
  projectId,
  fps,
  currentFrame,
  scenes,
  layers,
  presets,
  selectedSfxId,
  onSelectSfx,
  onChangeLayers,
}) => {
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const sfxUploadRef = useRef<HTMLInputElement>(null);
  const bgmUploadRef = useRef<HTMLInputElement>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const selectedSfx = layers.sfx.find((s) => s.id === selectedSfxId) || null;

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2400);
  };

  const playSound = (file: string, volume = 0.8) => {
    try {
      if (previewAudioRef.current) previewAudioRef.current.pause();
      const src = file.startsWith("/") ? file : `/${file}`;
      const audio = new Audio(src);
      audio.volume = Math.min(1, Math.max(0.05, volume));
      previewAudioRef.current = audio;
      audio.play().catch(() => {});
    } catch {
      // ignore
    }
  };

  const handleAutoSfx = async () => {
    if (scenes.length === 0) return;
    setBusy(true);
    setError("");
    try {
      const res = await api.autoGenerateSfx(projectId, scenes, fps);
      await onChangeLayers(res.layers);
      if (res.layers.sfx[0]) onSelectSfx(res.layers.sfx[0].id);
      flash(`已自动在 ${res.layers.sfx.length} 个转场/关键点配上音效！`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddPresetAtCurrentFrame = async (preset: SfxPreset) => {
    setError("");
    const item: SfxEvent = {
      id: `sfx-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      presetId: preset.id,
      name: preset.name,
      file: preset.file,
      frame: Math.max(0, currentFrame),
      volume: 0.7,
      durationFrames: Math.max(10, Math.ceil(preset.durationSec * fps)),
    };
    const next: AudioLayersConfig = { ...layers, sfx: [...layers.sfx, item] };
    await onChangeLayers(next);
    onSelectSfx(item.id);
    playSound(preset.file, 0.7);
    flash(`已在 ${formatTime(currentFrame / fps)} 插入「${preset.name}」`);
  };

  const handleUpdateSfx = async (id: string, patch: Partial<SfxEvent>) => {
    const next: AudioLayersConfig = {
      ...layers,
      sfx: layers.sfx.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    };
    await onChangeLayers(next);
  };

  const handleDeleteSfx = async (id: string) => {
    const next: AudioLayersConfig = {
      ...layers,
      sfx: layers.sfx.filter((s) => s.id !== id),
    };
    await onChangeLayers(next);
    if (selectedSfxId === id) onSelectSfx(null);
    flash("已删除该音效");
  };

  const handleUploadCustomSfx = async (file: File) => {
    setBusy(true);
    setError("");
    try {
      const uploaded = await api.uploadAudio(projectId, file);
      const item: SfxEvent = {
        id: `sfx-custom-${Date.now()}`,
        presetId: "custom",
        name: uploaded.name,
        file: uploaded.file,
        frame: Math.max(0, currentFrame),
        volume: 0.75,
        durationFrames: fps * 3,
      };
      await onChangeLayers({ ...layers, sfx: [...layers.sfx, item] });
      onSelectSfx(item.id);
      flash(`已上传并插入音效「${uploaded.name}」`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadBgm = async (file: File) => {
    setBusy(true);
    setError("");
    try {
      const uploaded = await api.uploadAudio(projectId, file);
      await onChangeLayers({
        ...layers,
        bgm: {
          name: uploaded.name,
          file: uploaded.file,
          volume: 0.18,
          startOffsetSec: 0,
          loop: true,
        },
      });
      flash(`已添加背景音乐「${uploaded.name}」`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</div>
      )}
      {toast && (
        <div className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          {toast}
        </div>
      )}

      {/* Quick Auto-SFX Banner */}
      <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/[0.08] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            智能转场音效（0 Token）
          </div>
          <span className="text-[11px] text-slate-400">当前 {layers.sfx.length} 个音效</span>
        </div>
        <p className="text-[11px] text-slate-300 leading-relaxed">
          自动识别全片分镜转场（撕纸、白闪、甩镜、锚词重拍等），一键在每个切镜帧配上对应音效，导出 MP4 时自动混音。
        </p>
        <div className="flex gap-2">
          <button
            onClick={handleAutoSfx}
            disabled={busy || scenes.length === 0}
            className="flex-1 flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
            一键配齐转场音效
          </button>
          {layers.sfx.length > 0 && (
            <button
              onClick={() => onChangeLayers({ ...layers, sfx: [] })}
              className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-300 hover:bg-red-500/20 hover:text-red-300"
            >
              清空
            </button>
          )}
        </div>
      </div>

      {/* Selected SFX Editor */}
      {selectedSfx && (
        <div className="rounded-xl border border-amber-400/40 bg-[#191d28] p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-300 truncate">
              正在编辑：{selectedSfx.name}
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => playSound(selectedSfx.file, selectedSfx.volume)}
                className="rounded-lg bg-white/10 px-2 py-1 text-[11px] text-white hover:bg-white/20 flex items-center gap-1"
              >
                <Play className="w-3 h-3 fill-current" />
                试听
              </button>
              <button
                onClick={() => handleDeleteSfx(selectedSfx.id)}
                className="rounded-lg bg-red-500/15 p-1.5 text-red-300 hover:bg-red-500/25"
                title="删除此音效"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                触发时间 ({(selectedSfx.frame / fps).toFixed(2)}s)
              </label>
              <div className="flex items-center gap-1">
                <button
                  onClick={() =>
                    handleUpdateSfx(selectedSfx.id, { frame: Math.max(0, selectedSfx.frame - 3) })
                  }
                  className="rounded-lg border border-white/10 bg-[#0e1015] px-2 py-1 text-xs text-slate-200 hover:bg-white/10"
                >
                  -0.1s
                </button>
                <button
                  onClick={() => handleUpdateSfx(selectedSfx.id, { frame: currentFrame })}
                  className="flex-1 rounded-lg border border-amber-400/30 bg-amber-400/10 py-1 text-[11px] text-amber-300 hover:bg-amber-400/20"
                  title="移到当前播放头位置"
                >
                  放当前帧
                </button>
                <button
                  onClick={() => handleUpdateSfx(selectedSfx.id, { frame: selectedSfx.frame + 3 })}
                  className="rounded-lg border border-white/10 bg-[#0e1015] px-2 py-1 text-xs text-slate-200 hover:bg-white/10"
                >
                  +0.1s
                </button>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                音量 ({Math.round(selectedSfx.volume * 100)}%)
              </label>
              <input
                type="range"
                min={0.05}
                max={1.5}
                step={0.05}
                value={selectedSfx.volume}
                onChange={(e) => handleUpdateSfx(selectedSfx.id, { volume: parseFloat(e.target.value) })}
                className="w-full accent-amber-400 mt-1.5"
              />
            </div>
          </div>

          {selectedSfx.presetId !== "custom" && (
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">更换内置音效</label>
              <select
                value={selectedSfx.presetId}
                onChange={(e) => {
                  const p = presets.find((x) => x.id === e.target.value);
                  if (!p) return;
                  handleUpdateSfx(selectedSfx.id, {
                    presetId: p.id,
                    name: p.name,
                    file: p.file,
                    durationFrames: Math.max(10, Math.ceil(p.durationSec * fps)),
                  });
                  playSound(p.file, selectedSfx.volume);
                }}
                className="w-full rounded-lg border border-white/10 bg-[#0e1015] px-2.5 py-1.5 text-xs text-white"
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}（{p.desc}）
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Built-in SFX Library (insert at current playhead) */}
      <div className="rounded-xl border border-white/10 bg-[#191d28] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-white">
            内置音效库（插到 {formatTime(currentFrame / fps)}）
          </span>
          <button
            onClick={() => sfxUploadRef.current?.click()}
            className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/10"
          >
            <Upload className="w-3 h-3" />
            上传音效
          </button>
          <input
            ref={sfxUploadRef}
            type="file"
            accept=".mp3,.wav,.ogg,.m4a"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUploadCustomSfx(f);
              e.target.value = "";
            }}
          />
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {presets.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between rounded-lg border border-white/10 bg-[#0e1015] px-2.5 py-1.5 hover:border-white/25 transition"
            >
              <button
                onClick={() => playSound(p.file, 0.75)}
                title={`试听：${p.desc}`}
                className="flex items-center gap-1.5 text-left min-w-0 flex-1"
              >
                <Play className="w-3 h-3 text-emerald-400 shrink-0 fill-current" />
                <div className="min-w-0">
                  <div className="text-xs text-slate-100 truncate">{p.name}</div>
                  <div className="text-[10px] text-slate-500 truncate">{p.desc}</div>
                </div>
              </button>
              <button
                onClick={() => handleAddPresetAtCurrentFrame(p)}
                title="插入到当前播放时间"
                className="ml-1 rounded-md bg-amber-500/20 p-1 text-amber-300 hover:bg-amber-500 hover:text-slate-950 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Placed SFX List */}
      {layers.sfx.length > 0 && (
        <div className="rounded-xl border border-white/10 bg-[#191d28] p-3.5 space-y-2">
          <div className="text-xs font-semibold text-white">已添加的音效时间表（点击跳转）</div>
          <div className="max-h-40 overflow-y-auto space-y-1">
            {layers.sfx.map((s) => (
              <div
                key={s.id}
                onClick={() => onSelectSfx(s.id, s.frame)}
                className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs cursor-pointer transition ${
                  s.id === selectedSfxId
                    ? "bg-amber-500/20 border border-amber-400/50 text-amber-200"
                    : "bg-[#0e1015] border border-white/5 text-slate-300 hover:border-white/15"
                }`}
              >
                <span className="truncate">
                  <span className="font-mono text-[11px] text-slate-400 mr-2">
                    {formatTime(s.frame / fps)}
                  </span>
                  {s.name}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteSfx(s.id);
                  }}
                  className="text-slate-500 hover:text-red-300 p-0.5"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Background Music (BGM) Card */}
      <div className="rounded-xl border border-white/10 bg-[#191d28] p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Music className="w-3.5 h-3.5 text-sky-400" />
            背景音乐（BGM）
          </div>
          <button
            onClick={() => bgmUploadRef.current?.click()}
            className="flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-400/10 px-2.5 py-1 text-[11px] text-sky-300 hover:bg-sky-400/20"
          >
            <Upload className="w-3 h-3" />
            {layers.bgm ? "更换音乐" : "上传本地 MP3/WAV"}
          </button>
          <input
            ref={bgmUploadRef}
            type="file"
            accept=".mp3,.wav,.ogg,.m4a"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUploadBgm(f);
              e.target.value = "";
            }}
          />
        </div>

        {layers.bgm ? (
          <div className="space-y-2.5 rounded-lg bg-[#0e1015] p-3 border border-white/10">
            <div className="flex items-center justify-between">
              <span className="text-xs text-sky-200 font-medium truncate pr-2">{layers.bgm.name}</span>
              <button
                onClick={() => onChangeLayers({ ...layers, bgm: null })}
                className="text-red-300 hover:text-red-200 text-[11px] shrink-0"
              >
                移除
              </button>
            </div>

            <div>
              <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                <span className="flex items-center gap-1">
                  <Volume2 className="w-3 h-3" /> BGM 音量（建议 15%~25% 不压人声）
                </span>
                <span className="font-mono text-sky-300">{Math.round(layers.bgm.volume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.02}
                max={0.8}
                step={0.02}
                value={layers.bgm.volume}
                onChange={(e) =>
                  onChangeLayers({
                    ...layers,
                    bgm: { ...layers.bgm!, volume: parseFloat(e.target.value) },
                  })
                }
                className="w-full accent-sky-400"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 items-center">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">从音乐第几秒起播（卡点）</label>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={layers.bgm.startOffsetSec}
                  onChange={(e) =>
                    onChangeLayers({
                      ...layers,
                      bgm: { ...layers.bgm!, startOffsetSec: Math.max(0, Number(e.target.value) || 0) },
                    })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#161922] px-2.5 py-1 text-xs text-white font-mono"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-300 mt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={layers.bgm.loop}
                  onChange={(e) =>
                    onChangeLayers({
                      ...layers,
                      bgm: { ...layers.bgm!, loop: e.target.checked },
                    })
                  }
                  className="accent-sky-400"
                />
                自动循环播放
              </label>
            </div>
          </div>
        ) : (
          <div className="text-[11px] text-slate-400">
            未添加背景音乐。上传本地 MP3/WAV 后可调音量、设起播秒数对齐高潮，导出 MP4 时自动混音。
          </div>
        )}
      </div>
    </div>
  );
};
