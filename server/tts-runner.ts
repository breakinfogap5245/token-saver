import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { loadSettings, StudioSettings } from "./settings";

export interface TtsJob {
  jobId: string;
  projectId: string;
  lang: string;
  status: "running" | "done" | "error";
  completed: number;
  total: number;
  progress: number; // 0-100
  currentText: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

const ttsJobs = new Map<string, TtsJob>();
const ttsProcesses = new Map<string, ReturnType<typeof spawn>>();

function jobKey(projectId: string, lang: string): string {
  return `${projectId}:${lang}`;
}

export function getTtsJob(projectId: string, lang: string): TtsJob | null {
  return ttsJobs.get(jobKey(projectId, lang)) || null;
}

export function cancelTtsJob(projectId: string, lang: string): TtsJob | null {
  const key = jobKey(projectId, lang);
  const proc = ttsProcesses.get(key);
  if (proc) {
    try {
      proc.kill("SIGKILL");
    } catch {
      // ignore
    }
    ttsProcesses.delete(key);
  }
  const job = ttsJobs.get(key);
  if (job && job.status === "running") {
    job.status = "error";
    job.error = "已手动取消配音任务";
    job.currentText = "已取消";
    job.finishedAt = new Date().toISOString();
  }
  return job || null;
}

function runProcess(
  cmd: string,
  args: string[],
  cwd: string,
  onStdoutLine?: (line: string) => void,
  trackKey?: string
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
      windowsHide: true,
    });
    if (trackKey) ttsProcesses.set(trackKey, child);
    let stdout = "";
    let stderr = "";
    let buf = "";
    child.stdout.on("data", (d) => {
      const text = d.toString("utf-8");
      stdout += text;
      if (onStdoutLine) {
        buf += text;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        for (const l of lines) {
          if (l.trim()) onStdoutLine(l.trim());
        }
      }
    });
    child.stderr.on("data", (d) => (stderr += d.toString("utf-8")));
    child.on("error", (err) => {
      if (trackKey) ttsProcesses.delete(trackKey);
      reject(err);
    });
    child.on("close", (code) => {
      if (trackKey) ttsProcesses.delete(trackKey);
      if (buf.trim() && onStdoutLine) onStdoutLine(buf.trim());
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr.trim() || stdout.trim() || `Process exited with code ${code}`));
    });
  });
}

export async function ensurePython(rootDir: string): Promise<string> {
  const studioVenv = path.join(rootDir, ".venv", "Scripts", "python.exe");
  if (fs.existsSync(studioVenv)) return studioVenv;

  const sharedVenv = "D:\\Claude\\video-factory\\.venv\\Scripts\\python.exe";
  if (
    fs.existsSync(sharedVenv) &&
    fs.existsSync("D:\\Claude\\video-factory\\.venv\\Lib\\site-packages\\edge_tts")
  ) {
    return sharedVenv;
  }

  await runProcess("python", ["-m", "venv", path.join(rootDir, ".venv")], rootDir);
  const pip = path.join(rootDir, ".venv", "Scripts", "pip.exe");
  await runProcess(pip, ["install", "-q", "-r", path.join(rootDir, "requirements.txt")], rootDir);
  return studioVenv;
}

function getNestedValue(obj: any, fieldPath: string): any {
  return fieldPath.split(".").reduce((acc, key) => (acc ? acc[key] : undefined), obj);
}

async function synthViaCustomApi(
  settings: StudioSettings,
  params: { text: string; voice: string; rate: string; speaker: string; lang: string },
  outMp3Path: string
): Promise<void> {
  const cfg = settings.customTts;
  if (!cfg.url?.trim()) {
    throw new Error("请先在「设置 -> 语音引擎」中填写自定义语音 API 地址。");
  }

  let headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.headersJson?.trim()) {
    try {
      headers = JSON.parse(cfg.headersJson);
    } catch {
      throw new Error("自定义语音 API 的 Headers 不是合法的 JSON 格式。");
    }
  }

  const fillTemplate = (tpl: string) =>
    tpl
      .replace(/\{\{text\}\}/g, params.text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n"))
      .replace(/\{\{voice\}\}/g, params.voice)
      .replace(/\{\{rate\}\}/g, params.rate)
      .replace(/\{\{speaker\}\}/g, params.speaker)
      .replace(/\{\{lang\}\}/g, params.lang);

  const method = cfg.method || "POST";
  const url = method === "GET" ? fillTemplate(cfg.url) : cfg.url;
  const init: RequestInit = { method, headers };
  if (method === "POST" && cfg.bodyTemplate?.trim()) {
    init.body = fillTemplate(cfg.bodyTemplate);
  }

  const res = await fetch(url, init);
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`自定义语音 API 返回 ${res.status}: ${errText.slice(0, 200)}`);
  }

  fs.mkdirSync(path.dirname(outMp3Path), { recursive: true });

  if (cfg.responseType === "audio") {
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(outMp3Path, buf);
  } else if (cfg.responseType === "json_base64") {
    const data = await res.json();
    const b64 = getNestedValue(data, cfg.jsonField || "audio");
    if (typeof b64 !== "string") throw new Error(`返回 JSON 中未找到字段 "${cfg.jsonField}"`);
    const cleanB64 = b64.replace(/^data:audio\/[^;]+;base64,/, "");
    fs.writeFileSync(outMp3Path, Buffer.from(cleanB64, "base64"));
  } else if (cfg.responseType === "json_url") {
    const data = await res.json();
    const audioUrl = getNestedValue(data, cfg.jsonField || "url");
    if (typeof audioUrl !== "string") throw new Error(`返回 JSON 中未找到音频链接字段 "${cfg.jsonField}"`);
    const audioRes = await fetch(audioUrl);
    if (!audioRes.ok) throw new Error(`下载自定义语音音频失败: HTTP ${audioRes.status}`);
    fs.writeFileSync(outMp3Path, Buffer.from(await audioRes.arrayBuffer()));
  }
}

export async function runTtsForProject(
  rootDir: string,
  projectDir: string,
  episode: string,
  lang: string,
  lineIndex?: number,
  onProgress?: (completed: number, total: number, text: string) => void,
  trackKey?: string
): Promise<any> {
  const settings = loadSettings(rootDir);
  const python = await ensurePython(rootDir);
  const worker = path.join(rootDir, "server", "tts_worker.py");
  const scriptPath = path.join(projectDir, "episodes", episode, `script.${lang}.json`);
  const outDir = path.join(projectDir, "public", episode, lang);

  if (!fs.existsSync(scriptPath)) {
    throw new Error(`找不到台词文件: ${scriptPath}`);
  }

  const script = JSON.parse(fs.readFileSync(scriptPath, "utf-8"));
  const lines: any[] = script.lines || [];

  if (settings.ttsProvider === "custom") {
    const indices = typeof lineIndex === "number" ? [lineIndex] : lines.map((_: any, idx: number) => idx);
    let done = 0;
    for (const idx of indices) {
      const line = lines[idx];
      if (!line) continue;
      onProgress?.(done, indices.length, `正在配音第 ${idx + 1} 句：${String(line.text || "").slice(0, 22)}`);
      const fn = `${String(idx).padStart(3, "0")}.mp3`;
      const voice = script.voices?.[line.speaker] || "";
      await synthViaCustomApi(
        settings,
        {
          text: line.text,
          voice,
          rate: script.rate || "+0%",
          speaker: line.speaker,
          lang,
        },
        path.join(outDir, fn)
      );
      await runProcess(python, ["-X", "utf8", worker, "align-audio", scriptPath, outDir, String(idx)], rootDir);
      done++;
      onProgress?.(done, indices.length, `已完成第 ${idx + 1} 句`);
    }
  } else {
    const args =
      typeof lineIndex === "number"
        ? ["-X", "utf8", worker, "line", scriptPath, outDir, String(lineIndex)]
        : ["-X", "utf8", worker, "full", scriptPath, outDir];

    await runProcess(
      python,
      args,
      rootDir,
      (outLine) => {
        const m = outLine.match(/^PROGRESS\s+(\d+)\/(\d+)/);
        if (m) {
          const comp = Number(m[1]);
          const tot = Number(m[2]) || 1;
          const nextLineText = lines[comp]?.text || lines[comp - 1]?.text || "";
          onProgress?.(
            comp,
            tot,
            comp < tot
              ? `正在配音第 ${comp + 1}/${tot} 句：${String(nextLineText).slice(0, 20)}`
              : `全部 ${tot} 句配音完成，正在写入字幕时间轴...`
          );
          return;
        }
        const rm = outLine.match(/^RETRY\s+(\S+)\s*(.*)/);
        if (rm) {
          onProgress?.(-1, lines.length, `网络波动，正在自动重试 (${rm[1]})：${rm[2].slice(0, 30)}`);
        }
      },
      trackKey
    );
  }

  const manifestPath = path.join(outDir, "manifest.json");
  return JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
}

export function startFullTtsJob(
  rootDir: string,
  projectId: string,
  projectDir: string,
  episode: string,
  lang: string,
  onFinished?: () => void
): TtsJob {
  const key = jobKey(projectId, lang);
  const existing = ttsJobs.get(key);
  if (existing && existing.status === "running") {
    return existing;
  }

  const scriptPath = path.join(projectDir, "episodes", episode, `script.${lang}.json`);
  let total = 1;
  let firstText = "";
  if (fs.existsSync(scriptPath)) {
    try {
      const s = JSON.parse(fs.readFileSync(scriptPath, "utf-8"));
      total = Math.max(1, (s.lines || []).length);
      firstText = s.lines?.[0]?.text || "";
    } catch {
      // ignore
    }
  }

  const job: TtsJob = {
    jobId: `tts-${Date.now()}`,
    projectId,
    lang,
    status: "running",
    completed: 0,
    total,
    progress: 3,
    currentText: `正在初始化配音引擎，准备合成第 1/${total} 句：${firstText.slice(0, 18)}`,
    startedAt: new Date().toISOString(),
  };
  ttsJobs.set(key, job);

  runTtsForProject(
    rootDir,
    projectDir,
    episode,
    lang,
    undefined,
    (completed, tot, text) => {
      if (completed >= 0) {
        job.completed = completed;
        job.total = Math.max(1, tot);
        job.progress = Math.min(98, Math.max(4, Math.round((completed / job.total) * 96)));
      }
      job.currentText = text;
    },
    key
  )
    .then(() => {
      job.status = "done";
      job.completed = job.total;
      job.progress = 100;
      job.currentText = `全部 ${job.total} 句配音与字幕已生成完毕！`;
      job.finishedAt = new Date().toISOString();
      onFinished?.();
    })
    .catch((err: any) => {
      job.status = "error";
      job.error = err?.message || String(err);
      job.currentText = "配音生成失败";
      job.finishedAt = new Date().toISOString();
    });

  return job;
}

export async function previewVoice(
  rootDir: string,
  params: { text: string; voice: string; rate: string; speaker?: string; lang?: string }
): Promise<Buffer> {
  const settings = loadSettings(rootDir);
  const tmpFile = path.join(rootDir, "projects", ".tmp-preview.mp3");
  if (settings.ttsProvider === "custom") {
    await synthViaCustomApi(
      settings,
      {
        text: params.text,
        voice: params.voice,
        rate: params.rate || "+0%",
        speaker: params.speaker || "host",
        lang: params.lang || "zh",
      },
      tmpFile
    );
  } else {
    const python = await ensurePython(rootDir);
    const worker = path.join(rootDir, "server", "tts_worker.py");
    await runProcess(
      python,
      ["-X", "utf8", worker, "preview", params.text, params.voice, params.rate || "+0%", tmpFile],
      rootDir
    );
  }
  const buf = fs.readFileSync(tmpFile);
  fs.rmSync(tmpFile, { force: true });
  return buf;
}
