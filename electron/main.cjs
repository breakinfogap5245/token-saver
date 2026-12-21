const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, desktopCapturer, net, session, shell } = require("electron");

let mainWindow = null;
let studioServer = null;

function migrateLegacyWorkspaceIfNeeded(dataDir) {
  try {
    const legacyDir = path.join(app.getPath("appData"), "ai-creative-studio", "workspace");
    if (!fs.existsSync(legacyDir)) return;
    fs.mkdirSync(dataDir, { recursive: true });
    for (const fname of ["config.local.json", "web-projects.json"]) {
      const src = path.join(legacyDir, fname);
      const dst = path.join(dataDir, fname);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        fs.copyFileSync(src, dst);
      }
    }
  } catch {
    // ignore migration errors
  }
}

async function startBackend() {
  const isPackaged = app.isPackaged;
  const appRoot = isPackaged ? app.getAppPath() : path.resolve(__dirname, "..");
  const distDir = path.join(appRoot, "dist");
  // Store user config & imported copies in userData when packaged, or repo root in dev
  const dataDir = isPackaged ? path.join(app.getPath("userData"), "workspace") : appRoot;
  if (isPackaged) {
    migrateLegacyWorkspaceIfNeeded(dataDir);
  }
  const serverModulePath = path.join(appRoot, "dist-electron", "server.mjs");
  process.env.TS_APP_VERSION = app.getVersion();
  process.env.TS_APP_ROOT = appRoot;
  process.env.TS_UNPACKED_ROOT = appRoot.replace(/app\.asar$/, "app.asar.unpacked");
  // Point esbuild to the unpacked native binary inside app.asar.unpacked so syntax checks work in packaged builds
  if (isPackaged && !process.env.ESBUILD_BINARY_PATH) {
    const unpackedRoot = appRoot.replace(/app\.asar$/, "app.asar.unpacked");
    const platformPkg =
      process.platform === "win32"
        ? `win32-${process.arch}`
        : process.platform === "darwin"
        ? `darwin-${process.arch}`
        : `linux-${process.arch}`;
    const binName = process.platform === "win32" ? "esbuild.exe" : "bin/esbuild";
    const esbuildBin = path.join(unpackedRoot, "node_modules", "@esbuild", platformPkg, binName);
    if (fs.existsSync(esbuildBin)) {
      process.env.ESBUILD_BINARY_PATH = esbuildBin;
    }
  }
  // Route all external backend fetch() calls (Gemini API, GitHub updater, remote MCP, custom TTS)
  // through Chromium's net.fetch so Windows/macOS system proxy (Clash/V2Ray/PAC) works out of the box!
  const nativeFetch = globalThis.fetch;
  globalThis.__tsNetFetch = net.fetch.bind(net);
  globalThis.fetch = (input, init) => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input?.url || "";
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(urlStr)) {
      return nativeFetch(input, init);
    }
    return net.fetch(input, init);
  };

  const mod = await import(pathToFileURL(serverModulePath).href);
  const started = await mod.startStandaloneStudioServer({
    dataDir,
    distDir,
    port: 3888,
  });
  studioServer = started.server;
  return started.url;
}

async function createWindow() {
  const url = await startBackend();
  const iconPath = path.join(
    app.isPackaged ? app.getAppPath() : path.resolve(__dirname, ".."),
    "build",
    process.platform === "win32" ? "icon.ico" : "icon.png"
  );

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: "#0e1015",
    title: "Token Saver",
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Open target="_blank" links in the user's default system browser
  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    shell.openExternal(targetUrl);
    return { action: "deny" };
  });

  // Auto-grant displayMedia capture for the studio's own WebFrameMain (exact viewport, zero OS titlebar/borders!)
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      if (request && request.frame) {
        callback({ video: request.frame });
        return;
      }
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && mainWindow.webContents.mainFrame) {
        callback({ video: mainWindow.webContents.mainFrame });
        return;
      }
      const sources = await desktopCapturer.getSources({ types: ["window"] });
      callback(sources[0] ? { video: sources[0] } : {});
    } catch (err) {
      console.error("DisplayMedia handler error:", err);
      callback({});
    }
  });

  await mainWindow.loadURL(`${url}/?mode=web`);
}

app.whenReady().then(async () => {
  try {
    await createWindow();
  } catch (err) {
    console.error("Failed to start Token Saver:", err);
    app.quit();
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (studioServer) {
    try {
      studioServer.close();
    } catch {
      // ignore
    }
  }
  if (process.platform !== "darwin") {
    app.quit();
  }
});
