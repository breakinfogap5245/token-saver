import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { ExternalAiTool } from "./settings";

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: any;
}

export interface ExternalToolRunParams {
  prompt: string;
  width?: number;
  height?: number;
  referenceImage?: { name?: string; mimeType: string; dataBase64: string } | null;
}

export interface ExternalToolRunResult {
  imageBase64: string;
  mimeType: string;
  filename: string;
  logs: string;
}

export interface OfficialCliConnector {
  id: string;
  name: string;
  subtitle: string;
  binary: string;
  altBinaries?: string[];
  installCmd: { win32: string; darwin: string; linux: string };
  loginCmd: string;
  authCheckCmd?: string;
  defaultTemplate: string;
  docsUrl: string;
}

export interface OfficialCliConnectorStatus extends OfficialCliConnector {
  installed: boolean;
  authenticated?: boolean;
  resolvedBin?: string;
  version?: string;
  currentInstallCmd: string;
}

export interface ConnectorInstallJob {
  jobId: string;
  connectorId: string;
  status: "running" | "done" | "error";
  logs: string[];
  error?: string;
}

export const OFFICIAL_CLI_CONNECTORS: OfficialCliConnector[] = [
  {
    id: "higgsfield",
    name: "Higgsfield CLI",
    subtitle: "官方云端生图/视频 CLI（网页账号登录，无需 API Key）",
    binary: "higgsfield",
    installCmd: {
      win32: "npm i -g @higgsfield/cli --foreground-scripts",
      darwin: "npm i -g @higgsfield/cli --foreground-scripts",
      linux: "npm i -g @higgsfield/cli --foreground-scripts",
    },
    loginCmd: "higgsfield auth login",
    authCheckCmd: "higgsfield auth token",
    defaultTemplate: 'higgsfield generate create nano-banana-2 --prompt "{{prompt}}" --wait',
    docsUrl: "https://higgsfield.ai",
  },
  {
    id: "jimeng",
    name: "即梦 Jimeng CLI",
    subtitle: "即梦官方 Canvas CLI（浏览器登录授权，无需 API Key）",
    binary: "jimeng",
    altBinaries: ["jimeng-canvas", "canvas-cli"],
    installCmd: {
      win32: 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://jimeng.jianying.com/canvas-cli/install.ps1 | iex"',
      darwin: "curl -fsSL https://jimeng.jianying.com/canvas-cli/install.sh | bash",
      linux: "curl -fsSL https://jimeng.jianying.com/canvas-cli/install.sh | bash",
    },
    loginCmd: "jimeng login",
    defaultTemplate: 'jimeng generate --prompt "{{prompt}}" --ref "{{refImage}}" --out "{{outFile}}"',
    docsUrl: "https://jimeng.jianying.com",
  },
];

const installJobs = new Map<string, ConnectorInstallJob>();

function probeBinary(binName: string): Promise<{ found: boolean; version?: string }> {
  return new Promise((resolve) => {
    const checkCmd = process.platform === "win32" ? `where ${binName}` : `which ${binName}`;
    const child = spawn(checkCmd, { shell: true, windowsHide: true });
    let out = "";
    child.stdout.on("data", (d) => (out += d.toString("utf-8")));
    child.on("error", () => resolve({ found: false }));
    child.on("close", (code) => {
      if (code !== 0 || !out.trim()) {
        resolve({ found: false });
        return;
      }
      // Try fetching version quickly (2s timeout)
      const vChild = spawn(`${binName} --version`, { shell: true, windowsHide: true });
      let vOut = "";
      const timer = setTimeout(() => {
        try {
          vChild.kill();
        } catch {
          // ignore
        }
        resolve({ found: true });
      }, 2000);
      vChild.stdout.on("data", (d) => (vOut += d.toString("utf-8")));
      vChild.stderr.on("data", (d) => (vOut += d.toString("utf-8")));
      vChild.on("error", () => {
        clearTimeout(timer);
        resolve({ found: true });
      });
      vChild.on("close", (vCode) => {
        clearTimeout(timer);
        const combined = vOut.trim();
        const firstLine = combined.split(/\r?\n/)[0]?.slice(0, 90) || "";
        // Detect broken wrapper installs (e.g. @higgsfield/cli postinstall failed to download hf.exe)
        if (/binary not found|reinstall:/i.test(combined)) {
          resolve({ found: false, version: "安装不完整（缺少核心程序，请检查网络/代理后重试安装）" });
          return;
        }
        resolve({ found: vCode === 0 || !combined, version: firstLine || undefined });
      });
    });
  });
}

function probeAuth(authCheckCmd?: string): Promise<boolean | undefined> {
  if (!authCheckCmd) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const child = spawn(authCheckCmd, { shell: true, windowsHide: true });
    let out = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolve(false);
    }, 2500);
    child.stdout.on("data", (d) => (out += d.toString("utf-8")));
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0 && out.trim().length > 0);
    });
  });
}

export async function listOfficialCliConnectors(): Promise<OfficialCliConnectorStatus[]> {
  const plat = process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "win32" : "linux";
  const out: OfficialCliConnectorStatus[] = [];
  for (const c of OFFICIAL_CLI_CONNECTORS) {
    const candidates = [c.binary, ...(c.altBinaries || [])];
    let installed = false;
    let resolvedBin: string | undefined;
    let version: string | undefined;
    for (const bin of candidates) {
      const res = await probeBinary(bin);
      if (res.version && !version) version = res.version;
      if (res.found) {
        installed = true;
        resolvedBin = bin;
        version = res.version;
        break;
      }
    }
    const authenticated = installed ? await probeAuth(c.authCheckCmd) : false;
    out.push({
      ...c,
      installed,
      authenticated,
      resolvedBin,
      version,
      currentInstallCmd: c.installCmd[plat],
    });
  }
  return out;
}

export function startConnectorInstall(connectorId: string): ConnectorInstallJob {
  const conn = OFFICIAL_CLI_CONNECTORS.find((c) => c.id === connectorId);
  if (!conn) throw new Error(`未知的平台连接器：${connectorId}`);

  const plat = process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "win32" : "linux";
  const cmd = conn.installCmd[plat];
  const jobId = `cli-inst-${Date.now().toString(36)}`;
  const job: ConnectorInstallJob = {
    jobId,
    connectorId,
    status: "running",
    logs: [`> ${cmd}`],
  };
  installJobs.set(jobId, job);

  const child = spawn(cmd, { shell: true, windowsHide: true });
  child.stdout.on("data", (d) => {
    const txt = d.toString("utf-8").trim();
    if (txt) job.logs.push(...txt.split(/\r?\n/).slice(0, 10));
  });
  child.stderr.on("data", (d) => {
    const txt = d.toString("utf-8").trim();
    if (txt) job.logs.push(...txt.split(/\r?\n/).slice(0, 10));
  });
  child.on("error", (err) => {
    job.status = "error";
    job.error = err.message;
  });
  child.on("close", (code) => {
    if (code === 0) {
      job.status = "done";
      job.logs.push("安装完成！请点击「去登录授权」完成账号登录。");
    } else {
      job.status = "error";
      job.error = `安装命令退出码 ${code}，请查看日志或检查网络连接。`;
    }
  });

  return job;
}

export function getConnectorInstallJob(jobId: string): ConnectorInstallJob | null {
  return installJobs.get(jobId) || null;
}

export async function launchConnectorLogin(
  connectorId: string
): Promise<{ launchedCmd: string; authUrl?: string; message?: string }> {
  const conn = OFFICIAL_CLI_CONNECTORS.find((c) => c.id === connectorId);
  if (!conn) throw new Error(`未知的平台连接器：${connectorId}`);

  const cmd = conn.loginCmd;

  if (process.platform === "win32") {
    // Open a visible CMD window using windowsVerbatimArguments so `start ""` works cleanly without title bugs
    spawn("cmd.exe", ["/c", `start "" cmd.exe /k ${cmd}`], {
      detached: true,
      stdio: "ignore",
      windowsVerbatimArguments: true,
    }).unref();
    return { launchedCmd: cmd, message: "已在终端窗口启动登录流程，请在弹出的浏览器中完成授权。" };
  }

  if (process.platform === "darwin") {
    const escaped = cmd.replace(/"/g, '\\"');
    spawn(
      "osascript",
      ["-e", `tell application "Terminal" to do script "${escaped}"`, "-e", 'tell application "Terminal" to activate'],
      { detached: true, stdio: "ignore" }
    ).unref();
    return { launchedCmd: cmd, message: "已在终端启动登录流程，请在弹出的浏览器中完成授权。" };
  }

  spawn(cmd, { shell: true, detached: true, stdio: "ignore" }).unref();
  return { launchedCmd: cmd, message: "已启动登录流程。" };
}

function parseJsonObject(raw?: string): Record<string, string> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        out[k] = String(v ?? "");
      }
      return out;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

function escapeShellArg(val: string): string {
  return val.replace(/"/g, '\\"').replace(/\r?\n/g, " ");
}

function guessMimeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".svg") return "image/svg+xml";
  return "image/png";
}

function extFromMime(mime: string): string {
  const m = (mime || "").toLowerCase();
  if (m.includes("jpeg") || m.includes("jpg")) return ".jpg";
  if (m.includes("webp")) return ".webp";
  if (m.includes("gif")) return ".gif";
  if (m.includes("svg")) return ".svg";
  return ".png";
}

async function downloadImageUrl(url: string): Promise<{ imageBase64: string; mimeType: string; filename: string }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`下载生成图片失败 (HTTP ${res.status}): ${url}`);
  }
  const ct = res.headers.get("content-type") || "image/png";
  const mimeType = ct.split(";")[0].trim() || "image/png";
  const buf = Buffer.from(await res.arrayBuffer());
  const urlPath = new URL(url).pathname;
  const base = path.basename(urlPath);
  const filename = base && base.includes(".") ? base : `generated${extFromMime(mimeType)}`;
  return { imageBase64: buf.toString("base64"), mimeType, filename };
}

async function extractImageFromText(text: string): Promise<{ imageBase64: string; mimeType: string; filename: string } | null> {
  // 1. Check data URL
  const dataUrlMatch = text.match(/data:(image\/[a-zA-Z0-9+.-]+);base64,([A-Za-z0-9+/=]+)/);
  if (dataUrlMatch) {
    return {
      mimeType: dataUrlMatch[1],
      imageBase64: dataUrlMatch[2],
      filename: `generated${extFromMime(dataUrlMatch[1])}`,
    };
  }

  // 2. Check HTTP(S) image URL
  const urlMatch = text.match(/https?:\/\/[^\s"'<>)\]]+\.(?:png|jpe?g|webp|gif)(?:\?[^\s"'<>)\]]*)?/i)
    || text.match(/https?:\/\/[^\s"'<>)\]]+/i);
  if (urlMatch) {
    try {
      return await downloadImageUrl(urlMatch[0]);
    } catch {
      // fall through
    }
  }

  // 3. Check local file path printed to stdout
  const pathMatches = text.match(/(?:[A-Za-z]:\\|\/)[^\r\n"'<>|]+\.(?:png|jpe?g|webp|gif|svg)/gi);
  if (pathMatches) {
    for (const p of pathMatches) {
      const cleaned = p.trim();
      if (fs.existsSync(cleaned) && fs.statSync(cleaned).isFile()) {
        const buf = fs.readFileSync(cleaned);
        return {
          imageBase64: buf.toString("base64"),
          mimeType: guessMimeFromExt(cleaned),
          filename: path.basename(cleaned),
        };
      }
    }
  }

  return null;
}

function getTmpDir(rootDir: string): string {
  const d = path.join(rootDir, ".tmp-tools");
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  return d;
}

// ==================== MCP JSON-RPC 2.0 Client ====================

async function sendMcpStdioRequests(
  tool: ExternalAiTool,
  requests: Array<{ id?: number; method: string; params?: any }>,
  timeoutMs = 120000
): Promise<Map<number, any>> {
  if (!tool.mcpCommand?.trim()) {
    throw new Error(`MCP 工具「${tool.name}」未配置启动命令（mcpCommand）。`);
  }
  const extraEnv = parseJsonObject(tool.envJson);
  const child = spawn(tool.mcpCommand.trim(), tool.mcpArgs || [], {
    cwd: tool.cwd || undefined,
    env: { ...process.env, ...extraEnv },
    shell: process.platform === "win32",
    windowsHide: true,
  });

  const expectedIds = new Set<number>(requests.filter((r) => typeof r.id === "number").map((r) => r.id!));
  const results = new Map<number, any>();
  let stderrBuf = "";
  let stdoutBuf = "";

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      reject(new Error(`MCP 工具「${tool.name}」响应超时（${Math.round(timeoutMs / 1000)}s）。${stderrBuf.slice(0, 300)}`));
    }, timeoutMs);

    const finish = (err?: Error) => {
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(results);
    };

    child.stderr.on("data", (d) => {
      stderrBuf += d.toString("utf-8");
    });

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf-8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("{")) continue;
        try {
          const msg = JSON.parse(trimmed);
          if (typeof msg.id === "number" && expectedIds.has(msg.id)) {
            results.set(msg.id, msg);
            if (results.size >= expectedIds.size) {
              finish();
              return;
            }
          }
        } catch {
          // ignore non-json log lines
        }
      }
    });

    child.on("error", (err) => finish(new Error(`启动 MCP 失败：${err.message}`)));
    child.on("close", (code) => {
      if (results.size >= expectedIds.size) {
        finish();
      } else {
        finish(new Error(`MCP 进程提前退出 (code ${code})。${stderrBuf.slice(0, 300)}`));
      }
    });

    // Send initialize, initialized notification, then caller's requests
    for (const req of requests) {
      const payload = { jsonrpc: "2.0", ...req };
      child.stdin.write(JSON.stringify(payload) + "\n");
    }
  });
}

async function sendMcpHttpRequest(tool: ExternalAiTool, method: string, params?: any): Promise<any> {
  if (!tool.mcpUrl?.trim()) {
    throw new Error(`MCP 工具「${tool.name}」未配置服务器 URL。`);
  }
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...parseJsonObject(tool.headersJson),
  };

  const res = await fetch(tool.mcpUrl.trim(), {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params: params || {},
    }),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`MCP HTTP 请求失败 (HTTP ${res.status}): ${txt.slice(0, 300)}`);
  }

  const ct = res.headers.get("content-type") || "";
  const bodyText = await res.text();
  if (ct.includes("text/event-stream")) {
    const dataLines = bodyText
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .filter((l) => l.startsWith("{"));
    if (dataLines.length > 0) {
      return JSON.parse(dataLines[dataLines.length - 1]);
    }
  }
  return JSON.parse(bodyText);
}

export async function listMcpTools(tool: ExternalAiTool): Promise<McpToolInfo[]> {
  if (tool.kind === "mcp-stdio") {
    const resMap = await sendMcpStdioRequests(
      tool,
      [
        {
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "token-saver", version: "1.0.0" },
          },
        },
        { method: "notifications/initialized" },
        { id: 2, method: "tools/list", params: {} },
      ],
      30000
    );
    const listMsg = resMap.get(2);
    if (listMsg?.error) throw new Error(listMsg.error.message || "MCP tools/list 失败");
    return (listMsg?.result?.tools || []) as McpToolInfo[];
  }

  if (tool.kind === "mcp-http") {
    const msg = await sendMcpHttpRequest(tool, "tools/list", {});
    if (msg?.error) throw new Error(msg.error.message || "MCP tools/list 失败");
    return (msg?.result?.tools || []) as McpToolInfo[];
  }

  return [];
}

function buildMcpArguments(tool: ExternalAiTool, params: ExternalToolRunParams, refFilePath: string): Record<string, any> {
  const refDataUrl = params.referenceImage
    ? `data:${params.referenceImage.mimeType};base64,${params.referenceImage.dataBase64}`
    : "";

  const tpl = (tool.mcpArgsTemplate || "").trim();
  if (!tpl) {
    const args: Record<string, any> = { prompt: params.prompt };
    if (refDataUrl) args.image_url = refDataUrl;
    if (params.width) args.width = params.width;
    if (params.height) args.height = params.height;
    return args;
  }

  const replaced = tpl
    .replace(/\{\{prompt\}\}/g, JSON.stringify(params.prompt).slice(1, -1))
    .replace(/\{\{refImage\}\}/g, JSON.stringify(refFilePath).slice(1, -1))
    .replace(/\{\{refImageDataUrl\}\}/g, JSON.stringify(refDataUrl).slice(1, -1))
    .replace(/\{\{width\}\}/g, String(params.width || 1024))
    .replace(/\{\{height\}\}/g, String(params.height || 1024));

  return JSON.parse(replaced);
}

export async function runExternalAiTool(
  rootDir: string,
  tool: ExternalAiTool,
  params: ExternalToolRunParams
): Promise<ExternalToolRunResult> {
  const tmpDir = getTmpDir(rootDir);
  let refFilePath = "";
  if (params.referenceImage?.dataBase64) {
    const refExt = extFromMime(params.referenceImage.mimeType);
    refFilePath = path.join(tmpDir, `ref-${Date.now().toString(36)}${refExt}`);
    fs.writeFileSync(refFilePath, Buffer.from(params.referenceImage.dataBase64, "base64"));
  }

  if (tool.kind === "cli") {
    if (!tool.commandTemplate?.trim()) {
      throw new Error(`CLI 工具「${tool.name}」未配置命令模板。`);
    }
    const outFile = path.join(tmpDir, `out-${Date.now().toString(36)}.png`);
    const cmd = tool.commandTemplate
      .replace(/\{\{prompt\}\}/g, escapeShellArg(params.prompt))
      .replace(/\{\{refImage\}\}/g, escapeShellArg(refFilePath))
      .replace(/\{\{outFile\}\}/g, escapeShellArg(outFile))
      .replace(/\{\{width\}\}/g, String(params.width || 1024))
      .replace(/\{\{height\}\}/g, String(params.height || 1024));

    const extraEnv = parseJsonObject(tool.envJson);
    const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(cmd, {
        cwd: tool.cwd || rootDir,
        env: { ...process.env, ...extraEnv },
        shell: true,
        windowsHide: true,
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d.toString("utf-8")));
      child.stderr.on("data", (d) => (err += d.toString("utf-8")));
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve({ stdout: out, stderr: err });
        else reject(new Error(`CLI 命令失败 (exit ${code}): ${(err || out).slice(0, 400)}`));
      });
    });

    if (fs.existsSync(outFile) && fs.statSync(outFile).size > 0) {
      const buf = fs.readFileSync(outFile);
      return {
        imageBase64: buf.toString("base64"),
        mimeType: guessMimeFromExt(outFile),
        filename: path.basename(outFile),
        logs: (stdout + "\n" + stderr).trim().slice(0, 1000),
      };
    }

    const extracted = await extractImageFromText(stdout + "\n" + stderr);
    if (extracted) {
      return { ...extracted, logs: (stdout + "\n" + stderr).trim().slice(0, 1000) };
    }

    throw new Error(
      `CLI 命令执行成功，但未在 {{outFile}} (${outFile}) 或输出日志中找到生成的图片。输出：${(stdout || stderr).slice(0, 300)}`
    );
  }

  // MCP execution (stdio or http)
  const toolName = (tool.mcpToolName || "").trim();
  if (!toolName) {
    throw new Error(`请先在「设置 → CLI / MCP 工具」里为「${tool.name}」填写或拉取选择要调用的 MCP Tool 名称。`);
  }
  const args = buildMcpArguments(tool, params, refFilePath);

  let callMsg: any;
  if (tool.kind === "mcp-stdio") {
    const resMap = await sendMcpStdioRequests(tool, [
      {
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "ai-creative-studio", version: "1.0.0" },
        },
      },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/call", params: { name: toolName, arguments: args } },
    ]);
    callMsg = resMap.get(2);
  } else {
    callMsg = await sendMcpHttpRequest(tool, "tools/call", { name: toolName, arguments: args });
  }

  if (callMsg?.error) {
    throw new Error(`MCP 调用失败：${callMsg.error.message || JSON.stringify(callMsg.error)}`);
  }

  const content: any[] = callMsg?.result?.content || [];
  let textLog = "";
  for (const item of content) {
    if (item?.type === "image" && item?.data) {
      const mimeType = item.mimeType || "image/png";
      return {
        imageBase64: item.data,
        mimeType,
        filename: `mcp-${Date.now().toString(36)}${extFromMime(mimeType)}`,
        logs: "MCP returned inline image",
      };
    }
    if (item?.type === "text" && item?.text) {
      textLog += item.text + "\n";
    }
  }

  const extracted = await extractImageFromText(textLog);
  if (extracted) {
    return { ...extracted, logs: textLog.trim().slice(0, 1000) };
  }

  throw new Error(`MCP 工具「${toolName}」已返回结果，但未检测到图片数据或图片链接。返回内容：${textLog.slice(0, 300)}`);
}
