import type { AppUpdateCheckResult, AppUpdateDownloadStatus, AudioLayersConfig, ConnectorInstallJob, ElementOverride, ExternalAiTool, GeminiModelInfo, Manifest, McpToolInfo, OfficialCliConnectorStatus, ProjectSummary, RenderJob, ScriptData, SelectedElement, SfxPreset, StudioSettings, TtsJob, WebBuildJob, WebProjectSummary, WebSelectedElement } from "./types";

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error("无法连接 Token Saver 本地服务，请重启软件或按 F5 刷新页面重试。");
  }
  const contentType = res.headers.get("content-type") || "";
  if (!res.ok) {
    let message = `请求失败 (${res.status})`;
    if (contentType.includes("application/json")) {
      const data = await res.json().catch(() => ({}));
      if (data.error) message = data.error;
    } else {
      const text = await res.text().catch(() => "");
      if (text) message = text.slice(0, 200);
    }
    throw new Error(message);
  }
  return res.json();
}

export const api = {
  getSettings: () => req<StudioSettings>("/api/settings"),
  saveSettings: (patch: Partial<StudioSettings>) =>
    req<StudioSettings>("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),

  listGeminiModels: (apiKey?: string, baseUrl?: string) =>
    req<{ models: GeminiModelInfo[] }>("/api/gemini/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey, baseUrl }),
    }),

  testGemini: (apiKey: string, baseUrl: string, model: string) =>
    req<{ ok: boolean; reply: string }>("/api/gemini/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey, baseUrl, model }),
    }),

  listProjects: () => req<{ projects: ProjectSummary[] }>("/api/projects"),
  getProject: (id: string) => req<{ project: ProjectSummary }>(`/api/projects/${encodeURIComponent(id)}`),
  renameProject: (id: string, title: string) =>
    req<{ project: ProjectSummary }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }),
  deleteProject: (id: string) =>
    req<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),

  importFolder: (folderPath: string, title?: string) =>
    req<{ project: ProjectSummary }>("/api/projects/import-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderPath, title }),
    }),

  importZip: async (file: File) => {
    const buf = await file.arrayBuffer();
    return req<{ project: ProjectSummary }>(
      `/api/projects/import-zip?filename=${encodeURIComponent(file.name)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body: buf,
      }
    );
  },

  getScript: (projectId: string, lang: string) =>
    req<{ script: ScriptData | null; manifest: Manifest | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/script/${encodeURIComponent(lang)}`
    ),

  saveScript: (projectId: string, lang: string, script: ScriptData) =>
    req<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/script/${encodeURIComponent(lang)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script }),
      }
    ),

  getTtsStatus: (projectId: string, lang: string) =>
    req<{ job: TtsJob | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/tts-status/${encodeURIComponent(lang)}`
    ),

  cancelTts: (projectId: string, lang: string) =>
    req<{ job: TtsJob | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/tts-cancel`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lang }),
      }
    ),

  runTts: (projectId: string, lang: string, options?: { script?: ScriptData; lineIndex?: number }) =>
    req<{ manifest?: Manifest; project?: ProjectSummary; job?: TtsJob }>(
      `/api/projects/${encodeURIComponent(projectId)}/tts`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lang, ...options }),
      }
    ),

  previewVoice: async (params: { text: string; voice: string; rate: string; speaker?: string; lang?: string }) => {
    const res = await fetch("/api/tts/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || "试听失败");
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  getSceneSource: (projectId: string, sceneName: string) =>
    req<{ sceneName: string; componentName: string; relPath: string; code: string; historyCount: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneName)}`
    ),

  cuesAction: (
    projectId: string,
    body: {
      lang: string;
      action: "split" | "split-all" | "merge-next" | "delete-cue" | "delete-line";
      lineIndex?: number;
      cueIndex?: number;
      text?: string;
      splitPos?: number;
    }
  ) =>
    req<{ manifest: Manifest; script: ScriptData | null; project: ProjectSummary }>(
      `/api/projects/${encodeURIComponent(projectId)}/cues-action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  updateManifestCue: (
    projectId: string,
    lang: string,
    lineIndex: number,
    cueIndex: number,
    text?: string,
    timing?: { start?: number; end?: number }
  ) =>
    req<{ manifest: Manifest; script: ScriptData | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/manifest-cue`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lang,
          lineIndex,
          cueIndex,
          ...(text !== undefined ? { text } : {}),
          ...(timing?.start !== undefined ? { start: timing.start } : {}),
          ...(timing?.end !== undefined ? { end: timing.end } : {}),
        }),
      }
    ),

  resolveCanvasText: (projectId: string, text: string, lang: string, sceneName?: string) =>
    req<{ match: { file: string; fullText: string; matchedBy: string } | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/resolve-canvas-text`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, lang, sceneName }),
      }
    ),

  updateCanvasText: (projectId: string, oldText: string, newText: string, lang: string, sceneName?: string) =>
    req<{ file: string; historyCount: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/update-canvas-text`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ oldText, newText, lang, sceneName }),
      }
    ),

  undoFile: (projectId: string, relPath: string) =>
    req<{ file: string; historyCount: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/undo-file`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ relPath }),
      }
    ),

  aiEditScene: (
    projectId: string,
    sceneName: string,
    instruction: string,
    selectedElement?: SelectedElement | null,
    timing?: { lang: string; currentFrame: number; sceneStartFrame: number; activeCueText?: string } | null
  ) =>
    req<{ relPath: string; componentName: string; code: string; historyCount: number; repaired: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/ai-edit-scene`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sceneName, instruction, selectedElement, timing }),
      }
    ),

  undoScene: (projectId: string, sceneName: string) =>
    req<{ relPath: string; historyCount: number; code: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/undo-scene`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sceneName }),
      }
    ),

  getElementOverrides: (projectId: string) =>
    req<{ overrides: ElementOverride[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/element-overrides`
    ),

  saveElementOverrides: (projectId: string, overrides: ElementOverride[]) =>
    req<{ overrides: ElementOverride[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/element-overrides`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides }),
      }
    ),

  getAudioLayers: (projectId: string) =>
    req<{ layers: AudioLayersConfig; presets: SfxPreset[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/audio-layers`
    ),

  saveAudioLayers: (projectId: string, layers: AudioLayersConfig) =>
    req<{ layers: AudioLayersConfig }>(
      `/api/projects/${encodeURIComponent(projectId)}/audio-layers`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ layers }),
      }
    ),

  autoGenerateSfx: (
    projectId: string,
    scenes: Array<{ name: string; from: number; to: number }>,
    fps = 30
  ) =>
    req<{ layers: AudioLayersConfig }>(
      `/api/projects/${encodeURIComponent(projectId)}/audio-layers/auto-sfx`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenes, fps }),
      }
    ),

  uploadAudio: async (projectId: string, file: File) => {
    const buf = await file.arrayBuffer();
    return req<{ file: string; name: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/audio-layers/upload?filename=${encodeURIComponent(file.name)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: buf,
      }
    );
  },

  savePlaybackSpeed: (projectId: string, speed: number) =>
    req<{ speed: number }>(`/api/projects/${encodeURIComponent(projectId)}/speed`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speed }),
    }),

  startRender: (projectId: string, lang: string, speed = 1, outDir?: string) =>
    req<RenderJob>(`/api/projects/${encodeURIComponent(projectId)}/render`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lang, speed, ...(outDir ? { outDir } : {}) }),
    }),

  getRenderStatus: (jobId: string) => req<RenderJob>(`/api/render/${encodeURIComponent(jobId)}`),

  openFolder: (targetPath: string) =>
    req<{ ok: boolean }>("/api/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetPath }),
    }),

  pickLocalFolder: () =>
    req<{ folderPath: string | null }>("/api/system/pick-folder", {
      method: "POST",
    }),

  // ==================== Web Studio APIs ====================
  listWebProjects: () => req<{ projects: WebProjectSummary[] }>("/api/web/projects"),

  linkWebFolder: (folderPath: string, title?: string) =>
    req<{ project: WebProjectSummary }>("/api/web/projects/link-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderPath, title }),
    }),

  importWebZip: async (file: File) => {
    const buf = await file.arrayBuffer();
    return req<{ project: WebProjectSummary }>(
      `/api/web/projects/import-zip?filename=${encodeURIComponent(file.name)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body: buf,
      }
    );
  },

  importWebFiles: (title: string, files: Array<{ relPath: string; contentBase64: string }>) =>
    req<{ project: WebProjectSummary }>("/api/web/projects/import-files", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, files }),
    }),

  renameWebProject: (id: string, title: string) =>
    req<{ project: WebProjectSummary }>(`/api/web/projects/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }),

  deleteWebProject: (id: string) =>
    req<{ ok: boolean }>(`/api/web/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),

  startWebPreview: (id: string) =>
    req<{ url: string; port: number; project: WebProjectSummary }>(
      `/api/web/projects/${encodeURIComponent(id)}/preview`,
      { method: "POST" }
    ),

  editWebText: (id: string, params: { rawText: string; renderedText?: string; newText: string }) =>
    req<{ updatedFiles: string[]; historyCount: number; updatedDist: boolean; updatedSrc: boolean; project: WebProjectSummary }>(
      `/api/web/projects/${encodeURIComponent(id)}/edit-text`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      }
    ),

  undoWebText: (id: string) =>
    req<{ restoredFiles: string[]; historyCount: number; buildJob?: WebBuildJob | null; project: WebProjectSummary }>(
      `/api/web/projects/${encodeURIComponent(id)}/undo`,
      { method: "POST" }
    ),

  rebuildWebProject: (id: string) =>
    req<{ job: WebBuildJob }>(`/api/web/projects/${encodeURIComponent(id)}/rebuild`, {
      method: "POST",
    }),

  getWebBuildStatus: (jobId: string) =>
    req<{ job: WebBuildJob }>(`/api/web/build/${encodeURIComponent(jobId)}`),

  replaceWebImage: (
    id: string,
    params: { imageSrc: string; resolvedSrc?: string; filename: string; contentBase64: string }
  ) =>
    req<{ newUrl: string; updatedFiles: string[]; historyCount: number; project: WebProjectSummary }>(
      `/api/web/projects/${encodeURIComponent(id)}/replace-image`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      }
    ),

  listWebFiles: (id: string) =>
    req<{ files: string[] }>(`/api/web/projects/${encodeURIComponent(id)}/files`),

  locateWebElement: (id: string, element: WebSelectedElement) =>
    req<{ relPath: string | null; candidates: string[] }>(
      `/api/web/projects/${encodeURIComponent(id)}/locate-element`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ element }),
      }
    ),

  aiEditWebElement: (
    id: string,
    params: {
      instruction: string;
      relPath?: string;
      element?: WebSelectedElement | null;
      referenceImages?: Array<{ name?: string; mimeType: string; dataBase64: string }>;
      autoRebuild?: boolean;
    }
  ) =>
    req<{ relPath: string; historyCount: number; repaired: boolean; buildJob: WebBuildJob | null; project: WebProjectSummary }>(
      `/api/web/projects/${encodeURIComponent(id)}/ai-edit`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      }
    ),

  listCliConnectors: () =>
    req<{ connectors: OfficialCliConnectorStatus[] }>("/api/external-tools/connectors"),

  installCliConnector: (connectorId: string) =>
    req<{ job: ConnectorInstallJob }>(`/api/external-tools/connectors/${encodeURIComponent(connectorId)}/install`, {
      method: "POST",
    }),

  getCliInstallJob: (jobId: string) =>
    req<{ job: ConnectorInstallJob }>(`/api/external-tools/install-job/${encodeURIComponent(jobId)}`),

  loginCliConnector: (connectorId: string) =>
    req<{ launchedCmd: string; authUrl?: string; message?: string }>(
      `/api/external-tools/connectors/${encodeURIComponent(connectorId)}/login`,
      {
        method: "POST",
      }
    ),

  listMcpTools: (tool: ExternalAiTool) =>
    req<{ tools: McpToolInfo[] }>("/api/external-tools/mcp-list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool }),
    }),

  runExternalWebTool: (
    id: string,
    params: {
      toolId: string;
      prompt: string;
      imageSrc: string;
      resolvedSrc?: string;
      width?: number;
      height?: number;
      referenceImage?: { name?: string; mimeType: string; dataBase64: string } | null;
    }
  ) =>
    req<{ newUrl: string; updatedFiles: string[]; historyCount: number; logs: string; project: WebProjectSummary }>(
      `/api/web/projects/${encodeURIComponent(id)}/run-external-tool`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      }
    ),

  getWebExportZipUrl: (id: string) => `/api/web/projects/${encodeURIComponent(id)}/export-zip`,

  exportWebRecording: async (
    id: string,
    webmBlob: Blob,
    crop: { rx: number; ry: number; rw: number; rh: number }
  ) => {
    const buf = await webmBlob.arrayBuffer();
    const qs = new URLSearchParams({
      rx: crop.rx.toFixed(6),
      ry: crop.ry.toFixed(6),
      rw: crop.rw.toFixed(6),
      rh: crop.rh.toFixed(6),
    });
    return req<{ filePath: string; dirPath: string; filename: string; sizeBytes: number }>(
      `/api/web/projects/${encodeURIComponent(id)}/export-recording?${qs.toString()}`,
      {
        method: "POST",
        headers: { "Content-Type": "video/webm" },
        body: buf,
      }
    );
  },

  // ==================== App Version & Auto-Update APIs ====================
  getAppInfo: () =>
    req<{ version: string; githubRepo: string; defaultGithubRepo: string; platform: string }>("/api/app/info"),

  checkAppUpdate: (repo?: string) =>
    req<AppUpdateCheckResult>("/api/app/check-update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo }),
    }),

  downloadAppUpdate: (downloadUrl: string, assetName?: string | null) =>
    req<AppUpdateDownloadStatus>("/api/app/download-update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ downloadUrl, assetName: assetName || undefined }),
    }),

  getAppUpdateStatus: () => req<AppUpdateDownloadStatus>("/api/app/update-status"),
};
