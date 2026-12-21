import fs from "node:fs";
import path from "node:path";

export interface CustomTtsConfig {
  url: string;
  method: "POST" | "GET";
  headersJson: string;
  bodyTemplate: string;
  responseType: "audio" | "json_base64" | "json_url";
  jsonField: string;
}

export interface ExternalAiTool {
  id: string;
  name: string;
  kind: "cli" | "mcp-stdio" | "mcp-http";
  enabled: boolean;
  description?: string;
  commandTemplate?: string;
  cwd?: string;
  mcpCommand?: string;
  mcpArgs?: string[];
  mcpUrl?: string;
  mcpToolName?: string;
  mcpArgsTemplate?: string;
  envJson?: string;
  headersJson?: string;
}

export interface StudioSettings {
  geminiApiKey: string;
  geminiBaseUrl: string;
  geminiModel: string;
  ttsProvider: "edge" | "custom";
  customTts: CustomTtsConfig;
  externalTools: ExternalAiTool[];
  uiLang: "zh" | "en";
  recordingOutputDir: string;
  videoExportOutputDir: string;
  githubRepo: string;
}

export const DEFAULT_SETTINGS: StudioSettings = {
  geminiApiKey: "",
  geminiBaseUrl: "https://generativelanguage.googleapis.com",
  geminiModel: "gemini-3.5-flash-lite",
  ttsProvider: "edge",
  customTts: {
    url: "",
    method: "POST",
    headersJson: '{\n  "Content-Type": "application/json",\n  "Authorization": "Bearer YOUR_API_KEY"\n}',
    bodyTemplate: '{\n  "text": "{{text}}",\n  "voice": "{{voice}}",\n  "rate": "{{rate}}",\n  "speaker": "{{speaker}}",\n  "lang": "{{lang}}"\n}',
    responseType: "audio",
    jsonField: "audio",
  },
  externalTools: [],
  uiLang: "zh",
  recordingOutputDir: "",
  videoExportOutputDir: "",
  githubRepo: "",
};

export function getSettingsPath(rootDir: string): string {
  return path.join(rootDir, "config.local.json");
}

export function loadSettings(rootDir: string): StudioSettings {
  const filePath = getSettingsPath(rootDir);
  if (!fs.existsSync(filePath)) {
    return structuredClone(DEFAULT_SETTINGS);
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    return {
      ...DEFAULT_SETTINGS,
      ...raw,
      customTts: {
        ...DEFAULT_SETTINGS.customTts,
        ...(raw.customTts || {}),
      },
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(rootDir: string, patch: Partial<StudioSettings>): StudioSettings {
  const current = loadSettings(rootDir);
  const next: StudioSettings = {
    ...current,
    ...patch,
    customTts: {
      ...current.customTts,
      ...(patch.customTts || {}),
    },
  };
  fs.writeFileSync(getSettingsPath(rootDir), JSON.stringify(next, null, 2), "utf-8");
  return next;
}
