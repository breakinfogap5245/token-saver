import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import AdmZip from "adm-zip";

export interface StudioMeta {
  id: string;
  title: string;
  episode: string;
  importedAt: string;
  updatedAt: string;
  sourcePath?: string;
  coverGradient: string;
  playbackSpeed?: number;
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

const GRADIENTS = [
  "from-amber-600/80 via-orange-900/70 to-slate-950",
  "from-cyan-600/80 via-blue-900/70 to-slate-950",
  "from-emerald-600/80 via-teal-900/70 to-slate-950",
  "from-purple-600/80 via-indigo-900/70 to-slate-950",
  "from-rose-600/80 via-red-900/70 to-slate-950",
];

export function getProjectsDir(rootDir: string): string {
  const dir = path.join(rootDir, "projects");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function sanitizeId(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || `proj-${Date.now()}`;
}

export function detectEpisodeName(projectDir: string): string {
  const episodesDir = path.join(projectDir, "episodes");
  if (!fs.existsSync(episodesDir)) return "default";
  const dirs = fs
    .readdirSync(episodesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  return dirs[0] || "default";
}

export function inferProjectTitle(projectDir: string, episode: string): string {
  const publishPath = path.join(projectDir, "episodes", episode, "publish.md");
  if (fs.existsSync(publishPath)) {
    const firstLine = fs.readFileSync(publishPath, "utf-8").split(/\r?\n/)[0] || "";
    const cleaned = firstLine.replace(/^#+\s*/, "").replace(/\s*·\s*发布文案.*$/, "").trim();
    if (cleaned) return cleaned;
  }
  const labelsPath = path.join(projectDir, "src", "labels.ts");
  if (fs.existsSync(labelsPath)) {
    const content = fs.readFileSync(labelsPath, "utf-8");
    const m = content.match(/title:\s*["']([^"']+)["']/);
    if (m?.[1]) return m[1];
  }
  return episode;
}

export function parseSceneMap(projectDir: string): Map<string, { componentName: string; relPath: string }> {
  const result = new Map<string, { componentName: string; relPath: string }>();
  const episodeFile = path.join(projectDir, "src", "Episode.tsx");
  if (!fs.existsSync(episodeFile)) return result;

  const content = fs.readFileSync(episodeFile, "utf-8");

  // Parse imports: import { A, B } from "./scenes/opening";
  const compToPath = new Map<string, string>();
  const importRegex = /import\s+\{([^}]+)\}\s+from\s+["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = importRegex.exec(content)) !== null) {
    const names = m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
    const mod = m[2];
    if (mod.startsWith(".")) {
      let rel = path.posix.join("src", mod.replace(/^\.\//, ""));
      if (!rel.endsWith(".tsx") && !rel.endsWith(".ts")) {
        if (fs.existsSync(path.join(projectDir, rel + ".tsx"))) rel += ".tsx";
        else if (fs.existsSync(path.join(projectDir, rel + ".ts"))) rel += ".ts";
      }
      for (const n of names) compToPath.set(n, rel);
    }
  }

  // Parse SCENES map: const SCENES: ... = { shovel: ShovelScene, ... };
  const scenesBlock = content.match(/SCENES[^=]*=\s*\{([\s\S]*?)\};/);
  if (scenesBlock) {
    const entryRegex = /([a-zA-Z0-9_-]+)\s*:\s*([a-zA-Z0-9_]+)/g;
    let em: RegExpExecArray | null;
    while ((em = entryRegex.exec(scenesBlock[1])) !== null) {
      const sceneKey = em[1];
      const compName = em[2];
      const relPath = compToPath.get(compName) || "src/Episode.tsx";
      result.set(sceneKey, { componentName: compName, relPath });
    }
  }

  return result;
}

export function getHistoryFiles(projectDir: string, relPath: string): string[] {
  const historyDir = path.join(projectDir, ".history");
  if (!fs.existsSync(historyDir)) return [];
  const safeName = relPath.replace(/[\\/]/g, "__");
  return fs
    .readdirSync(historyDir)
    .filter((f) => f.startsWith(safeName + ".") && f.endsWith(".bak"))
    .sort()
    .reverse();
}

export function getProjectSummary(rootDir: string, id: string): ProjectSummary | null {
  const projectDir = path.join(getProjectsDir(rootDir), id);
  if (!fs.existsSync(projectDir)) return null;

  const metaPath = path.join(projectDir, "studio-meta.json");
  let meta: StudioMeta;
  if (fs.existsSync(metaPath)) {
    meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
  } else {
    const episode = detectEpisodeName(projectDir);
    meta = {
      id,
      title: inferProjectTitle(projectDir, episode),
      episode,
      importedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      coverGradient: GRADIENTS[0],
    };
  }

  const epDir = path.join(projectDir, "episodes", meta.episode);
  const langs: string[] = [];
  let lineCount = 0;
  const sceneLineCounts = new Map<string, number>();

  if (fs.existsSync(epDir)) {
    const scriptFiles = fs
      .readdirSync(epDir)
      .filter((f) => f.startsWith("script.") && f.endsWith(".json"))
      .sort();
    for (const f of scriptFiles) {
      const lang = f.replace(/^script\./, "").replace(/\.json$/, "");
      langs.push(lang);
      if (lineCount === 0) {
        try {
          const script = JSON.parse(fs.readFileSync(path.join(epDir, f), "utf-8"));
          lineCount = script.lines?.length || 0;
          for (const l of script.lines || []) {
            sceneLineCounts.set(l.scene, (sceneLineCounts.get(l.scene) || 0) + 1);
          }
        } catch {
          // ignore
        }
      }
    }
  }

  // Prefer zh first in langs ordering
  langs.sort((a, b) => (a === "zh" ? -1 : b === "zh" ? 1 : a.localeCompare(b)));

  const hasAudio: Record<string, boolean> = {};
  const durationSec: Record<string, number> = {};
  const hasRenderedMp4: Record<string, string | null> = {};

  for (const lang of langs) {
    const manifestPath = path.join(projectDir, "public", meta.episode, lang, "manifest.json");
    if (fs.existsSync(manifestPath)) {
      hasAudio[lang] = true;
      try {
        const m = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
        const total = (m.lines || []).reduce((acc: number, l: any) => acc + (l.duration || 0) + (l.gap || 0.25), 0) + 1.9;
        durationSec[lang] = Math.round(total);
      } catch {
        durationSec[lang] = 0;
      }
    } else {
      hasAudio[lang] = false;
      durationSec[lang] = 0;
    }

    const outDir = path.join(projectDir, "out");
    let mp4: string | null = null;
    if (fs.existsSync(outDir)) {
      const files = fs.readdirSync(outDir).filter((f) => f.toLowerCase().endsWith(`-${lang}.mp4`));
      if (files[0]) mp4 = path.join(outDir, files[0]);
    }
    hasRenderedMp4[lang] = mp4;
  }

  const sceneMap = parseSceneMap(projectDir);
  const scenes: SceneInfo[] = [];
  const orderedSceneKeys = Array.from(new Set([...sceneLineCounts.keys(), ...sceneMap.keys()]));
  for (const key of orderedSceneKeys) {
    const info = sceneMap.get(key);
    if (!info) continue;
    scenes.push({
      name: key,
      componentName: info.componentName,
      relPath: info.relPath,
      lineCount: sceneLineCounts.get(key) || 0,
      historyCount: getHistoryFiles(projectDir, info.relPath).length,
    });
  }

  return {
    id: meta.id,
    title: meta.title,
    episode: meta.episode,
    langs,
    lineCount,
    durationSec,
    hasAudio,
    hasRenderedMp4,
    scenes,
    importedAt: meta.importedAt,
    updatedAt: meta.updatedAt,
    sourcePath: meta.sourcePath,
    coverGradient: meta.coverGradient || GRADIENTS[0],
    playbackSpeed: typeof meta.playbackSpeed === "number" && Number.isFinite(meta.playbackSpeed) ? meta.playbackSpeed : 1,
  };
}

export function listProjects(rootDir: string): ProjectSummary[] {
  const dir = getProjectsDir(rootDir);
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."));
  const list: ProjectSummary[] = [];
  for (const e of entries) {
    const summary = getProjectSummary(rootDir, e.name);
    if (summary) list.push(summary);
  }
  return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function syncProjectRegistry(rootDir: string): void {
  const projectsDir = getProjectsDir(rootDir);
  const entries = fs
    .readdirSync(projectsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(projectsDir, d.name, "src", "Episode.tsx")))
    .map((d) => d.name)
    .sort();

  const genDir = path.join(rootDir, "src", "generated");
  fs.mkdirSync(genDir, { recursive: true });

  const lines = [
    "// Auto-generated by server/projects.ts. Do not edit manually.",
    "export const PROJECT_LOADERS: Record<string, () => Promise<{ Episode: any; buildTimeline: any; theme?: any }>> = {",
    ...entries.map((id) => {
      const hasTheme = fs.existsSync(path.join(projectsDir, id, "src", "theme.ts"));
      if (hasTheme) {
        return `  ${JSON.stringify(id)}: async () => { const [ep, theme] = await Promise.all([import("../../projects/${id}/src/Episode"), import("../../projects/${id}/src/theme")]); return { Episode: ep.Episode, buildTimeline: ep.buildTimeline, theme }; },`;
      }
      return `  ${JSON.stringify(id)}: async () => { const ep = await import("../../projects/${id}/src/Episode"); return { Episode: ep.Episode, buildTimeline: ep.buildTimeline }; },`;
    }),
    "};",
    "",
  ];

  const outPath = path.join(genDir, "projectRegistry.ts");
  const nextContent = lines.join("\n");
  if (!fs.existsSync(outPath) || fs.readFileSync(outPath, "utf-8") !== nextContent) {
    fs.writeFileSync(outPath, nextContent, "utf-8");
  }
}

function copyFilteredDir(src: string, dest: string): void {
  const skip = new Set(["node_modules", ".venv", ".git", "__pycache__"]);
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyFilteredDir(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function locateValidProjectRoot(dir: string): string | null {
  if (fs.existsSync(path.join(dir, "src", "Episode.tsx")) && fs.existsSync(path.join(dir, "episodes"))) {
    return dir;
  }
  const subdirs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "__MACOSX");
  if (subdirs.length === 1) {
    return locateValidProjectRoot(path.join(dir, subdirs[0].name));
  }
  return null;
}

export function importFromFolder(rootDir: string, sourceFolder: string, customTitle?: string): ProjectSummary {
  const resolved = path.resolve(sourceFolder.trim().replace(/^["']|["']$/g, ""));
  if (!fs.existsSync(resolved)) {
    throw new Error(`找不到文件夹：${resolved}`);
  }
  const validRoot = locateValidProjectRoot(resolved);
  if (!validRoot) {
    throw new Error("未识别到有效的视频项目结构（需要包含 src/Episode.tsx 和 episodes/ 目录）。");
  }

  const episode = detectEpisodeName(validRoot);
  const title = customTitle?.trim() || inferProjectTitle(validRoot, episode);
  const baseId = sanitizeId(episode || path.basename(validRoot));
  const projectsDir = getProjectsDir(rootDir);

  let id = baseId;
  let counter = 2;
  while (fs.existsSync(path.join(projectsDir, id))) {
    id = `${baseId}-${counter++}`;
  }

  const targetDir = path.join(projectsDir, id);
  copyFilteredDir(validRoot, targetDir);

  const meta: StudioMeta = {
    id,
    title,
    episode,
    importedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    sourcePath: validRoot,
    coverGradient: GRADIENTS[Math.abs(id.split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % GRADIENTS.length],
  };
  fs.writeFileSync(path.join(targetDir, "studio-meta.json"), JSON.stringify(meta, null, 2), "utf-8");

  syncProjectRegistry(rootDir);
  const summary = getProjectSummary(rootDir, id);
  if (!summary) throw new Error("导入后读取项目失败");
  return summary;
}

export function importFromZip(rootDir: string, zipBuffer: Buffer, filename: string): ProjectSummary {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-import-"));
  try {
    const zip = new AdmZip(zipBuffer);
    zip.extractAllTo(tmpDir, true);
    const fallbackTitle = filename.replace(/\.zip$/i, "");
    const summary = importFromFolder(rootDir, tmpDir);
    if (summary.title === summary.episode && fallbackTitle) {
      renameProject(rootDir, summary.id, fallbackTitle);
      return getProjectSummary(rootDir, summary.id)!;
    }
    return summary;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function renameProject(rootDir: string, id: string, title: string): void {
  const metaPath = path.join(getProjectsDir(rootDir), id, "studio-meta.json");
  if (!fs.existsSync(metaPath)) return;
  const meta: StudioMeta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
  meta.title = title.trim() || meta.title;
  meta.updatedAt = new Date().toISOString();
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf-8");
}

function safeRemoveDir(targetDir: string, projectsRoot: string): void {
  if (!fs.existsSync(targetDir)) return;
  try {
    fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 120 });
    return;
  } catch {
    // Windows may transiently hold a file handle (AV scanner / media stream) -> move out of projects list to .trash
    const trashDir = path.join(projectsRoot, ".trash");
    fs.mkdirSync(trashDir, { recursive: true });
    const moved = path.join(trashDir, `${path.basename(targetDir)}-${Date.now().toString(36)}`);
    try {
      fs.renameSync(targetDir, moved);
      setTimeout(() => {
        try {
          fs.rmSync(moved, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        } catch {
          // ignore
        }
      }, 1500);
      return;
    } catch {
      // Last resort: remove studio-meta.json so it no longer appears in the library and retry rmSync
      try {
        const meta = path.join(targetDir, "studio-meta.json");
        if (fs.existsSync(meta)) fs.rmSync(meta, { force: true });
      } catch {
        // ignore
      }
      try {
        fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 });
      } catch {
        // ignore remaining locked file
      }
    }
  }
}

export function deleteProject(rootDir: string, id: string): void {
  const projectsDir = getProjectsDir(rootDir);
  const targetDir = path.join(projectsDir, id);
  safeRemoveDir(targetDir, projectsDir);
  syncProjectRegistry(rootDir);
}

export function setProjectPlaybackSpeed(rootDir: string, id: string, speed: number): number {
  const metaPath = path.join(getProjectsDir(rootDir), id, "studio-meta.json");
  const clamped = Math.max(0.5, Math.min(2.5, Number((Number(speed) || 1).toFixed(2))));
  if (!fs.existsSync(metaPath)) return clamped;
  try {
    const meta: StudioMeta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
    meta.playbackSpeed = clamped;
    meta.updatedAt = new Date().toISOString();
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf-8");
  } catch {
    // ignore
  }
  return clamped;
}

function copyFileIfChanged(srcFile: string, dstFile: string): void {
  if (!fs.existsSync(srcFile)) return;
  try {
    const sStat = fs.statSync(srcFile);
    if (!sStat.isFile()) return;
    if (fs.existsSync(dstFile)) {
      const dStat = fs.statSync(dstFile);
      if (dStat.size === sStat.size && Math.abs(dStat.mtimeMs - sStat.mtimeMs) < 50) {
        return;
      }
    }
    fs.mkdirSync(path.dirname(dstFile), { recursive: true });
    fs.copyFileSync(srcFile, dstFile);
    try {
      fs.utimesSync(dstFile, sStat.atime, sStat.mtime);
    } catch {
      // ignore mtime errors
    }
  } catch {
    // ignore single-file sync errors
  }
}

function syncDirFilesIfChanged(srcDir: string, dstDir: string, allowedExts?: Set<string>, skipNames?: Set<string>): void {
  if (!fs.existsSync(srcDir)) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(srcDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (skipNames?.has(ent.name)) continue;
    const s = path.join(srcDir, ent.name);
    const d = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      syncDirFilesIfChanged(s, d, allowedExts, skipNames);
    } else if (ent.isFile()) {
      if (allowedExts && !allowedExts.has(path.extname(ent.name).toLowerCase())) continue;
      copyFileIfChanged(s, d);
    }
  }
}

export function syncProjectBackToSource(projectDir: string, sourcePath: string, episode: string): void {
  if (!sourcePath || !fs.existsSync(sourcePath)) return;
  if (path.resolve(projectDir) === path.resolve(sourcePath)) return;
  try {
    // 1. Sync episodes/<episode>/ (script.*.json, publish.md, etc.)
    syncDirFilesIfChanged(
      path.join(projectDir, "episodes", episode),
      path.join(sourcePath, "episodes", episode),
      new Set([".json", ".md", ".txt"])
    );
    // 2. Sync public/<episode>/<lang>/ (manifest.json + TTS mp3s, skipping heavy raw media/ folder)
    const epPublic = path.join(projectDir, "public", episode);
    if (fs.existsSync(epPublic)) {
      for (const ent of fs.readdirSync(epPublic, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name === "media") continue;
        syncDirFilesIfChanged(
          path.join(epPublic, ent.name),
          path.join(sourcePath, "public", episode, ent.name),
          new Set([".json", ".mp3", ".wav", ".vtt", ".srt"])
        );
      }
    }
    // 3. Sync src/ code edits (scenes, labels, Episode.tsx, theme.ts, etc.)
    syncDirFilesIfChanged(
      path.join(projectDir, "src"),
      path.join(sourcePath, "src"),
      new Set([".ts", ".tsx", ".js", ".jsx", ".css", ".json"]),
      new Set(["node_modules", ".git", ".history"])
    );
    // 4. Sync optional studio override files
    for (const extra of ["element-overrides.json", "audio-layers.json"]) {
      copyFileIfChanged(path.join(projectDir, extra), path.join(sourcePath, extra));
    }
  } catch {
    // non-fatal background sync
  }
}

export function touchProjectUpdated(rootDir: string, id: string): void {
  const projectDir = path.join(getProjectsDir(rootDir), id);
  const metaPath = path.join(projectDir, "studio-meta.json");
  if (!fs.existsSync(metaPath)) return;
  try {
    const meta: StudioMeta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
    meta.updatedAt = new Date().toISOString();
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf-8");
    if (meta.sourcePath) {
      syncProjectBackToSource(projectDir, meta.sourcePath, meta.episode || detectEpisodeName(projectDir));
    }
  } catch {
    // ignore
  }
}
