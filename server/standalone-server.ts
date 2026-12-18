import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { studioApiPlugin } from "./api-plugin";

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
