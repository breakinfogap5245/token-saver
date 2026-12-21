import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { build as esbuildBuild } from "esbuild";
import { studioApiPlugin } from "./api-plugin";
import { getProjectsDir } from "./projects";

const SHARED_RUNTIME_PKGS = new Set(["react", "react/jsx-runtime", "react/jsx-dev-runtime", "remotion", "lucide-react"]);

async function bundleProjectTsModule(entryFile: string, isTheme: boolean): Promise<string> {
  const result = await esbuildBuild({
    entryPoints: [entryFile],
    bundle: true,
    format: "iife",
    globalName: "__TS_MOD__",
    write: false,
    jsx: "automatic",
    target: "es2022",
    plugins: [
      {
        name: "ts-shared-runtime",
        setup(build) {
          build.onResolve({ filter: /^(react|react\/jsx-runtime|react\/jsx-dev-runtime|remotion|lucide-react)$/ }, (args) => {
            if (SHARED_RUNTIME_PKGS.has(args.path)) {
              return { path: args.path, namespace: "ts-runtime" };
            }
            return null;
          });
          build.onLoad({ filter: /.*/, namespace: "ts-runtime" }, (args) => ({
            contents: `module.exports = globalThis.__TS_RUNTIME__[${JSON.stringify(args.path)}];`,
            loader: "js",
          }));
        },
      },
    ],
  });
  const code = result.outputFiles?.[0]?.text || "";
  if (isTheme) {
    return `${code}\nexport const W = __TS_MOD__.W;\nexport const H = __TS_MOD__.H;\nexport const FPS = __TS_MOD__.FPS;\nexport const C = __TS_MOD__.C;\nexport const FONT = __TS_MOD__.FONT;\nexport default __TS_MOD__;\n`;
  }
  return `${code}\nexport const Episode = __TS_MOD__.Episode;\nexport const buildTimeline = __TS_MOD__.buildTimeline;\nexport default __TS_MOD__;\n`;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

export async function startStandaloneStudioServer(options: {
  dataDir: string;
  distDir: string;
  port?: number;
}): Promise<{ server: http.Server; port: number; url: string }> {
  const { dataDir, distDir } = options;
  fs.mkdirSync(dataDir, { recursive: true });

  // Collect middleware registered by studioApiPlugin
  const middlewares: Array<(req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void> = [];
  const fakeViteServer: any = {
    middlewares: {
      use: (fn: any) => middlewares.push(fn),
    },
  };
  const plugin = studioApiPlugin(dataDir);
  if (typeof plugin.configureServer === "function") {
    plugin.configureServer(fakeViteServer);
  }

  const server = http.createServer((req, res) => {
    let idx = 0;
    const next = () => {
      if (idx < middlewares.length) {
        const fn = middlewares[idx++];
        fn(req, res, next);
        return;
      }
      // On-the-fly esbuild bundling for Video Studio Remotion projects (/projects/:id/src/Episode.tsx & theme.ts)
      try {
        const parsed = new URL(req.url || "/", "http://127.0.0.1");
        const decodedPath = decodeURIComponent(parsed.pathname);
        const projSrcMatch = decodedPath.match(/^\/projects\/([^/]+)\/(src\/.+\.(?:tsx?|jsx?))$/i);
        if (projSrcMatch) {
          const projectId = projSrcMatch[1];
          const relSrc = projSrcMatch[2];
          const projectsRoot = path.resolve(getProjectsDir(dataDir));
          const targetFile = path.resolve(projectsRoot, projectId, relSrc);
          if (!targetFile.startsWith(projectsRoot) || !fs.existsSync(targetFile)) {
            res.statusCode = 404;
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.end("Project source file not found");
            return;
          }
          const isTheme = /\/theme\.(?:ts|js)$/i.test(relSrc);
          bundleProjectTsModule(targetFile, isTheme)
            .then((jsCode) => {
              res.statusCode = 200;
              res.setHeader("Content-Type", "application/javascript; charset=utf-8");
              res.setHeader("Cache-Control", "no-store, must-revalidate");
              res.end(jsCode);
            })
            .catch((err) => {
              res.statusCode = 500;
              res.setHeader("Content-Type", "text/plain; charset=utf-8");
              res.end(err?.message || String(err));
            });
          return;
        }
      } catch {
        // fall through to static
      }

      // Static frontend fallback from distDir
      try {
        const parsed = new URL(req.url || "/", "http://127.0.0.1");
        let rel = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
        if (!rel) rel = "index.html";
        let filePath = path.resolve(distDir, rel);
        if (!filePath.startsWith(path.resolve(distDir))) {
          res.statusCode = 403;
          res.end("Forbidden");
          return;
        }
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(distDir, "index.html");
        }
        const ext = path.extname(filePath).toLowerCase();
        res.statusCode = 200;
        res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
        fs.createReadStream(filePath).pipe(res);
      } catch (err: any) {
        res.statusCode = 500;
        res.end(err?.message || "Server error");
      }
    };
    next();
  });

  const startPort = options.port || 3888;
  const port = await new Promise<number>((resolve, reject) => {
    const tryListen = (p: number) => {
      server.once("error", (err: any) => {
        if (err.code === "EADDRINUSE") tryListen(p + 1);
        else reject(err);
      });
      server.listen(p, "127.0.0.1", () => resolve(p));
    };
    tryListen(startPort);
  });

  return { server, port, url: `http://127.0.0.1:${port}` };
}
