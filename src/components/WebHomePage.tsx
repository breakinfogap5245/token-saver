import React, { useRef, useState } from "react";
import {
  Globe,
  Film,
  FolderOpen,
  FolderPlus,
  Upload,
  ExternalLink,
  Trash2,
  Edit3,
  Check,
  X,
  Loader2,
  AlertTriangle,
  Image as ImageIcon,
  Settings,
  Sparkles,
  FileCode2,
  Sun,
  Moon,
} from "lucide-react";
import { api } from "../api";
import type { StudioMode, WebProjectSummary } from "../types";
import { useI18n } from "../i18n";
import { useTheme } from "../theme";

interface Props {
  projects: WebProjectSummary[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenProject: (project: WebProjectSummary) => void;
  onSwitchMode: (mode: StudioMode) => void;
  onOpenSettings: () => void;
  onOpenPrompt: () => void;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const IGNORED_DIRS = new Set(["node_modules", ".git", ".history", ".next", ".cache", "__pycache__"]);

async function readEntryRecursive(
  entry: any,
  prefix: string,
  out: Array<{ relPath: string; file: File }>
): Promise<void> {
  if (entry.isFile) {
    const file: File = await new Promise((resolve, reject) => entry.file(resolve, reject));
    out.push({ relPath: prefix ? `${prefix}/${entry.name}` : entry.name, file });
    return;
  }
  if (entry.isDirectory) {
    const name: string = entry.name || "";
    if (IGNORED_DIRS.has(name) || name.endsWith("-gen")) return;
    const reader = entry.createReader();
    const readAll = async (): Promise<any[]> => {
      const all: any[] = [];
      while (true) {
        const batch: any[] = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch || batch.length === 0) break;
        all.push(...batch);
      }
      return all;
    };
    const entries = await readAll();
    const nextPrefix = prefix ? `${prefix}/${name}` : name;
    for (const child of entries) {
      await readEntryRecursive(child, nextPrefix, out);
    }
  }
}

export const WebHomePage: React.FC<Props> = ({
  projects,
  loading,
  onRefresh,
  onOpenProject,
  onSwitchMode,
  onOpenSettings,
  onOpenPrompt,
}) => {
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState("");
  const [error, setError] = useState("");
  const [showPathModal, setShowPathModal] = useState(false);
  const [folderPath, setFolderPath] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handlePickNativeFolder = async () => {
    setError("");
    setImporting(true);
    setImportMsg("正在打开系统文件夹选择框...");
    try {
      const { folderPath: picked } = await api.pickLocalFolder();
      if (!picked) {
        setImporting(false);
        setImportMsg("");
        return;
      }
      setImportMsg(`正在挂载本地网页目录 ${picked}...`);
      const { project } = await api.linkWebFolder(picked);
      await onRefresh();
      onOpenProject(project);
    } catch (e: any) {
      setError(e.message || String(e));
    } finally {
      setImporting(false);
      setImportMsg("");
    }
  };

  const handleLinkPath = async (override?: string) => {
    const target = (override ?? folderPath).trim();
    if (!target) return;
    setError("");
    setImporting(true);
    setImportMsg(`正在挂载本地网页目录 ${target}...`);
    try {
      const { project } = await api.linkWebFolder(target);
      setShowPathModal(false);
      await onRefresh();
      onOpenProject(project);
    } catch (e: any) {
      setError(e.message || String(e));
    } finally {
      setImporting(false);
      setImportMsg("");
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    setError("");

    // Electron native path support: link local folder directly in-place with zero copying!
    const droppedFiles = Array.from(e.dataTransfer.files || []);
    const electronGetPath = (window as any).electronAPI?.getPathForFile;
    if (droppedFiles.length > 0 && (electronGetPath || (droppedFiles[0] as any).path)) {
      const candidatePaths = droppedFiles
        .map((f) => (electronGetPath ? electronGetPath(f) : (f as any).path))
        .filter((p): p is string => typeof p === "string" && p.length > 0 && !p.toLowerCase().endsWith(".zip") && !p.toLowerCase().endsWith(".html") && !p.toLowerCase().endsWith(".htm"));
      const nonGen = candidatePaths.filter((p) => !p.endsWith("-gen"));
      const directFolder = nonGen[0] || candidatePaths[0];
      if (directFolder) {
        await handleLinkPath(directFolder);
        return;
      }
    }

    const items = Array.from(e.dataTransfer.items || []);
    const entries = items
      .map((it: any) => (typeof it.webkitGetAsEntry === "function" ? it.webkitGetAsEntry() : null))
      .filter(Boolean);

    // 1. Single zip file
    if (entries.length === 1 && entries[0].isFile && entries[0].name.toLowerCase().endsWith(".zip")) {
      const file = e.dataTransfer.files[0];
      if (file) {
        setImporting(true);
        setImportMsg(`正在解压并识别 ${file.name}...`);
        try {
          const { project } = await api.importWebZip(file);
          await onRefresh();
          onOpenProject(project);
        } catch (err: any) {
          setError(err.message || String(err));
        } finally {
          setImporting(false);
          setImportMsg("");
        }
        return;
      }
    }

    // 2. Folder(s) or HTML file(s)
    if (entries.length > 0) {
      setImporting(true);
      setImportMsg("正在读取拖入的网页文件（已自动忽略 node_modules 和 *-gen 目录）...");
      try {
        const collected: Array<{ relPath: string; file: File }> = [];
        let title = "web-page";

        // Filter out *-gen directories if multiple folders dropped
        const filteredEntries = entries.filter((ent: any) => !(ent.isDirectory && ent.name.endsWith("-gen")));
        const targetEntries = filteredEntries.length > 0 ? filteredEntries : entries;

        if (targetEntries.length === 1) {
          title = targetEntries[0].name.replace(/\.html?$/i, "");
        }

        for (const ent of targetEntries) {
          await readEntryRecursive(ent, "", collected);
        }

        if (collected.length === 0) {
          throw new Error("未在拖入的内容中读取到有效文件（如果你拖的是 *-gen 原图目录，请改拖网页项目目录）。");
        }

        setImportMsg(`正在导入 ${collected.length} 个文件...`);
        const payload: Array<{ relPath: string; contentBase64: string }> = [];
        for (const item of collected) {
          const buf = await item.file.arrayBuffer();
          payload.push({
            relPath: item.relPath,
            contentBase64: arrayBufferToBase64(buf),
          });
        }

        const { project } = await api.importWebFiles(title, payload);
        await onRefresh();
        onOpenProject(project);
      } catch (err: any) {
        setError(err.message || String(err));
      } finally {
        setImporting(false);
        setImportMsg("");
      }
      return;
    }

    // Fallback for plain files
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    if (files.length === 1 && files[0].name.toLowerCase().endsWith(".zip")) {
      setImporting(true);
      setImportMsg(`正在解压 ${files[0].name}...`);
      try {
        const { project } = await api.importWebZip(files[0]);
        await onRefresh();
        onOpenProject(project);
      } catch (err: any) {
        setError(err.message || String(err));
      } finally {
        setImporting(false);
        setImportMsg("");
      }
    }
  };

  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    setImporting(true);
    try {
      if (file.name.toLowerCase().endsWith(".zip")) {
        setImportMsg(`正在解压 ${file.name}...`);
        const { project } = await api.importWebZip(file);
        await onRefresh();
        onOpenProject(project);
      } else if (/\.html?$/i.test(file.name)) {
        setImportMsg(`正在导入 ${file.name}...`);
        const buf = await file.arrayBuffer();
        const { project } = await api.importWebFiles(file.name.replace(/\.html?$/i, ""), [
          { relPath: file.name, contentBase64: arrayBufferToBase64(buf) },
        ]);
        await onRefresh();
        onOpenProject(project);
      } else {
        throw new Error("请选择 .html 网页文件或 .zip 压缩包。");
      }
    } catch (err: any) {
      setError(err.message || String(err));
    } finally {
      setImporting(false);
      setImportMsg("");
    }
  };

  const handleDelete = async (e: React.MouseEvent, p: WebProjectSummary) => {
    e.stopPropagation();
    const tip =
      p.mode === "linked"
        ? `确定要从列表中移除「${p.title}」吗？（不会删除你电脑原目录里的任何文件）`
        : `确定要删除已导入的网页副本「${p.title}」吗？`;
    if (!window.confirm(tip)) return;
    await api.deleteWebProject(p.id);
    await onRefresh();
  };

  const handleRenameSave = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!editTitle.trim()) return;
    await api.renameWebProject(id, editTitle.trim());
    setEditingId(null);
    await onRefresh();
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0e1015] text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 bg-[#12151d]/90 backdrop-blur px-8 py-4">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/favicon.png"
              alt="Token Saver"
              className="h-10 w-10 rounded-xl shadow-md border border-black/10 object-cover"
            />
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">{t("webStudioTitle")}</h1>
              <p className="text-xs text-slate-400">{t("webStudioSub")}</p>
            </div>
          </div>

          {/* Mode Switcher */}
          <div className="ml-2 flex items-center rounded-xl border border-white/10 bg-white/5 p-1">
            <button
              type="button"
              onClick={() => onSwitchMode("video")}
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-400 hover:text-white transition cursor-pointer"
            >
              <Film className="w-3.5 h-3.5" />
              {t("tabVideo")}
            </button>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-lg bg-cyan-500/20 text-cyan-300 px-3 py-1.5 text-xs font-semibold cursor-default"
            >
              <Globe className="w-3.5 h-3.5" />
              {t("tabWeb")}
            </button>
          </div>
          <button
            type="button"
            onClick={toggleLang}
            className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:bg-white/10 transition cursor-pointer"
            title="Switch Language / 切换中英文"
          >
            {lang === "zh" ? "EN" : "中文"}
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 transition cursor-pointer"
            title={theme === "light" ? "切换深色主题" : "切换浅色主题"}
          >
            {theme === "light" ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5 text-amber-300" />}
          </button>
          <a
            href="https://www.breakinfogap.com"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:bg-white/10 transition"
            title="访问作者网站 www.breakinfogap.com"
          >
            <ExternalLink className="w-3 h-3 text-[#e86a4a]" />
            breakinfogap.com
          </a>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenPrompt}
            className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 transition cursor-pointer"
            title="查看让 AI 生成网页的省 Token 规范提示词"
          >
            <FileCode2 className="w-4 h-4 text-[#e86a4a]" />
            AI 网页规范
          </button>
          <button
            type="button"
            onClick={handlePickNativeFolder}
            disabled={importing}
            className="flex items-center gap-2 rounded-xl bg-[#e86a4a] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 transition cursor-pointer disabled:opacity-50 shadow-sm"
          >
            <FolderOpen className="w-4 h-4" />
            {t("pickLocalFolder")}
          </button>
          <button
            type="button"
            onClick={() => setShowPathModal(true)}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 transition cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />
            {t("enterPath")}
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center justify-center rounded-xl border border-white/10 bg-white/5 p-2 text-slate-300 hover:bg-white/10 transition cursor-pointer"
            title={t("settings")}
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-8 py-8 space-y-8">
        {/* Drop Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`relative rounded-2xl border-2 border-dashed p-8 text-center transition-all ${
            dragging
              ? "border-cyan-400 bg-cyan-500/10 scale-[1.005]"
              : "border-white/15 bg-white/[0.02] hover:border-white/25"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".html,.htm,.zip"
            className="hidden"
            onChange={handleFileInput}
          />

          {importing ? (
            <div className="flex flex-col items-center gap-3 py-4">
              <Loader2 className="w-8 h-8 animate-spin text-cyan-400" />
              <p className="text-sm font-medium text-white">{importMsg || "正在导入..."}</p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-300">
                <Upload className="w-7 h-7" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">
                  把网页文件夹、单文件 HTML 或 ZIP 直接拖到这里
                </h2>
                <p className="mt-1.5 text-xs text-slate-400 max-w-2xl mx-auto leading-relaxed">
                  支持 Claude Cage / Claude Code 生成的 React/Vite 项目（自动绕过 Linux 依赖冲突），也支持 ChatGPT 导出的单文件 HTML。
                  <br />
                  提示：如果拖入时顺手选了 <code className="text-cyan-300">*-gen</code> 素材目录也会自动忽略；若想<strong>原地修改电脑原目录文件</strong>，推荐点下方「选择本地文件夹」。
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={handlePickNativeFolder}
                  className="flex items-center gap-2 rounded-xl bg-cyan-500/20 border border-cyan-400/30 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30 transition cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4" />
                  选择本地文件夹（原地修改推荐）
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 transition cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  选择 .html / .zip 文件
                </button>
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError("")} className="text-rose-300 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Project Library */}
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              我的网页项目 ({projects.length})
            </h3>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-16 text-slate-400 text-sm gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              加载中...
            </div>
          ) : projects.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] py-16 text-center">
              <p className="text-sm text-slate-400">还没有导入任何网页项目</p>
              <p className="mt-1 text-xs text-slate-500">
                把 Claude Code / ChatGPT / Cursor 生成的网页文件夹直接拖到上方区域，或点击「选择本地文件夹」即可零 Token 预览与精修
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {projects.map((p) => (
                <div
                  key={p.id}
                  onClick={() => onOpenProject(p)}
                  className="group relative flex flex-col rounded-2xl border border-white/10 bg-[#151923] overflow-hidden hover:border-cyan-400/50 transition cursor-pointer"
                >
                  <div className={`h-24 bg-gradient-to-br ${p.coverGradient} p-4 flex flex-col justify-between`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-md bg-black/40 backdrop-blur px-2 py-0.5 text-[11px] font-medium text-white">
                        {p.kind === "vite-dist" ? "已构建 · dist" : p.kind === "static" ? "静态 HTML" : "待构建源码"}
                      </span>
                      <span className="rounded-md bg-black/30 px-2 py-0.5 text-[11px] text-slate-200">
                        {p.mode === "linked" ? "本地关联" : "已导入副本"}
                      </span>
                    </div>
                    {p.distStale && (
                      <div className="inline-flex items-center gap-1 self-start rounded-md bg-amber-500/25 border border-amber-400/40 px-2 py-0.5 text-[11px] text-amber-200">
                        <AlertTriangle className="w-3 h-3" />
                        源码有更新，建议重新构建
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-4 gap-3">
                    <div>
                      {editingId === p.id ? (
                        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <input
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleRenameSave(e as any, p.id);
                              if (e.key === "Escape") setEditingId(null);
                            }}
                            autoFocus
                            className="flex-1 rounded-lg border border-cyan-400/50 bg-black/40 px-2 py-1 text-sm text-white outline-none"
                          />
                          <button
                            type="button"
                            onClick={(e) => handleRenameSave(e, p.id)}
                            className="rounded-lg bg-cyan-500/20 p-1.5 text-cyan-300 hover:bg-cyan-500/30 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(null);
                            }}
                            className="rounded-lg bg-white/5 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="font-semibold text-white truncate">{p.title}</h4>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(p.id);
                              setEditTitle(p.title);
                            }}
                            className="opacity-0 group-hover:opacity-100 rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
                            title="重命名"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      <p className="mt-1 text-[11px] text-slate-500 truncate" title={p.rootPath}>
                        {p.rootPath}
                      </p>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-white/5">
                      <div className="flex items-center gap-1.5">
                        {p.genAssetsPath && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              api.openFolder(p.genAssetsPath!).catch(() => {});
                            }}
                            className="flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10 transition cursor-pointer"
                            title={`打开原图素材目录: ${p.genAssetsPath}`}
                          >
                            <ImageIcon className="w-3 h-3 text-cyan-400" />
                            原图素材
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="flex items-center gap-1 rounded-lg bg-cyan-500/15 px-2.5 py-1 text-xs font-medium text-cyan-300 group-hover:bg-cyan-500/25 transition">
                          <ExternalLink className="w-3.5 h-3.5" />
                          预览编辑
                        </span>
                        <button
                          type="button"
                          onClick={(e) => handleDelete(e, p)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400 transition cursor-pointer"
                          title="移除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      {/* Paste Path Modal */}
      {showPathModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => setShowPathModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#161a24] p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">挂载本地网页文件夹</h3>
              <button
                type="button"
                onClick={() => setShowPathModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              粘贴网页项目所在文件夹路径（如 <code className="text-cyan-300">D:\Projects\my-landing-page</code> 或{" "}
              <code className="text-cyan-300">~/Projects/my-site</code>）。挂载后不会复制文件，修改文字直接保存到原目录。
            </p>
            <input
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleLinkPath();
              }}
              placeholder="例如 D:\Projects\my-landing-page"
              autoFocus
              className="w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2.5 text-sm text-white outline-none focus:border-cyan-400"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPathModal(false)}
                className="rounded-xl border border-white/10 px-4 py-2 text-xs text-slate-300 hover:bg-white/5 cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => handleLinkPath()}
                disabled={importing || !folderPath.trim()}
                className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-50 cursor-pointer"
              >
                确定挂载并预览
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
