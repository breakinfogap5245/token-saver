import fs from "node:fs";
import path from "node:path";
import { getHistoryFiles, getProjectsDir, parseSceneMap, touchProjectUpdated } from "./projects";

export interface LabelMatch {
  file: string;
  fullText: string;
  matchedBy: "exact" | "prefix";
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeJsString(s: string, quote: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/\r/g, "")
    .replace(/\n/g, "\\n")
    .replace(new RegExp(escapeRegExp(quote), "g"), `\\${quote}`);
}

function unescapeJsString(s: string): string {
  return s.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\\/g, "\\");
}

/**
 * Find string literals inside a file (preferring the matching language block in labels.ts).
 */
function extractStringLiterals(content: string): Array<{ raw: string; value: string; quote: string; index: number; end: number }> {
  const results: Array<{ raw: string; value: string; quote: string; index: number; end: number }> = [];
  const regex = /(["'])((?:\\.|(?!\1)[^\\\r\n])*)\1/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(content)) !== null) {
    results.push({
      raw: m[0],
      quote: m[1],
      value: unescapeJsString(m[2]),
      index: m.index,
      end: m.index + m[0].length,
    });
  }
  return results;
}

function findLangBlockBounds(content: string, lang: string): { start: number; end: number } | null {
  const re = new RegExp(`\\b${escapeRegExp(lang)}\\s*:\\s*\\{`);
  const m = re.exec(content);
  if (!m) return null;
  let depth = 0;
  let start = m.index + m[0].length - 1;
  for (let i = start; i < content.length; i++) {
    if (content[i] === "{") depth++;
    else if (content[i] === "}") {
      depth--;
      if (depth === 0) return { start, end: i + 1 };
    }
  }
  return { start, end: content.length };
}

export function resolveCanvasText(
  rootDir: string,
  projectId: string,
  clickedText: string,
  lang: string,
  sceneName?: string
): LabelMatch | null {
  const cleaned = clickedText.replace(/[▍▎▌█|]+$/g, "").trim();
  if (!cleaned) return null;

  const projectDir = path.join(getProjectsDir(rootDir), projectId);
  const labelsPath = path.join(projectDir, "src", "labels.ts");

  // 1. Check src/labels.ts (prefer matching lang section)
  if (fs.existsSync(labelsPath)) {
    const content = fs.readFileSync(labelsPath, "utf-8");
    const bounds = findLangBlockBounds(content, lang);
    const lits = extractStringLiterals(content).filter(
      (l) => !bounds || (l.index >= bounds.start && l.end <= bounds.end)
    );

    // Exact match first (normalized whitespace/newlines)
    const norm = (s: string) => s.replace(/\s+/g, " ").trim();
    const exact = lits.find((l) => l.value === cleaned || norm(l.value) === norm(cleaned));
    if (exact) {
      return { file: "src/labels.ts", fullText: exact.value, matchedBy: "exact" };
    }
    // Prefix match (for typewriter animations like "1900 年 3 月" -> "1900 年 3 月 · 罗布泊北")
    if (cleaned.length >= 2) {
      const prefix = lits.find((l) => l.value.startsWith(cleaned) || norm(l.value).startsWith(norm(cleaned)));
      if (prefix) {
        return { file: "src/labels.ts", fullText: prefix.value, matchedBy: "prefix" };
      }
    }
  }

  // 2. Check current scene file for hardcoded text
  if (sceneName) {
    const sceneMap = parseSceneMap(projectDir);
    const info = sceneMap.get(sceneName);
    if (info) {
      const scenePath = path.join(projectDir, info.relPath);
      if (fs.existsSync(scenePath)) {
        const content = fs.readFileSync(scenePath, "utf-8");
        if (content.includes(cleaned)) {
          return { file: info.relPath, fullText: cleaned, matchedBy: "exact" };
        }
      }
    }
  }

  return null;
}

export function updateCanvasText(
  rootDir: string,
  projectId: string,
  params: { oldText: string; newText: string; lang: string; sceneName?: string }
): { file: string; historyCount: number } {
  const projectDir = path.join(getProjectsDir(rootDir), projectId);
  const match = resolveCanvasText(rootDir, projectId, params.oldText, params.lang, params.sceneName);
  if (!match) {
    throw new Error(`未在项目文字资源（src/labels.ts 或当前分镜文件）中找到「${params.oldText}」，你可以直接使用下方的「Gemini 改画面」来修改它。`);
  }

  const targetPath = path.join(projectDir, match.file);
  const content = fs.readFileSync(targetPath, "utf-8");

  let updated = content;
  if (match.file === "src/labels.ts") {
    const bounds = findLangBlockBounds(content, params.lang);
    const lits = extractStringLiterals(content).filter(
      (l) => !bounds || (l.index >= bounds.start && l.end <= bounds.end)
    );
    const norm = (s: string) => s.replace(/\s+/g, " ").trim();
    const targetLit = lits.find((l) => l.value === match.fullText || norm(l.value) === norm(match.fullText));
    if (!targetLit) {
      throw new Error("定位文字位置失败，请稍后重试。");
    }
    const replacement = `${targetLit.quote}${escapeJsString(params.newText, targetLit.quote)}${targetLit.quote}`;
    updated = content.slice(0, targetLit.index) + replacement + content.slice(targetLit.end);
  } else {
    const idx = content.indexOf(match.fullText);
    if (idx < 0) throw new Error("未找到原文字内容。");
    updated = content.slice(0, idx) + params.newText + content.slice(idx + match.fullText.length);
  }

  // Backup before modifying
  const historyDir = path.join(projectDir, ".history");
  fs.mkdirSync(historyDir, { recursive: true });
  const safeName = match.file.replace(/[\\/]/g, "__");
  fs.writeFileSync(path.join(historyDir, `${safeName}.${Date.now()}.bak`), content, "utf-8");

  fs.writeFileSync(targetPath, updated, "utf-8");
  touchProjectUpdated(rootDir, projectId);

  return {
    file: match.file,
    historyCount: getHistoryFiles(projectDir, match.file).length,
  };
}

export function undoFileEdit(rootDir: string, projectId: string, relPath: string): { file: string; historyCount: number } {
  const projectDir = path.join(getProjectsDir(rootDir), projectId);
  const historyFiles = getHistoryFiles(projectDir, relPath);
  if (historyFiles.length === 0) {
    throw new Error("没有可撤销的历史记录。");
  }
  const latestBak = path.join(projectDir, ".history", historyFiles[0]);
  const prev = fs.readFileSync(latestBak, "utf-8");
  fs.writeFileSync(path.join(projectDir, relPath), prev, "utf-8");
  fs.rmSync(latestBak, { force: true });
  touchProjectUpdated(rootDir, projectId);
  return { file: relPath, historyCount: historyFiles.length - 1 };
}
