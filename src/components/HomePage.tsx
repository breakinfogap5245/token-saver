import React, { useRef, useState } from "react";
import {
  Upload,
  FolderPlus,
  Settings,
  FileCode2,
  Play,
  Trash2,
  Film,
  Clock,
  Layers,
  Loader2,
  Edit3,
  Check,
  X,
  Globe,
  Sun,
  Moon,
  ExternalLink,
} from "lucide-react";
import { api } from "../api";
import { formatTime, type ProjectSummary, type StudioMode } from "../types";
import { useI18n } from "../i18n";
import { useTheme } from "../theme";

interface Props {
  projects: ProjectSummary[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenProject: (project: ProjectSummary) => void;
  onOpenSettings: () => void;
  onOpenPrompt: () => void;
  onSwitchMode: (mode: StudioMode) => void;
}

export const HomePage: React.FC<Props> = ({
  projects,
  loading,
  onRefresh,
  onOpenProject,
  onOpenSettings,
  onOpenPrompt,
  onSwitchMode,
}) => {
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState("");
  const [error, setError] = useState("");
  const [showFolderModal, setShowFolderModal] = useState(false);
  const [folderPath, setFolderPath] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleZipFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setError("请拖入 .zip 格式的项目压缩包，或者点击下方「导入本地文件夹」。");
      return;
    }
    setImporting(true);
    setImportMsg(`正在解压并解析 ${file.name}...`);
    setError("");
    try {
      const { project } = await api.importZip(file);
      await onRefresh();
      onOpenProject(project);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setImporting(false);
      setImportMsg("");
    }
  };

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
      setImportMsg(`正在导入本地项目 ${picked}...`);
      const { project } = await api.importFolder(picked);
      await onRefresh();
      onOpenProject(project);
    } catch (e: any) {
      setError(e.message || String(e));
    } finally {
      setImporting(false);
      setImportMsg("");
    }
  };

  const handleFolderImport = async (pathOverride?: string) => {
    const target = (pathOverride ?? folderPath).trim();
    if (!target) return;
    setImporting(true);
    setImportMsg(`正在导入本地项目 ${target}...`);
    setError("");
    try {
      const { project } = await api.importFolder(target);
      setShowFolderModal(false);
      await onRefresh();
      onOpenProject(project);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setImporting(false);
      setImportMsg("");
    }
  };

  const handleDelete = async (e: React.MouseEvent, project: ProjectSummary) => {
    e.stopPropagation();
    if (!window.confirm(`确定要从作品库删除「${project.title}」吗？（不会影响你电脑原始目录的文件）`)) return;
    try {
      await api.deleteProject(project.id);
      await onRefresh();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRenameSave = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!editTitle.trim()) return;
    await api.renameProject(id, editTitle.trim());
    setEditingId(null);
    await onRefresh();
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0e1015]">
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
              <h1 className="text-lg font-bold tracking-tight text-white">{t("videoStudioTitle")}</h1>
              <p className="text-xs text-slate-400">{t("videoStudioSub")}</p>
            </div>
          </div>

          <div className="ml-2 flex items-center rounded-xl border border-white/10 bg-white/5 p-1">
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-lg bg-amber-500/20 text-amber-300 px-3 py-1.5 text-xs font-semibold cursor-default"
            >
              <Film className="w-3.5 h-3.5" />
              {t("tabVideo")}
            </button>
            <button
              type="button"
              onClick={() => onSwitchMode("web")}
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-400 hover:text-white transition cursor-pointer"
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
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={onOpenPrompt}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-slate-200 hover:bg-white/10 transition"
          >
            <FileCode2 className="w-4 h-4 text-amber-400" />
            AI 项目格式规范
          </button>
          <a
            href="https://www.breakinfogap.com"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-white/10 transition"
            title="访问作者网站 www.breakinfogap.com"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#e86a4a]" />
            breakinfogap.com
          </a>
          <button
            onClick={onOpenSettings}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-slate-200 hover:bg-white/10 transition"
          >
            <Settings className="w-4 h-4 text-slate-300" />
            API 与语音设置
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-8 py-8 space-y-8">
        {error && (
          <div className="flex items-center justify-between rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            <span>{error}</span>
            <button onClick={() => setError("")} className="text-red-300 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Drag-and-drop import area */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (!file) return;
            if (file.name.toLowerCase().endsWith(".zip")) {
              handleZipFile(file);
              return;
            }
            // Electron native folder drag-and-drop support
            const electronGetPath = (window as any).electronAPI?.getPathForFile;
            const localPath = electronGetPath ? electronGetPath(file) : (file as any).path;
            if (typeof localPath === "string" && localPath.length > 0) {
              handleFolderImport(localPath);
            } else {
              handleZipFile(file);
            }
          }}
          className={`relative rounded-2xl border-2 border-dashed p-8 transition-all ${
            dragging
              ? "border-amber-400 bg-amber-400/10 scale-[1.01]"
              : "border-white/15 bg-gradient-to-br from-[#161a24] to-[#12151d] hover:border-white/25"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleZipFile(f);
              e.target.value = "";
            }}
          />

          {importing ? (
            <div className="flex flex-col items-center justify-center py-6 gap-3">
              <Loader2 className="w-9 h-9 text-amber-400 animate-spin" />
              <div className="text-sm font-medium text-white">{importMsg || "正在导入项目..."}</div>
            </div>
          ) : (
            <div className="flex flex-col md:flex-row items-center justify-between gap-6">
              <div className="flex items-center gap-5">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400 border border-amber-400/20">
                  <Upload className="w-7 h-7" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-white">拖入 AI 视频项目文件夹或压缩包（.zip）开始制作</h2>
                  <p className="text-sm text-slate-400 mt-1">
                    支持直接拖拽本地文件夹 / .zip，或点击右侧按钮选择本机文件夹导入；导入后自动解析剧本、配音和分镜画面
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  onClick={handlePickNativeFolder}
                  disabled={importing}
                  className="flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 transition shadow-lg shadow-amber-500/15 cursor-pointer disabled:opacity-50"
                >
                  <FolderPlus className="w-4 h-4" />
                  选择本地文件夹
                </button>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-medium text-white hover:bg-white/10 transition cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  导入 .zip
                </button>
                <button
                  onClick={() => setShowFolderModal(true)}
                  className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-xs font-medium text-slate-300 hover:bg-white/10 transition cursor-pointer"
                >
                  输入路径
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Project library grid */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              我的作品库
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-normal text-slate-300">
                {projects.length} 个作品
              </span>
            </h2>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-20 text-slate-400 gap-2">
              <Loader2 className="w-5 h-5 animate-spin" />
              正在加载作品库...
            </div>
          ) : projects.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#141720] p-12 text-center space-y-4">
              <div className="text-slate-300 text-base font-medium">作品库还是空的</div>
              <p className="text-sm text-slate-400">
                拖入一个 AI 生成的 Remotion 代码视频压缩包，或者直接选择本地项目文件夹导入：
              </p>
              <button
                onClick={handlePickNativeFolder}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500/20 border border-amber-400/40 px-5 py-2.5 text-sm font-medium text-amber-300 hover:bg-amber-500/30 transition cursor-pointer"
              >
                <FolderPlus className="w-4 h-4" />
                选择本地视频项目文件夹
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {projects.map((p) => {
                const defaultLang = p.langs[0] || "zh";
                const dur = p.durationSec[defaultLang] || 0;
                const readyAudio = p.hasAudio[defaultLang];
                return (
                  <div
                    key={p.id}
                    onClick={() => onOpenProject(p)}
                    className="group cursor-pointer rounded-2xl border border-white/10 bg-[#151822] overflow-hidden hover:border-amber-400/50 hover:shadow-xl hover:shadow-black/40 transition-all flex flex-col"
                  >
                    {/* Cover */}
                    <div className={`relative h-40 bg-gradient-to-br ${p.coverGradient} p-5 flex flex-col justify-between`}>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          {p.langs.map((l) => (
                            <span
                              key={l}
                              className="rounded-md bg-black/45 backdrop-blur px-2 py-0.5 text-[11px] font-medium text-white border border-white/10"
                            >
                              {l === "zh" ? "中文" : l === "en" ? "英文" : l.toUpperCase()}
                            </span>
                          ))}
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                            readyAudio ? "bg-emerald-500/25 text-emerald-200 border border-emerald-400/30" : "bg-amber-500/25 text-amber-200 border border-amber-400/30"
                          }`}
                        >
                          {readyAudio ? "已配音" : "待配音"}
                        </span>
                      </div>

                      <div className="flex items-end justify-between">
                        <div>
                          <div className="text-xs text-white/70 font-mono">{p.episode}</div>
                          <div className="text-2xl font-bold text-white tracking-tight mt-0.5">{p.title}</div>
                        </div>
                        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 backdrop-blur text-white group-hover:bg-amber-400 group-hover:text-slate-950 transition">
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        </div>
                      </div>
                    </div>

                    {/* Meta footer */}
                    <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between gap-2">
                        {editingId === p.id ? (
                          <div className="flex items-center gap-1.5 flex-1" onClick={(e) => e.stopPropagation()}>
                            <input
                              autoFocus
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") handleRenameSave(e as any, p.id);
                                if (e.key === "Escape") setEditingId(null);
                              }}
                              className="w-full rounded-lg border border-amber-400 bg-[#0e1015] px-2.5 py-1 text-sm text-white focus:outline-none"
                            />
                            <button
                              onClick={(e) => handleRenameSave(e, p.id)}
                              className="rounded-lg bg-amber-500 p-1.5 text-slate-950"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="font-medium text-white truncate">{p.title}</div>
                        )}

                        <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100">
                          <button
                            title="重命名"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(p.id);
                              setEditTitle(p.title);
                            }}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            title="删除作品"
                            onClick={(e) => handleDelete(e, p)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-red-500/20 hover:text-red-300"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 text-xs text-slate-400">
                        <span className="flex items-center gap-1">
                          <Layers className="w-3.5 h-3.5" />
                          {p.scenes.length} 个分镜
                        </span>
                        <span className="flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {dur > 0 ? formatTime(dur) : `${p.lineCount} 句台词`}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* Folder import modal */}
      {showFolderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#161922] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
              <h3 className="text-base font-semibold text-white">导入本地视频项目文件夹</h3>
              <button onClick={() => setShowFolderModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm text-slate-300 mb-1.5">文件夹路径</label>
                <input
                  type="text"
                  value={folderPath}
                  onChange={(e) => setFolderPath(e.target.value)}
                  placeholder="例如 D:\Projects\my-remotion-video 或 ~/Projects/my-video"
                  className="w-full rounded-xl border border-white/10 bg-[#0e1015] px-4 py-2.5 text-sm text-white focus:border-amber-400 focus:outline-none"
                />
                <p className="text-xs text-slate-400 mt-1.5">
                  导入时会复制一份安全副本到工作台作品库中，不会改动你原始目录里的任何文件。
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-white/10 px-6 py-4 bg-[#12151d]">
              <button
                onClick={() => setShowFolderModal(false)}
                className="rounded-xl px-4 py-2 text-sm text-slate-300 hover:bg-white/10"
              >
                取消
              </button>
              <button
                onClick={() => handleFolderImport()}
                disabled={importing}
                className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-medium text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {importing ? "导入中..." : "立即导入"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
