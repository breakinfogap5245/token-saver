import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { loadSettings, saveSettings } from "./settings";
import {
  deleteProject,
  getProjectsDir,
  getProjectSummary,
  importFromFolder,
  importFromZip,
  listProjects,
  renameProject,
  setProjectPlaybackSpeed,
  syncProjectRegistry,
  touchProjectUpdated,
} from "./projects";
import { cancelTtsJob, getTtsJob, previewVoice, runTtsForProject, startFullTtsJob } from "./tts-runner";
import { editSceneWithGemini, getSceneSource, listGeminiModels, testGeminiConnection, undoSceneEdit } from "./gemini";
import { resolveCanvasText, undoFileEdit, updateCanvasText } from "./labels-editor";
import { getRenderJob, openInExplorer, startRenderJob } from "./render-manager";
import {
  autoGenerateTransitionSfx,
  BUILTIN_SFX_PRESETS,
  ensureBuiltinSfx,
  getBuiltinSfxDir,
  loadAudioLayers,
  saveAudioLayers,
  saveUploadedAudio,
} from "./sfx-manager";
import {
  deleteWebProject,
  editWebProjectText,
  ensureWebPreviewServer,
  exportWebProjectZip,
  exportWebRecordingMp4,
  getWebBuildJob,
  getWebProject,
  importWebFiles,
  importWebZip,
  linkLocalWebFolder,
  listWebProjectSourceFiles,
  listWebProjects,
  locateWebElementFile,
  pickLocalFolderDialog,
  renameWebProject,
  replaceWebProjectImage,
  startWebProjectRebuild,
  undoWebProjectText,
} from "./web-projects";
import { editWebElementWithGemini } from "./web-gemini";
import {
  getConnectorInstallJob,
  launchConnectorLogin,
  listMcpTools,
  listOfficialCliConnectors,
  runExternalAiTool,
  startConnectorInstall,
} from "./external-tools";
import {
  checkForUpdate,
  getAppVersion,
  getDefaultGithubRepo,
  getUpdateDownloadStatus,
  startUpdateDownload,
} from "./updater";

let activeProjectId: string | null = null;

function readBodyBuffer(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req: IncomingMessage): Promise<any> {
  const buf = await readBodyBuffer(req);
  if (buf.length === 0) return {};
  return JSON.parse(buf.toString("utf-8"));
}

function sendJson(res: ServerResponse, status: number, data: any): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".mp4": "video/mp4",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
  };
  return map[ext] || "application/octet-stream";
}

function serveStaticFileWithRange(req: IncomingMessage, res: ServerResponse, filePath: string): void {
  try {
    const stat = fs.statSync(filePath);
    const mime = getMimeType(filePath);
    res.setHeader("Content-Type", mime);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "no-store, must-revalidate");

    if (stat.size <= 0) {
      res.statusCode = 200;
      res.setHeader("Content-Length", "0");
      res.end();
      return;
    }

    const isHead = (req.method || "GET").toUpperCase() === "HEAD";
    const range = req.headers.range;
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      if (m) {
        const start = Number(m[1]);
        const end = Math.min(stat.size - 1, m[2] ? Number(m[2]) : stat.size - 1);
        if (isNaN(start) || isNaN(end) || start < 0 || start > end || start >= stat.size) {
          res.statusCode = 416;
          res.setHeader("Content-Range", `bytes */${stat.size}`);
          res.end();
          return;
        }
        res.statusCode = 206;
        res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
        res.setHeader("Content-Length", String(end - start + 1));
        if (isHead) {
          res.end();
          return;
        }
        const stream = fs.createReadStream(filePath, { start, end });
        stream.on("error", () => {
          if (!res.writableEnded) res.end();
        });
        stream.pipe(res);
        return;
      }
    }
    res.statusCode = 200;
    res.setHeader("Content-Length", String(stat.size));
    if (isHead) {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on("error", () => {
      if (!res.writableEnded) res.end();
    });
    stream.pipe(res);
  } catch {
    if (!res.headersSent) res.statusCode = 404;
    if (!res.writableEnded) res.end();
  }
}

export function studioApiPlugin(rootDir: string): Plugin {
  return {
    name: "video-studio-api",
    buildStart() {
      syncProjectRegistry(rootDir);
    },
    configureServer(server) {
      syncProjectRegistry(rootDir);

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || "/";
        const parsed = new URL(rawUrl, "http://127.0.0.1");
        const pathname = decodeURIComponent(parsed.pathname);
        const method = (req.method || "GET").toUpperCase();

        // 1. Serve built-in studio SFX (__studio_sfx__/*.wav)
        if (method === "GET" && pathname.startsWith("/__studio_sfx__/")) {
          ensureBuiltinSfx(rootDir);
          const fn = path.basename(pathname.split("?")[0]);
          const full = path.join(getBuiltinSfxDir(rootDir), fn);
          if (fs.existsSync(full) && fs.statSync(full).isFile()) {
            serveStaticFileWithRange(req, res, full);
            return;
          }
        }

        // 2. Serve project audio/assets for Remotion staticFile() compatibility
        // Matches /<episode>/<lang>/<file> (e.g. /loulan/zh/000.mp3) and /<episode>/video.mp4
        if ((method === "GET" || method === "HEAD") && !pathname.startsWith("/api/") && !pathname.startsWith("/src/") && !pathname.startsWith("/node_modules/") && !pathname.startsWith("/@")) {
          const projectsDir = getProjectsDir(rootDir);
          const candidates: string[] = [];
          if (activeProjectId) candidates.push(activeProjectId);
          for (const d of fs.readdirSync(projectsDir, { withFileTypes: true })) {
            if (d.isDirectory() && d.name !== activeProjectId) candidates.push(d.name);
          }
          const relAsset = pathname.replace(/^\/+/, "").split("?")[0];
          for (const pid of candidates) {
            const full = path.join(projectsDir, pid, "public", relAsset);
            if (full.startsWith(path.join(projectsDir, pid, "public")) && fs.existsSync(full) && fs.statSync(full).isFile()) {
              serveStaticFileWithRange(req, res, full);
              return;
            }
          }
        }

        if (!pathname.startsWith("/api/")) {
          next();
          return;
        }

        try {
          // GET /api/health
          if (pathname === "/api/health" && method === "GET") {
            return sendJson(res, 200, { ok: true, rootDir });
          }

          // POST /api/system/pick-folder (native OS folder picker)
          if (pathname === "/api/system/pick-folder" && method === "POST") {
            const folderPath = await pickLocalFolderDialog();
            return sendJson(res, 200, { folderPath });
          }

          // ==================== External CLI / MCP Tools APIs ====================
          if (pathname === "/api/external-tools/connectors" && method === "GET") {
            const connectors = await listOfficialCliConnectors();
            return sendJson(res, 200, { connectors });
          }

          const connInstallMatch = pathname.match(/^\/api\/external-tools\/connectors\/([^/]+)\/install$/);
          if (connInstallMatch && method === "POST") {
            const job = startConnectorInstall(decodeURIComponent(connInstallMatch[1]));
            return sendJson(res, 200, { job });
          }

          const connLoginMatch = pathname.match(/^\/api\/external-tools\/connectors\/([^/]+)\/login$/);
          if (connLoginMatch && method === "POST") {
            const resLogin = await launchConnectorLogin(decodeURIComponent(connLoginMatch[1]));
            return sendJson(res, 200, resLogin);
          }

          const connJobMatch = pathname.match(/^\/api\/external-tools\/install-job\/([^/]+)$/);
          if (connJobMatch && method === "GET") {
            const job = getConnectorInstallJob(decodeURIComponent(connJobMatch[1]));
            if (!job) return sendJson(res, 404, { error: "安装任务不存在" });
            return sendJson(res, 200, { job });
          }

          if (pathname === "/api/external-tools/mcp-list" && method === "POST") {
            const body = await readJsonBody(req);
            const tools = await listMcpTools(body.tool);
            return sendJson(res, 200, { tools });
          }

          // ==================== App Version & GitHub Auto-Update APIs ====================
          if (pathname === "/api/app/info" && method === "GET") {
            const settings = loadSettings(rootDir);
            return sendJson(res, 200, {
              version: getAppVersion(),
              githubRepo: settings.githubRepo || getDefaultGithubRepo(),
              defaultGithubRepo: getDefaultGithubRepo(),
              platform: process.platform,
            });
          }

          if (pathname === "/api/app/check-update" && method === "POST") {
            const body = await readJsonBody(req);
            const settings = loadSettings(rootDir);
            const repo = (body.repo ?? settings.githubRepo ?? "").trim();
            const result = await checkForUpdate(repo);
            return sendJson(res, 200, result);
          }

          if (pathname === "/api/app/download-update" && method === "POST") {
            const body = await readJsonBody(req);
            if (!body.downloadUrl) {
              return sendJson(res, 400, { error: "缺少 downloadUrl 参数" });
            }
            const status = startUpdateDownload(body.downloadUrl, body.assetName);
            return sendJson(res, 200, status);
          }

          if (pathname === "/api/app/update-status" && method === "GET") {
            return sendJson(res, 200, getUpdateDownloadStatus());
          }

          // ==================== Web Studio APIs ====================
          if (pathname === "/api/web/projects" && method === "GET") {
            return sendJson(res, 200, { projects: listWebProjects(rootDir) });
          }

          if (pathname === "/api/web/projects/link-folder" && method === "POST") {
            const body = await readJsonBody(req);
            const project = linkLocalWebFolder(rootDir, body.folderPath || "", body.title);
            return sendJson(res, 200, { project });
          }

          if (pathname === "/api/web/projects/import-zip" && method === "POST") {
            const filename = parsed.searchParams.get("filename") || "web-project.zip";
            const buf = await readBodyBuffer(req);
            const project = importWebZip(rootDir, buf, filename);
            return sendJson(res, 200, { project });
          }

          if (pathname === "/api/web/projects/import-files" && method === "POST") {
            const body = await readJsonBody(req);
            const project = importWebFiles(rootDir, body.title || "web-page", body.files || []);
            return sendJson(res, 200, { project });
          }

          const webBuildMatch = pathname.match(/^\/api\/web\/build\/([^/]+)$/);
          if (webBuildMatch && method === "GET") {
            const job = getWebBuildJob(decodeURIComponent(webBuildMatch[1]));
            if (!job) return sendJson(res, 404, { error: "构建任务不存在" });
            return sendJson(res, 200, { job });
          }

          const webProjMatch = pathname.match(/^\/api\/web\/projects\/([^/]+)(?:\/(.*))?$/);
          if (webProjMatch) {
            const webId = decodeURIComponent(webProjMatch[1]);
            const sub = webProjMatch[2] || "";

            if (!sub && method === "GET") {
              const project = getWebProject(rootDir, webId);
              if (!project) return sendJson(res, 404, { error: "网页项目不存在" });
              return sendJson(res, 200, { project });
            }
            if (!sub && method === "PATCH") {
              const body = await readJsonBody(req);
              const project = renameWebProject(rootDir, webId, body.title || "");
              return sendJson(res, 200, { project });
            }
            if (!sub && method === "DELETE") {
              deleteWebProject(rootDir, webId);
              return sendJson(res, 200, { ok: true });
            }
            if (sub === "preview" && method === "POST") {
              const info = await ensureWebPreviewServer(rootDir, webId);
              const project = getWebProject(rootDir, webId);
              return sendJson(res, 200, { ...info, project });
            }
            if (sub === "edit-text" && method === "POST") {
              const body = await readJsonBody(req);
              const result = editWebProjectText(rootDir, webId, {
                rawText: body.rawText || "",
                renderedText: body.renderedText,
                newText: body.newText ?? "",
              });
              const project = getWebProject(rootDir, webId);
              return sendJson(res, 200, { ...result, project });
            }
            if (sub === "undo" && method === "POST") {
              const result = undoWebProjectText(rootDir, webId);
              const project = getWebProject(rootDir, webId);
              return sendJson(res, 200, { ...result, project });
            }
            if (sub === "rebuild" && method === "POST") {
              const job = startWebProjectRebuild(rootDir, webId);
              return sendJson(res, 200, { job });
            }
            if (sub === "replace-image" && method === "POST") {
              const body = await readJsonBody(req);
              const result = replaceWebProjectImage(rootDir, webId, {
                imageSrc: body.imageSrc || "",
                resolvedSrc: body.resolvedSrc,
                filename: body.filename || "image.png",
                contentBase64: body.contentBase64 || "",
              });
              const project = getWebProject(rootDir, webId);
              return sendJson(res, 200, { ...result, project });
            }
            if (sub === "files" && method === "GET") {
              return sendJson(res, 200, { files: listWebProjectSourceFiles(rootDir, webId) });
            }
            if (sub === "locate-element" && method === "POST") {
              const body = await readJsonBody(req);
              return sendJson(res, 200, locateWebElementFile(rootDir, webId, body.element || {}));
            }
            if (sub === "ai-edit" && method === "POST") {
              const body = await readJsonBody(req);
              const result = await editWebElementWithGemini(rootDir, webId, {
                instruction: body.instruction || "",
                relPath: body.relPath,
                element: body.element,
                referenceImages: Array.isArray(body.referenceImages) ? body.referenceImages : undefined,
                autoRebuild: body.autoRebuild,
              });
              const project = getWebProject(rootDir, webId);
              return sendJson(res, 200, { ...result, project });
            }
            if (sub === "run-external-tool" && method === "POST") {
              const body = await readJsonBody(req);
              const settings = loadSettings(rootDir);
              const tool = (settings.externalTools || []).find((t) => t.id === body.toolId);
              if (!tool) return sendJson(res, 404, { error: "未找到对应的外部 CLI/MCP 工具，请先在设置中保存。" });
              const gen = await runExternalAiTool(rootDir, tool, {
                prompt: body.prompt || "",
                width: body.width,
                height: body.height,
                referenceImage: body.referenceImage || null,
              });
              const replaced = replaceWebProjectImage(rootDir, webId, {
                imageSrc: body.imageSrc || "",
                resolvedSrc: body.resolvedSrc,
                filename: gen.filename,
                contentBase64: gen.imageBase64,
              });
              const project = getWebProject(rootDir, webId);
              return sendJson(res, 200, { ...replaced, logs: gen.logs, project });
            }
            if (sub === "export-zip" && method === "GET") {
              const { filename, buffer } = exportWebProjectZip(rootDir, webId);
              res.statusCode = 200;
              res.setHeader("Content-Type", "application/zip");
              res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
              res.setHeader("Content-Length", String(buffer.length));
              res.end(buffer);
              return;
            }
            if (sub === "export-recording" && method === "POST") {
              const buf = await readBodyBuffer(req);
              const crop = {
                rx: parsed.searchParams.has("rx") ? Number(parsed.searchParams.get("rx")) : undefined,
                ry: parsed.searchParams.has("ry") ? Number(parsed.searchParams.get("ry")) : undefined,
                rw: parsed.searchParams.has("rw") ? Number(parsed.searchParams.get("rw")) : undefined,
                rh: parsed.searchParams.has("rh") ? Number(parsed.searchParams.get("rh")) : undefined,
                x: Number(parsed.searchParams.get("x") || 0),
                y: Number(parsed.searchParams.get("y") || 0),
                w: Number(parsed.searchParams.get("w") || 0),
                h: Number(parsed.searchParams.get("h") || 0),
              };
              const result = await exportWebRecordingMp4(rootDir, webId, buf, crop);
              return sendJson(res, 200, result);
            }
          }

          // GET/PUT /api/settings
          if (pathname === "/api/settings" && method === "GET") {
            return sendJson(res, 200, loadSettings(rootDir));
          }
          if (pathname === "/api/settings" && method === "PUT") {
            const body = await readJsonBody(req);
            return sendJson(res, 200, saveSettings(rootDir, body));
          }

          // POST /api/gemini/models
          if (pathname === "/api/gemini/models" && method === "POST") {
            const body = await readJsonBody(req);
            const cur = loadSettings(rootDir);
            const models = await listGeminiModels(body.apiKey || cur.geminiApiKey, body.baseUrl || cur.geminiBaseUrl);
            return sendJson(res, 200, { models });
          }

          // POST /api/gemini/test
          if (pathname === "/api/gemini/test" && method === "POST") {
            const body = await readJsonBody(req);
            const cur = loadSettings(rootDir);
            const reply = await testGeminiConnection(
              body.apiKey || cur.geminiApiKey,
              body.baseUrl || cur.geminiBaseUrl,
              body.model || cur.geminiModel
            );
            return sendJson(res, 200, { ok: true, reply });
          }

          // GET /api/sfx-presets
          if (pathname === "/api/sfx-presets" && method === "GET") {
            ensureBuiltinSfx(rootDir);
            return sendJson(res, 200, { presets: BUILTIN_SFX_PRESETS });
          }

          // GET /api/projects
          if (pathname === "/api/projects" && method === "GET") {
            return sendJson(res, 200, { projects: listProjects(rootDir) });
          }

          // POST /api/projects/import-folder
          if (pathname === "/api/projects/import-folder" && method === "POST") {
            const body = await readJsonBody(req);
            const summary = importFromFolder(rootDir, body.folderPath || "", body.title);
            activeProjectId = summary.id;
            return sendJson(res, 200, { project: summary });
          }

          // POST /api/projects/import-zip (raw zip body + ?filename=xxx.zip)
          if (pathname === "/api/projects/import-zip" && method === "POST") {
            const filename = parsed.searchParams.get("filename") || "imported-project.zip";
            const buf = await readBodyBuffer(req);
            const summary = importFromZip(rootDir, buf, filename);
            activeProjectId = summary.id;
            return sendJson(res, 200, { project: summary });
          }

          // POST /api/tts/preview
          if (pathname === "/api/tts/preview" && method === "POST") {
            const body = await readJsonBody(req);
            const mp3 = await previewVoice(rootDir, {
              text: body.text || "你好，这是语音试听效果。",
              voice: body.voice || "zh-CN-YunxiNeural",
              rate: body.rate || "+0%",
              speaker: body.speaker || "host",
              lang: body.lang || "zh",
            });
            res.statusCode = 200;
            res.setHeader("Content-Type", "audio/mpeg");
            res.setHeader("Cache-Control", "no-store");
            res.end(mp3);
            return;
          }

          // POST /api/open-folder
          if (pathname === "/api/open-folder" && method === "POST") {
            const body = await readJsonBody(req);
            openInExplorer(body.targetPath);
            return sendJson(res, 200, { ok: true });
          }

          // GET /api/render/:jobId
          const renderStatusMatch = pathname.match(/^\/api\/render\/([^/]+)$/);
          if (renderStatusMatch && method === "GET") {
            const job = getRenderJob(renderStatusMatch[1]);
            if (!job) return sendJson(res, 404, { error: "找不到导出任务" });
            return sendJson(res, 200, job);
          }

          // Project-scoped routes: /api/projects/:id/...
          const projMatch = pathname.match(/^\/api\/projects\/([^/]+)(?:\/(.*))?$/);
          if (projMatch) {
            const projectId = projMatch[1];
            const sub = projMatch[2] || "";
            const projectDir = path.join(getProjectsDir(rootDir), projectId);

            if (!sub && method === "GET") {
              const summary = getProjectSummary(rootDir, projectId);
              if (!summary) return sendJson(res, 404, { error: "项目不存在" });
              activeProjectId = projectId;
              return sendJson(res, 200, { project: summary });
            }

            if (!sub && method === "PATCH") {
              const body = await readJsonBody(req);
              if (body.title) renameProject(rootDir, projectId, body.title);
              return sendJson(res, 200, { project: getProjectSummary(rootDir, projectId) });
            }

            if (!sub && method === "DELETE") {
              deleteProject(rootDir, projectId);
              if (activeProjectId === projectId) activeProjectId = null;
              return sendJson(res, 200, { ok: true });
            }

            const summary = getProjectSummary(rootDir, projectId);
            if (!summary) return sendJson(res, 404, { error: "项目不存在" });
            activeProjectId = projectId;

            // GET/PUT /api/projects/:id/script/:lang
            const scriptMatch = sub.match(/^script\/([^/]+)$/);
            if (scriptMatch) {
              const lang = scriptMatch[1];
              const scriptPath = path.join(projectDir, "episodes", summary.episode, `script.${lang}.json`);
              const manifestPath = path.join(projectDir, "public", summary.episode, lang, "manifest.json");
              if (method === "GET") {
                const script = fs.existsSync(scriptPath) ? JSON.parse(fs.readFileSync(scriptPath, "utf-8")) : null;
                const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf-8")) : null;
                return sendJson(res, 200, { script, manifest });
              }
              if (method === "PUT") {
                const body = await readJsonBody(req);
                fs.writeFileSync(scriptPath, JSON.stringify(body.script, null, 2), "utf-8");
                touchProjectUpdated(rootDir, projectId);
                return sendJson(res, 200, { ok: true });
              }
            }

            // POST /api/projects/:id/tts-cancel
            if (sub === "tts-cancel" && method === "POST") {
              const body = await readJsonBody(req);
              const lang = body.lang || summary.langs[0] || "zh";
              return sendJson(res, 200, { job: cancelTtsJob(projectId, lang) });
            }

            // GET /api/sfx-presets
          if (pathname === "/api/sfx-presets" && method === "GET") {
            ensureBuiltinSfx(rootDir);
            return sendJson(res, 200, { presets: BUILTIN_SFX_PRESETS });
          }

          // GET /api/projects/:id/tts-status/:lang
            const ttsStatusMatch = sub.match(/^tts-status\/([^/]+)$/);
            if (ttsStatusMatch && method === "GET") {
              const lang = ttsStatusMatch[1];
              return sendJson(res, 200, { job: getTtsJob(projectId, lang) });
            }

            // POST /api/projects/:id/tts
            if (sub === "tts" && method === "POST") {
              const body = await readJsonBody(req);
              const lang = body.lang || summary.langs[0] || "zh";
              if (body.script) {
                const scriptPath = path.join(projectDir, "episodes", summary.episode, `script.${lang}.json`);
                fs.writeFileSync(scriptPath, JSON.stringify(body.script, null, 2), "utf-8");
              }
              if (typeof body.lineIndex === "number") {
                const manifest = await runTtsForProject(
                  rootDir,
                  projectDir,
                  summary.episode,
                  lang,
                  body.lineIndex
                );
                touchProjectUpdated(rootDir, projectId);
                return sendJson(res, 200, { manifest, project: getProjectSummary(rootDir, projectId) });
              }
              const job = startFullTtsJob(rootDir, projectId, projectDir, summary.episode, lang, () => {
                touchProjectUpdated(rootDir, projectId);
              });
              return sendJson(res, 200, { job });
            }

            // GET /api/sfx-presets
          if (pathname === "/api/sfx-presets" && method === "GET") {
            ensureBuiltinSfx(rootDir);
            return sendJson(res, 200, { presets: BUILTIN_SFX_PRESETS });
          }

          // GET /api/projects/:id/scenes/:sceneName
            const sceneMatch = sub.match(/^scenes\/([^/]+)$/);
            if (sceneMatch && method === "GET") {
              const scene = getSceneSource(rootDir, projectId, sceneMatch[1]);
              return sendJson(res, 200, {
                sceneName: scene.sceneName,
                componentName: scene.componentName,
                relPath: scene.relPath,
                code: scene.code,
                historyCount: scene.historyCount,
              });
            }

            // POST /api/projects/:id/cues-action (split, split-all, merge-next, delete-cue, delete-line)
            if (sub === "cues-action" && method === "POST") {
              const body = await readJsonBody(req);
              const lang = body.lang || summary.langs[0] || "zh";
              const action = String(body.action || "");
              const manifestPath = path.join(projectDir, "public", summary.episode, lang, "manifest.json");
              const scriptPath = path.join(projectDir, "episodes", summary.episode, `script.${lang}.json`);
              if (!fs.existsSync(manifestPath)) return sendJson(res, 404, { error: "尚未生成字幕时间轴" });

              const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
              let script = fs.existsSync(scriptPath) ? JSON.parse(fs.readFileSync(scriptPath, "utf-8")) : null;

              const cleanPiece = (t: string) => t.trim().replace(/^[，。！？；：、,.;:\s]+|[，。、；：,.;:\s]+$/g, "").trim();

              const splitCueObject = (cue: any, parts: string[]) => {
                const valid = parts.map(cleanPiece).filter(Boolean);
                if (valid.length <= 1) return [cue];
                const start = Number(cue.start) || 0;
                const end = Number(cue.end) || start + 1;
                const totalDur = Math.max(0.2, end - start);
                const totalChars = valid.reduce((a, b) => a + Math.max(1, b.length), 0);
                let cur = start;
                return valid.map((txt, idx) => {
                  const share = (Math.max(1, txt.length) / totalChars) * totalDur;
                  const nextEnd = idx === valid.length - 1 ? end : Number((cur + share).toFixed(3));
                  const item = { start: Number(cur.toFixed(3)), end: nextEnd, text: txt };
                  cur = nextEnd;
                  return item;
                });
              };

              const ensureEmptyCueGuardInEpisode = () => {
                const epFile = path.join(projectDir, "src", "Episode.tsx");
                if (!fs.existsSync(epFile)) return;
                const code = fs.readFileSync(epFile, "utf-8");
                if (code.includes("!cue?.text") || code.includes("!cue.text")) return;
                const patched = code.replace(
                  /(const\s+co\s*=\s*line\.speaker\s*===\s*["']cohost["'];)/,
                  `if (!cue || !cue.text?.trim()) return null;\n  $1`
                );
                if (patched !== code) {
                  fs.writeFileSync(epFile, patched, "utf-8");
                }
              };

              if (action === "split-all") {
                const sepRegex = lang === "zh" ? /[，。！？；：…]+/ : /(?<=[.!?;,])\s+/;
                for (const mLine of manifest.lines || []) {
                  const nextCues: any[] = [];
                  for (const cue of mLine.cues || []) {
                    if (!cue.text?.trim()) {
                      nextCues.push(cue);
                      continue;
                    }
                    const pieces = String(cue.text).split(sepRegex).map(cleanPiece).filter(Boolean);
                    if (pieces.length > 1) {
                      nextCues.push(...splitCueObject(cue, pieces));
                    } else {
                      nextCues.push({ ...cue, text: cleanPiece(String(cue.text)) });
                    }
                  }
                  mLine.cues = nextCues;
                }
              } else if (action === "split") {
                const lineIndex = Number(body.lineIndex);
                const cueIndex = Number(body.cueIndex);
                const mLine = manifest.lines?.[lineIndex];
                const cue = mLine?.cues?.[cueIndex];
                if (!cue) return sendJson(res, 404, { error: "未找到对应的单句字幕" });

                const text = String(body.text ?? cue.text ?? "").trim();
                const pos = typeof body.splitPos === "number" ? body.splitPos : -1;
                let partA = "";
                let partB = "";

                if (pos > 0 && pos < text.length) {
                  partA = text.slice(0, pos);
                  partB = text.slice(pos);
                } else {
                  // Auto-split at internal punctuation first
                  const puncMatch = text.slice(1, -1).match(/[，。！？；：、,.;!?]/);
                  if (puncMatch && typeof puncMatch.index === "number") {
                    const cut = puncMatch.index + 1;
                    partA = text.slice(0, cut);
                    partB = text.slice(cut + 1);
                  } else {
                    const mid = Math.floor(text.length / 2);
                    partA = text.slice(0, mid);
                    partB = text.slice(mid);
                  }
                }

                const splitRes = splitCueObject(cue, [partA, partB]);
                if (splitRes.length < 2) {
                  return sendJson(res, 400, { error: "这句文字太短，无法再拆分（可把光标点在中间位置后再点拆分）。" });
                }
                mLine.cues.splice(cueIndex, 1, ...splitRes);
              } else if (action === "merge-next") {
                const lineIndex = Number(body.lineIndex);
                const cueIndex = Number(body.cueIndex);
                const mLine = manifest.lines?.[lineIndex];
                if (!mLine?.cues?.[cueIndex] || !mLine?.cues?.[cueIndex + 1]) {
                  return sendJson(res, 400, { error: "没有下一小句可以合并。" });
                }
                const a = mLine.cues[cueIndex];
                const b = mLine.cues[cueIndex + 1];
                const sep = lang === "zh" ? "，" : " ";
                const mergedText = [a.text, b.text].filter((s) => s?.trim()).join(sep);
                mLine.cues.splice(cueIndex, 2, { start: a.start, end: b.end, text: mergedText });
              } else if (action === "delete-cue") {
                const lineIndex = Number(body.lineIndex);
                const cueIndex = Number(body.cueIndex);
                const mLine = manifest.lines?.[lineIndex];
                if (!mLine?.cues?.[cueIndex]) return sendJson(res, 404, { error: "未找到对应的单句字幕" });
                const oldCueText = String(mLine.cues[cueIndex].text || "").trim();
                mLine.cues[cueIndex].text = "";

                // Also sync removal into mLine.text (timeline) and script.json (paragraph editor)
                const stripPhrase = (full: string, phrase: string) => {
                  if (!phrase) return full;
                  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                  return full
                    .replace(new RegExp(`${escaped}[，。！？；：、,.;!?]*`), "")
                    .replace(/^[，。！？；：、,.;!?\s]+/, "")
                    .trim();
                };
                if (oldCueText) {
                  if (typeof mLine.text === "string") {
                    mLine.text = stripPhrase(mLine.text, oldCueText);
                  }
                  if (script?.lines?.[lineIndex] && typeof script.lines[lineIndex].text === "string") {
                    script.lines[lineIndex].text = stripPhrase(script.lines[lineIndex].text, oldCueText);
                    fs.writeFileSync(scriptPath, JSON.stringify(script, null, 2), "utf-8");
                  }
                }
                ensureEmptyCueGuardInEpisode();
              } else if (action === "delete-line") {
                const lineIndex = Number(body.lineIndex);
                if (!manifest.lines?.[lineIndex]) return sendJson(res, 404, { error: "未找到对应段落" });
                manifest.lines.splice(lineIndex, 1);
                if (script?.lines?.[lineIndex]) {
                  script.lines.splice(lineIndex, 1);
                  fs.writeFileSync(scriptPath, JSON.stringify(script, null, 2), "utf-8");
                }
              } else {
                return sendJson(res, 400, { error: `未知字幕操作: ${action}` });
              }

              fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1), "utf-8");
              touchProjectUpdated(rootDir, projectId);
              return sendJson(res, 200, { manifest, script, project: getProjectSummary(rootDir, projectId) });
            }

            // PUT /api/projects/:id/manifest-cue (instant single-cue subtitle text & timing edit without re-TTS)
            if (sub === "manifest-cue" && method === "PUT") {
              const body = await readJsonBody(req);
              const lang = body.lang || summary.langs[0] || "zh";
              const lineIndex = Number(body.lineIndex);
              const cueIndex = Number(body.cueIndex);
              const hasText = body.text !== undefined;
              const newText = hasText ? String(body.text ?? "").trim() : undefined;
              const manifestPath = path.join(projectDir, "public", summary.episode, lang, "manifest.json");
              const scriptPath = path.join(projectDir, "episodes", summary.episode, `script.${lang}.json`);
              if (!fs.existsSync(manifestPath)) return sendJson(res, 404, { error: "尚未生成字幕时间轴" });
              const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
              const mLine = manifest.lines?.[lineIndex];
              if (!mLine || !mLine.cues?.[cueIndex]) return sendJson(res, 404, { error: "未找到对应的单句字幕" });

              const cue = mLine.cues[cueIndex];
              const oldCueText = cue.text;
              if (hasText && newText !== undefined) {
                cue.text = newText;
                if (oldCueText && typeof mLine.text === "string" && mLine.text.includes(oldCueText)) {
                  mLine.text = mLine.text.replace(oldCueText, newText);
                }
              }

              // Optional timing adjustment (start / end in seconds relative to line start)
              const lineDur = Math.max(0.2, Number(mLine.duration) || 10);
              if (typeof body.start === "number" && Number.isFinite(body.start)) {
                const prevCue = cueIndex > 0 ? mLine.cues[cueIndex - 1] : null;
                const minStart = prevCue ? Number(prevCue.start) + 0.05 : 0;
                const maxStart = Math.max(minStart, Number(cue.end) - 0.05);
                const nextStart = Number(Math.max(minStart, Math.min(maxStart, body.start)).toFixed(3));
                cue.start = nextStart;
                if (prevCue) {
                  prevCue.end = nextStart;
                }
              }
              if (typeof body.end === "number" && Number.isFinite(body.end)) {
                const nextCue = cueIndex < mLine.cues.length - 1 ? mLine.cues[cueIndex + 1] : null;
                const minEnd = Number(cue.start) + 0.05;
                const maxEnd = nextCue ? Math.max(minEnd, Number(nextCue.end) - 0.05) : lineDur;
                const nextEnd = Number(Math.max(minEnd, Math.min(maxEnd, body.end)).toFixed(3));
                cue.end = nextEnd;
                if (nextCue) {
                  nextCue.start = nextEnd;
                }
              }

              fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1), "utf-8");

              let updatedScript = null;
              if (fs.existsSync(scriptPath)) {
                updatedScript = JSON.parse(fs.readFileSync(scriptPath, "utf-8"));
                const sLine = updatedScript.lines?.[lineIndex];
                if (hasText && newText !== undefined && sLine && oldCueText && typeof sLine.text === "string" && sLine.text.includes(oldCueText)) {
                  sLine.text = sLine.text.replace(oldCueText, newText);
                  fs.writeFileSync(scriptPath, JSON.stringify(updatedScript, null, 2), "utf-8");
                }
              }
              touchProjectUpdated(rootDir, projectId);
              return sendJson(res, 200, { manifest, script: updatedScript });
            }

            // POST /api/projects/:id/resolve-canvas-text
            if (sub === "resolve-canvas-text" && method === "POST") {
              const body = await readJsonBody(req);
              const match = resolveCanvasText(rootDir, projectId, body.text || "", body.lang || "zh", body.sceneName);
              return sendJson(res, 200, { match });
            }

            // POST /api/projects/:id/update-canvas-text
            if (sub === "update-canvas-text" && method === "POST") {
              const body = await readJsonBody(req);
              const result = updateCanvasText(rootDir, projectId, {
                oldText: body.oldText || "",
                newText: body.newText ?? "",
                lang: body.lang || "zh",
                sceneName: body.sceneName,
              });
              return sendJson(res, 200, result);
            }

            // POST /api/projects/:id/undo-file
            if (sub === "undo-file" && method === "POST") {
              const body = await readJsonBody(req);
              const result = undoFileEdit(rootDir, projectId, body.relPath || "src/labels.ts");
              return sendJson(res, 200, result);
            }

            // POST /api/projects/:id/ai-edit-scene
            if (sub === "ai-edit-scene" && method === "POST") {
              const body = await readJsonBody(req);
              const result = await editSceneWithGemini(
                rootDir,
                projectId,
                body.sceneName,
                body.instruction,
                body.selectedElement || null,
                body.timing || null
              );
              return sendJson(res, 200, result);
            }

            // POST /api/projects/:id/undo-scene
            if (sub === "undo-scene" && method === "POST") {
              const body = await readJsonBody(req);
              const result = undoSceneEdit(rootDir, projectId, body.sceneName);
              return sendJson(res, 200, result);
            }

            // GET/PUT /api/projects/:id/element-overrides (0-token hide/move/scale element rules)
            if (sub === "element-overrides") {
              const ovPath = path.join(projectDir, "element-overrides.json");
              if (method === "GET") {
                const overrides = fs.existsSync(ovPath) ? JSON.parse(fs.readFileSync(ovPath, "utf-8")) : [];
                return sendJson(res, 200, { overrides: Array.isArray(overrides) ? overrides : [] });
              }
              if (method === "PUT") {
                const body = await readJsonBody(req);
                const list = Array.isArray(body.overrides) ? body.overrides : [];
                fs.writeFileSync(ovPath, JSON.stringify(list, null, 2), "utf-8");
                touchProjectUpdated(rootDir, projectId);
                return sendJson(res, 200, { overrides: list });
              }
            }

            // GET/PUT /api/projects/:id/audio-layers
            if (sub === "audio-layers") {
              if (method === "GET") {
                ensureBuiltinSfx(rootDir);
                return sendJson(res, 200, {
                  layers: loadAudioLayers(rootDir, projectId),
                  presets: BUILTIN_SFX_PRESETS,
                });
              }
              if (method === "PUT") {
                const body = await readJsonBody(req);
                const saved = saveAudioLayers(rootDir, projectId, body.layers || { sfx: [], bgm: null });
                return sendJson(res, 200, { layers: saved });
              }
            }

            // POST /api/projects/:id/audio-layers/auto-sfx
            if (sub === "audio-layers/auto-sfx" && method === "POST") {
              const body = await readJsonBody(req);
              const layers = autoGenerateTransitionSfx(rootDir, projectId, body.scenes || [], body.fps || 30);
              return sendJson(res, 200, { layers });
            }

            // POST /api/projects/:id/audio-layers/upload?filename=xxx.mp3
            if (sub === "audio-layers/upload" && method === "POST") {
              const filename = parsed.searchParams.get("filename") || "audio.mp3";
              const buf = await readBodyBuffer(req);
              const saved = saveUploadedAudio(rootDir, projectId, filename, buf);
              return sendJson(res, 200, saved);
            }

            // PUT /api/projects/:id/speed
            if (sub === "speed" && method === "PUT") {
              const body = await readJsonBody(req);
              const speed = setProjectPlaybackSpeed(rootDir, projectId, Number(body.speed));
              return sendJson(res, 200, { speed });
            }

            // POST /api/projects/:id/render
            if (sub === "render" && method === "POST") {
              const body = await readJsonBody(req);
              const lang = body.lang || summary.langs[0] || "zh";
              const speed = typeof body.speed === "number" ? body.speed : summary.playbackSpeed ?? 1;
              const outDir = typeof body.outDir === "string" ? body.outDir.trim() : undefined;
              const job = startRenderJob(rootDir, projectId, lang, speed, outDir);
              return sendJson(res, 200, job);
            }
          }

          return sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` });
        } catch (err: any) {
          return sendJson(res, 500, { error: err?.message || String(err) });
        }
      });
    },
  };
}
