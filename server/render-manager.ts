import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { getProjectsDir, getProjectSummary, touchProjectUpdated } from "./projects";
import { loadSettings } from "./settings";
import { ensureBuiltinSfx, getBuiltinSfxDir, loadAudioLayers } from "./sfx-manager";

export interface RenderJob {
  jobId: string;
  projectId: string;
  lang: string;
  compId: string;
  speed: number;
  status: "running" | "done" | "error";
  phase: string;
  progress: number; // 0-100
  outFile: string;
  outDir: string;
  logs: string[];
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

const jobs = new Map<string, RenderJob>();

function findFfmpegBin(rootDir: string): string {
  const searchRoots = [
    process.env.TS_UNPACKED_ROOT,
    process.env.TS_APP_ROOT,
    rootDir,
  ].filter(Boolean) as string[];

  for (const base of searchRoots) {
    const direct = path.join(base, "node_modules", "@remotion", "compositor-win32-x64-msvc", "ffmpeg.exe");
    if (fs.existsSync(direct)) return direct;
    const remotionDir = path.join(base, "node_modules", "@remotion");
    if (fs.existsSync(remotionDir)) {
      for (const entry of fs.readdirSync(remotionDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith("compositor-")) continue;
        for (const binName of ["ffmpeg.exe", "ffmpeg"]) {
          const candidate = path.join(remotionDir, entry.name, binName);
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    }
  }
  return "ffmpeg";
}

const DEFAULT_REMOTION_TSCONFIG = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": false,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src"]
}
`;

function ensureTsConfig(dir: string): void {
  const tsConfigPath = path.join(dir, "tsconfig.json");
  if (!fs.existsSync(tsConfigPath)) {
    try {
      fs.writeFileSync(tsConfigPath, DEFAULT_REMOTION_TSCONFIG, "utf-8");
    } catch {
      // ignore
    }
  }
}

function resolveRemotionRenderLauncher(
  rootDir: string,
  projectDir: string,
  sourcePath: string | undefined,
  renderArgs: string[]
): { cmd: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; shell: boolean } {
  const binName = process.platform === "win32" ? "remotion.cmd" : "remotion";
  const binCandidates = [
    sourcePath ? { bin: path.join(sourcePath, "node_modules", ".bin", binName), cwd: sourcePath } : null,
    { bin: path.join(projectDir, "node_modules", ".bin", binName), cwd: projectDir },
    { bin: path.join(rootDir, "node_modules", ".bin", binName), cwd: rootDir },
  ].filter(Boolean) as Array<{ bin: string; cwd: string }>;

  for (const c of binCandidates) {
    if (fs.existsSync(c.bin)) {
      return {
        cmd: c.bin,
        args: renderArgs,
        cwd: c.cwd,
        env: { ...process.env },
        shell: process.platform === "win32",
      };
    }
  }

  // Packaged Electron fallback: run bundled @remotion/cli directly using Electron's embedded Node runtime
  const appRoots = [process.env.TS_UNPACKED_ROOT, process.env.TS_APP_ROOT].filter(Boolean) as string[];
  // Find unpacked @remotion/compositor-* directory so remotion.exe/ffmpeg don't get spawned from inside app.asar!
  let binariesDir: string | null = null;
  if (process.env.TS_UNPACKED_ROOT) {
    const remotionDir = path.join(process.env.TS_UNPACKED_ROOT, "node_modules", "@remotion");
    if (fs.existsSync(remotionDir)) {
      for (const entry of fs.readdirSync(remotionDir, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith("compositor-")) {
          binariesDir = path.join(remotionDir, entry.name);
          break;
        }
      }
    }
  }
  const extraFlags = binariesDir ? [`--binaries-directory=${binariesDir}`] : [];
  for (const ar of appRoots) {
    const cliJs = path.join(ar, "node_modules", "@remotion", "cli", "remotion-cli.js");
    if (fs.existsSync(cliJs)) {
      const nodeModulesDirs = appRoots.map((r) => path.join(r, "node_modules")).join(path.delimiter);
      return {
        cmd: process.execPath,
        args: [cliJs, ...renderArgs, ...extraFlags],
        cwd: projectDir,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: "1",
          NODE_PATH: process.env.NODE_PATH ? `${nodeModulesDirs}${path.delimiter}${process.env.NODE_PATH}` : nodeModulesDirs,
        },
        shell: false,
      };
    }
  }

  return {
    cmd: "npx",
    args: ["--yes", "@remotion/cli", ...renderArgs],
    cwd: sourcePath && fs.existsSync(sourcePath) ? sourcePath : rootDir,
    env: { ...process.env },
    shell: process.platform === "win32",
  };
}

function buildAtempoChain(speed: number): string {
  const filters: string[] = [];
  let rem = speed;
  while (rem > 2.0) {
    filters.push("atempo=2.0");
    rem /= 2.0;
  }
  while (rem < 0.5) {
    filters.push("atempo=0.5");
    rem /= 0.5;
  }
  filters.push(`atempo=${rem.toFixed(4)}`);
  return filters.join(",");
}

function detectProjectFps(projectDir: string): number {
  const themePath = path.join(projectDir, "src", "theme.ts");
  if (fs.existsSync(themePath)) {
    const content = fs.readFileSync(themePath, "utf-8");
    const m = content.match(/\bFPS\s*=\s*(\d+)/);
    if (m?.[1]) {
      const parsed = Number(m[1]);
      if (parsed >= 15 && parsed <= 120) return parsed;
    }
  }
  return 30;
}

function parseFfmpegTimeSec(line: string): number | null {
  const m = line.match(/time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function detectCompositionId(projectDir: string, episode: string, lang: string): string {
  const rootPath = path.join(projectDir, "src", "Root.tsx");
  if (fs.existsSync(rootPath)) {
    const content = fs.readFileSync(rootPath, "utf-8");
    // Match id={`Loulan-${lang}`} or id="Loulan-zh"
    const tplMatch = content.match(/id=\{\`([A-Za-z0-9_-]+)-\$\{lang\}\`\}/);
    if (tplMatch?.[1]) return `${tplMatch[1]}-${lang}`;
    const exactMatch = content.match(new RegExp(`id=["']([A-Za-z0-9_-]+-${lang})["']`));
    if (exactMatch?.[1]) return exactMatch[1];
  }
  const cap = episode.charAt(0).toUpperCase() + episode.slice(1);
  return `${cap}-${lang}`;
}

export function startRenderJob(
  rootDir: string,
  projectId: string,
  lang: string,
  playbackSpeed?: number,
  outDirOverride?: string
): RenderJob {
  const summary = getProjectSummary(rootDir, projectId);
  if (!summary) throw new Error("项目不存在");

  const rawSpeed = typeof playbackSpeed === "number" && Number.isFinite(playbackSpeed)
    ? playbackSpeed
    : (summary.playbackSpeed ?? 1);
  const speed = Math.max(0.5, Math.min(2.5, Number(rawSpeed.toFixed(2))));
  const needsSpeedPass = Math.abs(speed - 1) >= 0.005;

  const projectDir = path.join(getProjectsDir(rootDir), projectId);
  let entryPoint = path.join(projectDir, "src", "index.ts");
  const publicDir = path.join(projectDir, "public");
  const settings = loadSettings(rootDir);
  const configuredOutDir = (outDirOverride || settings.videoExportOutputDir || "").trim();
  const outDir = configuredOutDir
    ? path.resolve(configuredOutDir)
    : summary.sourcePath && fs.existsSync(summary.sourcePath)
    ? path.join(summary.sourcePath, "out")
    : path.join(projectDir, "out");
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const compId = detectCompositionId(projectDir, summary.episode, lang);
  const outFile = path.join(outDir, `${compId}.mp4`);
  const renderTargetFile = needsSpeedPass ? path.join(outDir, `${compId}.raw-1x.mp4`) : outFile;
  const projectFps = detectProjectFps(projectDir);
  const jobId = `render-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  // If project has custom SFX / BGM layers or 0-token element overrides, generate a temp wrapper entry
  let tempEntryPath: string | null = null;
  const audioLayers = loadAudioLayers(rootDir, projectId);
  const ovPath = path.join(projectDir, "element-overrides.json");
  const elementOverrides = fs.existsSync(ovPath) ? JSON.parse(fs.readFileSync(ovPath, "utf-8")) : [];
  const hasAudio = (audioLayers.sfx && audioLayers.sfx.length > 0) || Boolean(audioLayers.bgm);
  const hasOverrides = Array.isArray(elementOverrides) && elementOverrides.length > 0;

  if (hasAudio || hasOverrides) {
    if (hasAudio) {
      ensureBuiltinSfx(rootDir);
      const builtinSrc = getBuiltinSfxDir(rootDir);
      const builtinDest = path.join(publicDir, "__studio_sfx__");
      fs.mkdirSync(builtinDest, { recursive: true });
      for (const f of fs.readdirSync(builtinSrc)) {
        if (f.endsWith(".wav")) {
          fs.copyFileSync(path.join(builtinSrc, f), path.join(builtinDest, f));
        }
      }
    }
    const layersJson = JSON.stringify(audioLayers);
    const overridesJson = JSON.stringify(elementOverrides);
    const wrapperCode = `import React, { useLayoutEffect, useRef } from "react";
import { Audio, CalculateMetadataFunction, Composition, registerRoot, Sequence, staticFile, useCurrentFrame } from "remotion";
import { buildTimeline, Episode, EpisodeProps, Manifest } from "./Episode";
import { FPS, H, W } from "./theme";

const LAYERS: any = ${layersJson};
const OVERRIDES: any[] = ${overridesJson};

const WrappedEpisode: React.FC<EpisodeProps> = (props) => {
  const f = useCurrentFrame();
  const rootRef = useRef<HTMLDivElement>(null);
  const tl = props.manifest ? buildTimeline(props.manifest) : { scenes: [] };
  const activeScene = (tl.scenes || []).find((s: any) => f >= s.from && f < s.to)?.name || "";
  const activeOvs = OVERRIDES.filter((o) => o.scene === activeScene);

  const evalOv = (o: any) => {
    const beforeStart = typeof o.showFromFrame === "number" && f < o.showFromFrame;
    const afterEnd = typeof o.showToFrame === "number" && f > o.showToFrame;
    const effectiveHidden = Boolean(o.hidden) || beforeStart || afterEnd;
    let effectiveOpacity = o.opacity ?? 1;
    if (!effectiveHidden && typeof o.showFromFrame === "number" && f >= o.showFromFrame && f < o.showFromFrame + 6) {
      effectiveOpacity = effectiveOpacity * ((f - o.showFromFrame + 1) / 6);
    }
    return { effectiveHidden, effectiveOpacity };
  };

  const computeFp = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    const fill = (el.getAttribute("fill") || "").trim().toLowerCase();
    const stroke = (el.getAttribute("stroke") || "").trim().toLowerCase();
    const shapes = el.querySelectorAll("path, rect, circle, ellipse, polygon, polyline, line, text, image");
    const count = shapes.length;
    const bucket = count === 0 ? "0" : count === 1 ? "1" : count <= 3 ? "2-3" : count <= 8 ? "4-8" : "9+";
    const parts: string[] = [tag, \`b:\${bucket}\`];
    if (fill) parts.push(\`f:\${fill}\`);
    if (stroke) parts.push(\`s:\${stroke}\`);
    for (let i = 0; i < Math.min(4, count); i++) {
      const ch = shapes[i];
      parts.push(\`\${ch.tagName.toLowerCase()}:\${(ch.getAttribute("fill") || "").trim().toLowerCase()}:\${(ch.getAttribute("stroke") || "").trim().toLowerCase()}\`);
    }
    return parts.join("|");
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
    const norm = (s: string) => s.replace(/[▍▎▌█|]+$/g, "").replace(/\\s+/g, " ").trim();

    const findTarget = (ov: any): Element | null => {
      if (ov.matchText) {
        const want = norm(ov.matchText);
        if (!want) return null;
        const matches: Element[] = [];
        for (const el of Array.from(root.querySelectorAll("g, div, span, text, p, h1, h2, h3"))) {
          if (matches.some((m) => m.contains(el))) continue;
          if (norm(el.textContent || "") !== want) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4) continue;
          if (rootRect.width > 0 && (r.width / rootRect.width > 0.78 || r.height / rootRect.height > 0.62)) continue;
          matches.push(el);
        }
        if (matches.length === 0) return null;
        if (ov.selector) {
          try {
            const direct = root.querySelector(ov.selector);
            if (direct) {
              const hit = matches.find((m) => !m.closest("[data-vs-ov]") && (m === direct || m.contains(direct) || direct.contains(m)));
              if (hit) return hit;
            }
          } catch {}
        }
        const byIdx = matches[ov.matchIndex ?? 0];
        if (byIdx && !byIdx.closest("[data-vs-ov]")) return byIdx;
        return null;
      }
      if (ov.fingerprint) {
        if (ov.selector) {
          try {
            const direct = root.querySelector(ov.selector);
            if (direct && !direct.closest("[data-vs-ov]") && computeFp(direct) === ov.fingerprint) return direct;
          } catch {}
          const lastSep = ov.selector.lastIndexOf(" > ");
          if (lastSep > 0) {
            const parentSel = ov.selector.slice(0, lastSep);
            const m = ov.selector.slice(lastSep + 3).match(/^([a-z0-9-]+):nth-of-type\\((\\d+)\\)$/i);
            if (m) {
              const wantTag = m[1].toLowerCase();
              const origIdx = Number(m[2]);
              try {
                const parent = root.querySelector(parentSel);
                if (parent) {
                  const kids = Array.from(parent.children).filter((c) => c.tagName.toLowerCase() === wantTag);
                  for (const offset of [0, -1, 1, -2, 2, -3, 3]) {
                    const cand = kids[origIdx - 1 + offset];
                    if (cand && !cand.closest("[data-vs-ov]") && computeFp(cand) === ov.fingerprint) return cand;
                  }
                }
              } catch {}
            }
          }
        }
        return null;
      }
      if (ov.selector) {
        try {
          const node = root.querySelector(ov.selector);
          if (node && !node.closest("[data-vs-ov]")) return node;
        } catch {}
      }
      return null;
    };

    for (const ov of activeOvs) {
      const target = findTarget(ov);
      if (!target) continue;
      const hEl = target as HTMLElement;
      hEl.setAttribute("data-vs-ov", ov.id);
      const { effectiveHidden, effectiveOpacity } = evalOv(ov);
      if (effectiveHidden) {
        hEl.style.setProperty("display", "none", "important");
        hEl.style.setProperty("opacity", "0", "important");
      } else {
        const dxVal = ov.dx || 0;
        const dyVal = ov.dy || 0;
        const scaleVal = ov.scale ?? 1;
        if (dxVal !== 0 || dyVal !== 0) {
          hEl.style.setProperty("translate", \`\${dxVal}px \${dyVal}px\`, "important");
        }
        if (Math.abs(scaleVal - 1) > 0.001) {
          hEl.style.setProperty("scale", String(scaleVal), "important");
          const svgTransform = target.getAttribute("transform") || "";
          if (!/\\b(scale|rotate|matrix)\\s*\\(/i.test(svgTransform)) {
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
    <div ref={rootRef} data-studio-scene-root={activeScene} style={{ width: "100%", height: "100%", position: "relative" }}>
      <Episode {...props} />
      {LAYERS.bgm && LAYERS.bgm.file && (
        <Audio
          src={staticFile(LAYERS.bgm.file)}
          volume={LAYERS.bgm.volume ?? 0.18}
          startFrom={Math.round((LAYERS.bgm.startOffsetSec || 0) * FPS)}
          loop={Boolean(LAYERS.bgm.loop)}
        />
      )}
      {(LAYERS.sfx || []).map((s: any) => (
        <Sequence key={s.id} from={Math.max(0, Math.round(s.frame))} durationInFrames={Math.max(10, Math.round(s.durationFrames || 30))}>
          <Audio src={staticFile(s.file)} volume={s.volume ?? 0.7} />
        </Sequence>
      ))}
    </div>
  );
};

const calc: CalculateMetadataFunction<EpisodeProps> = async ({ props }) => {
  let manifest: Manifest = { lang: props.lang, lines: [] };
  try {
    const res = await fetch(staticFile(\`\${props.episode}/\${props.lang}/manifest.json\`));
    if (res.ok) manifest = (await res.json()) as Manifest;
  } catch {}
  return { durationInFrames: buildTimeline(manifest).total, props: { ...props, manifest } };
};

const StudioRoot: React.FC = () => (
  <Composition
    id=${JSON.stringify(compId)}
    component={WrappedEpisode}
    width={W}
    height={H}
    fps={FPS}
    durationInFrames={FPS * 10}
    defaultProps={{ lang: ${JSON.stringify(lang)}, episode: ${JSON.stringify(summary.episode)} } as EpisodeProps}
    calculateMetadata={calc}
  />
);

registerRoot(StudioRoot);
`;
    tempEntryPath = path.join(projectDir, "src", ".studio-render-entry.tsx");
    fs.writeFileSync(tempEntryPath, wrapperCode, "utf-8");
    entryPoint = tempEntryPath;
  }

  const job: RenderJob = {
    jobId,
    projectId,
    lang,
    compId,
    speed,
    status: "running",
    phase: needsSpeedPass
      ? `正在准备渲染（成片将自动应用 ${speed.toFixed(2)}x 全局倍速）...`
      : "正在准备渲染环境与打包画面...",
    progress: 2,
    outFile,
    outDir,
    logs: [],
    startedAt: new Date().toISOString(),
  };
  jobs.set(jobId, job);

  const renderArgs = ["render", entryPoint, compId, renderTargetFile, `--public-dir=${publicDir}`];
  const launcher = resolveRemotionRenderLauncher(rootDir, projectDir, summary.sourcePath, renderArgs);
  ensureTsConfig(launcher.cwd);
  ensureTsConfig(projectDir);

  const child = spawn(launcher.cmd, launcher.args, {
    cwd: launcher.cwd,
    shell: launcher.shell,
    windowsHide: true,
    env: launcher.env,
  });

  const maxRenderPct = needsSpeedPass ? 86 : 98;
  const handleChunk = (chunk: Buffer) => {
    const text = chunk.toString("utf-8");
    const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    for (const line of lines) {
      job.logs.push(line);
      if (job.logs.length > 60) job.logs.shift();

      if (line.includes("Bundling")) {
        job.phase = "正在打包视频代码...";
        job.progress = Math.max(job.progress, 8);
      }
      const rendMatch = line.match(/Rendered\s+(\d+)\/(\d+)/i);
      if (rendMatch) {
        const cur = Number(rendMatch[1]);
        const tot = Number(rendMatch[2]) || 1;
        job.phase = `正在渲染画面帧 (${cur}/${tot})...`;
        const span = needsSpeedPass ? 60 : 70;
        job.progress = Math.min(12 + span, Math.max(12, Math.round(12 + (cur / tot) * span)));
      }
      const encMatch = line.match(/Encoded\s+(\d+)\/(\d+)/i);
      if (encMatch) {
        const cur = Number(encMatch[1]);
        const tot = Number(encMatch[2]) || 1;
        job.phase = `正在合成视频编码 (${cur}/${tot})...`;
        const encBase = needsSpeedPass ? 72 : 82;
        const encSpan = maxRenderPct - encBase;
        job.progress = Math.min(maxRenderPct, Math.max(encBase, Math.round(encBase + (cur / tot) * encSpan)));
      }
    }
  };

  child.stdout.on("data", handleChunk);
  child.stderr.on("data", handleChunk);

  child.on("error", (err) => {
    job.status = "error";
    job.phase = "渲染启动失败";
    job.error = err.message;
    job.finishedAt = new Date().toISOString();
  });

  child.on("close", (code) => {
    if (tempEntryPath && fs.existsSync(tempEntryPath)) {
      fs.rmSync(tempEntryPath, { force: true });
    }
    if (code !== 0 || !fs.existsSync(renderTargetFile)) {
      job.finishedAt = new Date().toISOString();
      job.status = "error";
      job.phase = "渲染失败";
      job.error = job.logs.slice(-6).join("\n") || `渲染进程退出 (code ${code})`;
      return;
    }

    if (!needsSpeedPass) {
      job.finishedAt = new Date().toISOString();
      job.status = "done";
      job.phase = "导出完成！";
      job.progress = 100;
      touchProjectUpdated(rootDir, projectId);
      return;
    }

    // Apply synchronized whole-video speed pass (video setpts + pitch-preserving audio atempo)
    job.phase = `正在应用 ${speed.toFixed(2)}x 全局变速（画面+配音同步·保持原声调）...`;
    job.progress = Math.max(job.progress, 88);

    const ffmpegBin = findFfmpegBin(rootDir);
    const ptsExpr = `PTS/${speed.toFixed(4)}`;
    const atempo = buildAtempoChain(speed);
    const expectedOutSec = Math.max(1, (summary.durationSec[lang] || 60) / speed);

    const ffArgs = [
      "-y",
      "-i",
      renderTargetFile,
      "-filter_complex",
      `[0:v]setpts=${ptsExpr}[v];[0:a]${atempo}[a]`,
      "-map",
      "[v]",
      "-map",
      "[a]",
      "-r",
      String(projectFps),
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      outFile,
    ];

    const ffDir = ffmpegBin === "ffmpeg" ? rootDir : path.dirname(ffmpegBin);
    const ffEnv = {
      ...process.env,
      PATH: ffmpegBin === "ffmpeg" ? process.env.PATH : `${ffDir}${path.delimiter}${process.env.PATH || ""}`,
    };
    const ff = spawn(ffmpegBin, ffArgs, {
      cwd: ffDir,
      windowsHide: true,
      env: ffEnv,
    });

    const handleFfChunk = (chunk: Buffer) => {
      const text = chunk.toString("utf-8");
      const lines = text.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
      for (const line of lines) {
        if (line.includes("time=") || line.toLowerCase().includes("error")) {
          job.logs.push(`[ffmpeg] ${line}`);
          if (job.logs.length > 60) job.logs.shift();
        }
        const tSec = parseFfmpegTimeSec(line);
        if (tSec !== null) {
          const pct = Math.min(99, Math.max(88, Math.round(88 + (tSec / expectedOutSec) * 11)));
          job.progress = pct;
        }
      }
    };

    ff.stdout.on("data", handleFfChunk);
    ff.stderr.on("data", handleFfChunk);

    ff.on("error", (err) => {
      fs.rmSync(renderTargetFile, { force: true });
      job.finishedAt = new Date().toISOString();
      job.status = "error";
      job.phase = "全局变速处理失败";
      job.error = err.message;
    });

    ff.on("close", (ffCode) => {
      fs.rmSync(renderTargetFile, { force: true });
      job.finishedAt = new Date().toISOString();
      if (ffCode === 0 && fs.existsSync(outFile)) {
        job.status = "done";
        job.phase = `导出完成（已同步应用 ${speed.toFixed(2)}x 全局倍速）！`;
        job.progress = 100;
        touchProjectUpdated(rootDir, projectId);
      } else {
        job.status = "error";
        job.phase = "全局变速处理失败";
        job.error = job.logs.slice(-6).join("\n") || `ffmpeg 退出 (code ${ffCode})`;
      }
    });
  });

  return job;
}

export function getRenderJob(jobId: string): RenderJob | null {
  return jobs.get(jobId) || null;
}

export function openInExplorer(targetPath: string): void {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`路径不存在: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (process.platform === "win32") {
    const args = stat.isFile() ? [`/select,${resolved}`] : [resolved];
    spawn("explorer.exe", args, { detached: true, stdio: "ignore" }).unref();
  } else if (process.platform === "darwin") {
    const args = stat.isFile() ? ["-R", resolved] : [resolved];
    spawn("open", args, { detached: true, stdio: "ignore" }).unref();
  } else {
    const dir = stat.isFile() ? path.dirname(resolved) : resolved;
    spawn("xdg-open", [dir], { detached: true, stdio: "ignore" }).unref();
  }
}
