import React, { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Player, type PlayerRef } from "@remotion/player";
import { Audio as RemotionAudio, Sequence as RemotionSequence, staticFile, useCurrentFrame } from "remotion";
import {
  AlertTriangle,
  RotateCcw,
  Volume2,
  VolumeX,
  Loader2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  MousePointerClick,
  Layers,
  Crosshair,
} from "lucide-react";
import {
  computeElementFingerprint,
  findOverrideForElement,
  formatSceneName,
  formatTime,
  getElementKey,
  type AudioLayersConfig,
  type ElementOverride,
  type Manifest,
  type SelectedElement,
  type TtsJob,
} from "../types";

function normOvText(s: string): string {
  return s.replace(/[▍▎▌█|]+$/g, "").replace(/\s+/g, " ").trim();
}

function collectTextMatches(root: Element, matchText: string, rootRect: DOMRect): Element[] {
  const targetTxt = normOvText(matchText);
  if (!targetTxt) return [];
  const results: Element[] = [];
  const candidates = root.querySelectorAll("g, div, span, text, p, h1, h2, h3");
  for (const el of Array.from(candidates)) {
    if (results.some((r) => r.contains(el))) continue;
    if (normOvText(el.textContent || "") !== targetTxt) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const wRatio = rootRect.width > 0 ? r.width / rootRect.width : 0;
    const hRatio = rootRect.height > 0 ? r.height / rootRect.height : 0;
    if (wRatio > 0.78 || hRatio > 0.62) continue;
    results.push(el);
  }
  return results;
}

function computeTextMatchIndex(el: Element, matchText: string, stageEl: HTMLElement): number {
  const sceneRoot = el.closest("[data-studio-scene-root]") || stageEl;
  const matches = collectTextMatches(sceneRoot, matchText, stageEl.getBoundingClientRect());
  const idx = matches.findIndex((m) => m === el || m.contains(el) || el.contains(m));
  return idx >= 0 ? idx : 0;
}

function findDomTargetInScene(
  root: Element,
  ov: Pick<ElementOverride, "selector" | "matchText" | "matchIndex" | "fingerprint">,
  rootRect: DOMRect,
  skipTagged = true
): Element | null {
  const isBlocked = (el: Element) => skipTagged && Boolean(el.closest("[data-vs-ov]"));

  // 1. Text-bearing elements: match strictly among elements whose textContent equals matchText,
  //    then disambiguate duplicate texts (e.g. two "洗清" stamps) via selector & occurrence index!
  if (ov.matchText) {
    const matches = collectTextMatches(root, ov.matchText, rootRect);
    if (matches.length === 0) return null;
    if (ov.selector) {
      try {
        const direct = root.querySelector(ov.selector);
        if (direct) {
          const matchedBySel = matches.find(
            (m) => !isBlocked(m) && (m === direct || m.contains(direct) || direct.contains(m))
          );
          if (matchedBySel) return matchedBySel;
        }
      } catch {
        // ignore invalid selector
      }
    }
    const wantIdx = ov.matchIndex ?? 0;
    const byIdx = matches[wantIdx];
    if (byIdx && !isBlocked(byIdx)) return byIdx;
    return null;
  }

  // 2. Non-text graphic elements WITH structural fingerprint: verify fingerprint before touching DOM
  if (ov.fingerprint) {
    if (ov.selector) {
      try {
        const direct = root.querySelector(ov.selector);
        if (direct && !isBlocked(direct) && computeElementFingerprint(direct) === ov.fingerprint) {
          return direct;
        }
      } catch {
        // ignore invalid selector
      }
      // Handle ±3 sibling index shifts within the same parent (e.g. conditional KeyPop appearing/disappearing)
      const lastSep = ov.selector.lastIndexOf(" > ");
      if (lastSep > 0) {
        const parentSel = ov.selector.slice(0, lastSep);
        const childSel = ov.selector.slice(lastSep + 3);
        const m = childSel.match(/^([a-z0-9-]+):nth-of-type\((\d+)\)$/i);
        if (m) {
          const wantTag = m[1].toLowerCase();
          const origIdx = Number(m[2]);
          try {
            const parent = root.querySelector(parentSel);
            if (parent) {
              const sameTagKids = Array.from(parent.children).filter(
                (c) => c.tagName.toLowerCase() === wantTag
              );
              for (const offset of [0, -1, 1, -2, 2, -3, 3]) {
                const candidate = sameTagKids[origIdx - 1 + offset];
                if (
                  candidate &&
                  !isBlocked(candidate) &&
                  computeElementFingerprint(candidate) === ov.fingerprint
                ) {
                  return candidate;
                }
              }
            }
          } catch {
            // ignore
          }
        }
      }
    }
    return null;
  }

  // 3. Legacy fallback (older records created before fingerprinting)
  if (ov.selector) {
    try {
      const node = root.querySelector(ov.selector);
      if (node && !isBlocked(node)) return node;
    } catch {
      // ignore
    }
  }
  return null;
}

const AudioLayeredEpisode: React.FC<{
  EpisodeComp: React.ComponentType<any>;
  audioLayers?: AudioLayersConfig;
  elementOverrides?: ElementOverride[];
  scenes?: Array<{ name: string; from: number; to: number }>;
  fps: number;
  lang: string;
  episode: string;
  manifest: Manifest;
}> = ({ EpisodeComp, audioLayers, elementOverrides = [], scenes = [], fps, lang, episode, manifest }) => {
  const f = useCurrentFrame();
  const rootRef = useRef<HTMLDivElement>(null);
  const activeScene = scenes.find((s) => f >= s.from && f < s.to)?.name || "";
  const activeOvs = elementOverrides.filter((o) => o.scene === activeScene);

  const evalOverrideAtFrame = (o: ElementOverride) => {
    const beforeStart = typeof o.showFromFrame === "number" && f < o.showFromFrame;
    const afterEnd = typeof o.showToFrame === "number" && f > o.showToFrame;
    const effectiveHidden = Boolean(o.hidden) || beforeStart || afterEnd;
    let effectiveOpacity = o.opacity ?? 1;
    if (!effectiveHidden && typeof o.showFromFrame === "number" && f >= o.showFromFrame && f < o.showFromFrame + 6) {
      effectiveOpacity = effectiveOpacity * ((f - o.showFromFrame + 1) / 6);
    }
    return { effectiveHidden, effectiveOpacity };
  };

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.querySelectorAll("[data-vs-ov]").forEach((el) => {
      const h = el as HTMLElement;
      h.removeAttribute("data-vs-ov");
      h.style.removeProperty("display");
      h.style.removeProperty("translate");
      h.style.removeProperty("scale");
      h.style.removeProperty("opacity");
      h.style.removeProperty("transform-box");
      h.style.removeProperty("transform-origin");
    });
    if (activeOvs.length === 0) return;
    const rootRect = root.getBoundingClientRect();
    for (const ov of activeOvs) {
      const target = findDomTargetInScene(root, ov, rootRect, true);
      if (!target) continue;
      const hEl = target as HTMLElement;
      hEl.setAttribute("data-vs-ov", ov.id);
      const { effectiveHidden, effectiveOpacity } = evalOverrideAtFrame(ov);
      if (effectiveHidden) {
        hEl.style.setProperty("display", "none", "important");
        hEl.style.setProperty("opacity", "0", "important");
      } else {
        const dxVal = ov.dx || 0;
        const dyVal = ov.dy || 0;
        const scaleVal = ov.scale ?? 1;
        if (dxVal !== 0 || dyVal !== 0) {
          hEl.style.setProperty("translate", `${dxVal}px ${dyVal}px`, "important");
        }
        if (Math.abs(scaleVal - 1) > 0.001) {
          hEl.style.setProperty("scale", String(scaleVal), "important");
          // Only set transform-box/origin when the element doesn't have an SVG transform attribute
          // containing scale/rotate (otherwise overriding origin from 0,0 shifts the SVG's own animation!)
          const svgTransform = target.getAttribute("transform") || "";
          if (!/\b(scale|rotate|matrix)\s*\(/i.test(svgTransform)) {
            hEl.style.setProperty("transform-box", "fill-box", "important");
            hEl.style.setProperty("transform-origin", "center", "important");
          }
        }
        if (effectiveOpacity < 0.999) {
          hEl.style.setProperty("opacity", String(effectiveOpacity), "important");
        }
      }
    }
  });

  return (
    <div
      ref={rootRef}
      data-studio-scene-root={activeScene}
      style={{ width: "100%", height: "100%", position: "relative" }}
    >
      <EpisodeComp lang={lang} episode={episode} manifest={manifest} />
      {audioLayers?.bgm?.file && (
        <RemotionAudio
          src={staticFile(audioLayers.bgm.file)}
          volume={audioLayers.bgm.volume ?? 0.18}
          startFrom={Math.round((audioLayers.bgm.startOffsetSec || 0) * fps)}
          loop={Boolean(audioLayers.bgm.loop)}
        />
      )}
      {(audioLayers?.sfx || []).map((s) => (
        <RemotionSequence
          key={s.id}
          from={Math.max(0, Math.round(s.frame))}
          durationInFrames={Math.max(10, Math.round(s.durationFrames || 30))}
          name={`sfx ${s.name}`}
        >
          <RemotionAudio src={staticFile(s.file)} volume={s.volume ?? 0.7} />
        </RemotionSequence>
      ))}
    </div>
  );
};

interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey: string;
  onUndoScene?: () => void;
}

class StageErrorBoundary extends Component<ErrorBoundaryProps, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center rounded-xl border border-red-500/30 bg-[#171319] p-6 text-center gap-3">
          <AlertTriangle className="w-10 h-10 text-red-400" />
          <div className="text-base font-semibold text-white">当前画面代码渲染出错</div>
          <div className="max-w-md text-xs text-red-300 font-mono bg-black/40 rounded-lg p-3 break-all">
            {this.state.error.message}
          </div>
          {this.props.onUndoScene && (
            <button
              onClick={this.props.onUndoScene}
              className="mt-1 flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-amber-400"
            >
              <RotateCcw className="w-4 h-4" />
              一键撤销上次画面修改
            </button>
          )}
        </div>
      );
    }
    return this.props.children;
  }
}

function toRectPct(elRect: DOMRect, stageRect: DOMRect) {
  const clamp = (n: number) => Math.max(0, Math.min(100, Number(n.toFixed(2))));
  const x = clamp(((elRect.left - stageRect.left) / stageRect.width) * 100);
  const y = clamp(((elRect.top - stageRect.top) / stageRect.height) * 100);
  const w = clamp((elRect.width / stageRect.width) * 100);
  const h = clamp((elRect.height / stageRect.height) * 100);
  return { x, y, w, h };
}

function cleanRenderedText(raw: string): string {
  return raw.replace(/[▍▎▌█|]+$/g, "").replace(/\s+/g, " ").trim();
}

function buildSelectorFromSceneRoot(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && !cur.hasAttribute("data-studio-scene-root")) {
    const parent: Element | null = cur.parentElement;
    if (!parent) break;
    const tag = cur.tagName.toLowerCase();
    let index = 1;
    let sib = cur.previousElementSibling;
    while (sib) {
      if (sib.tagName.toLowerCase() === tag) index++;
      sib = sib.previousElementSibling;
    }
    parts.unshift(`${tag}:nth-of-type(${index})`);
    cur = parent;
  }
  return parts.join(" > ");
}

const SVG_SHAPE_TAGS = new Set(["path", "rect", "circle", "ellipse", "polygon", "polyline", "line", "g", "image"]);

function inspectPointOnStage(
  clientX: number,
  clientY: number,
  stageEl: HTMLElement,
  activeCueText: string,
  fineMode = false
): SelectedElement | null {
  const stageRect = stageEl.getBoundingClientRect();
  if (stageRect.width < 10 || stageRect.height < 10) return null;

  const hits = document
    .elementsFromPoint(clientX, clientY)
    .filter((el): el is HTMLElement | SVGElement => {
      if (!stageEl.contains(el) || el === stageEl) return false;
      if ((el as HTMLElement).closest?.("[data-studio-overlay]")) return false;
      return true;
    });

  const normCue = cleanRenderedText(activeCueText);

  // 1. Check bottom subtitle pill first (HTML elements ONLY — never hijack SVG graphics/KeyPops!).
  //    When fineMode (细选零件 / Alt) is active, click right through the subtitle pill to reach graphics behind it.
  if (!fineMode) {
    for (const el of hits) {
      if (el instanceof SVGElement || el.closest("svg")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 8) continue;
      const relBottom = (stageRect.bottom - r.bottom) / stageRect.height;
      const relHeight = r.height / stageRect.height;
      const text = cleanRenderedText(el.textContent || "");
      if (
        relBottom >= 0.01 &&
        relBottom <= 0.16 &&
        relHeight <= 0.14 &&
        r.width < stageRect.width * 0.94 &&
        text.length > 0 &&
        normCue &&
        text === normCue
      ) {
        // Walk up to the dark rounded subtitle pill container if inside span
        let pill: Element = el;
        let p = el.parentElement;
        while (p && p !== stageEl) {
          const pr = p.getBoundingClientRect();
          if (pr.height / stageRect.height <= 0.15 && pr.width / stageRect.width <= 0.92 && pr.width >= r.width) {
            pill = p;
            const bg = getComputedStyle(p).backgroundColor;
            if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") break;
          } else {
            break;
          }
          p = p.parentElement;
        }
        const finalRect = pill.getBoundingClientRect();
        return {
          kind: "subtitle",
          label: `字幕：${normCue.slice(0, 18)}${normCue.length > 18 ? "…" : ""}`,
          tagName: pill.tagName.toLowerCase(),
          text: normCue,
          rectPct: toRectPct(finalRect, stageRect),
        };
      }
    }
  }

  // 2. Check on-screen text elements (e.g. top-left "1900 年 3 月 · 罗布泊北", titles, map city labels)
  for (const el of hits) {
    const tag = el.tagName.toLowerCase();
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) continue;
    const wRatio = r.width / stageRect.width;
    const hRatio = r.height / stageRect.height;
    if (wRatio > 0.88 && hRatio > 0.55) continue;

    // SVG <text> or <tspan>
    if (tag === "text" || tag === "tspan") {
      const target = tag === "tspan" && el.parentElement ? el.parentElement : el;
      const txt = cleanRenderedText(target.textContent || "");
      if (txt) {
        const tr = target.getBoundingClientRect();
        const shortMatch = txt.length <= 28 ? txt : undefined;
        return {
          kind: "text",
          label: `画面文字：${txt.slice(0, 18)}${txt.length > 18 ? "…" : ""}`,
          tagName: "text",
          text: txt,
          selector: buildSelectorFromSceneRoot(target),
          matchText: shortMatch,
          matchIndex: shortMatch ? computeTextMatchIndex(target, shortMatch, stageEl) : undefined,
          fingerprint: computeElementFingerprint(target),
          rectPct: toRectPct(tr, stageRect),
          htmlSnippet: target.outerHTML.slice(0, 600),
        };
      }
    }

    // HTML text node (div/span/p/h1-h6)
    if (tag === "div" || tag === "span" || tag === "p" || /^h[1-6]$/.test(tag)) {
      const hasDirectText = Array.from(el.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent || "").trim().length > 0
      );
      if (!hasDirectText) continue;
      // If cursor is on blinking caret span "▍", grab its parent div
      let target: Element = el;
      let txt = cleanRenderedText(el.textContent || "");
      if (!txt && el.parentElement && el.parentElement !== stageEl) {
        target = el.parentElement;
        txt = cleanRenderedText(target.textContent || "");
      }
      if (!txt || txt.length > 160) continue;
      const tr = target.getBoundingClientRect();
      if (tr.width / stageRect.width > 0.9 && tr.height / stageRect.height > 0.6) continue;
      // In fineMode, ignore the bottom subtitle pill so clicks pass through to graphics behind it
      const relBottom = (stageRect.bottom - tr.bottom) / stageRect.height;
      if (fineMode && normCue && txt === normCue && relBottom >= 0.01 && relBottom <= 0.16) continue;
      const shortMatch = txt.length <= 28 ? txt : undefined;
      return {
        kind: "text",
        label: `画面文字：${txt.slice(0, 18)}${txt.length > 18 ? "…" : ""}`,
        tagName: target.tagName.toLowerCase(),
        text: txt,
        selector: buildSelectorFromSceneRoot(target),
        matchText: shortMatch,
        matchIndex: shortMatch ? computeTextMatchIndex(target, shortMatch, stageEl) : undefined,
        fingerprint: computeElementFingerprint(target),
        rectPct: toRectPct(tr, stageRect),
        htmlSnippet: target.outerHTML.slice(0, 600),
      };
    }
  }

  // 3. Check specific SVG graphic elements (build full innermost -> outermost layerChain!)
  let fallbackGraphic: SelectedElement | null = null;
  for (const el of hits) {
    const tag = el.tagName.toLowerCase();
    if (!SVG_SHAPE_TAGS.has(tag)) continue;

    // Ignore invisible / tiny sand grain specks (e.g. Sand particles < 6px)
    const r = el.getBoundingClientRect();
    if (r.width < 6 && r.height < 6) continue;

    // Ignore full-canvas background or overlay rects/filters
    const wRatio = r.width / stageRect.width;
    const hRatio = r.height / stageRect.height;
    if (wRatio > 0.92 && hRatio > 0.85) continue;

    // Collect nested DOM chain from innermost leaf shape up to bounded parent <g>
    const nodes: Element[] = [el];
    let parent = el.parentElement;
    while (parent && parent.tagName.toLowerCase() === "g") {
      const pr = parent.getBoundingClientRect();
      const pw = pr.width / stageRect.width;
      const ph = pr.height / stageRect.height;
      // Stop climbing if this <g> spans most of the canvas width (background/floor/side-by-side characters)
      const isTooWide = pw > 0.74;
      const isFullCanvas = pw > 0.7 && ph > 0.78;
      if (!isTooWide && !isFullCanvas && pr.width > 0 && pr.height > 0) {
        const prevNode = nodes[nodes.length - 1];
        const prevR = prevNode.getBoundingClientRect();
        const sameRect =
          Math.abs(pr.left - prevR.left) <= 2 &&
          Math.abs(pr.top - prevR.top) <= 2 &&
          Math.abs(pr.width - prevR.width) <= 2 &&
          Math.abs(pr.height - prevR.height) <= 2;
        if (sameRect && parent.children.length === 1) {
          // Deduplicate redundant 1-child wrapper <g> (keep the outer wrapper that usually holds transform)
          if (prevNode.tagName.toLowerCase() === "g") {
            nodes[nodes.length - 1] = parent;
          } else {
            nodes.push(parent);
          }
        } else {
          nodes.push(parent);
        }
        parent = parent.parentElement;
      } else {
        break;
      }
    }

    const layerChain: Omit<SelectedElement, "layerChain">[] = nodes.map((node, idx) => {
      const nTag = node.tagName.toLowerCase();
      const nr = node.getBoundingClientRect();
      const innerTxt = cleanRenderedText(node.textContent || "");
      const shortMatch = innerTxt.length > 0 && innerTxt.length <= 20 ? innerTxt : undefined;
      const rolePrefix =
        nodes.length === 1
          ? "图形元素"
          : idx === 0
            ? "零件"
            : idx === nodes.length - 1
              ? "整组"
              : "局部组合";
      return {
        kind: "graphic",
        label: shortMatch ? `${rolePrefix} <${nTag}>「${shortMatch}」` : `${rolePrefix} <${nTag}>`,
        tagName: nTag,
        selector: buildSelectorFromSceneRoot(node),
        matchText: shortMatch,
        matchIndex: shortMatch ? computeTextMatchIndex(node, shortMatch, stageEl) : undefined,
        fingerprint: computeElementFingerprint(node),
        rectPct: toRectPct(nr, stageRect),
        htmlSnippet: node.outerHTML.slice(0, 650),
      };
    });

    // Pick outermost group by default (easy whole-character drag), or local part in fineMode (hat / red X / ear)
    let pickIdx = layerChain.length - 1;
    if (fineMode) {
      if (layerChain.length >= 3) {
        pickIdx = 1; // e.g. whole hat <g> or whole red X <g> inside outer container
      } else {
        pickIdx = 0; // direct leaf part inside character/group
      }
    }
    const chosen = layerChain[pickIdx];
    const br = nodes[pickIdx].getBoundingClientRect();
    const bw = br.width / stageRect.width;
    const bh = br.height / stageRect.height;

    const candidate: SelectedElement = {
      ...chosen,
      layerChain: layerChain.length > 1 ? layerChain : undefined,
    };

    // Prefer localized foreground objects (pillars, shovel, characters, cards) over wide backgrounds
    if (bw <= 0.82 && bh <= 0.94) {
      return candidate;
    }
    if (!fallbackGraphic) {
      fallbackGraphic = candidate;
    }
  }

  return fallbackGraphic;
}

function buildSelectedFromDomNode(node: Element, stageEl: HTMLElement, stageRect: DOMRect): SelectedElement {
  const tag = node.tagName.toLowerCase();
  const r = node.getBoundingClientRect();
  const innerTxt = cleanRenderedText(node.textContent || "");
  const shortMatch = innerTxt.length > 0 && innerTxt.length <= 20 ? innerTxt : undefined;
  return {
    kind: tag === "text" ? "text" : "graphic",
    label: shortMatch ? `组合 <${tag}>「${shortMatch}」` : `图形组合 <${tag}>`,
    tagName: tag,
    selector: buildSelectorFromSceneRoot(node),
    matchText: shortMatch,
    matchIndex: shortMatch ? computeTextMatchIndex(node, shortMatch, stageEl) : undefined,
    fingerprint: computeElementFingerprint(node),
    rectPct: toRectPct(r, stageRect),
    htmlSnippet: node.outerHTML.slice(0, 650),
  };
}

export interface StageActionsHandle {
  expandParent: (el: SelectedElement) => SelectedElement | null;
}

interface Props {
  playerRef: React.RefObject<PlayerRef | null>;
  stageActionsRef?: React.MutableRefObject<StageActionsHandle | null>;
  EpisodeComp: React.ComponentType<any> | null;
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  currentFrame: number;
  lang: string;
  episode: string;
  manifest: Manifest | null;
  audioLayers: AudioLayersConfig;
  elementOverrides: ElementOverride[];
  scenes: Array<{ name: string; from: number; to: number }>;
  audioVersion: number;
  currentSceneName: string;
  currentLineIndex: number;
  currentCueIndex: number;
  activeCueText: string;
  selectedElements: SelectedElement[];
  multiSelectMode: boolean;
  onToggleMultiSelectMode: () => void;
  fineSelectMode: boolean;
  onToggleFineSelectMode: () => void;
  playbackSpeed: number;
  onChangePlaybackSpeed: (speed: number) => void;
  generatingTts: boolean;
  ttsJob: TtsJob | null;
  onGenerateAllTts: () => void;
  onSkipTtsPreview?: () => void;
  onCancelTts: () => void;
  onSelectElement: (el: SelectedElement | null, additive?: boolean) => void;
  onDragElementsDelta: (
    baseSnapshots: Array<{ el: SelectedElement; baseDx: number; baseDy: number }>,
    deltaX: number,
    deltaY: number
  ) => void;
  onFrameChange: (frame: number) => void;
  onSeek: (frame: number) => void;
  onPrevLine: () => void;
  onNextLine: () => void;
  onUndoScene: () => void;
}

export const VideoStage: React.FC<Props> = ({
  playerRef,
  stageActionsRef,
  EpisodeComp,
  width,
  height,
  fps,
  durationInFrames,
  currentFrame,
  lang,
  episode,
  manifest,
  audioLayers,
  elementOverrides,
  scenes,
  audioVersion,
  currentSceneName,
  currentLineIndex,
  currentCueIndex,
  activeCueText,
  selectedElements,
  multiSelectMode,
  onToggleMultiSelectMode,
  fineSelectMode,
  onToggleFineSelectMode,
  playbackSpeed,
  onChangePlaybackSpeed,
  generatingTts,
  ttsJob,
  onGenerateAllTts,
  onSkipTtsPreview,
  onCancelTts,
  onSelectElement,
  onDragElementsDelta,
  onFrameChange,
  onSeek,
  onPrevLine,
  onNextLine,
  onUndoScene,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<SelectedElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [liveRects, setLiveRects] = useState<Record<string, { x: number; y: number; w: number; h: number }>>({});
  const justDraggedRef = useRef(false);
  const dragStateRef = useRef<{
    startClientX: number;
    startClientY: number;
    moved: boolean;
    baseSnapshots: Array<{ el: SelectedElement; baseDx: number; baseDy: number }>;
  } | null>(null);

  // Expose DOM-based parent group expansion to RightPanel / EditorPage
  useEffect(() => {
    if (!stageActionsRef) return;
    stageActionsRef.current = {
      expandParent: (el: SelectedElement) => {
        const stageEl = stageRef.current;
        if (!stageEl || !el.selector) return null;
        const sceneRoot = stageEl.querySelector(`[data-studio-scene-root="${currentSceneName}"]`);
        if (!sceneRoot) return null;
        let node: Element | null = null;
        try {
          node = sceneRoot.querySelector(el.selector);
        } catch {
          return null;
        }
        if (!node) return null;
        const stageRect = stageEl.getBoundingClientRect();
        let parent = node.parentElement;
        while (parent && parent !== sceneRoot) {
          const tag = parent.tagName.toLowerCase();
          if (tag === "svg") return null;
          const pr = parent.getBoundingClientRect();
          const pw = pr.width / stageRect.width;
          const ph = pr.height / stageRect.height;
          if (pr.width > 0 && pr.height > 0 && !(pw > 0.94 && ph > 0.9)) {
            return buildSelectedFromDomNode(parent, stageEl, stageRect);
          }
          parent = parent.parentElement;
        }
        return null;
      },
    };
    return () => {
      if (stageActionsRef) stageActionsRef.current = null;
    };
  }, [stageActionsRef, currentSceneName]);

  // Keep amber selection boxes live-synced with actual DOM positions as user moves/scales elements
  useLayoutEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl || selectedElements.length === 0) {
      setLiveRects({});
      return;
    }
    const measure = () => {
      const stageRect = stageEl.getBoundingClientRect();
      if (stageRect.width < 10 || stageRect.height < 10) return;
      const sceneRoot = stageEl.querySelector(`[data-studio-scene-root="${currentSceneName}"]`);
      const next: Record<string, { x: number; y: number; w: number; h: number }> = {};
      for (const el of selectedElements) {
        const key = getElementKey(el);
        let rect = el.rectPct;
        if (sceneRoot && (el.selector || el.matchText)) {
          const node = findDomTargetInScene(
            sceneRoot,
            {
              selector: el.selector || "",
              matchText: el.matchText,
              matchIndex: el.matchIndex,
              fingerprint: el.fingerprint,
            },
            stageRect,
            false
          );
          if (node) {
            const r = node.getBoundingClientRect();
            if (r.width > 1 && r.height > 1) {
              rect = toRectPct(r, stageRect);
            }
          }
        }
        next[key] = rect;
      }
      setLiveRects(next);
    };
    measure();
    const rafId = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(rafId);
  }, [selectedElements, elementOverrides, currentFrame, currentSceneName]);

  // Direct mouse dragging of selected element(s) on canvas
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      const stageEl = stageRef.current;
      if (!drag || !stageEl) return;
      const dxClient = e.clientX - drag.startClientX;
      const dyClient = e.clientY - drag.startClientY;
      if (!drag.moved && Math.hypot(dxClient, dyClient) < 4) return;
      if (!drag.moved) {
        drag.moved = true;
        setIsDragging(true);
        setHovered(null);
      }
      const stageRect = stageEl.getBoundingClientRect();
      if (stageRect.width < 10 || stageRect.height < 10) return;
      const deltaX = Math.round((dxClient / stageRect.width) * width);
      const deltaY = Math.round((dyClient / stageRect.height) * height);
      onDragElementsDelta(drag.baseSnapshots, deltaX, deltaY);
    };

    const onPointerUp = () => {
      const drag = dragStateRef.current;
      if (!drag) return;
      if (drag.moved) {
        justDraggedRef.current = true;
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 80);
      }
      dragStateRef.current = null;
      setIsDragging(false);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [width, height, onDragElementsDelta]);

  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || isPlaying || e.shiftKey) return;
      const stageEl = stageRef.current;
      if (!stageEl) return;
      const movable = selectedElements.filter((el) => el.kind !== "subtitle");
      if (movable.length === 0) return;
      const stageRect = stageEl.getBoundingClientRect();
      const px = ((e.clientX - stageRect.left) / stageRect.width) * 100;
      const py = ((e.clientY - stageRect.top) / stageRect.height) * 100;

      // Start drag if pointer lands inside any selected element's bounding box (with small padding)
      const hitSelected = movable.some((el) => {
        const r = liveRects[getElementKey(el)] || el.rectPct;
        return px >= r.x - 1 && px <= r.x + r.w + 1 && py >= r.y - 1 && py <= r.y + r.h + 1;
      });
      if (!hitSelected) return;

      const baseSnapshots = movable.map((el) => {
        const ov = findOverrideForElement(elementOverrides, currentSceneName, el);
        return {
          el,
          baseDx: ov?.dx ?? 0,
          baseDy: ov?.dy ?? 0,
        };
      });
      dragStateRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        moved: false,
        baseSnapshots,
      };
    },
    [isPlaying, selectedElements, liveRects, elementOverrides, currentSceneName]
  );

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const onFrame = (e: { detail: { frame: number } }) => onFrameChange(e.detail.frame);
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onEnded = () => setIsPlaying(false);

    player.addEventListener("frameupdate", onFrame as any);
    player.addEventListener("play", onPlay as any);
    player.addEventListener("pause", onPause as any);
    player.addEventListener("ended", onEnded as any);
    return () => {
      player.removeEventListener("frameupdate", onFrame as any);
      player.removeEventListener("play", onPlay as any);
      player.removeEventListener("pause", onPause as any);
      player.removeEventListener("ended", onEnded as any);
    };
  }, [playerRef.current, onFrameChange, audioVersion, episode, lang]);

  // Spacebar toggles play/pause when not typing in an input/textarea
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      e.preventDefault();
      playerRef.current?.toggle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [playerRef]);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!stageRef.current || isPlaying || isDragging) {
        if (hovered) setHovered(null);
        return;
      }
      const hit = inspectPointOnStage(
        e.clientX,
        e.clientY,
        stageRef.current,
        activeCueText,
        Boolean(fineSelectMode || e.altKey)
      );
      setHovered(hit);
    },
    [activeCueText, isPlaying, isDragging, hovered, fineSelectMode]
  );

  const handleStageClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (justDraggedRef.current) return;
      if (!stageRef.current) return;
      if (isPlaying) {
        playerRef.current?.pause();
      }
      const hit = inspectPointOnStage(
        e.clientX,
        e.clientY,
        stageRef.current,
        activeCueText,
        Boolean(fineSelectMode || e.altKey)
      );
      const additive = Boolean(e.shiftKey || multiSelectMode);
      onSelectElement(hit, additive);
    },
    [activeCueText, isPlaying, multiSelectMode, fineSelectMode, onSelectElement, playerRef]
  );

  // Double-click drills one layer deeper into the clicked part (e.g. whole bear -> hat -> hat brim; group -> red X)
  const handleStageDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!stageRef.current || isPlaying) return;
      const hit = inspectPointOnStage(e.clientX, e.clientY, stageRef.current, activeCueText, true);
      if (!hit) return;
      const chain = hit.layerChain;
      if (chain && chain.length > 1) {
        const curPrimary = selectedElements[0];
        const curKey = curPrimary ? getElementKey(curPrimary) : "";
        const curIdx = chain.findIndex((item) => getElementKey(item) === curKey);
        // Step one layer inward from current selection (or jump to inner part if currently outermost)
        const nextIdx = curIdx > 0 ? curIdx - 1 : curIdx === 0 ? 0 : Math.max(0, chain.length - 2);
        onSelectElement({ ...chain[nextIdx], layerChain: chain }, false);
        return;
      }
      onSelectElement(hit, false);
    },
    [activeCueText, isPlaying, selectedElements, onSelectElement]
  );

  const cleanManifest = React.useMemo(() => {
    if (!manifest) return null;
    return {
      ...manifest,
      lines: manifest.lines.map((l) => ({
        ...l,
        file: l.file.split("?")[0],
      })),
    };
  }, [manifest]);

  const playerInputProps = useMemo(
    () => ({
      EpisodeComp,
      audioLayers,
      elementOverrides,
      scenes,
      fps,
      lang,
      episode,
      manifest: cleanManifest,
    }),
    [EpisodeComp, audioLayers, elementOverrides, scenes, fps, lang, episode, cleanManifest]
  );

  if (!manifest || !cleanManifest) {
    const isRunning = ttsJob?.status === "running" || generatingTts;
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#151822] p-8 text-center space-y-4 shadow-xl">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
            {isRunning ? <Loader2 className="w-7 h-7 animate-spin" /> : <Volume2 className="w-7 h-7" />}
          </div>
          <h3 className="text-base font-semibold text-white">
            {isRunning ? "正在为视频生成配音与字幕..." : "当前语言还没有生成配音与时间轴"}
          </h3>

          {isRunning && ttsJob ? (
            <div className="space-y-2.5 text-left pt-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 truncate pr-2">{ttsJob.currentText}</span>
                <span className="font-mono font-semibold text-amber-300 shrink-0">
                  {ttsJob.completed}/{ttsJob.total} ({ttsJob.progress}%)
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-orange-400 transition-all duration-300"
                  style={{ width: `${Math.max(4, ttsJob.progress)}%` }}
                />
              </div>
              <div className="flex items-center justify-between pt-1">
                <p className="text-[11px] text-slate-400">
                  每句约需 1~3 秒，超时会自动重试
                </p>
                <button
                  onClick={onCancelTts}
                  className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] text-red-300 hover:bg-red-500/20"
                >
                  取消配音
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="text-xs text-slate-400 leading-relaxed">
                点击下方按钮即可自动调用语音引擎生成配音和精准字幕时间轴，生成后就能立即实时播放预览。
              </p>
              {ttsJob?.status === "error" && ttsJob.error && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-left text-xs text-red-300">
                  上次配音失败：{ttsJob.error}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  onClick={onGenerateAllTts}
                  disabled={isRunning}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  <Volume2 className="w-4 h-4" />
                  一键生成配音并开始预览
                </button>
                {onSkipTtsPreview && (
                  <button
                    onClick={onSkipTtsPreview}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm text-slate-200 hover:bg-white/10"
                  >
                    <Play className="w-4 h-4" />
                    先不配音，直接预览
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  if (!EpisodeComp) {
    return (
      <div className="flex flex-1 items-center justify-center text-slate-400 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
        正在加载视频画面组件...
      </div>
    );
  }

  const safeTotal = Math.max(30, durationInFrames);
  const isPortrait = height > width;

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-3 min-h-0 overflow-hidden">
      {/* Context bar above video */}
      <div className="mb-2 flex w-full max-w-[900px] items-center justify-between text-xs text-slate-400 shrink-0">
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-white/10 px-2 py-0.5 text-slate-200 font-medium">
            当前分镜：{formatSceneName(currentSceneName)}
          </span>
          <span
            title="最终导出 MP4 的真实画幅比例与分辨率（两侧深色区域仅是工作台背景，不会出现在成片中）"
            className="rounded-md bg-sky-500/15 border border-sky-400/25 px-2 py-0.5 text-[11px] font-mono text-sky-300"
          >
            {isPortrait ? "9:16 竖屏" : "16:9 横屏"} · {width}×{height}
          </span>
          {currentLineIndex >= 0 && manifest.lines.length > 0 && (
            <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-300">
              第 {currentLineIndex + 1} 段 · 第 {currentCueIndex + 1} 小句
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
          <button
            onClick={onToggleFineSelectMode}
            title="开启后直接点选帽子、耳朵、红叉等内部独立零件；关闭时默认选整个人物/组合（平时也可直接双击零件穿透选择，或按住 Alt+点击）"
            className={`flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
              fineSelectMode
                ? "border-sky-400 bg-sky-500/20 text-sky-200"
                : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
            }`}
          >
            <Crosshair className="w-3 h-3" />
            {fineSelectMode ? "细选零件：开" : "细选零件"}
          </button>
          <button
            onClick={onToggleMultiSelectMode}
            title="开启后连续点击多个图形可同时选中一起移动（也可以直接按住 Shift + 点击）"
            className={`flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
              multiSelectMode
                ? "border-amber-400 bg-amber-400/20 text-amber-200"
                : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
            }`}
          >
            <Layers className="w-3 h-3" />
            {multiSelectMode ? "多选模式：开" : "多选模式"}
            {selectedElements.length > 1 && (
              <span className="ml-0.5 rounded bg-amber-400 px-1 text-[10px] font-bold text-slate-950">
                {selectedElements.length}
              </span>
            )}
          </button>
          <span className="hidden xl:inline-flex items-center gap-1">
            <MousePointerClick className="w-3.5 h-3.5 text-amber-400" />
            单击选整组 · 双击选内部零件 · Shift多选
          </span>
        </div>
      </div>

      {/* Adaptive Canvas (supports both 16:9 landscape and 9:16 portrait videos cleanly!) */}
      <div
        className={`w-full max-w-[900px] rounded-t-xl border border-white/10 bg-[#090b10] flex items-center justify-center overflow-hidden shadow-2xl shadow-black/60 ${
          isPortrait ? "flex-1 min-h-0 py-1.5" : ""
        }`}
      >
        <div
          ref={stageRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHovered(null)}
          onPointerDown={handleStagePointerDown}
          onClick={handleStageClick}
          onDoubleClick={handleStageDoubleClick}
          style={{
            aspectRatio: `${width} / ${height}`,
            ...(isPortrait ? { height: "100%", maxWidth: "100%" } : { width: "100%" }),
          }}
          className={`relative overflow-hidden bg-black select-none ${
            isDragging ? "cursor-grabbing" : "cursor-crosshair"
          }`}
        >
        <StageErrorBoundary resetKey={`${episode}-${lang}-${audioVersion}`} onUndoScene={onUndoScene}>
          <Player
            key={`${episode}-${lang}-${audioVersion}`}
            ref={playerRef}
            component={AudioLayeredEpisode}
            inputProps={playerInputProps}
            durationInFrames={safeTotal}
            compositionWidth={width}
            compositionHeight={height}
            fps={fps}
            initialFrame={Math.min(safeTotal - 1, currentFrame)}
            controls={false}
            clickToPlay={false}
            playbackRate={playbackSpeed}
            style={{ width: "100%", height: "100%" }}
          />
        </StageErrorBoundary>

        {/* Hover outline (real DOM bounding box) */}
        {!isPlaying && !isDragging && hovered && (
          <div
            data-studio-overlay="hover"
            style={{
              left: `${hovered.rectPct.x}%`,
              top: `${hovered.rectPct.y}%`,
              width: `${hovered.rectPct.w}%`,
              height: `${hovered.rectPct.h}%`,
            }}
            className="pointer-events-none absolute z-20 rounded-md border-2 border-dashed border-sky-400/90 bg-sky-400/10 transition-all duration-75"
          >
            <div className="absolute -top-6 left-0 whitespace-nowrap rounded bg-sky-500 px-2 py-0.5 text-[11px] font-medium text-slate-950 shadow">
              {hovered.label}
            </div>
          </div>
        )}

        {/* Active selected element box(es) with corner handles & live position tracking */}
        {!isPlaying &&
          selectedElements.map((sel, idx) => {
            const key = getElementKey(sel);
            const r = liveRects[key] || sel.rectPct;
            return (
              <div
                key={`${key}-${idx}`}
                data-studio-overlay="selected"
                style={{
                  left: `${r.x}%`,
                  top: `${r.y}%`,
                  width: `${r.w}%`,
                  height: `${r.h}%`,
                }}
                className="pointer-events-none absolute z-30 rounded-md border-2 border-amber-400 bg-amber-400/10 shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
              >
                <div className="absolute -top-6 left-0 whitespace-nowrap rounded bg-amber-400 px-2 py-0.5 text-[11px] font-semibold text-slate-950 shadow">
                  {selectedElements.length > 1 ? `#${idx + 1} ` : "已选中 · "}
                  {sel.label}
                </div>
                <span className="absolute -left-1 -top-1 h-2 w-2 rounded-full bg-amber-300 border border-slate-950" />
                <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-amber-300 border border-slate-950" />
                <span className="absolute -left-1 -bottom-1 h-2 w-2 rounded-full bg-amber-300 border border-slate-950" />
                <span className="absolute -right-1 -bottom-1 h-2 w-2 rounded-full bg-amber-300 border border-slate-950" />
              </div>
            );
          })}
        </div>
      </div>

      {/* Dedicated slim CapCut-style transport bar BELOW the video canvas (never overlaps subtitles!) */}
      <div className="w-full max-w-[900px] rounded-b-xl border-x border-b border-white/10 bg-[#151822] px-4 py-2 flex items-center gap-3">
        <div className="flex items-center gap-1">
          <button
            onClick={onPrevLine}
            title="上一句"
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            onClick={() => {
              onSelectElement(null);
              playerRef.current?.toggle();
            }}
            title="播放 / 暂停 (空格)"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-500 text-slate-950 hover:bg-amber-400 transition"
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
          </button>
          <button
            onClick={onNextLine}
            title="下一句"
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <SkipForward className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-xs font-mono text-slate-300">
            {formatTime(currentFrame / fps)} / {formatTime(safeTotal / fps)}
          </span>
          {Math.abs(playbackSpeed - 1) >= 0.005 && (
            <span
              title="按当前全局倍速导出后的实际成片时长"
              className="rounded bg-amber-500/20 border border-amber-400/35 px-1.5 py-0.5 text-[10px] font-mono text-amber-300"
            >
              成片 {formatTime(safeTotal / fps / playbackSpeed)}
            </span>
          )}
        </div>

        {/* Seek slider */}
        <input
          type="range"
          min={0}
          max={safeTotal - 1}
          value={Math.min(safeTotal - 1, currentFrame)}
          onChange={(e) => {
            onSeek(Number(e.target.value));
          }}
          className="flex-1 accent-amber-400 h-1.5 cursor-pointer"
        />

        {/* Global Speed (synced with preview + MP4 export) & mute */}
        <select
          value={playbackSpeed}
          onChange={(e) => onChangePlaybackSpeed(Number(e.target.value))}
          title="全片倍速（画面+字幕+配音+音效同步变速，预览与导出 MP4 一致，不变声调）"
          className={`rounded-lg border px-2 py-1 text-xs font-mono ${
            Math.abs(playbackSpeed - 1) >= 0.005
              ? "border-amber-400/50 bg-amber-500/15 text-amber-200 font-semibold"
              : "border-white/10 bg-[#0e1015] text-slate-200"
          }`}
        >
          {[0.75, 0.85, 0.9, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.75, 2].map((s) => (
            <option key={s} value={s}>
              {s === 1 ? "1.0x 原速" : `${s.toFixed(2).replace(/0$/, "")}x`}
            </option>
          ))}
          {![0.75, 0.85, 0.9, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 1.75, 2].includes(
            playbackSpeed
          ) && <option value={playbackSpeed}>{playbackSpeed.toFixed(2)}x</option>}
        </select>

        <button
          onClick={() => {
            if (muted) {
              playerRef.current?.unmute();
              setMuted(false);
            } else {
              playerRef.current?.mute();
              setMuted(true);
            }
          }}
          title={muted ? "取消静音" : "静音"}
          className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
        >
          {muted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
};
