import fs from "node:fs";
import path from "node:path";
import { transform } from "esbuild";
import { loadSettings } from "./settings";
import { getHistoryFiles, getProjectsDir, parseSceneMap, touchProjectUpdated } from "./projects";

export interface SelectedElementContext {
  kind: "graphic" | "text" | "subtitle";
  label: string;
  tagName?: string;
  text?: string;
  rectPct?: { x: number; y: number; w: number; h: number };
  htmlSnippet?: string;
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description?: string;
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:tsx|ts|typescript|jsx|javascript)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/);
  if (match) return match[1].trim() + "\n";
  const fences = Array.from(trimmed.matchAll(/```(?:tsx|ts|typescript|jsx)?\s*\r?\n([\s\S]*?)\r?\n```/g));
  if (fences.length > 0) {
    const best = fences.sort((a, b) => b[1].length - a[1].length)[0];
    return best[1].trim() + "\n";
  }
  return trimmed + "\n";
}

async function validateTsx(code: string): Promise<string | null> {
  try {
    await transform(code, { loader: "tsx", jsx: "automatic", target: "es2022" });
    return null;
  } catch (err: any) {
    const msg = err?.message || String(err);
    if (/service is no longer running|EPIPE|ENOENT|EPERM|spawn/i.test(msg)) {
      return null;
    }
    return msg;
  }
}

export async function listGeminiModels(apiKey: string, baseUrl?: string): Promise<GeminiModelInfo[]> {
  if (!apiKey?.trim()) {
    throw new Error("请先填入 Gemini API Key 再拉取可用模型列表。");
  }
  const cleanBase = (baseUrl || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  const url = `${cleanBase}/v1beta/models?pageSize=200&key=${encodeURIComponent(apiKey.trim())}`;
  const res = await fetch(url);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`拉取模型列表失败 (HTTP ${res.status}): ${text.slice(0, 220)}`);
  }
  const data: any = await res.json();
  const rawModels: any[] = data.models || [];
  const filtered: GeminiModelInfo[] = rawModels
    .filter((m) => {
      const name = String(m.name || "").toLowerCase();
      const methods: string[] = m.supportedGenerationMethods || [];
      return name.includes("gemini") && !name.includes("embedding") && (methods.length === 0 || methods.includes("generateContent"));
    })
    .map((m) => ({
      id: String(m.name || "").replace(/^models\//, ""),
      displayName: m.displayName || String(m.name || "").replace(/^models\//, ""),
      description: m.description || "",
    }));

  // Sort newest major version first (e.g. gemini-4 > gemini-3 > gemini-2.5 > gemini-2.0)
  const versionScore = (id: string) => {
    const m = id.match(/gemini-(\d+(?:\.\d+)?)/i);
    const v = m ? parseFloat(m[1]) : 0;
    const bonus = id.includes("carbon")
      ? 0.05
      : id.includes("neon")
        ? 0.04
        : id.includes("pro")
          ? 0.03
          : id.includes("hydrogen") || id.includes("flash")
            ? 0.02
            : 0.01;
    const expPenalty = id.includes("preview") || id.includes("exp") ? -0.001 : 0;
    return v + bonus + expPenalty;
  };
  filtered.sort((a, b) => versionScore(b.id) - versionScore(a.id) || a.id.localeCompare(b.id));
  return filtered;
}

export async function testGeminiConnection(apiKey: string, baseUrl: string, model: string): Promise<string> {
  if (!apiKey?.trim()) throw new Error("请先填入 Gemini API Key");
  if (!model?.trim()) throw new Error("请先填写或选择一个模型名称");
  const reply = await callGemini(
    apiKey.trim(),
    baseUrl,
    model.trim(),
    "You are a concise connection tester.",
    "Reply with exactly: OK"
  );
  return reply.trim().slice(0, 60);
}

async function callGemini(
  apiKey: string,
  baseUrl: string,
  model: string,
  systemPrompt: string,
  userPrompt: string
): Promise<string> {
  const cleanBase = (baseUrl || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  const cleanModel = model.trim().replace(/^models\//, "");
  const url = `${cleanBase}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.25,
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Gemini API 请求失败 (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }

  const data: any = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
  if (!text.trim()) {
    throw new Error("Gemini 返回内容为空，请检查模型名称或稍后重试。");
  }
  return text;
}

export function getSceneSource(rootDir: string, projectId: string, sceneName: string) {
  const projectDir = path.join(getProjectsDir(rootDir), projectId);
  const sceneMap = parseSceneMap(projectDir);
  const info = sceneMap.get(sceneName);
  if (!info) {
    throw new Error(`未在 src/Episode.tsx 中找到场景 "${sceneName}" 的代码映射。`);
  }
  const filePath = path.join(projectDir, info.relPath);
  if (!fs.existsSync(filePath)) {
    throw new Error(`场景代码文件不存在: ${info.relPath}`);
  }
  const code = fs.readFileSync(filePath, "utf-8");
  const historyFiles = getHistoryFiles(projectDir, info.relPath);
  return {
    sceneName,
    componentName: info.componentName,
    relPath: info.relPath,
    filePath,
    code,
    historyCount: historyFiles.length,
  };
}

export interface SceneTimingContext {
  lang: string;
  currentFrame: number;
  sceneStartFrame: number;
  activeCueText?: string;
}

function buildSceneTimingPrompt(
  projectDir: string,
  sceneName: string,
  timing?: SceneTimingContext | null
): string {
  const lang = timing?.lang || "zh";
  const episodesDir = path.join(projectDir, "episodes");
  const ep = fs.existsSync(episodesDir)
    ? fs.readdirSync(episodesDir, { withFileTypes: true }).find((d) => d.isDirectory())?.name || "default"
    : "default";

  const manifestPath = path.join(projectDir, "public", ep, lang, "manifest.json");
  if (!fs.existsSync(manifestPath)) return "";

  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    const FPS = 30;
    let t = 0.4; // LEAD in Episode.tsx
    const allLines = (manifest.lines || []).map((l: any, idx: number) => {
      const from = Math.round(t * FPS);
      t += (l.duration || 0) + (l.gap ?? 0.25);
      return { ...l, idx, from, frames: Math.round((l.duration || 0) * FPS) };
    });

    const sceneLines = allLines.filter((l: any) => l.scene === sceneName);
    if (sceneLines.length === 0) return "";

    const isFirstScene = allLines[0]?.scene === sceneName;
    const sceneFrom = isFirstScene ? 0 : sceneLines[0].from;
    const linesReport: string[] = [];

    sceneLines.forEach((l: any, localIdx: number) => {
      const lineLocalStart = l.from - sceneFrom;
      const lineLocalEnd = lineLocalStart + l.frames;
      linesReport.push(
        `- 本分镜第 ${localIdx + 1} 段 (cues[${localIdx}] = ${lineLocalStart}, 帧范围 f=${lineLocalStart}~${lineLocalEnd})：「${l.text}」`
      );
      for (const cue of l.cues || []) {
        const cueOffset = Math.round((cue.start || 0) * FPS);
        const cueStartF = lineLocalStart + cueOffset;
        const cueEndF = lineLocalStart + Math.round((cue.end || l.duration || 0) * FPS);
        linesReport.push(
          `    * 小句 f=${cueStartF}~${cueEndF} (即 cues[${localIdx}] + ${cueOffset}): 「${cue.text}」`
        );
      }
    });

    const userLocalFrame =
      typeof timing?.currentFrame === "number" ? Math.max(0, timing.currentFrame - sceneFrom) : null;

    return `\n--- 当前分镜精确字幕时间轴（FPS=${FPS}，f 为本分镜 useCurrentFrame() 的局部帧数）---
${userLocalFrame !== null ? `用户当前暂停播放头位置：本分镜局部帧 f = ${userLocalFrame}（当前屏幕字幕：「${timing?.activeCueText || ""}」）\n` : ""}${linesReport.join("\n")}
`;
  } catch {
    return "";
  }
}

export async function editSceneWithGemini(
  rootDir: string,
  projectId: string,
  sceneName: string,
  instruction: string,
  selectedElement?: SelectedElementContext | null,
  timing?: SceneTimingContext | null
): Promise<{ relPath: string; componentName: string; code: string; historyCount: number; repaired: boolean }> {
  const settings = loadSettings(rootDir);
  if (!settings.geminiApiKey?.trim()) {
    throw new Error("请先点击右上角「设置」，填入你的 Gemini API Key。");
  }

  const projectDir = path.join(getProjectsDir(rootDir), projectId);
  const scene = getSceneSource(rootDir, projectId, sceneName);

  const themePath = path.join(projectDir, "src", "theme.ts");
  const commonPath = path.join(projectDir, "src", "common.tsx");
  const labelsPath = path.join(projectDir, "src", "labels.ts");

  const themeCode = fs.existsSync(themePath) ? fs.readFileSync(themePath, "utf-8") : "";
  const commonCode = fs.existsSync(commonPath) ? fs.readFileSync(commonPath, "utf-8") : "";
  const labelsCode = fs.existsSync(labelsPath) ? fs.readFileSync(labelsPath, "utf-8") : "";

  const systemPrompt = `你是一个专业的 Remotion + React + TypeScript SVG/Canvas 视觉动效工程师。
用户正在编辑一个 Remotion 视频项目中的单个分镜组件。
必须严格遵守以下规则：
1. 你会收到当前场景所在的完整 .tsx 文件源码，以及只读参考文件（theme.ts, common.tsx, labels.ts）。
2. 只修改目标组件 "${scene.componentName}"（及其专用的内部子组件，例如 Shovel、Beam 等）的视觉图形、配色、排版、布局或动画，**完整保留该文件中其他所有 export 组件和 import 语句，不要删除或破坏任何其他组件**。
3. 如果用户点击选中了画面上的某个具体元素（下方会附带该元素在 1920x1080 画布中的位置百分比与渲染出的 DOM/SVG 片段），请精准定位并重点修改该元素对应的代码。
4. 【极其重要 · 精确卡点】：下方会附带「当前分镜精确字幕时间轴（精确到每一个小句的局部帧数 f 以及相对于 cues[i] 的帧偏移）」和「用户当前暂停的局部帧 f」。当用户要求某个元素在**某一句具体口播小句**或**当前位置**出现/消失/触发动画时，必须严格使用该小句的精确起始帧（例如 \`(cues[1] ?? 235) + 73\` 或精确的局部帧 \`f\`），**绝不要粗略地直接用整段开头 \`cues[i]\` 敷衍**！如果要求“前面删掉/不要出现”，则在该小句起始帧之前 opacity 必须严格为 0（或条件渲染不显示）。
5. 严禁引入未安装的第三方 npm 包（只使用 React、remotion 以及文件现有的本地 import）。
6. 只输出修改后的完整 .tsx 文件代码，不要输出解释文字（可以用 \`\`\`tsx 代码块包裹）。`;

  const timingBlock = buildSceneTimingPrompt(projectDir, sceneName, timing);

  const elementBlock = selectedElement
    ? `\n--- 用户在画面上点选的具体元素 ---\n类型：${selectedElement.kind}（${selectedElement.label}）\n位置（占画布百分比）：${
        selectedElement.rectPct
          ? `x=${selectedElement.rectPct.x}%, y=${selectedElement.rectPct.y}%, w=${selectedElement.rectPct.w}%, h=${selectedElement.rectPct.h}%`
          : "未知"
      }\n${selectedElement.text ? `元素文字：${selectedElement.text}\n` : ""}${
        selectedElement.htmlSnippet ? `渲染出的 DOM/SVG 片段：\n${selectedElement.htmlSnippet}\n` : ""
      }`
    : "";

  const userPrompt = `目标修改组件：${scene.componentName}（所属文件：${scene.relPath}）
用户的修改需求：
${instruction}
${timingBlock}${elementBlock}
--- 只读参考：src/theme.ts ---
${themeCode}

--- 只读参考：src/common.tsx ---
${commonCode}

--- 只读参考：src/labels.ts ---
${labelsCode.slice(0, 4000)}

--- 需要修改的当前文件：${scene.relPath} ---
${scene.code}`;

  const rawOutput = await callGemini(
    settings.geminiApiKey,
    settings.geminiBaseUrl,
    settings.geminiModel || "gemini-2.5-flash",
    systemPrompt,
    userPrompt
  );

  let nextCode = stripCodeFences(rawOutput);
  let syntaxErr = await validateTsx(nextCode);
  let repaired = false;

  if (syntaxErr) {
    repaired = true;
    const repairPrompt = `你刚才输出的 TSX 代码存在语法错误，无法编译：\n${syntaxErr}\n\n请修复错误并重新输出完整、可直接编译的 ${scene.relPath} 文件代码（不要解释）：\n\n${nextCode}`;
    const retryOutput = await callGemini(
      settings.geminiApiKey,
      settings.geminiBaseUrl,
      settings.geminiModel || "gemini-2.5-flash",
      systemPrompt,
      repairPrompt
    );
    nextCode = stripCodeFences(retryOutput);
    syntaxErr = await validateTsx(nextCode);
    if (syntaxErr) {
      throw new Error(`Gemini 生成的代码存在语法错误（已自动重试修复仍失败），原文件已安全保留。\n错误详情：${syntaxErr}`);
    }
  }

  if (!nextCode.includes(scene.componentName)) {
    throw new Error(`Gemini 返回的代码缺少目标组件 ${scene.componentName}，已自动拦截以保护原文件。`);
  }

  const historyDir = path.join(projectDir, ".history");
  fs.mkdirSync(historyDir, { recursive: true });
  const safeName = scene.relPath.replace(/[\\/]/g, "__");
  const backupFile = path.join(historyDir, `${safeName}.${Date.now()}.bak`);
  fs.writeFileSync(backupFile, scene.code, "utf-8");

  fs.writeFileSync(scene.filePath, nextCode, "utf-8");
  touchProjectUpdated(rootDir, projectId);

  const historyCount = getHistoryFiles(projectDir, scene.relPath).length;
  return {
    relPath: scene.relPath,
    componentName: scene.componentName,
    code: nextCode,
    historyCount,
    repaired,
  };
}

export function undoSceneEdit(
  rootDir: string,
  projectId: string,
  sceneName: string
): { relPath: string; historyCount: number; code: string } {
  const projectDir = path.join(getProjectsDir(rootDir), projectId);
  const scene = getSceneSource(rootDir, projectId, sceneName);
  const historyFiles = getHistoryFiles(projectDir, scene.relPath);
  if (historyFiles.length === 0) {
    throw new Error("当前场景没有可撤销的历史版本。");
  }
  const latestBak = path.join(projectDir, ".history", historyFiles[0]);
  const prevCode = fs.readFileSync(latestBak, "utf-8");
  fs.writeFileSync(scene.filePath, prevCode, "utf-8");
  fs.rmSync(latestBak, { force: true });
  touchProjectUpdated(rootDir, projectId);

  return {
    relPath: scene.relPath,
    historyCount: historyFiles.length - 1,
    code: prevCode,
  };
}
