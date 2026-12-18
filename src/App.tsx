import React, { useCallback, useEffect, useState } from "react";
import { ArrowUpCircle, Download, ExternalLink, Loader2, X } from "lucide-react";
import { api } from "./api";
import { HomePage } from "./components/HomePage";
import { EditorPage } from "./components/EditorPage";
import { WebHomePage } from "./components/WebHomePage";
import { WebPreviewPage } from "./components/WebPreviewPage";
import { SettingsModal } from "./components/SettingsModal";
import { PromptModal } from "./components/PromptModal";
import type { AppUpdateCheckResult, AppUpdateDownloadStatus, ProjectSummary, StudioMode, StudioSettings, WebProjectSummary } from "./types";

function getInitialMode(): StudioMode {
  try {
    const params = new URLSearchParams(window.location.search);
    const m = params.get("mode") || sessionStorage.getItem("vs_mode");
    return m === "video" ? "video" : "web";
  } catch {
    return "web";
  }
}

function getProjectIdFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("project") || sessionStorage.getItem("vs_active_project");
  } catch {
    return null;
  }
}

function getWebProjectIdFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("webProject") || sessionStorage.getItem("vs_active_web_project");
  } catch {
    return null;
  }
}

function syncUrlState(mode: StudioMode, projectId: string | null, webProjectId: string | null) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("mode", mode);
    sessionStorage.setItem("vs_mode", mode);

    if (projectId) {
      url.searchParams.set("project", projectId);
      sessionStorage.setItem("vs_active_project", projectId);
    } else {
      url.searchParams.delete("project");
      sessionStorage.removeItem("vs_active_project");
    }

    if (webProjectId) {
      url.searchParams.set("webProject", webProjectId);
      sessionStorage.setItem("vs_active_web_project", webProjectId);
    } else {
      url.searchParams.delete("webProject");
      sessionStorage.removeItem("vs_active_web_project");
    }

    window.history.replaceState({}, "", url.toString());
  } catch {
    // ignore
  }
}

export const App: React.FC = () => {
  const [mode, setMode] = useState<StudioMode>(getInitialMode);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeProject, setActiveProject] = useState<ProjectSummary | null>(null);

  const [webProjects, setWebProjects] = useState<WebProjectSummary[]>([]);
  const [webLoading, setWebLoading] = useState(true);
  const [activeWebProject, setActiveWebProject] = useState<WebProjectSummary | null>(null);

  const [settings, setSettings] = useState<StudioSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptTab, setPromptTab] = useState<"web" | "video">("web");
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateCheckResult | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [bannerDownload, setBannerDownload] = useState<AppUpdateDownloadStatus | null>(null);

  const openPrompt = (tab: "web" | "video") => {
    setPromptTab(tab);
    setPromptOpen(true);
  };

  const refreshProjects = useCallback(async () => {
    try {
      const { projects: list } = await api.listProjects();
      setProjects(list);
      setActiveProject((prev) => {
        if (prev) return list.find((p) => p.id === prev.id) || prev;
        const savedId = getProjectIdFromUrl();
        if (savedId) return list.find((p) => p.id === savedId) || null;
        return null;
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshWebProjects = useCallback(async () => {
    try {
      const { projects: list } = await api.listWebProjects();
      setWebProjects(list);
      setActiveWebProject((prev) => {
        if (prev) return list.find((p) => p.id === prev.id) || prev;
        const savedId = getWebProjectIdFromUrl();
        if (savedId) return list.find((p) => p.id === savedId) || null;
        return null;
      });
    } finally {
      setWebLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshProjects();
    refreshWebProjects();
    api.getSettings().then(setSettings).catch(() => {});
    // Silently check GitHub Releases for updates if a repository is configured
    api
      .getAppInfo()
      .then((info) => {
        if (info.githubRepo) {
          return api.checkAppUpdate(info.githubRepo).then((res) => {
            if (res.hasUpdate) setAvailableUpdate(res);
          });
        }
      })
      .catch(() => {});
  }, [refreshProjects, refreshWebProjects]);

  const handleBannerDownload = async () => {
    if (!availableUpdate?.downloadUrl) return;
    try {
      const st = await api.downloadAppUpdate(availableUpdate.downloadUrl, availableUpdate.assetName);
      setBannerDownload(st);
      const timer = window.setInterval(async () => {
        try {
          const next = await api.getAppUpdateStatus();
          setBannerDownload(next);
          if (next.status === "done" || next.status === "error" || next.status === "idle") {
            window.clearInterval(timer);
          }
        } catch {
          window.clearInterval(timer);
        }
      }, 600);
    } catch {
      // ignore
    }
  };

  const handleSwitchMode = (nextMode: StudioMode) => {
    setMode(nextMode);
    if (nextMode === "web") {
      setActiveProject(null);
      syncUrlState("web", null, activeWebProject?.id || null);
      refreshWebProjects();
    } else {
      setActiveWebProject(null);
      syncUrlState("video", activeProject?.id || null, null);
      refreshProjects();
    }
  };

  const handleOpenProject = (p: ProjectSummary) => {
    syncUrlState("video", p.id, null);
    setActiveProject(p);
  };

  const handleBackHome = () => {
    syncUrlState("video", null, null);
    setActiveProject(null);
    refreshProjects();
  };

  const handleOpenWebProject = (p: WebProjectSummary) => {
    syncUrlState("web", null, p.id);
    setActiveWebProject(p);
  };

  const handleBackWebHome = useCallback(() => {
    syncUrlState("web", null, null);
    setActiveWebProject(null);
    refreshWebProjects();
  }, [refreshWebProjects]);

  const handleWebProjectUpdated = useCallback((updated: WebProjectSummary) => {
    setActiveWebProject(updated);
    setWebProjects((list) => list.map((p) => (p.id === updated.id ? updated : p)));
  }, []);

  return (
    <>
      {availableUpdate && !updateBannerDismissed && (
        <div className="sticky top-0 z-50 flex items-center justify-between gap-3 border-b border-amber-400/30 bg-[#e86a4a] px-4 py-2 text-xs text-white shadow-md">
          <div className="flex items-center gap-2 min-w-0">
            <ArrowUpCircle className="w-4 h-4 shrink-0" />
            <span className="font-semibold truncate">
              发现新版本 Token Saver v{availableUpdate.latestVersion}（当前 v{availableUpdate.currentVersion}）
            </span>
            {bannerDownload?.status === "done" && (
              <span className="rounded bg-black/20 px-2 py-0.5 text-[11px]">✓ 已启动安装程序</span>
            )}
            {bannerDownload?.status === "error" && (
              <span className="rounded bg-black/25 px-2 py-0.5 text-[11px]">下载失败：{bannerDownload.error}</span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {availableUpdate.htmlUrl && (
              <a
                href={availableUpdate.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-medium hover:bg-white/25 transition"
              >
                <ExternalLink className="w-3 h-3" />
                更新日志
              </a>
            )}
            {availableUpdate.downloadUrl && (
              <button
                type="button"
                onClick={handleBannerDownload}
                disabled={bannerDownload?.status === "downloading"}
                className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1 text-[11px] font-semibold text-[#261e19] hover:bg-amber-50 disabled:opacity-70 transition cursor-pointer"
              >
                {bannerDownload?.status === "downloading" ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Download className="w-3 h-3" />
                )}
                {bannerDownload?.status === "downloading"
                  ? `下载中 ${bannerDownload.percent}%`
                  : "立即一键更新"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setUpdateBannerDismissed(true)}
              className="rounded-md p-1 hover:bg-white/15 transition cursor-pointer"
              title="稍后提醒"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
      {mode === "web" ? (
        activeWebProject ? (
          <WebPreviewPage
            project={activeWebProject}
            settings={settings}
            onBack={handleBackWebHome}
            onOpenSettings={() => setSettingsOpen(true)}
            onProjectUpdated={handleWebProjectUpdated}
          />
        ) : (
          <WebHomePage
            projects={webProjects}
            loading={webLoading}
            onRefresh={refreshWebProjects}
            onOpenProject={handleOpenWebProject}
            onSwitchMode={handleSwitchMode}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenPrompt={() => openPrompt("web")}
          />
        )
      ) : activeProject ? (
        <EditorPage
          project={activeProject}
          settings={settings}
          onBack={handleBackHome}
          onOpenSettings={() => setSettingsOpen(true)}
          onProjectUpdated={(updated) => {
            setActiveProject(updated);
            setProjects((list) => list.map((p) => (p.id === updated.id ? updated : p)));
          }}
        />
      ) : (
        <HomePage
          projects={projects}
          loading={loading}
          onRefresh={refreshProjects}
          onOpenProject={handleOpenProject}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenPrompt={() => openPrompt("video")}
          onSwitchMode={handleSwitchMode}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={(next) => setSettings(next)}
      />
      <PromptModal open={promptOpen} initialTab={promptTab} onClose={() => setPromptOpen(false)} />
    </>
  );
};
