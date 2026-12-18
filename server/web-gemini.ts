import fs from "node:fs";
import path from "node:path";
import { transform } from "esbuild";
import { loadSettings } from "./settings";
import {
  getWebProject,
  locateWebElementFile,
  pushWebEditTransaction,
  startWebProjectRebuild,
  type WebBuildJob,
} from "./web-projects";

export interface WebSelectedElement {
  kind: "image" | "svg" | "text" | "element";
  tagName: string;
  rawText?: string;
  renderedText?: string;
  imageSrc?: string;
  resolvedSrc?: string;
  isBackgroundImage?: boolean;
  className?: string;
  id?: string;
  outerHTML?: string;
  width?: number;
  height?: number;
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:tsx|ts|typescript|jsx|javascript|html|css)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/);
  if (match) return match[1].trim() + "\n";
  const fences = Array.from(
    trimmed.matchAll(/```(?:tsx|ts|typescript|jsx|javascript|html|css)?\s*\r?\n([\s\S]*?)\r?\n```/g)
  );
  if (fences.length > 0) {
    const best = fences.sort((a, b) => b[1].length - a[1].length)[0];
    return best[1].trim() + "\n";
  }
  return trimmed + "\n";
}

async function validateCodeSyntax(filePath: string, code: string): Promise<string | null> {
  const ext = path.extname(filePath).toLowerCase();
  const loaderMap: Record<string, "tsx" | "ts" | "jsx" | "js"> = {
    ".tsx": "tsx",
    ".ts": "ts",
    ".jsx": "jsx",
    ".js": "js",
  };
  const loader = loaderMap[ext];
  if (!loader) return null;
  try {
    await transform(code, { loader, jsx: "automatic", target: "es2022" });
    return null;
  } catch (err: any) {
    const msg = err?.message || String(err);
    // Ignore esbuild service/spawn infrastructure errors in packaged Electron so valid Gemini code isn't falsely blocked
    if (/service is no longer running|EPIPE|ENOENT|EPERM|spawn/i.test(msg)) {
      return null;
    }
    return msg;
  }
}

export interface WebReferenceImage {
  name?: string;
  mimeType: string;
  dataBase64: string;
}

async function callGemini(
  apiKey: string,
  baseUrl: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  referenceImages?: WebReferenceImage[]
): Promise<string> {
  const cleanBase = (baseUrl || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  const cleanModel = model.trim().replace(/^models\//, "");
  const url = `${cleanBase}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

  const reqParts: any[] = [];
  if (Array.isArray(referenceImages) && referenceImages.length > 0) {
    for (const img of referenceImages.slice(0, 4)) {
      if (img?.dataBase64 && img?.mimeType) {
        reqParts.push({
          inlineData: {
            mimeType: img.mimeType,
            data: img.dataBase64,
          },
        });
      }
    }
  }
  reqParts.push({ text: userPrompt });

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: reqParts }],
      generationConfig: {
        temperature: 0.25,
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Gemini 请求失败 (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }

  const data: any = await res.json();
  const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p?.text || "").join("");
  if (!text.trim()) {
    throw new Error("Gemini 返回内容为空，请检查模型设置或稍后重试。");
  }
  return text;
}

export async function editWebElementWithGemini(
  rootDir: string,
  projectId: string,
  params: {
    instruction: string;
    relPath?: string;
    element?: WebSelectedElement | null;
    referenceImages?: WebReferenceImage[];
    autoRebuild?: boolean;
  }
): Promise<{
  relPath: string;
  historyCount: number;
  repaired: boolean;
  buildJob: WebBuildJob | null;
}> {
  const instruction = (params.instruction || "").trim();
  if (!instruction) throw new Error("请输入你希望 Gemini 修改的具体指令。");

  const settings = loadSettings(rootDir);
  if (!settings.geminiApiKey?.trim()) {
    throw new Error("请先点击右上角「设置」填入 Gemini API Key 并选择模型。");
  }
  if (!settings.geminiModel?.trim()) {
    throw new Error("请先在「设置」中选择一个 Gemini 模型。");
  }

  const project = getWebProject(rootDir, projectId);
  if (!project) throw new Error("网页项目不存在");

  let targetRel = (params.relPath || "").trim();
  if (!targetRel) {
    const located = locateWebElementFile(rootDir, projectId, params.element || {});
    targetRel = located.relPath || "";
  }
  if (!targetRel) {
    throw new Error("未找到可编辑的网页源文件。");
  }

  const targetFull = path.resolve(project.rootPath, targetRel);
  if (!targetFull.startsWith(path.resolve(project.rootPath)) || !fs.existsSync(targetFull)) {
    throw new Error(`目标源文件不存在：${targetRel}`);
  }

  const originalCode = fs.readFileSync(targetFull, "utf-8");

  const systemPrompt = [
    "You are an expert front-end UI engineer editing a single web project source file.",
    "STRICT RULES:",
    "1. Return ONLY the complete, updated file contents inside a single fenced code block (no explanations before or after).",
    "2. Keep all existing exports, imports, TypeScript types, layout structure, and unrelated elements intact unless the user explicitly asks to change them.",
    "3. If the user asks to redesign/recreate an icon or decorative graphic (e.g., replacing an external PNG icon with a custom vector/3D-style SVG), craft a clean, high-craft inline SVG with gradients/glows/animations that matches the page aesthetic, and do NOT invent broken external image URLs.",
    "4. Only use packages already imported in the file or standard React/Tailwind/inline SVG/CSS.",
  ].join("\n");

  const elementDesc = params.element
    ? [
        "### Selected Element Context",
        `- Kind: ${params.element.kind}`,
        `- Tag: <${params.element.tagName}>`,
        params.element.rawText ? `- Text: ${params.element.rawText}` : "",
        params.element.imageSrc ? `- Image Src: ${params.element.imageSrc}` : "",
        params.element.className ? `- ClassName: ${params.element.className}` : "",
        params.element.width && params.element.height ? `- Rendered Size: ${params.element.width}x${params.element.height}px` : "",
        params.element.outerHTML ? `- Rendered HTML Snippet:\n\`\`\`html\n${params.element.outerHTML.slice(0, 1200)}\n\`\`\`` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "### Selected Element Context\n(No specific element selected; apply user's instruction to this file.)";

  const refCount = Array.isArray(params.referenceImages) ? params.referenceImages.length : 0;
  const refNote =
    refCount > 0
      ? `\n### Reference Image(s) Attached (${refCount})\nThe user attached ${refCount} reference image(s) in this message. Carefully study the visual style, shape, silhouette, color palette, lighting, and proportions of the reference image(s), and combine them with the user's instruction when recreating or styling the target element in code (e.g., crafted inline SVG / CSS / React component).\n`
      : "";

  const userPrompt = [
    `### Target File: ${targetRel}`,
    elementDesc,
    refNote,
    "### User Instruction",
    instruction,
    "",
    "### Current File Code",
    "```",
    originalCode,
    "```",
    "",
    "Return ONLY the complete updated file inside a fenced code block.",
  ].join("\n");

  const rawReply = await callGemini(
    settings.geminiApiKey,
    settings.geminiBaseUrl,
    settings.geminiModel,
    systemPrompt,
    userPrompt,
    params.referenceImages
  );

  let nextCode = stripCodeFences(rawReply);
  let repaired = false;

  const syntaxErr = await validateCodeSyntax(targetFull, nextCode);
  if (syntaxErr) {
    const repairPrompt = [
      `The updated code for ${targetRel} has a syntax error:`,
      syntaxErr,
      "",
      "Fix ONLY the syntax error while keeping the requested UI change intact. Return ONLY the complete valid file inside a fenced code block.",
      "```",
      nextCode,
      "```",
    ].join("\n");

    const repairReply = await callGemini(
      settings.geminiApiKey,
      settings.geminiBaseUrl,
      settings.geminiModel,
      systemPrompt,
      repairPrompt
    );
    nextCode = stripCodeFences(repairReply);
    const secondErr = await validateCodeSyntax(targetFull, nextCode);
    if (secondErr) {
      throw new Error(`Gemini 生成的代码存在语法错误，已自动拦截未写入原文件：${secondErr.slice(0, 220)}`);
    }
    repaired = true;
  }

  // Backup and write
  const historyCount = pushWebEditTransaction(rootDir, projectId, {
    oldText: `[Gemini] ${targetRel}`,
    newText: instruction.slice(0, 80),
    backups: [{ filePath: targetFull, content: originalCode }],
  });

  fs.writeFileSync(targetFull, nextCode, "utf-8");

  let buildJob: WebBuildJob | null = null;
  if (params.autoRebuild !== false && project.hasSrc && fs.existsSync(path.join(project.rootPath, "package.json"))) {
    buildJob = startWebProjectRebuild(rootDir, projectId);
  }

  return {
    relPath: targetRel,
    historyCount,
    repaired,
    buildJob,
  };
}
