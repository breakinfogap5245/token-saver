import React, { useRef } from "react";
import { Layers, MessageSquareText, Music } from "lucide-react";
import { formatSceneName, formatTime, type AudioLayersConfig } from "../types";

export interface TimelineScene {
  name: string;
  from: number;
  to: number;
}

export interface TimelineLine {
  index: number;
  scene: string;
  speaker: "host" | "cohost";
  text: string;
  from: number;
  frames: number;
}

interface Props {
  totalFrames: number;
  fps: number;
  currentFrame: number;
  scenes: TimelineScene[];
  lines: TimelineLine[];
  audioLayers?: AudioLayersConfig;
  selectedScene: string;
  selectedLineIndex: number;
  selectedSfxId?: string | null;
  onSeek: (frame: number) => void;
  onSelectScene: (sceneName: string, startFrame: number) => void;
  onSelectLine: (index: number, startFrame: number) => void;
  onSelectSfx?: (id: string, frame: number) => void;
}

const SCENE_COLORS = [
  "bg-amber-500/25 border-amber-400/40 text-amber-100",
  "bg-sky-500/25 border-sky-400/40 text-sky-100",
  "bg-emerald-500/25 border-emerald-400/40 text-emerald-100",
  "bg-violet-500/25 border-violet-400/40 text-violet-100",
  "bg-rose-500/25 border-rose-400/40 text-rose-100",
  "bg-teal-500/25 border-teal-400/40 text-teal-100",
];

export const Timeline: React.FC<Props> = ({
  totalFrames,
  fps,
  currentFrame,
  scenes,
  lines,
  audioLayers,
  selectedScene,
  selectedLineIndex,
  selectedSfxId,
  onSeek,
  onSelectScene,
  onSelectLine,
  onSelectSfx,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const safeTotal = Math.max(1, totalFrames);
  // Dynamic width: ~14px per second, min 100%
  const totalSec = safeTotal / fps;
  const trackWidthPx = Math.max(960, Math.round(totalSec * 16));
  const playheadPct = Math.min(100, Math.max(0, (currentFrame / safeTotal) * 100));

  const handleRulerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(Math.round(ratio * safeTotal));
  };

  // Time markers every 15s
  const markers: number[] = [];
  for (let s = 0; s <= totalSec; s += 15) markers.push(s);

  return (
    <div className="h-[222px] shrink-0 border-t border-white/10 bg-[#12151d] flex flex-col select-none">
      {/* Timeline header */}
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-1.5 text-xs text-slate-400">
        <div className="flex items-center gap-3">
          <span className="font-mono text-amber-300 font-semibold">
            {formatTime(currentFrame / fps)} / {formatTime(totalSec)}
          </span>
          <span className="text-slate-500">|</span>
          <span>点击时间轴任意分镜、字幕或音效即可跳转并编辑</span>
        </div>
        <div className="text-[11px] text-slate-500">
          {scenes.length} 分镜 · {lines.length} 台词 · {audioLayers?.sfx.length || 0} 音效
          {audioLayers?.bgm ? " · 含BGM" : ""}
        </div>
      </div>

      {/* Tracks container */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left track labels */}
        <div className="w-[104px] shrink-0 border-r border-white/10 bg-[#141821] flex flex-col text-[11px] text-slate-400">
          <div className="h-6 border-b border-white/5 px-3 flex items-center text-slate-500">时间刻度</div>
          <div className="h-11 border-b border-white/5 px-3 flex items-center gap-1.5 text-slate-200 font-medium">
            <Layers className="w-3.5 h-3.5 text-amber-400" />
            画面分镜
          </div>
          <div className="h-12 border-b border-white/5 px-3 flex items-center gap-1.5 text-slate-200 font-medium">
            <MessageSquareText className="w-3.5 h-3.5 text-sky-400" />
            字幕语音
          </div>
          <div className="flex-1 px-3 flex items-center gap-1.5 text-slate-200 font-medium">
            <Music className="w-3.5 h-3.5 text-emerald-400" />
            音效配乐
          </div>
        </div>

        {/* Scrollable timeline area */}
        <div ref={scrollRef} className="flex-1 overflow-x-auto overflow-y-hidden relative">
          <div style={{ width: `${trackWidthPx}px` }} className="relative h-full flex flex-col">
            {/* Playhead line */}
            <div
              style={{ left: `${playheadPct}%` }}
              className="pointer-events-none absolute top-0 bottom-0 z-20 w-[2px] bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]"
            >
              <div className="absolute -top-0.5 -left-[5px] h-2.5 w-3 rounded-b-sm bg-amber-400" />
            </div>

            {/* Ruler */}
            <div
              onClick={handleRulerClick}
              className="relative h-6 border-b border-white/5 cursor-pointer hover:bg-white/5"
            >
              {markers.map((sec) => (
                <div
                  key={sec}
                  style={{ left: `${(sec / Math.max(1, totalSec)) * 100}%` }}
                  className="absolute top-0 bottom-0 flex items-center pl-1 border-l border-white/10 text-[10px] font-mono text-slate-500"
                >
                  {formatTime(sec)}
                </div>
              ))}
            </div>

            {/* Track 1: Scenes */}
            <div className="relative h-11 border-b border-white/5 py-1">
              {scenes.map((s, idx) => {
                const leftPct = (s.from / safeTotal) * 100;
                const widthPct = Math.max(0.8, ((s.to - s.from) / safeTotal) * 100);
                const isSelected = selectedScene === s.name;
                const colorClass = SCENE_COLORS[idx % SCENE_COLORS.length];
                return (
                  <button
                    key={`${s.name}-${idx}`}
                    onClick={() => onSelectScene(s.name, s.from)}
                    style={{ left: `${leftPct}%`, width: `calc(${widthPct}% - 3px)` }}
                    title={`${formatSceneName(s.name)} (${s.name})`}
                    className={`absolute top-1 bottom-1 rounded-lg border px-2 text-left text-xs font-medium truncate transition ${colorClass} ${
                      isSelected ? "ring-2 ring-amber-400 brightness-125 z-10" : "opacity-85 hover:opacity-100"
                    }`}
                  >
                    {formatSceneName(s.name)}
                  </button>
                );
              })}
            </div>

            {/* Track 2: Subtitles & Voice lines */}
            <div className="relative h-12 border-b border-white/5 py-1.5">
              {lines.map((l) => {
                const leftPct = (l.from / safeTotal) * 100;
                const widthPct = Math.max(0.6, (l.frames / safeTotal) * 100);
                const isSelected = selectedLineIndex === l.index;
                const isCohost = l.speaker === "cohost";
                return (
                  <button
                    key={l.index}
                    onClick={() => onSelectLine(l.index, l.from)}
                    style={{ left: `${leftPct}%`, width: `calc(${widthPct}% - 2px)` }}
                    title={`#${l.index + 1} [${isCohost ? "副播" : "主讲"}] ${l.text}`}
                    className={`absolute top-1.5 bottom-1.5 rounded-md border px-1.5 text-left text-[11px] truncate transition ${
                      isCohost
                        ? "bg-amber-500/20 border-amber-400/40 text-amber-200"
                        : "bg-slate-700/50 border-white/15 text-slate-200"
                    } ${isSelected ? "ring-2 ring-white bg-amber-500/35 text-white z-10" : "hover:brightness-125"}`}
                  >
                    <span className="opacity-60 mr-1">{l.index + 1}.</span>
                    {l.text}
                  </button>
                );
              })}
            </div>

            {/* Track 3: SFX & BGM */}
            <div className="relative flex-1 py-1.5">
              {audioLayers?.bgm && (
                <div
                  title={`背景音乐：${audioLayers.bgm.name} (${Math.round(audioLayers.bgm.volume * 100)}%)`}
                  className="pointer-events-none absolute inset-x-0 bottom-1 h-3 rounded bg-sky-500/20 border border-sky-400/30 px-2 text-[9px] leading-3 text-sky-200 truncate"
                >
                  ♫ BGM: {audioLayers.bgm.name}
                </div>
              )}
              {(audioLayers?.sfx || []).map((s) => {
                const leftPct = (s.frame / safeTotal) * 100;
                const widthPct = Math.max(1.4, (s.durationFrames / safeTotal) * 100);
                const active = s.id === selectedSfxId;
                return (
                  <button
                    key={s.id}
                    onClick={() => onSelectSfx?.(s.id, s.frame)}
                    style={{ left: `${leftPct}%`, width: `calc(${widthPct}% - 2px)`, minWidth: "46px" }}
                    title={`音效：${s.name} @ ${formatTime(s.frame / fps)}`}
                    className={`absolute top-1 h-6 rounded-md border px-1.5 text-left text-[10px] font-medium truncate transition ${
                      active
                        ? "bg-emerald-400 text-slate-950 border-white ring-1 ring-white z-10"
                        : "bg-emerald-500/25 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/40"
                    }`}
                  >
                    ♪ {s.name}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
