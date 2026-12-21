import React, { useEffect, useState } from "react";
import { X, Sparkles, Volume2, Save, CheckCircle2, Eye, EyeOff, RefreshCw, Zap, Loader2, Terminal, Plus, Trash2, Download, LogIn, FileJson, FolderOpen, ArrowUpCircle, ExternalLink } from "lucide-react";
import { api } from "../api";
import type { AppUpdateCheckResult, AppUpdateDownloadStatus, ConnectorInstallJob, ExternalAiTool, GeminiModelInfo, McpToolInfo, OfficialCliConnectorStatus, StudioSettings } from "../types";

const EXTERNAL_TOOL_PRESETS: Array<{ label: string; tool: Omit<ExternalAiTool, "id"> }> = [
  {
    label: "Higgsfield (CLI)",
    tool: {
      name: "Higgsfield CLI",
      kind: "cli",
      enabled: true,
      description: "通过 Higgsfield CLI 生成图片/素材并自动替换当前元素",
      commandTemplate: 'higgsfield generate --prompt "{{prompt}}" --ref "{{refImage}}" --output "{{outFile}}"',
      envJson: '{\n  "HIGGSFIELD_API_KEY": ""\n}',
    },
  },
  {
    label: "即梦 Jimeng (CLI)",
    tool: {
      name: "即梦 Jimeng CLI",
      kind: "cli",
      enabled: true,
      description: "通过即梦 CLI / 脚本生图并自动替换当前网页图片",
      commandTemplate: 'jimeng generate --prompt "{{prompt}}" --ref "{{refImage}}" --out "{{outFile}}"',
      envJson: '{\n  "JIMENG_API_KEY": ""\n}',
    },
  },
  {
    label: "MCP Server (stdio)",
    tool: {
      name: "外部生图 MCP (stdio)",
      kind: "mcp-stdio",
      enabled: true,
      description: "连接任意本地标准 MCP Server（如 Higgsfield / 即梦 / Flux MCP）",
      mcpCommand: "npx",
      mcpArgs: ["-y", "@example/image-mcp-server"],
      mcpToolName: "generate_image",
      mcpArgsTemplate: '{\n  "prompt": "{{prompt}}",\n  "width": {{width}},\n  "height": {{height}}\n}',
      envJson: '{\n  "API_KEY": ""\n}',
    },
  },
  {
    label: "MCP Server (HTTP)",
    tool: {
      name: "远程 MCP (HTTP)",
      kind: "mcp-http",
      enabled: true,
      description: "连接远程 HTTP / Streamable HTTP MCP 服务",
      mcpUrl: "https://mcp.example.com/mcp",
      mcpToolName: "generate_image",
      mcpArgsTemplate: '{\n  "prompt": "{{prompt}}"\n}',
      headersJson: '{\n  "Authorization": "Bearer YOUR_TOKEN"\n}',
    },
  },
];

interface Props {
  open: boolean;
  onClose: () => void;
  onSaved?: (settings: StudioSettings) => void;
}

const FALLBACK_MODELS: GeminiModelInfo[] = [
  { id: "gemini-3.5-flash-lite", displayName: "Gemini 3.5 Flash Lite（推荐 · 极速稳定）" },
  { id: "gemini-3.5-flash", displayName: "Gemini 3.5 Flash" },
  { id: "gemini-2.5-pro", displayName: "Gemini 2.5 Pro" },
];

export const SettingsModal: React.FC<Props> = ({ open, onClose, onSaved }) => {
  const [settings, setSettings] = useState<StudioSettings | null>(null);
  const [tab, setTab] = useState<"gemini" | "tools" | "tts">("gemini");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState("");
  const [error, setError] = useState("");
  const [mcpToolsMap, setMcpToolsMap] = useState<Record<string, McpToolInfo[]>>({});
  const [loadingMcpId, setLoadingMcpId] = useState<string | null>(null);
  const [connectors, setConnectors] = useState<OfficialCliConnectorStatus[]>([]);
  const [loadingConnectors, setLoadingConnectors] = useState(false);
  const [installJobs, setInstallJobs] = useState<Record<string, ConnectorInstallJob>>({});
  const [showMcpImport, setShowMcpImport] = useState(false);
  const [mcpJsonText, setMcpJsonText] = useState("");

  const [models, setModels] = useState<GeminiModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState("");

  // App version & GitHub Releases auto-update state
  const [appVersion, setAppVersion] = useState("1.0.0");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateCheckResult | null>(null);
  const [updateErr, setUpdateErr] = useState("");
  const [downloadStatus, setDownloadStatus] = useState<AppUpdateDownloadStatus | null>(null);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateErr("");
    try {
      const res = await api.checkAppUpdate(settings?.githubRepo || undefined);
      setUpdateInfo(res);
    } catch (e: any) {
      setUpdateErr(e.message || String(e));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleStartUpdateDownload = async () => {
    if (!updateInfo?.downloadUrl) return;
    setUpdateErr("");
    try {
      const st = await api.downloadAppUpdate(updateInfo.downloadUrl, updateInfo.assetName);
      setDownloadStatus(st);
      const timer = window.setInterval(async () => {
        try {
          const next = await api.getAppUpdateStatus();
          setDownloadStatus(next);
          if (next.status === "done" || next.status === "error" || next.status === "idle") {
            window.clearInterval(timer);
          }
        } catch {
          window.clearInterval(timer);
        }
      }, 600);
    } catch (e: any) {
      setUpdateErr(e.message || String(e));
    }
  };

  const fetchModels = async (apiKey?: string, baseUrl?: string, silent = false) => {
    const key = apiKey ?? settings?.geminiApiKey;
    const base = baseUrl ?? settings?.geminiBaseUrl;
    if (!key?.trim()) {
      if (!silent) setError("请先填入 Gemini API Key 再拉取可用模型列表。");
      return;
    }
    setLoadingModels(true);
    if (!silent) setError("");
    try {
      const { models: list } = await api.listGeminiModels(key, base);
      setModels(list);
      if (!silent) {
        setSavedToast(`已从你的 API 拉取到 ${list.length} 个可用模型`);
        setTimeout(() => setSavedToast(""), 3000);
      }
    } catch (e: any) {
      if (!silent) setError(e.message);
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setError("");
    setSavedToast("");
    setTestResult("");
    api
      .getAppInfo()
      .then((info) => setAppVersion(info.version || "1.0.0"))
      .catch(() => {});
    api
      .getSettings()
      .then((s) => {
        setSettings(s);
        if (s.geminiApiKey?.trim()) {
          fetchModels(s.geminiApiKey, s.geminiBaseUrl, true);
        }
      })
      .catch((e) => setError(e.message));
  }, [open]);

  const refreshConnectors = async () => {
    setLoadingConnectors(true);
    try {
      const { connectors: list } = await api.listCliConnectors();
      setConnectors(list || []);
    } catch {
      // ignore
    } finally {
      setLoadingConnectors(false);
    }
  };

  useEffect(() => {
    if (open && tab === "tools") {
      refreshConnectors();
    }
  }, [open, tab]);

  // Poll active CLI install jobs
  useEffect(() => {
    const running = Object.values(installJobs).filter((j) => j.status === "running");
    if (running.length === 0) return;
    const timer = window.setInterval(async () => {
      for (const j of running) {
        try {
          const { job } = await api.getCliInstallJob(j.jobId);
          setInstallJobs((prev) => ({ ...prev, [job.connectorId]: job }));
          if (job.status === "done") {
            setSavedToast(`${job.connectorId} 安装完成！请点击「去登录授权」`);
            setTimeout(() => setSavedToast(""), 4000);
            refreshConnectors();
          } else if (job.status === "error") {
            setError(job.error || "安装失败");
          }
        } catch {
          // ignore
        }
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [installJobs]);

  const handleParseMcpJson = () => {
    setError("");
    try {
      const parsed = JSON.parse(mcpJsonText);
      const serversObj = parsed?.mcpServers && typeof parsed.mcpServers === "object" ? parsed.mcpServers : { "Imported MCP": parsed };
      const added: ExternalAiTool[] = [];
      for (const [name, cfg] of Object.entries<any>(serversObj)) {
        if (!cfg || typeof cfg !== "object") continue;
        if (cfg.url) {
          added.push({
            id: `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            name,
            kind: "mcp-http",
            enabled: true,
            mcpUrl: String(cfg.url),
            headersJson: cfg.headers ? JSON.stringify(cfg.headers, null, 2) : "",
            mcpArgsTemplate: '{\n  "prompt": "{{prompt}}"\n}',
          });
        } else if (cfg.command) {
          added.push({
            id: `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            name,
            kind: "mcp-stdio",
            enabled: true,
            mcpCommand: String(cfg.command),
            mcpArgs: Array.isArray(cfg.args) ? cfg.args.map(String) : [],
            envJson: cfg.env ? JSON.stringify(cfg.env, null, 2) : "",
            mcpArgsTemplate: '{\n  "prompt": "{{prompt}}"\n}',
          });
        }
      }
      if (added.length === 0) {
        throw new Error("未在 JSON 中找到有效的 command 或 url 字段。");
      }
      setSettings((prev) =>
        prev ? { ...prev, externalTools: [...(prev.externalTools || []), ...added] } : prev
      );
      setMcpJsonText("");
      setShowMcpImport(false);
      setSavedToast(`已导入 ${added.length} 个 MCP 配置，记得点击底部「保存设置」`);
      setTimeout(() => setSavedToast(""), 3500);
    } catch (e: any) {
      setError(`解析 MCP JSON 失败：${e.message || String(e)}`);
    }
  };

  if (!open || !settings) return null;

  const handleSave = async () => {
    setSaving(true);
    setError("");
    try {
      const updated = await api.saveSettings(settings);
      setSettings(updated);
      setSavedToast("设置已保存到本机");
      onSaved?.(updated);
      setTimeout(() => setSavedToast(""), 2200);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setError("");
    setTestResult("");
    try {
      const res = await api.testGemini(settings.geminiApiKey, settings.geminiBaseUrl, settings.geminiModel);
      setTestResult(`连接成功！模型「${settings.geminiModel}」返回：${res.reply}`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setTestingConn(false);
    }
  };

  const displayedModels = models.length > 0 ? models : FALLBACK_MODELS;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-white/10 bg-[#161922] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-white">工作台设置</h2>
            <p className="text-xs text-slate-400 mt-0.5">配置仅保存在你本机电脑（config.local.json），不会上传到任何第三方</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex border-b border-white/10 px-6 gap-6 bg-[#12151d]">
          <button
            onClick={() => setTab("gemini")}
            className={`flex items-center gap-2 py-3 text-sm font-medium border-b-2 transition ${
              tab === "gemini" ? "border-amber-400 text-amber-300" : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Sparkles className="w-4 h-4" />
            Gemini API
          </button>
          <button
            onClick={() => setTab("tools")}
            className={`flex items-center gap-2 py-3 text-sm font-medium border-b-2 transition ${
              tab === "tools" ? "border-cyan-400 text-cyan-300" : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Terminal className="w-4 h-4" />
            CLI / MCP 工具
          </button>
          <button
            onClick={() => setTab("tts")}
            className={`flex items-center gap-2 py-3 text-sm font-medium border-b-2 transition ${
              tab === "tts" ? "border-amber-400 text-amber-300" : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Volume2 className="w-4 h-4" />
            语音配音（TTS）
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[68vh] overflow-y-auto">
          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300 whitespace-pre-wrap">
              {error}
            </div>
          )}
          {testResult && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {testResult}
            </div>
          )}

          {tab === "tools" ? (
            <div className="space-y-5">
              {/* 1. Official Platform CLI Connectors (Zero-Terminal Setup) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold text-white">主流平台 CLI 一键接入（免敲命令 · 无需 API Key）</h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      检测本机 CLI 工具状态，支持一键安装、打开浏览器登录授权并直接启用到网页工作台
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={refreshConnectors}
                    disabled={loadingConnectors}
                    className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10 transition cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingConnectors ? "animate-spin" : ""}`} />
                    重新检测
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {connectors.map((conn) => {
                    const job = installJobs[conn.id];
                    const isInstalling = job?.status === "running";
                    const alreadyAdded = (settings.externalTools || []).some(
                      (t) => t.name === conn.name || (t.commandTemplate || "").startsWith(conn.binary)
                    );
                    return (
                      <div key={conn.id} className="rounded-xl border border-white/10 bg-[#11141c] p-3.5 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-white">{conn.name}</span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  conn.installed
                                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                                    : "bg-white/5 text-slate-400 border border-white/10"
                                }`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${conn.installed ? "bg-emerald-400" : "bg-slate-500"}`} />
                                {conn.installed ? "已安装" : "未安装"}
                              </span>
                              {conn.installed && conn.authenticated === true && (
                                <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium bg-cyan-500/20 text-cyan-200 border border-cyan-400/30">
                                  已登录
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-400 mt-1">{conn.subtitle}</p>
                            {conn.version && (
                              <p className="text-[10px] font-mono text-emerald-300/70 mt-0.5 truncate">{conn.version}</p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {!conn.installed && (
                            <button
                              type="button"
                              disabled={isInstalling}
                              onClick={async () => {
                                setError("");
                                try {
                                  const { job: started } = await api.installCliConnector(conn.id);
                                  setInstallJobs((prev) => ({ ...prev, [conn.id]: started }));
                                } catch (e: any) {
                                  setError(e.message || "启动安装失败");
                                }
                              }}
                              className="flex items-center gap-1 rounded-lg bg-cyan-500/20 border border-cyan-400/40 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/30 transition cursor-pointer disabled:opacity-50"
                            >
                              {isInstalling ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                              {isInstalling ? "安装中..." : "一键安装"}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={async () => {
                              setError("");
                              try {
                                const r = await api.loginCliConnector(conn.id);
                                if (r.authUrl) {
                                  window.open(r.authUrl, "_blank", "noopener,noreferrer");
                                  setSavedToast("已在浏览器打开登录页面，完成授权后点「重新检测」即可！");
                                } else {
                                  setSavedToast(
                                    `已启动登录（${r.launchedCmd}）。授权完成后请点「重新检测」；若回调页提示 localhost 拒绝连接，请将地址栏 localhost 改为 127.0.0.1 回车。`
                                  );
                                }
                                setTimeout(() => setSavedToast(""), 8000);
                              } catch (e: any) {
                                setError(e.message || "打开登录失败");
                              }
                            }}
                            className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-white/10 transition cursor-pointer"
                          >
                            <LogIn className="w-3 h-3 text-amber-300" />
                            {conn.authenticated ? "重新登录" : "去登录授权"}
                          </button>

                          {!alreadyAdded ? (
                            <button
                              type="button"
                              onClick={() => {
                                const nextTool: ExternalAiTool = {
                                  id: `cli-${conn.id}-${Date.now().toString(36)}`,
                                  name: conn.name,
                                  kind: "cli",
                                  enabled: true,
                                  description: conn.subtitle,
                                  commandTemplate: conn.defaultTemplate,
                                };
                                setSettings({
                                  ...settings,
                                  externalTools: [...(settings.externalTools || []), nextTool],
                                });
                                setSavedToast(`已将 ${conn.name} 加入工作台列表，记得点「保存设置」`);
                                setTimeout(() => setSavedToast(""), 3000);
                              }}
                              className="flex items-center gap-1 rounded-lg bg-emerald-500/20 border border-emerald-400/30 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/30 transition cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              启用到工作台
                            </button>
                          ) : (
                            <span className="text-[11px] text-emerald-400 flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              已加入列表
                            </span>
                          )}
                        </div>

                        {job && job.logs.length > 0 && (
                          <div className="rounded-lg bg-black/50 border border-white/5 p-2 text-[10px] font-mono text-slate-400 max-h-20 overflow-y-auto">
                            {job.logs.slice(-4).map((l, i) => (
                              <div key={i} className="truncate">
                                {l}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 2. Quick Paste MCP JSON Importer + Custom Presets */}
              <div className="border-t border-white/10 pt-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowMcpImport((v) => !v)}
                    className="flex items-center gap-1.5 rounded-lg border border-violet-400/40 bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/25 transition cursor-pointer"
                  >
                    <FileJson className="w-3.5 h-3.5" />
                    粘贴 MCP JSON 一键导入
                  </button>

                  {EXTERNAL_TOOL_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        const nextTool: ExternalAiTool = {
                          ...preset.tool,
                          id: `tool-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
                        };
                        setSettings({
                          ...settings,
                          externalTools: [...(settings.externalTools || []), nextTool],
                        });
                      }}
                      className="flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {preset.label}
                    </button>
                  ))}
                </div>

                {showMcpImport && (
                  <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3.5 space-y-2.5">
                    <p className="text-[11px] text-slate-300">
                      直接粘贴任意平台官网提供的标准 <code className="text-violet-300">{`{"mcpServers": {...}}`}</code> 配置 JSON，自动解析命令、参数和环境变量：
                    </p>
                    <textarea
                      rows={5}
                      value={mcpJsonText}
                      onChange={(e) => setMcpJsonText(e.target.value)}
                      placeholder={'{\n  "mcpServers": {\n    "my-image-gen": {\n      "command": "npx",\n      "args": ["-y", "@example/mcp-server"]\n    }\n  }\n}'}
                      className="w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-xs font-mono text-white outline-none focus:border-violet-400"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowMcpImport(false)}
                        className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={handleParseMcpJson}
                        disabled={!mcpJsonText.trim()}
                        className="rounded-lg bg-violet-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-400 disabled:opacity-40 cursor-pointer"
                      >
                        解析并导入
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {(settings.externalTools || []).length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 py-8 text-center text-xs text-slate-500">
                  暂未配置外部 CLI / MCP 工具，点击上方任意预设模板即可快速添加
                </div>
              ) : (
                <div className="space-y-4">
                  {(settings.externalTools || []).map((tool, idx) => {
                    const updateTool = (patch: Partial<ExternalAiTool>) => {
                      const next = [...(settings.externalTools || [])];
                      next[idx] = { ...tool, ...patch };
                      setSettings({ ...settings, externalTools: next });
                    };
                    const discovered = mcpToolsMap[tool.id] || [];
                    return (
                      <div key={tool.id} className="rounded-xl border border-white/10 bg-[#11141c] p-4 space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2 flex-1">
                            <input
                              value={tool.name}
                              onChange={(e) => updateTool({ name: e.target.value })}
                              className="rounded-lg border border-white/10 bg-[#181c27] px-2.5 py-1 text-sm font-semibold text-white outline-none focus:border-cyan-400"
                            />
                            <select
                              value={tool.kind}
                              onChange={(e) => updateTool({ kind: e.target.value as ExternalAiTool["kind"] })}
                              className="rounded-lg border border-white/10 bg-[#181c27] px-2 py-1 text-xs text-cyan-200 outline-none"
                            >
                              <option value="cli">CLI 命令</option>
                              <option value="mcp-stdio">MCP (stdio)</option>
                              <option value="mcp-http">MCP (HTTP)</option>
                            </select>
                            <label className="flex items-center gap-1 text-xs text-slate-400 cursor-pointer ml-1">
                              <input
                                type="checkbox"
                                checked={tool.enabled}
                                onChange={(e) => updateTool({ enabled: e.target.checked })}
                              />
                              启用
                            </label>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next = (settings.externalTools || []).filter((t) => t.id !== tool.id);
                              setSettings({ ...settings, externalTools: next });
                            }}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400 transition cursor-pointer"
                            title="删除工具"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {tool.kind === "cli" ? (
                          <div className="space-y-2">
                            <label className="block text-[11px] text-slate-400">
                              命令模板（可用占位符：<code className="text-cyan-300">{"{{prompt}}"}</code>、
                              <code className="text-cyan-300">{"{{refImage}}"}</code>、
                              <code className="text-cyan-300">{"{{outFile}}"}</code>、
                              <code className="text-cyan-300">{"{{width}}"}</code>、
                              <code className="text-cyan-300">{"{{height}}"}</code>）
                            </label>
                            <input
                              value={tool.commandTemplate || ""}
                              onChange={(e) => updateTool({ commandTemplate: e.target.value })}
                              className="w-full rounded-lg border border-white/10 bg-[#181c27] px-3 py-2 text-xs font-mono text-white outline-none focus:border-cyan-400"
                            />
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {tool.kind === "mcp-stdio" ? (
                              <div className="grid grid-cols-3 gap-2">
                                <div>
                                  <label className="block text-[11px] text-slate-400 mb-1">启动命令</label>
                                  <input
                                    value={tool.mcpCommand || ""}
                                    onChange={(e) => updateTool({ mcpCommand: e.target.value })}
                                    placeholder="npx / uvx / python"
                                    className="w-full rounded-lg border border-white/10 bg-[#181c27] px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                                  />
                                </div>
                                <div className="col-span-2">
                                  <label className="block text-[11px] text-slate-400 mb-1">参数（空格分隔）</label>
                                  <input
                                    value={(tool.mcpArgs || []).join(" ")}
                                    onChange={(e) =>
                                      updateTool({ mcpArgs: e.target.value.split(/\s+/).filter(Boolean) })
                                    }
                                    placeholder="-y @xxx/mcp-server"
                                    className="w-full rounded-lg border border-white/10 bg-[#181c27] px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                                  />
                                </div>
                              </div>
                            ) : (
                              <div>
                                <label className="block text-[11px] text-slate-400 mb-1">MCP Server URL</label>
                                <input
                                  value={tool.mcpUrl || ""}
                                  onChange={(e) => updateTool({ mcpUrl: e.target.value })}
                                  placeholder="https://..."
                                  className="w-full rounded-lg border border-white/10 bg-[#181c27] px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                                />
                              </div>
                            )}

                            <div className="flex items-end gap-2">
                              <div className="flex-1">
                                <label className="block text-[11px] text-slate-400 mb-1">要调用的 MCP Tool 名称</label>
                                {discovered.length > 0 ? (
                                  <select
                                    value={tool.mcpToolName || ""}
                                    onChange={(e) => updateTool({ mcpToolName: e.target.value })}
                                    className="w-full rounded-lg border border-white/10 bg-[#181c27] px-2.5 py-1.5 text-xs text-white outline-none"
                                  >
                                    {discovered.map((t) => (
                                      <option key={t.name} value={t.name}>
                                        {t.name} {t.description ? `— ${t.description.slice(0, 40)}` : ""}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    value={tool.mcpToolName || ""}
                                    onChange={(e) => updateTool({ mcpToolName: e.target.value })}
                                    placeholder="例如 generate_image"
                                    className="w-full rounded-lg border border-white/10 bg-[#181c27] px-2.5 py-1.5 text-xs font-mono text-white outline-none"
                                  />
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={loadingMcpId === tool.id}
                                onClick={async () => {
                                  setLoadingMcpId(tool.id);
                                  setError("");
                                  try {
                                    const { tools } = await api.listMcpTools(tool);
                                    setMcpToolsMap((prev) => ({ ...prev, [tool.id]: tools }));
                                    if (tools.length > 0 && !tool.mcpToolName) {
                                      updateTool({ mcpToolName: tools[0].name });
                                    }
                                    setSavedToast(`已拉取到 ${tools.length} 个 MCP 工具`);
                                    setTimeout(() => setSavedToast(""), 3000);
                                  } catch (e: any) {
                                    setError(e.message || "拉取 MCP 工具失败");
                                  } finally {
                                    setLoadingMcpId(null);
                                  }
                                }}
                                className="flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-500/15 px-3 py-1.5 text-xs text-cyan-200 hover:bg-cyan-500/25 cursor-pointer disabled:opacity-50"
                              >
                                {loadingMcpId === tool.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3.5 h-3.5" />
                                )}
                                拉取工具
                              </button>
                            </div>

                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">
                                参数 JSON 模板（支持 {"{{prompt}}"} / {"{{refImageDataUrl}}"} / {"{{refImage}}"}）
                              </label>
                              <textarea
                                rows={3}
                                value={tool.mcpArgsTemplate || ""}
                                onChange={(e) => updateTool({ mcpArgsTemplate: e.target.value })}
                                className="w-full rounded-lg border border-white/10 bg-[#181c27] px-2.5 py-1.5 text-xs font-mono text-slate-200 outline-none"
                              />
                            </div>
                          </div>
                        )}

                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            {tool.kind === "mcp-http" ? "HTTP Headers (JSON)" : "环境变量 / API Key (JSON)"}
                          </label>
                          <textarea
                            rows={2}
                            value={tool.kind === "mcp-http" ? tool.headersJson || "" : tool.envJson || ""}
                            onChange={(e) =>
                              tool.kind === "mcp-http"
                                ? updateTool({ headersJson: e.target.value })
                                : updateTool({ envJson: e.target.value })
                            }
                            className="w-full rounded-lg border border-white/10 bg-[#181c27] px-2.5 py-1.5 text-xs font-mono text-slate-200 outline-none"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : tab === "gemini" ? (
            <>
              <div className="rounded-xl border border-white/10 bg-[#11141c] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <ArrowUpCircle className="w-4 h-4 text-amber-400" />
                    <span className="text-sm font-medium text-slate-200">软件版本与 GitHub 自动更新</span>
                    <span className="rounded-md bg-white/5 border border-white/10 px-2 py-0.5 text-[11px] font-mono text-slate-300">
                      v{appVersion}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCheckUpdate}
                    disabled={checkingUpdate}
                    className="flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 transition cursor-pointer"
                  >
                    {checkingUpdate ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                    {checkingUpdate ? "检查中..." : "检查更新"}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={settings.githubRepo || ""}
                    onChange={(e) => setSettings({ ...settings, githubRepo: e.target.value })}
                    placeholder="GitHub 仓库（例如 yourname/token-saver，发布到 GitHub 后填入）"
                    className="flex-1 rounded-xl border border-white/10 bg-[#0d1017] px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                  />
                </div>
                <p className="text-[11px] text-slate-400">
                  绑定 GitHub 仓库后，每次启动或点击「检查更新」会自动检测最新 Release；Windows 支持软件内一键下载并拉起覆盖安装，macOS 支持一键下载最新 .dmg。
                </p>

                {updateErr && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    {updateErr}
                  </div>
                )}

                {updateInfo && !updateInfo.configured && (
                  <div className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-300">
                    尚未配置 GitHub 仓库地址。等你把项目上传到 GitHub 后，在上方填入 <code className="text-amber-300">用户名/仓库名</code> 并保存即可开启软件内更新。
                  </div>
                )}

                {updateInfo && updateInfo.configured && updateInfo.error && (
                  <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    {updateInfo.error}
                  </div>
                )}

                {updateInfo && updateInfo.configured && !updateInfo.error && !updateInfo.hasUpdate && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    当前已是最新版本（v{updateInfo.currentVersion}）
                  </div>
                )}

                {updateInfo && updateInfo.hasUpdate && (
                  <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="text-xs font-semibold text-amber-200">
                        发现新版本：v{updateInfo.currentVersion} → v{updateInfo.latestVersion}
                        {updateInfo.releaseName ? `（${updateInfo.releaseName}）` : ""}
                      </div>
                      <div className="flex items-center gap-2">
                        {updateInfo.htmlUrl && (
                          <a
                            href={updateInfo.htmlUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                          >
                            <ExternalLink className="w-3 h-3" />
                            更新日志
                          </a>
                        )}
                        {updateInfo.downloadUrl && (
                          <button
                            type="button"
                            onClick={handleStartUpdateDownload}
                            disabled={downloadStatus?.status === "downloading"}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60 cursor-pointer"
                          >
                            {downloadStatus?.status === "downloading" ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            {downloadStatus?.status === "downloading"
                              ? `下载中 ${downloadStatus.percent}%`
                              : updateInfo.platform === "darwin"
                              ? "一键下载新版 .dmg"
                              : "立即一键更新"}
                          </button>
                        )}
                      </div>
                    </div>
                    {updateInfo.releaseNotes && (
                      <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/30 p-2 text-[11px] text-slate-300 font-sans">
                        {updateInfo.releaseNotes}
                      </pre>
                    )}
                    {downloadStatus && downloadStatus.status !== "idle" && (
                      <div className="space-y-1">
                        {downloadStatus.status === "downloading" && (
                          <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-amber-400 transition-all"
                              style={{ width: `${downloadStatus.percent}%` }}
                            />
                          </div>
                        )}
                        {downloadStatus.status === "done" && (
                          <div className="text-[11px] text-emerald-300">
                            ✓ 更新包已下载并自动启动安装程序，请按提示完成覆盖安装（原有项目与设置不会丢失）。
                          </div>
                        )}
                        {downloadStatus.status === "error" && (
                          <div className="flex items-center justify-between gap-2 text-[11px] text-red-300">
                            <span>下载失败：{downloadStatus.error}</span>
                            {updateInfo.downloadUrl && (
                              <a
                                href={updateInfo.downloadUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 underline text-amber-300 hover:text-amber-200"
                              >
                                用浏览器直接下载
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-white/10 bg-[#11141c] p-4 space-y-2">
                <label className="block text-sm font-medium text-slate-200">网页录屏 MP4 默认保存位置</label>
                <p className="text-[11px] text-slate-400">
                  留空则自动保存到系统「视频 / Movies → Token Saver」目录，不会污染原网页项目文件夹。
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={settings.recordingOutputDir || ""}
                    onChange={(e) => setSettings({ ...settings, recordingOutputDir: e.target.value })}
                    placeholder="例如 E:\ 或 E:\Recordings（留空使用系统视频目录）"
                    className="flex-1 rounded-xl border border-white/10 bg-[#0d1017] px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const { folderPath } = await api.pickLocalFolder();
                        if (folderPath) {
                          setSettings({ ...settings, recordingOutputDir: folderPath });
                        }
                      } catch {
                        // ignore
                      }
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 transition cursor-pointer shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
                    选择目录
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#11141c] p-4 space-y-2">
                <label className="block text-sm font-medium text-slate-200">视频成片 MP4 默认导出位置</label>
                <p className="text-[11px] text-slate-400">
                  留空则优先导出到原项目文件夹的 <code className="text-amber-300">out/</code> 目录（不再默认占 C 盘），也可指定任意磁盘目录。
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={settings.videoExportOutputDir || ""}
                    onChange={(e) => setSettings({ ...settings, videoExportOutputDir: e.target.value })}
                    placeholder="例如 E:\Videos（留空导出到原项目 out/ 目录）"
                    className="flex-1 rounded-xl border border-white/10 bg-[#0d1017] px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const { folderPath } = await api.pickLocalFolder();
                        if (folderPath) {
                          setSettings({ ...settings, videoExportOutputDir: folderPath });
                        }
                      } catch {
                        // ignore
                      }
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 transition cursor-pointer shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-emerald-300" />
                    选择目录
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-200 mb-1.5">Gemini API Key</label>
                <div className="relative">
                  <input
                    type={showKey ? "text" : "password"}
                    value={settings.geminiApiKey}
                    onChange={(e) => setSettings({ ...settings, geminiApiKey: e.target.value })}
                    placeholder="填入 AIza... 开头的 Gemini API Key"
                    className="w-full rounded-xl border border-white/10 bg-[#0e1015] px-4 py-2.5 pr-11 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(!showKey)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-sm font-medium text-slate-200">模型名称（支持自由输入，如 Gemini 4 / 3 / 2.5）</label>
                  <button
                    type="button"
                    onClick={() => fetchModels()}
                    disabled={loadingModels}
                    className="flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-300 hover:bg-amber-400/20 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingModels ? "animate-spin" : ""}`} />
                    {loadingModels ? "拉取中..." : "从我的 API 拉取可用模型"}
                  </button>
                </div>

                {/* Direct custom input */}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={settings.geminiModel}
                    onChange={(e) => setSettings({ ...settings, geminiModel: e.target.value })}
                    placeholder="直接输入任意模型 ID，例如 gemini-4-neon"
                    className="flex-1 rounded-xl border border-white/10 bg-[#0e1015] px-4 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleTestConnection}
                    disabled={testingConn}
                    className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-50 shrink-0"
                  >
                    {testingConn ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5 text-amber-400" />}
                    测试连接
                  </button>
                </div>

                {/* Clickable fetched/preset model selector */}
                <div className="mt-3">
                  <div className="text-[11px] text-slate-400 mb-1.5">
                    {models.length > 0
                      ? `你的 API Key 当前支持以下 ${models.length} 个 Gemini 模型（点击直接选用）：`
                      : "常用模型快捷选择（点击右上角「从我的 API 拉取可用模型」可获取你账号下所有真实可用模型）："}
                  </div>
                  <div className="max-h-40 overflow-y-auto flex flex-wrap gap-1.5 rounded-xl border border-white/10 bg-[#0e1015] p-2.5">
                    {displayedModels.map((m) => {
                      const active = settings.geminiModel === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSettings({ ...settings, geminiModel: m.id })}
                          title={m.displayName}
                          className={`rounded-lg px-2.5 py-1 text-xs font-mono transition border ${
                            active
                              ? "border-amber-400 bg-amber-400/20 text-amber-200 font-semibold"
                              : "border-white/10 bg-white/5 text-slate-300 hover:border-white/25 hover:text-white"
                          }`}
                        >
                          {m.id}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-200 mb-1.5">API 接口地址（如使用中转站可改这里）</label>
                <input
                  type="text"
                  value={settings.geminiBaseUrl}
                  onChange={(e) => setSettings({ ...settings, geminiBaseUrl: e.target.value })}
                  placeholder="https://generativelanguage.googleapis.com"
                  className="w-full rounded-xl border border-white/10 bg-[#0e1015] px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                />
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setSettings({ ...settings, ttsProvider: "edge" })}
                  className={`rounded-xl border p-4 text-left transition ${
                    settings.ttsProvider === "edge"
                      ? "border-amber-400 bg-amber-400/10"
                      : "border-white/10 bg-[#0e1015] hover:border-white/20"
                  }`}
                >
                  <div className="font-medium text-white text-sm">Edge-TTS（免费内置）</div>
                  <div className="text-xs text-slate-400 mt-1">开箱即用，支持中英文多音色和精准字级字幕对齐。</div>
                </button>
                <button
                  type="button"
                  onClick={() => setSettings({ ...settings, ttsProvider: "custom" })}
                  className={`rounded-xl border p-4 text-left transition ${
                    settings.ttsProvider === "custom"
                      ? "border-amber-400 bg-amber-400/10"
                      : "border-white/10 bg-[#0e1015] hover:border-white/20"
                  }`}
                >
                  <div className="font-medium text-white text-sm">自定义语音 API（通用扩展）</div>
                  <div className="text-xs text-slate-400 mt-1">可接入 MiniMax / Fish Audio / ElevenLabs 或本机 4060 语音克隆接口。</div>
                </button>
              </div>

              {settings.ttsProvider === "custom" && (
                <div className="space-y-4 rounded-xl border border-white/10 bg-[#0e1015] p-4">
                  <div className="grid grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">请求方式</label>
                      <select
                        value={settings.customTts.method}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            customTts: { ...settings.customTts, method: e.target.value as "POST" | "GET" },
                          })
                        }
                        className="w-full rounded-lg border border-white/10 bg-[#161922] px-3 py-2 text-sm text-white"
                      >
                        <option value="POST">POST</option>
                        <option value="GET">GET</option>
                      </select>
                    </div>
                    <div className="col-span-3">
                      <label className="block text-xs text-slate-400 mb-1">语音 API 地址</label>
                      <input
                        type="text"
                        value={settings.customTts.url}
                        onChange={(e) =>
                          setSettings({ ...settings, customTts: { ...settings.customTts, url: e.target.value } })
                        }
                        placeholder="例如 http://127.0.0.1:9880/tts 或云端语音接口 URL"
                        className="w-full rounded-lg border border-white/10 bg-[#161922] px-3 py-2 text-sm text-white placeholder-slate-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">请求头 Headers（JSON 格式）</label>
                    <textarea
                      rows={3}
                      value={settings.customTts.headersJson}
                      onChange={(e) =>
                        setSettings({ ...settings, customTts: { ...settings.customTts, headersJson: e.target.value } })
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#161922] px-3 py-2 font-mono text-xs text-slate-200"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      请求体模板（可用变量：<code className="text-amber-300">{"{{text}}"}</code>、<code className="text-amber-300">{"{{voice}}"}</code>、<code className="text-amber-300">{"{{rate}}"}</code>、<code className="text-amber-300">{"{{speaker}}"}</code>、<code className="text-amber-300">{"{{lang}}"}</code>）
                    </label>
                    <textarea
                      rows={4}
                      value={settings.customTts.bodyTemplate}
                      onChange={(e) =>
                        setSettings({ ...settings, customTts: { ...settings.customTts, bodyTemplate: e.target.value } })
                      }
                      className="w-full rounded-lg border border-white/10 bg-[#161922] px-3 py-2 font-mono text-xs text-slate-200"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">接口返回格式</label>
                      <select
                        value={settings.customTts.responseType}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            customTts: { ...settings.customTts, responseType: e.target.value as any },
                          })
                        }
                        className="w-full rounded-lg border border-white/10 bg-[#161922] px-3 py-2 text-sm text-white"
                      >
                        <option value="audio">直接返回二进制音频（MP3/WAV）</option>
                        <option value="json_base64">返回 JSON 里的 Base64 音频字段</option>
                        <option value="json_url">返回 JSON 里的音频下载链接</option>
                      </select>
                    </div>
                    {settings.customTts.responseType !== "audio" && (
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">JSON 字段路径（如 data.audio）</label>
                        <input
                          type="text"
                          value={settings.customTts.jsonField}
                          onChange={(e) =>
                            setSettings({ ...settings, customTts: { ...settings.customTts, jsonField: e.target.value } })
                          }
                          className="w-full rounded-lg border border-white/10 bg-[#161922] px-3 py-2 text-sm text-white"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/10 px-6 py-4 bg-[#12151d]">
          <div className="text-xs text-emerald-400 flex items-center gap-1.5">
            {savedToast && (
              <>
                <CheckCircle2 className="w-4 h-4" />
                {savedToast}
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="rounded-xl px-4 py-2 text-sm text-slate-300 hover:bg-white/10">
              关闭
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2 text-sm font-medium text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? "保存中..." : "保存设置"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
