export interface CustomTtsConfig {
  url: string;
  method: "POST" | "GET";
  headersJson: string;
  bodyTemplate: string;
  responseType: "audio" | "json_base64" | "json_url";
  jsonField: string;
}

export interface ExternalAiTool {
  id: string;
  name: string;
  kind: "cli" | "mcp-stdio" | "mcp-http";
  enabled: boolean;
  description?: string;
  commandTemplate?: string;
  cwd?: string;
  mcpCommand?: string;
  mcpArgs?: string[];
  mcpUrl?: string;
  mcpToolName?: string;
  mcpArgsTemplate?: string;
  envJson?: string;
  headersJson?: string;
}

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: any;
}

export interface OfficialCliConnectorStatus {
  id: string;
  name: string;
  subtitle: string;
  binary: string;
  installed: boolean;
  authenticated?: boolean;
  resolvedBin?: string;
  version?: string;
  currentInstallCmd: string;
  loginCmd: string;
  defaultTemplate: string;
  docsUrl: string;
}

export interface ConnectorInstallJob {
  jobId: string;
  connectorId: string;
  status: "running" | "done" | "error";
  logs: string[];
  error?: string;
}

export interface StudioSettings {
  geminiApiKey: string;
  geminiBaseUrl: string;
  geminiModel: string;
  ttsProvider: "edge" | "custom";
  customTts: CustomTtsConfig;
  externalTools: ExternalAiTool[];
  uiLang?: "zh" | "en";
  recordingOutputDir?: string;
  videoExportOutputDir?: string;
  githubRepo?: string;
}

export interface AppUpdateCheckResult {
  configured: boolean;
  repo: string;
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  htmlUrl: string;
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number;
  platform: string;
  error?: string;
}

export interface AppUpdateDownloadStatus {
  status: "idle" | "downloading" | "launching" | "done" | "error";
  assetName: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  filePath?: string;
  error?: string;
}

export interface SceneInfo {
  name: string;
  componentName: string;
  relPath: string;
  lineCount: number;
  historyCount: number;
}

export interface ProjectSummary {
  id: string;
  title: string;
  episode: string;
  langs: string[];
  lineCount: number;
  durationSec: Record<string, number>;
  hasAudio: Record<string, boolean>;
  hasRenderedMp4: Record<string, string | null>;
  scenes: SceneInfo[];
  importedAt: string;
  updatedAt: string;
  sourcePath?: string;
  coverGradient: string;
  playbackSpeed?: number;
}

export interface ScriptLine {
  scene: string;
  speaker: "host" | "cohost";
  text: string;
  gap?: number;
}

export interface ScriptData {
  lang: string;
  voices: Record<string, string>;
  rate: string;
  lines: ScriptLine[];
}

export interface Cue {
  start: number;
  end: number;
  text: string;
}

export interface ManifestLine extends ScriptLine {
  file: string;
  duration: number;
  gap: number;
  cues: Cue[];
}

export interface Manifest {
  lang: string;
  lines: ManifestLine[];
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description?: string;
}

export interface ElementOverride {
  id: string;
  scene: string;
  label: string;
  selector: string;
  matchText?: string;
  matchIndex?: number;
  fingerprint?: string;
  hidden: boolean;
  dx: number;
  dy: number;
  scale: number;
  opacity: number;
  showFromFrame?: number | null;
  showToFrame?: number | null;
}

export interface SelectedElement {
  kind: "subtitle" | "text" | "graphic";
  label: string;
  tagName?: string;
  text?: string;
  selector?: string;
  matchText?: string;
  matchIndex?: number;
  fingerprint?: string;
  rectPct: { x: number; y: number; w: number; h: number };
  htmlSnippet?: string;
  /** Nested DOM/SVG hierarchy under the click point, ordered from innermost part (0) to outermost group */
  layerChain?: Omit<SelectedElement, "layerChain">[];
}

export function computeElementFingerprint(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const fill = (el.getAttribute("fill") || "").trim().toLowerCase();
  const stroke = (el.getAttribute("stroke") || "").trim().toLowerCase();
  const shapes = el.querySelectorAll("path, rect, circle, ellipse, polygon, polyline, line, text, image");
  const count = shapes.length;
  const bucket = count === 0 ? "0" : count === 1 ? "1" : count <= 3 ? "2-3" : count <= 8 ? "4-8" : "9+";
  const parts: string[] = [tag, `b:${bucket}`];
  if (fill) parts.push(`f:${fill}`);
  if (stroke) parts.push(`s:${stroke}`);
  for (let i = 0; i < Math.min(4, count); i++) {
    const ch = shapes[i];
    const ct = ch.tagName.toLowerCase();
    const cf = (ch.getAttribute("fill") || "").trim().toLowerCase();
    const cs = (ch.getAttribute("stroke") || "").trim().toLowerCase();
    parts.push(`${ct}:${cf}:${cs}`);
  }
  return parts.join("|");
}

export function getElementKey(
  el: Pick<SelectedElement, "selector" | "matchText" | "matchIndex" | "fingerprint" | "label">
): string {
  if (el.matchText) return `txt:${el.matchText}#${el.matchIndex ?? 0}`;
  if (el.selector && el.fingerprint) return `${el.selector}##${el.fingerprint}`;
  return el.selector || el.label;
}

export function findOverrideForElement(
  overrides: ElementOverride[],
  scene: string,
  el: Pick<SelectedElement, "selector" | "matchText" | "matchIndex" | "fingerprint">
): ElementOverride | undefined {
  if (el.matchText) {
    if (el.selector) {
      const byTextAndSel = overrides.find(
        (o) => o.scene === scene && o.matchText === el.matchText && o.selector === el.selector
      );
      if (byTextAndSel) return byTextAndSel;
    }
    const wantIdx = el.matchIndex ?? 0;
    const byTextAndIdx = overrides.find(
      (o) => o.scene === scene && o.matchText === el.matchText && (o.matchIndex ?? 0) === wantIdx
    );
    if (byTextAndIdx) return byTextAndIdx;
    return undefined;
  }
  if (el.selector && el.fingerprint) {
    const exact = overrides.find(
      (o) => o.scene === scene && o.selector === el.selector && o.fingerprint === el.fingerprint
    );
    if (exact) return exact;
    const byFp = overrides.find((o) => o.scene === scene && !o.matchText && o.fingerprint === el.fingerprint);
    if (byFp) return byFp;
  }
  if (el.selector) {
    return overrides.find((o) => o.scene === scene && !o.fingerprint && o.selector === el.selector);
  }
  return undefined;
}

export interface SfxPreset {
  id: string;
  name: string;
  desc: string;
  durationSec: number;
  file: string;
}

export interface SfxEvent {
  id: string;
  presetId: string;
  name: string;
  file: string;
  frame: number;
  volume: number;
  durationFrames: number;
}

export interface BgmTrack {
  name: string;
  file: string;
  volume: number;
  startOffsetSec: number;
  loop: boolean;
}

export interface AudioLayersConfig {
  sfx: SfxEvent[];
  bgm: BgmTrack | null;
}

export interface TtsJob {
  jobId: string;
  projectId: string;
  lang: string;
  status: "running" | "done" | "error";
  completed: number;
  total: number;
  progress: number;
  currentText: string;
  error?: string;
}

export interface RenderJob {
  jobId: string;
  projectId: string;
  lang: string;
  compId: string;
  speed?: number;
  status: "running" | "done" | "error";
  phase: string;
  progress: number;
  outFile: string;
  outDir: string;
  logs: string[];
  error?: string;
}

export const EDGE_VOICES = {
  zh: [
    { id: "zh-CN-YunxiNeural", label: "云希（男声·温和解说）" },
    { id: "zh-CN-XiaoxiaoNeural", label: "晓晓（女声·自然亲切）" },
    { id: "zh-CN-YunjianNeural", label: "云健（男声·沉稳纪录片）" },
    { id: "zh-CN-YunyangNeural", label: "云扬（男声·新闻播音）" },
    { id: "zh-CN-XiaoyiNeural", label: "晓伊（女声·活泼对话）" },
    { id: "zh-CN-liaoning-XiaobeiNeural", label: "晓北（女声·东北幽默）" },
    { id: "zh-TW-HsiaoChenNeural", label: "晓臻（女声·台湾腔）" },
    { id: "zh-TW-YunJheNeural", label: "云哲（男声·台湾腔）" },
  ],
  en: [
    { id: "en-US-AndrewNeural", label: "Andrew（美式男声·纪录片）" },
    { id: "en-US-AriaNeural", label: "Aria（美式女声·清晰自然）" },
    { id: "en-US-GuyNeural", label: "Guy（美式男声·叙事）" },
    { id: "en-US-JennyNeural", label: "Jenny（美式女声·对话）" },
    { id: "en-GB-RyanNeural", label: "Ryan（英式男声）" },
    { id: "en-GB-SoniaNeural", label: "Sonia（英式女声）" },
  ],
};

export const SCENE_LABELS_ZH: Record<string, string> = {
  shovel: "开场 · 沙漠铁锹",
  title: "片头标题",
  map: "丝路地图",
  kingdom: "汉匈争霸",
  mummy: "楼兰美女",
  xiaohe: "小河墓地",
  dna: "DNA 研究",
  vanish: "古城沉寂",
  theories: "消失四说",
  lake: "游移罗布泊",
  outro: "片尾金句",
  runner: "开场 · 倒退跑道",
  nature: "自然 · 猎豹与羚羊",
  crowd: "群体 · 加速内卷",
  climax: "高潮 · 原地爆发",
  principle: "原理 · 红皇后陷阱",
  breakout: "破局 · 换坐标系",
  question: "结尾 · 评论区提问",
};

export function formatSceneName(name: string): string {
  return SCENE_LABELS_ZH[name] || name;
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export type StudioMode = "video" | "web";

export type WebProjectKind = "vite-dist" | "static" | "unbuilt-vite";
export type WebProjectMode = "linked" | "imported";

export interface WebProjectSummary {
  id: string;
  title: string;
  mode: WebProjectMode;
  kind: WebProjectKind;
  rootPath: string;
  serveDir: string;
  entryHtml: string;
  hasSrc: boolean;
  distStale: boolean;
  genAssetsPath?: string;
  previewUrl?: string;
  previewPort?: number;
  historyCount: number;
  importedAt: string;
  updatedAt: string;
  coverGradient: string;
}

export interface WebBuildJob {
  jobId: string;
  projectId: string;
  status: "running" | "done" | "error";
  phase: string;
  logs: string[];
  error?: string;
}

export interface WebSelectedElement {
  kind: "image" | "svg" | "text" | "element";
  tagName: string;
  rawText?: string;
  renderedText?: string;
  imageSrc?: string;
  resolvedSrc?: string;
  isBackgroundImage?: boolean;
  className?: string;
  id?: string;
  outerHTML?: string;
  width?: number;
  height?: number;
}
