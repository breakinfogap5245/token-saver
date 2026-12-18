import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { studioApiPlugin } from "./server/api-plugin";

const rootDir = __dirname;

export default defineConfig({
  plugins: [react(), tailwindcss(), studioApiPlugin(rootDir)],
  server: {
    port: 3888,
    host: "127.0.0.1",
    fs: {
      allow: [rootDir],
    },
    watch: {
      ignored: [
        "**/projects/**/*.json",
        "**/projects/**/*.mp3",
        "**/projects/**/*.mp4",
        "**/projects/**/*.wav",
        "**/projects/**/.history/**",
        "**/projects/**/out/**",
        "**/config.local.json",
        "**/assets/**",
        "**/web-projects/**",
        "**/web-projects.json",
      ],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "src"),
    },
  },
});
