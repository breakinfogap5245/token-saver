import React, { createContext, useContext, useState } from "react";

export type UiLang = "zh" | "en";

const DICT = {
  zh: {
    videoStudioTitle: "Token Saver · 视频工作台",
    videoStudioSub: "拖入 AI 代码视频 · 点选改字幕配音 · Gemini 改画面 · 一键导出",
    webStudioTitle: "Token Saver · 网页工作台",
    webStudioSub: "拖入 Claude Code / ChatGPT 网页 · 零依赖秒开 · 点选改字换图 · CLI/MCP 生图",
    tabVideo: "视频工作台",
    tabWeb: "网页工作台",
    pickLocalFolder: "选择本地文件夹",
    pickLocalFolderRec: "选择本地文件夹（原地修改推荐）",
    enterPath: "输入路径",
    settings: "设置",
    dropTitle: "把网页文件夹、单文件 HTML 或 ZIP 直接拖到这里",
    dropSub:
      "支持 Claude Cage / Claude Code 生成的 React/Vite 项目（自动绕过跨平台依赖冲突），也支持 ChatGPT 导出的单文件 HTML。",
    chooseHtmlZip: "选择 .html / .zip 文件",
    myWebProjects: "我的网页项目",
    emptyWebProjects: "还没有导入任何网页项目",
    previewEdit: "预览编辑",
    rawAssets: "原图素材",
    staleTip: "源码有更新，建议重新构建",
    kindDist: "已构建 · dist",
    kindStatic: "静态 HTML",
    kindUnbuilt: "待构建源码",
    modeLinked: "本地关联",
    modeImported: "已导入副本",
  },
  en: {
    videoStudioTitle: "Token Saver · Video",
    videoStudioSub: "Import AI-coded videos · Click to edit captions & voice · Gemini visual edits · 1-click export",
    webStudioTitle: "Token Saver · Web",
    webStudioSub: "Preview Claude Code / ChatGPT pages · 0-Token text & image edits · Gemini & CLI/MCP tools",
    tabVideo: "Video Studio",
    tabWeb: "Web Studio",
    pickLocalFolder: "Open Local Folder",
    pickLocalFolderRec: "Open Local Folder (In-place Editing)",
    enterPath: "Paste Path",
    settings: "Settings",
    dropTitle: "Drop a web folder, single HTML file, or ZIP here",
    dropSub:
      "Works with React/Vite builds from Claude Code / Claude Cage (bypasses cross-OS node_modules issues) and single-file HTML from ChatGPT.",
    chooseHtmlZip: "Choose .html / .zip",
    myWebProjects: "Web Projects",
    emptyWebProjects: "No web projects yet",
    previewEdit: "Preview & Edit",
    rawAssets: "Raw Assets",
    staleTip: "Source updated — rebuild recommended",
    kindDist: "Built · dist",
    kindStatic: "Static HTML",
    kindUnbuilt: "Unbuilt Source",
    modeLinked: "Linked Local",
    modeImported: "Imported Copy",
  },
} as const;

export type I18nKey = keyof typeof DICT.zh;

interface I18nCtx {
  lang: UiLang;
  setLang: (lang: UiLang) => void;
  toggleLang: () => void;
  t: (key: I18nKey) => string;
}

const Context = createContext<I18nCtx>({
  lang: "zh",
  setLang: () => {},
  toggleLang: () => {},
  t: (k) => DICT.zh[k],
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<UiLang>(() => {
    try {
      const saved = localStorage.getItem("vs_ui_lang");
      if (saved === "en" || saved === "zh") return saved;
    } catch {
      // ignore
    }
    return "zh";
  });

  const setLang = (next: UiLang) => {
    setLangState(next);
    try {
      localStorage.setItem("vs_ui_lang", next);
    } catch {
      // ignore
    }
  };

  const toggleLang = () => setLang(lang === "zh" ? "en" : "zh");
  const t = (key: I18nKey) => DICT[lang][key] || DICT.zh[key];

  return <Context.Provider value={{ lang, setLang, toggleLang, t }}>{children}</Context.Provider>;
};

export function useI18n(): I18nCtx {
  return useContext(Context);
}
