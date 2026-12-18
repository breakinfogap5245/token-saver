import { build } from "esbuild";

await build({
  entryPoints: ["server/standalone-server.ts"],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  outfile: "dist-electron/server.mjs",
  external: ["esbuild"],
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});

console.log("Built dist-electron/server.mjs successfully.");
