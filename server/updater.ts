import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const BUILTIN_GITHUB_REPO = "breakinfogap5245/token-saver";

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
  platform: NodeJS.Platform;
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

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com",
]);

let downloadState: AppUpdateDownloadStatus = {
  status: "idle",
  assetName: "",
  downloadedBytes: 0,
  totalBytes: 0,
  percent: 0,
};

function getModuleDir(): string {
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
}

function readPackageJson(): { version?: string; repository?: string | { url?: string } } {
  const modDir = getModuleDir();
  const candidates = [
    path.resolve(process.cwd(), "package.json"),
    path.resolve(modDir, "..", "package.json"),
    path.resolve(modDir, "..", "..", "package.json"),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        return JSON.parse(fs.readFileSync(p, "utf-8"));
      }
    } catch {
      // try next
    }
  }
  return {};
}

export function getAppVersion(): string {
  if (process.env.TS_APP_VERSION) return process.env.TS_APP_VERSION.replace(/^v/i, "");
  const pkg = readPackageJson();
  return (pkg.version || "1.0.0").replace(/^v/i, "");
}

export function normalizeGithubRepo(input?: string | null): string {
  const raw = (input || "").trim();
  if (!raw) return "";
  // Accept "owner/repo" or "https://github.com/owner/repo(.git)"
  const urlMatch = raw.match(/github\.com[/:]([^/\s]+)\/([^/\s#?]+)/i);
  if (urlMatch) {
    return `${urlMatch[1]}/${urlMatch[2].replace(/\.git$/i, "")}`;
  }
  const simpleMatch = raw.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (simpleMatch) {
    return `${simpleMatch[1]}/${simpleMatch[2].replace(/\.git$/i, "")}`;
  }
  return "";
}

export function getDefaultGithubRepo(): string {
  if (process.env.TS_GITHUB_REPO) {
    const normalized = normalizeGithubRepo(process.env.TS_GITHUB_REPO);
    if (normalized) return normalized;
  }
  const pkg = readPackageJson();
  if (typeof pkg.repository === "string") {
    return normalizeGithubRepo(pkg.repository);
  }
  if (pkg.repository && typeof pkg.repository.url === "string") {
    return normalizeGithubRepo(pkg.repository.url) || BUILTIN_GITHUB_REPO;
  }
  return BUILTIN_GITHUB_REPO;
}

function parseSemver(v: string): [number, number, number] {
  const clean = v.replace(/^v/i, "").split("-")[0];
  const parts = clean.split(".").map((n) => parseInt(n, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function isNewerVersion(latest: string, current: string): boolean {
  const [lMaj, lMin, lPat] = parseSemver(latest);
  const [cMaj, cMin, cPat] = parseSemver(current);
  if (lMaj !== cMaj) return lMaj > cMaj;
  if (lMin !== cMin) return lMin > cMin;
  return lPat > cPat;
}

function pickBestAsset(
  assets: Array<{ name?: string; browser_download_url?: string; size?: number }>,
  platform: NodeJS.Platform
): { name: string; url: string; size: number } | null {
  const valid = assets.filter((a) => a.name && a.browser_download_url) as Array<{
    name: string;
    browser_download_url: string;
    size?: number;
  }>;
  if (valid.length === 0) return null;

  if (platform === "win32") {
    const exeSetup = valid.find((a) => /setup.*\.exe$/i.test(a.name)) || valid.find((a) => /\.exe$/i.test(a.name));
    if (exeSetup) return { name: exeSetup.name, url: exeSetup.browser_download_url, size: exeSetup.size || 0 };
  } else if (platform === "darwin") {
    const isArm = process.arch === "arm64";
    const dmg =
      valid.find((a) => /\.dmg$/i.test(a.name) && (isArm ? /arm64/i.test(a.name) : /x64|intel/i.test(a.name))) ||
      valid.find((a) => /\.dmg$/i.test(a.name));
    if (dmg) return { name: dmg.name, url: dmg.browser_download_url, size: dmg.size || 0 };
  } else {
    const lin = valid.find((a) => /\.(AppImage|deb)$/i.test(a.name));
    if (lin) return { name: lin.name, url: lin.browser_download_url, size: lin.size || 0 };
  }
  return null;
}

function getHttpFetch(): typeof fetch {
  const electronFetch = (globalThis as any).__tsNetFetch;
  return typeof electronFetch === "function" ? electronFetch : fetch;
}

export async function checkForUpdate(repoOverride?: string): Promise<AppUpdateCheckResult> {
  const currentVersion = getAppVersion();
  const repo = normalizeGithubRepo(repoOverride) || getDefaultGithubRepo();
  const platform = process.platform;

  if (!repo) {
    return {
      configured: false,
      repo: "",
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseName: "",
      releaseNotes: "",
      publishedAt: "",
      htmlUrl: "",
      downloadUrl: null,
      assetName: null,
      assetSize: 0,
      platform,
    };
  }

  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const httpFetch = getHttpFetch();
  const resp = await httpFetch(apiUrl, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": `Token-Saver/${currentVersion}`,
    },
  });

  if (resp.status === 404) {
    return {
      configured: true,
      repo,
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseName: "",
      releaseNotes: "",
      publishedAt: "",
      htmlUrl: `https://github.com/${repo}/releases`,
      downloadUrl: null,
      assetName: null,
      assetSize: 0,
      platform,
      error: "仓库尚未发布任何 Release（或仓库名不正确 / 为私有仓库）",
    };
  }

  if (!resp.ok) {
    throw new Error(`GitHub API 请求失败 (${resp.status})`);
  }

  const data: any = await resp.json();
  const tagName = String(data.tag_name || "").replace(/^v/i, "");
  const latestVersion = tagName || currentVersion;
  const hasUpdate = isNewerVersion(latestVersion, currentVersion);
  const asset = pickBestAsset(Array.isArray(data.assets) ? data.assets : [], platform);

  return {
    configured: true,
    repo,
    currentVersion,
    latestVersion,
    hasUpdate,
    releaseName: String(data.name || `v${latestVersion}`),
    releaseNotes: String(data.body || ""),
    publishedAt: String(data.published_at || ""),
    htmlUrl: String(data.html_url || `https://github.com/${repo}/releases`),
    downloadUrl: asset?.url || null,
    assetName: asset?.name || null,
    assetSize: asset?.size || 0,
    platform,
  };
}

export function getUpdateDownloadStatus(): AppUpdateDownloadStatus {
  return { ...downloadState };
}

export function startUpdateDownload(downloadUrl: string, assetName?: string): AppUpdateDownloadStatus {
  if (downloadState.status === "downloading") {
    return { ...downloadState };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(downloadUrl);
  } catch {
    throw new Error("无效的更新包下载地址");
  }
  if (parsedUrl.protocol !== "https:" || !ALLOWED_DOWNLOAD_HOSTS.has(parsedUrl.hostname)) {
    throw new Error("仅允许从 GitHub 官方 Releases 下载更新包");
  }

  const safeName = path.basename(assetName || parsedUrl.pathname || "Token-Saver-Update.exe").replace(/[<>:"/\\|?*]/g, "_");
  const updateDir = path.join(os.tmpdir(), "token-saver-updates");
  fs.mkdirSync(updateDir, { recursive: true });
  const destPath = path.join(updateDir, safeName);

  downloadState = {
    status: "downloading",
    assetName: safeName,
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
    filePath: destPath,
  };

  (async () => {
    try {
      const httpFetch = getHttpFetch();
      const resp = await httpFetch(downloadUrl, {
        redirect: "follow",
        headers: {
          "User-Agent": `Token-Saver/${getAppVersion()}`,
        },
      });
      if (!resp.ok || !resp.body) {
        throw new Error(`下载失败 (HTTP ${resp.status})`);
      }

      const total = Number(resp.headers.get("content-length") || 0);
      downloadState.totalBytes = total;

      const out = fs.createWriteStream(destPath);
      const reader = resp.body.getReader();
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          out.write(Buffer.from(value));
          received += value.byteLength;
          downloadState.downloadedBytes = received;
          downloadState.percent = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0;
        }
      }

      await new Promise<void>((resolve, reject) => {
        out.end(() => resolve());
        out.on("error", reject);
      });

      downloadState.percent = 100;
      downloadState.status = "launching";

      // Launch installer automatically
      if (process.platform === "win32") {
        const child = spawn(destPath, [], { detached: true, stdio: "ignore" });
        child.unref();
      } else if (process.platform === "darwin") {
        const child = spawn("open", [destPath], { detached: true, stdio: "ignore" });
        child.unref();
      } else {
        const child = spawn("xdg-open", [updateDir], { detached: true, stdio: "ignore" });
        child.unref();
      }

      downloadState.status = "done";
    } catch (err: any) {
      downloadState.status = "error";
      downloadState.error = err?.message || String(err);
    }
  })();

  return { ...downloadState };
}
