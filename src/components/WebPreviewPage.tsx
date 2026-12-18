import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Monitor,
  Tablet,
  Smartphone,
  MousePointerClick,
  Undo2,
  RefreshCw,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  Hammer,
  Check,
  Loader2,
  AlertTriangle,
  Search,
  Sparkles,
  Upload,
  Settings,
  Wand2,
  Type,
  Download,
  Terminal,
  Repeat,
  Video,
  Square,
  Play,
  Pause,
  Clapperboard,
  EyeOff,
  Sun,
  Moon,
  X,
} from "lucide-react";
import { api } from "../api";
import type { StudioSettings, WebBuildJob, WebProjectSummary, WebSelectedElement } from "../types";
import { useTheme } from "../theme";

interface Props {
  project: WebProjectSummary;
  settings: StudioSettings | null;
  onBack: () => void;
  onOpenSettings: () => void;
  onProjectUpdated: (p: WebProjectSummary) => void;
}

type ViewportKey = "full" | "ratio169" | "desktop" | "tablet" | "mobile";

const VIEWPORTS: Record<ViewportKey, { label: string; width: string }> = {
  full: { label: "自适应", width: "100%" },
  ratio169: { label: "16:9", width: "100%" },
  desktop: { label: "桌面 1440", width: "1440px" },
  tablet: { label: "平板 768", width: "768px" },
  mobile: { label: "手机 375", width: "375px" },
};

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export const WebPreviewPage: React.FC<Props> = ({ project, settings, onBack, onOpenSettings, onProjectUpdated }) => {
  const { theme, toggleTheme } = useTheme();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const frameContainerRef = useRef<HTMLDivElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const refImgInputRef = useRef<HTMLInputElement>(null);
  const onProjectUpdatedRef = useRef(onProjectUpdated);
  onProjectUpdatedRef.current = onProjectUpdated;

  const [previewUrl, setPreviewUrl] = useState<string>(project.previewUrl || "");
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [previewError, setPreviewError] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [viewport, setViewport] = useState<ViewportKey>("full");
  const [recMode, setRecMode] = useState(false);
  const [editMode, setEditMode] = useState(false);

  // Selected element state
  const [picked, setPicked] = useState<WebSelectedElement | null>(null);
  const [draftText, setDraftText] = useState("");
  const [saving, setSaving] = useState(false);
  const [replacingImg, setReplacingImg] = useState(false);
  const [imgDragOver, setImgDragOver] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Gemini element editor state
  const [sourceFiles, setSourceFiles] = useState<string[]>([]);
  const [targetFile, setTargetFile] = useState<string>("");
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiRunning, setAiRunning] = useState(false);
  const [refImages, setRefImages] = useState<
    Array<{ id: string; name: string; mimeType: string; dataBase64: string; previewUrl: string }>
  >([]);
  const [refDragOver, setRefDragOver] = useState(false);

  // External CLI / MCP tool state
  const enabledTools = (settings?.externalTools || []).filter((t) => t.enabled);
  const [selectedToolId, setSelectedToolId] = useState<string>("");
  const [extPrompt, setExtPrompt] = useState("");
  const [extRunning, setExtRunning] = useState(false);

  useEffect(() => {
    if (enabledTools.length > 0 && !enabledTools.some((t) => t.id === selectedToolId)) {
      setSelectedToolId(enabledTools[0].id);
    }
  }, [enabledTools, selectedToolId]);

  const handleRunExternalTool = async () => {
    if (!picked?.imageSrc || !selectedToolId || !extPrompt.trim()) return;
    setExtRunning(true);
    try {
      const res = await api.runExternalWebTool(project.id, {
        toolId: selectedToolId,
        prompt: extPrompt.trim(),
        imageSrc: picked.imageSrc,
        resolvedSrc: picked.resolvedSrc,
        width: picked.width,
        height: picked.height,
        referenceImage: refImages[0]
          ? { name: refImages[0].name, mimeType: refImages[0].mimeType, dataBase64: refImages[0].dataBase64 }
          : null,
      });
      if (res.project) onProjectUpdatedRef.current(res.project);
      const newResolved = previewUrl ? new URL(res.newUrl, previewUrl).toString() : res.newUrl;
      try {
        iframeRef.current?.contentWindow?.postMessage(
          { type: "ws:apply-image", oldSrc: picked.imageSrc, resolvedSrc: picked.resolvedSrc, newUrl: res.newUrl },
          "*"
        );
      } catch {
        setReloadNonce((n) => n + 1);
      }
      setPicked({ ...picked, imageSrc: res.newUrl, resolvedSrc: newResolved });
      setExtPrompt("");
      showToast("ok", "外部 CLI/MCP 生图完成并已原地替换！");
    } catch (err: any) {
      showToast("err", err.message || "外部工具调用失败");
    } finally {
      setExtRunning(false);
    }
  };

  // Manual search-and-replace
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");

  // Rebuild job state
  const [buildJob, setBuildJob] = useState<WebBuildJob | null>(null);

  // Smooth Auto-Scroll, Keyboard Glide & Hide Cursor state
  const [autoScrolling, setAutoScrolling] = useState(false);
  const [scrollSpeed, setScrollSpeed] = useState<0.5 | 1 | 2>(1);
  const [hideCursor, setHideCursor] = useState(false);
  const autoRecFlowRef = useRef(false);

  const postToIframe = useCallback((payload: Record<string, any>) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(payload, "*");
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    postToIframe({ type: "ws:set-hide-cursor", hidden: hideCursor });
  }, [hideCursor, postToIframe]);

  const toggleAutoScroll = useCallback(
    (force?: boolean) => {
      const next = typeof force === "boolean" ? force : !autoScrolling;
      setAutoScrolling(next);
      postToIframe({ type: "ws:autoscroll-set", running: next, speed: scrollSpeed });
    },
    [autoScrolling, scrollSpeed, postToIframe]
  );

  const cycleScrollSpeed = () => {
    const next: 0.5 | 1 | 2 = scrollSpeed === 0.5 ? 1 : scrollSpeed === 1 ? 2 : 0.5;
    setScrollSpeed(next);
    if (autoScrolling) {
      postToIframe({ type: "ws:autoscroll-set", running: true, speed: next });
    }
  };

  // Forward ArrowDown / ArrowUp / PageDown / PageUp / Space from parent window to iframe
  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      if (!el) return false;
      const tag = (el.tagName || "").toLowerCase();
      return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (editMode || isTyping(e.target)) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "PageDown" || e.key === "PageUp") {
        e.preventDefault();
        postToIframe({ type: "ws:key-state", key: e.key, down: true });
      } else if (e.code === "Space") {
        e.preventDefault();
        if (!e.repeat) toggleAutoScroll();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        postToIframe({ type: "ws:key-state", key: e.key, down: false });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [editMode, postToIframe, toggleAutoScroll]);

  // Screen recording state (crops strictly to iframe canvas & exports standard MP4 via FFmpeg)
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [exportingMp4, setExportingMp4] = useState(false);
  const [lastRecording, setLastRecording] = useState<{ filePath: string; filename: string; sizeBytes: number } | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<BlobPart[]>([]);
  const recordCropRef = useRef<{ rx: number; ry: number; rw: number; rh: number }>({ rx: 0, ry: 0, rw: 1, rh: 1 });
  const recordTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const stopRecording = useCallback(() => {
    autoRecFlowRef.current = false;
    postToIframe({ type: "ws:autoscroll-set", running: false });
    setAutoScrolling(false);
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = undefined;
    }
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      mr.stop();
    }
    setRecording(false);
  }, [postToIframe]);

  const startRecording = async (withAutoScrollFullPage = false) => {
    if (!frameContainerRef.current) {
      showToast("err", "请等待网页预览加载完成后再开始录屏");
      return;
    }
    // Exit edit mode automatically so no dashed overlay or right drawer appears in the video
    if (editMode) {
      setEditMode(false);
      await new Promise((r) => setTimeout(r, 120));
    }
    setLastRecording(null);

    if (withAutoScrollFullPage) {
      postToIframe({ type: "ws:scroll-top", instant: true });
      setHideCursor(true);
      postToIframe({ type: "ws:set-hide-cursor", hidden: true });
      await new Promise((r) => setTimeout(r, 150));
    } else {
      // Wait 2 frames so any dismissed banner reflows BEFORE capturing
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }

    const measureCrop = () => {
      const targetEl = iframeRef.current || frameContainerRef.current;
      if (!targetEl) return;
      const rect = targetEl.getBoundingClientRect();
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const inset = 1;
      recordCropRef.current = {
        rx: Math.max(0, (rect.left + inset) / vw),
        ry: Math.max(0, (rect.top + inset) / vh),
        rw: Math.min(1, Math.max(0, rect.width - inset * 2) / vw),
        rh: Math.min(1, Math.max(0, rect.height - inset * 2) / vh),
      };
    };

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 60 },
        audio: false,
      });
      mediaStreamRef.current = stream;
      const videoTrack = stream.getVideoTracks()[0];

      measureCrop();

      const preferredMimes = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
      const mimeType = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || "";
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 10_000_000,
      });
      recordChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        const blob = new Blob(recordChunksRef.current, { type: mimeType || "video/webm" });
        recordChunksRef.current = [];
        if (blob.size < 1000) return;

        setExportingMp4(true);
        try {
          const res = await api.exportWebRecording(project.id, blob, recordCropRef.current);
          setLastRecording({ filePath: res.filePath, filename: res.filename, sizeBytes: res.sizeBytes });
          showToast("ok", `MP4 已导出：${res.filename}`);
        } catch (err: any) {
          showToast("err", err?.message || "MP4 转码失败");
        } finally {
          setExportingMp4(false);
        }
      };

      videoTrack.onended = () => {
        stopRecording();
      };

      recorder.start(250);
      setRecordSec(0);
      setRecording(true);
      // Re-measure crop AFTER React renders recording=true (so any toolbar/border change is reflected 100% accurately!)
      requestAnimationFrame(() => requestAnimationFrame(measureCrop));
      recordTimerRef.current = window.setInterval(() => setRecordSec((s) => s + 1), 1000);

      if (withAutoScrollFullPage) {
        autoRecFlowRef.current = true;
        // Reload the iframe right as recording starts so opening/entrance animations are captured from frame 0!
        setReloadNonce((n) => n + 1);
        window.setTimeout(() => {
          if (autoRecFlowRef.current) {
            postToIframe({ type: "ws:set-hide-cursor", hidden: true });
            setAutoScrolling(true);
            postToIframe({ type: "ws:autoscroll-set", running: true, speed: scrollSpeed });
          }
        }, 2200);
      }
    } catch (err: any) {
      if (err?.name !== "NotAllowedError") {
        showToast("err", `无法启动录屏：${err?.message || String(err)}`);
      }
    }
  };

  const showToast = useCallback((type: "ok" | "err", text: string) => {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast((cur) => (cur?.text === text ? null : cur));
    }, 4200);
  }, []);

  const bootPreview = useCallback(async () => {
    setLoadingPreview(true);
    setPreviewError("");
    try {
      const res = await api.startWebPreview(project.id);
      setPreviewUrl(res.url);
      if (res.project) onProjectUpdatedRef.current(res.project);
    } catch (err: any) {
      const msg = err?.message || "启动预览服务失败";
      setPreviewError(msg);
      showToast("err", msg);
    } finally {
      setLoadingPreview(false);
    }
  }, [project.id, showToast]);

  useEffect(() => {
    bootPreview();
    api
      .listWebFiles(project.id)
      .then((r) => {
        setSourceFiles(r.files || []);
        if (r.files?.length && !targetFile) setTargetFile(r.files[0]);
      })
      .catch(() => {});
  }, [bootPreview, project.id]);

  // Sync edit mode to iframe
  const sendEditMode = useCallback((enabled: boolean) => {
    try {
      iframeRef.current?.contentWindow?.postMessage({ type: "ws:set-edit-mode", enabled }, "*");
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    sendEditMode(editMode);
    if (!editMode) {
      setPicked(null);
      setDraftText("");
    }
  }, [editMode, sendEditMode]);

  // Listen for messages from injected preview bridge
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const data = e.data;
      if (!data || typeof data !== "object") return;
      if (data.type === "ws:autoscroll-state") {
        setAutoScrolling(!!data.running);
        return;
      }
      if (data.type === "ws:autoscroll-done") {
        setAutoScrolling(false);
        if (autoRecFlowRef.current) {
          autoRecFlowRef.current = false;
          // If page had no scroll (single-screen hero animation), give extra time for opening animation to finish
          const holdMs = data.scrollable === false ? 2800 : 900;
          window.setTimeout(() => {
            stopRecording();
          }, holdMs);
        }
        return;
      }
      if (data.type === "ws:element-picked" || data.type === "ws:text-picked") {
        const el: WebSelectedElement = {
          kind: data.kind || "text",
          tagName: String(data.tagName || "div"),
          rawText: String(data.rawText || "").trim(),
          renderedText: String(data.renderedText || data.rawText || "").trim(),
          imageSrc: data.imageSrc ? String(data.imageSrc) : "",
          resolvedSrc: data.resolvedSrc ? String(data.resolvedSrc) : "",
          isBackgroundImage: !!data.isBackgroundImage,
          className: data.className ? String(data.className) : "",
          id: data.id ? String(data.id) : "",
          outerHTML: data.outerHTML ? String(data.outerHTML) : "",
          width: typeof data.width === "number" ? data.width : undefined,
          height: typeof data.height === "number" ? data.height : undefined,
        };
        setPicked(el);
        // Always show the text currently displayed on screen (renderedText), while keeping orig rawText for source-file matching
        setDraftText(el.renderedText || el.rawText || "");
        api
          .locateWebElement(project.id, el)
          .then((loc) => {
            if (loc.candidates?.length) setSourceFiles(loc.candidates);
            if (loc.relPath) setTargetFile(loc.relPath);
          })
          .catch(() => {});
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [project.id]);

  // Poll rebuild job
  useEffect(() => {
    if (!buildJob || buildJob.status !== "running") return;
    const timer = window.setInterval(async () => {
      try {
        const { job } = await api.getWebBuildStatus(buildJob.jobId);
        setBuildJob(job);
        if (job.status === "done") {
          showToast("ok", "构建完成，已刷新最新页面！");
          await bootPreview();
          setReloadNonce((n) => n + 1);
        } else if (job.status === "error") {
          showToast("err", `构建失败：${job.error || "请检查日志"}`);
        }
      } catch {
        // ignore
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [buildJob, bootPreview, showToast]);

  const handleDraftChange = (val: string) => {
    setDraftText(val);
    try {
      iframeRef.current?.contentWindow?.postMessage({ type: "ws:preview-text", text: val }, "*");
    } catch {
      // ignore
    }
  };

  const handleSavePickedText = async () => {
    if (!picked) return;
    setSaving(true);
    try {
      const res = await api.editWebText(project.id, {
        rawText: picked.rawText || "",
        renderedText: picked.renderedText,
        newText: draftText,
      });
      if (res.project) onProjectUpdatedRef.current(res.project);
      postToIframe({ type: "ws:commit-text", text: draftText });
      setPicked({ ...picked, rawText: draftText, renderedText: draftText });
      setReloadNonce((n) => n + 1);
      showToast("ok", `已保存文字修改（0 Token）：${res.updatedFiles.join("、")}`);
    } catch (err: any) {
      showToast("err", err.message || "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleReplaceImageFile = async (file: File) => {
    if (!picked || !picked.imageSrc) return;
    if (!/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(file.name)) {
      showToast("err", "请选择常见图片格式（PNG / JPG / WebP / GIF / SVG）");
      return;
    }
    setReplacingImg(true);
    try {
      const buf = await file.arrayBuffer();
      const base64 = arrayBufferToBase64(buf);
      const res = await api.replaceWebImage(project.id, {
        imageSrc: picked.imageSrc,
        resolvedSrc: picked.resolvedSrc,
        filename: file.name,
        contentBase64: base64,
      });
      if (res.project) onProjectUpdatedRef.current(res.project);
      const newResolved = previewUrl ? new URL(res.newUrl, previewUrl).toString() : res.newUrl;
      // Swap image live in-place without reloading the iframe or losing scroll position!
      try {
        iframeRef.current?.contentWindow?.postMessage(
          {
            type: "ws:apply-image",
            oldSrc: picked.imageSrc,
            resolvedSrc: picked.resolvedSrc,
            newUrl: res.newUrl,
          },
          "*"
        );
      } catch {
        setReloadNonce((n) => n + 1);
      }
      setPicked({ ...picked, imageSrc: res.newUrl, resolvedSrc: newResolved });
      showToast("ok", `图片已原地替换（0 Token），同步更新了 ${res.updatedFiles.length} 处`);
    } catch (err: any) {
      showToast("err", err.message || "替换图片失败");
    } finally {
      setReplacingImg(false);
    }
  };

  const addReferenceImageFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(f.name));
    if (files.length === 0) {
      showToast("err", "请上传图片文件（PNG / JPG / WebP / GIF）作为参考图");
      return;
    }
    const next: Array<{ id: string; name: string; mimeType: string; dataBase64: string; previewUrl: string }> = [];
    for (const file of files.slice(0, 4)) {
      const buf = await file.arrayBuffer();
      const base64 = arrayBufferToBase64(buf);
      const mimeType = file.type || (file.name.toLowerCase().endsWith(".png") ? "image/png" : file.name.toLowerCase().endsWith(".webp") ? "image/webp" : "image/jpeg");
      next.push({
        id: `ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name || "reference.png",
        mimeType,
        dataBase64: base64,
        previewUrl: `data:${mimeType};base64,${base64}`,
      });
    }
    setRefImages((prev) => [...prev, ...next].slice(0, 4));
  };

  const handleAiEdit = async () => {
    if (!aiPrompt.trim() && refImages.length === 0) return;
    setAiRunning(true);
    try {
      const instruction =
        aiPrompt.trim() || "请参考我上传的参考图风格、造型和配色，重做当前选中的网页元素。";
      const res = await api.aiEditWebElement(project.id, {
        instruction,
        relPath: targetFile || undefined,
        element: picked,
        referenceImages: refImages.map(({ name, mimeType, dataBase64 }) => ({ name, mimeType, dataBase64 })),
        autoRebuild: true,
      });
      if (res.project) onProjectUpdatedRef.current(res.project);
      setAiPrompt("");
      setRefImages([]);
      if (res.buildJob) {
        setBuildJob(res.buildJob);
        showToast("ok", `Gemini 已修改 ${res.relPath}，正在自动重新构建预览...`);
      } else {
        setReloadNonce((n) => n + 1);
        showToast("ok", `Gemini 已修改 ${res.relPath} 并刷新预览！`);
      }
    } catch (err: any) {
      showToast("err", err.message || "Gemini 修改失败");
    } finally {
      setAiRunning(false);
    }
  };

  const handleManualReplace = async () => {
    if (!findText.trim()) return;
    setSaving(true);
    try {
      const res = await api.editWebText(project.id, {
        rawText: findText.trim(),
        newText: replaceText,
      });
      if (res.project) onProjectUpdatedRef.current(res.project);
      setFindText("");
      setReplaceText("");
      setReloadNonce((n) => n + 1);
      showToast("ok", `已替换并更新：${res.updatedFiles.join("、")}`);
    } catch (err: any) {
      showToast("err", err.message || "替换失败");
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = async () => {
    setUndoing(true);
    try {
      const res = await api.undoWebText(project.id);
      if (res.project) onProjectUpdatedRef.current(res.project);
      setPicked(null);
      setDraftText("");
      if (res.buildJob) {
        setBuildJob(res.buildJob);
        showToast("ok", `已撤销修改（恢复 ${res.restoredFiles.join("、")}），正在自动重新构建预览...`);
      } else {
        setReloadNonce((n) => n + 1);
        showToast("ok", `已撤销上次修改（恢复 ${res.restoredFiles.join("、")}）`);
      }
    } catch (err: any) {
      showToast("err", err.message || "撤销失败");
    } finally {
      setUndoing(false);
    }
  };

  const handleRebuild = async () => {
    try {
      const { job } = await api.rebuildWebProject(project.id);
      setBuildJob(job);
    } catch (err: any) {
      showToast("err", err.message || "无法启动构建");
    }
  };

  const iframeSrc = previewUrl ? `${previewUrl}?__ws_v=${reloadNonce}${recMode ? "&rec=1" : ""}` : "";
  const standaloneUrl = previewUrl ? `${previewUrl}?__ws_bridge=0${recMode ? "&rec=1" : ""}` : "";

  const quickAiChips =
    picked?.kind === "image" || picked?.kind === "svg"
      ? [
          "用精致的自定义 3D 玻璃质感 SVG 重做这个图标",
          "给这个图标加上缓慢上下悬浮呼吸动效",
          "调整尺寸并加上柔和霓虹发光效果",
        ]
      : [
          "把样式改成极简赛博朋克边框风，悬停有微光",
          "放大字号并增加渐变色质感",
          "优化这个区域的圆角、间距和悬停动效",
        ];

  return (
    <div className="h-screen flex flex-col bg-[#0e1015] text-slate-100 overflow-hidden">
      {/* Top Toolbar */}
      <header className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#12151d] px-4 py-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-white truncate max-w-[200px]">{project.title}</h2>
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300">
                {project.kind === "vite-dist" ? "dist 预览" : project.kind === "static" ? "静态 HTML" : "待构建"}
              </span>
            </div>
          </div>
        </div>

        {/* Viewport Switcher */}
        <div className="flex items-center rounded-xl border border-white/10 bg-white/5 p-0.5">
          {(["full", "ratio169", "desktop", "tablet", "mobile"] as ViewportKey[]).map((k) => {
            const active = viewport === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setViewport(k)}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs transition cursor-pointer ${
                  active ? "bg-cyan-500/25 text-cyan-200 font-semibold" : "text-slate-400 hover:text-white"
                }`}
              >
                {k === "full" || k === "desktop" || k === "ratio169" ? (
                  <Monitor className="w-3.5 h-3.5" />
                ) : k === "tablet" ? (
                  <Tablet className="w-3.5 h-3.5" />
                ) : (
                  <Smartphone className="w-3.5 h-3.5" />
                )}
                {VIEWPORTS[k].label}
              </button>
            );
          })}
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          {/* Smooth Auto-Scroll + Speed + Hide Cursor */}
          <div className="flex items-center rounded-xl border border-white/10 bg-white/5 p-0.5">
            <button
              type="button"
              onClick={() => toggleAutoScroll()}
              className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition cursor-pointer ${
                autoScrolling ? "bg-emerald-500/25 text-emerald-200" : "text-slate-300 hover:text-white"
              }`}
              title="60fps 丝滑自动滚屏（快捷键：空格 Space；也可长按 ↓/↑ 或按 PageDown/PageUp 丝滑翻页）"
            >
              {autoScrolling ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {autoScrolling ? "暂停滚屏" : "自动滚屏"}
            </button>
            <button
              type="button"
              onClick={cycleScrollSpeed}
              className="rounded-lg px-2 py-1 text-[11px] font-mono text-cyan-300 hover:bg-white/10 transition cursor-pointer"
              title="切换自动滚屏与键盘滚屏速度（0.5x / 1x / 2x）"
            >
              {scrollSpeed}x
            </button>
            <button
              type="button"
              onClick={() => setHideCursor((v) => !v)}
              className={`rounded-lg p-1 transition cursor-pointer ${
                hideCursor ? "bg-amber-500/25 text-amber-200" : "text-slate-400 hover:text-white"
              }`}
              title={hideCursor ? "已隐藏网页内鼠标指针（点击恢复）" : "录屏时隐藏网页内鼠标指针"}
            >
              <EyeOff className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={recording ? stopRecording : () => startRecording(false)}
            disabled={exportingMp4 || loadingPreview || !iframeSrc}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
              recording
                ? "bg-red-500 text-white shadow-lg shadow-red-500/30 animate-pulse"
                : "border border-rose-400/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
            }`}
            title="只录中间网页画面（自动裁掉上下工具栏）并直接导出标准 MP4"
          >
            {exportingMp4 ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                正在转码 MP4...
              </>
            ) : recording ? (
              <>
                <Square className="w-3 h-3 fill-current" />
                停止录屏 ({String(Math.floor(recordSec / 60)).padStart(2, "0")}:{String(recordSec % 60).padStart(2, "0")})
              </>
            ) : (
              <>
                <Video className="w-3.5 h-3.5" />
                录屏 MP4
              </>
            )}
          </button>

          {!recording && !exportingMp4 && (
            <button
              type="button"
              onClick={() => startRecording(true)}
              disabled={loadingPreview || !iframeSrc}
              className="flex items-center gap-1 rounded-xl border border-fuchsia-400/40 bg-fuchsia-500/15 px-2.5 py-1.5 text-xs font-semibold text-fuchsia-200 hover:bg-fuchsia-500/25 transition cursor-pointer disabled:opacity-50"
              title="一键回到顶部 → 隐藏鼠标 → 丝滑滚完整个网页 → 自动停止并导出 MP4"
            >
              <Clapperboard className="w-3.5 h-3.5" />
              录全页
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setRecMode((v) => !v);
              setReloadNonce((n) => n + 1);
            }}
            className={`flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
              recMode
                ? "bg-rose-500/25 border border-rose-400/60 text-rose-200"
                : "border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
            }`}
            title="切换网页录屏循环模式（自动给预览地址加上 ?rec=1）"
          >
            <Repeat className="w-3.5 h-3.5" />
            {recMode ? "循环中 (?rec=1)" : "循环模式"}
          </button>

          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
              editMode
                ? "bg-amber-400 text-slate-950 shadow-lg shadow-amber-500/20"
                : "border border-cyan-400/30 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25"
            }`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
            {editMode ? "退出元素编辑" : "点击编辑元素"}
          </button>

          {project.historyCount > 0 && (
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoing}
              className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10 transition cursor-pointer disabled:opacity-50"
              title="撤销上一次修改"
            >
              <Undo2 className="w-3.5 h-3.5" />
              撤销 ({project.historyCount})
            </button>
          )}

          {project.hasSrc && (
            <button
              type="button"
              onClick={handleRebuild}
              disabled={buildJob?.status === "running"}
              className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-50 ${
                project.distStale
                  ? "bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30"
                  : "border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
              }`}
              title="在当前系统重新构建 dist（源码更新后点此同步）"
            >
              {buildJob?.status === "running" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Hammer className="w-3.5 h-3.5" />
              )}
              {project.distStale ? "同步最新源码" : "重新构建"}
            </button>
          )}

          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="rounded-xl border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
            title="刷新预览"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <a
            href={api.getWebExportZipUrl(project.id)}
            download
            className="flex items-center gap-1 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 transition"
            title="导出干净的可部署静态网页 ZIP（可直接上传 Vercel / Netlify）"
          >
            <Download className="w-3.5 h-3.5" />
            导出 ZIP
          </a>

          {standaloneUrl && (
            <a
              href={standaloneUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10 transition"
              title="在浏览器新标签页全屏打开"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              新窗口
            </a>
          )}

          <button
            type="button"
            onClick={() => api.openFolder(project.rootPath).catch(() => {})}
            className="rounded-xl border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
            title={`打开项目目录：${project.rootPath}`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>

          {project.genAssetsPath && (
            <button
              type="button"
              onClick={() => api.openFolder(project.genAssetsPath!).catch(() => {})}
              className="rounded-xl border border-white/10 bg-white/5 p-1.5 text-cyan-300 hover:bg-white/10 transition cursor-pointer"
              title={`打开原图素材目录：${project.genAssetsPath}`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-xl border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
            title={theme === "light" ? "切换深色主题" : "切换浅色主题"}
          >
            {theme === "light" ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5 text-amber-300" />}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="rounded-xl border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition cursor-pointer"
            title="Gemini API 设置"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Build progress & error banner */}
      {buildJob && buildJob.status === "running" && (
        <div className="shrink-0 flex items-center gap-3 bg-cyan-500/15 border-b border-cyan-500/30 px-4 py-2 text-xs text-cyan-200">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span className="font-medium">{buildJob.phase}</span>
          {buildJob.logs.length > 0 && (
            <span className="text-cyan-300/70 truncate">{buildJob.logs[buildJob.logs.length - 1]}</span>
          )}
        </div>
      )}

      {buildJob && buildJob.status === "error" && (
        <div className="shrink-0 flex items-center justify-between gap-3 bg-rose-500/15 border-b border-rose-500/30 px-4 py-2 text-xs text-rose-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            <span className="truncate">构建失败：{buildJob.error || "请检查项目依赖或网络"}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRebuild}
              className="rounded-lg bg-rose-400 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-rose-300 transition cursor-pointer"
            >
              重试
            </button>
            <button
              type="button"
              onClick={() => setBuildJob(null)}
              className="text-rose-300/70 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {project.distStale && (!buildJob || buildJob.status !== "running") && (
        <div className="shrink-0 flex items-center justify-between gap-3 bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>检测到源码文件比已打包的 dist 更新（可能是改完源码还没重新 build）。点右侧按钮可一键同步最新页面。</span>
          </div>
          <button
            type="button"
            onClick={handleRebuild}
            className="shrink-0 rounded-lg bg-amber-400 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-amber-300 transition cursor-pointer"
          >
            一键同步最新源码
          </button>
        </div>
      )}

      {/* Last exported MP4 banner */}
      {lastRecording && (
        <div className="shrink-0 flex items-center justify-between gap-3 bg-emerald-500/15 border-b border-emerald-500/30 px-4 py-2 text-xs text-emerald-200">
          <div className="flex items-center gap-2 min-w-0">
            <Check className="w-4 h-4 shrink-0 text-emerald-400" />
            <span className="truncate">
              录屏 MP4 已保存：<strong>{lastRecording.filename}</strong>（{(lastRecording.sizeBytes / 1024 / 1024).toFixed(2)} MB）
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => api.openFolder(lastRecording.filePath).catch(() => {})}
              className="rounded-lg bg-emerald-400 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-300 transition cursor-pointer"
            >
              打开所在文件夹
            </button>
            <button
              type="button"
              onClick={() => setLastRecording(null)}
              className="text-emerald-300/70 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Preview Stage */}
        <div
          className={`flex-1 bg-[#1b202c] flex items-center justify-center p-3 ${
            viewport === "ratio169" || viewport === "full" ? "overflow-hidden" : "overflow-auto"
          }`}
        >
          {project.kind === "unbuilt-vite" ? (
            <div className="max-w-md rounded-2xl border border-white/10 bg-[#12151d] p-8 text-center space-y-4">
              <Hammer className="w-10 h-10 text-amber-400 mx-auto" />
              <h3 className="text-base font-semibold text-white">这是一个尚未打包的 Vite 项目</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                目录里目前只有源码（<code className="text-slate-200">src/</code>），还没有 <code className="text-slate-200">dist/</code> 打包产物。
                点击下方按钮即可在本机自动安装依赖并构建，完成后即可秒开预览。
              </p>
              <button
                type="button"
                onClick={handleRebuild}
                disabled={buildJob?.status === "running"}
                className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-5 py-2.5 text-xs font-semibold text-slate-950 hover:bg-cyan-300 transition cursor-pointer disabled:opacity-50"
              >
                {buildJob?.status === "running" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Hammer className="w-4 h-4" />}
                一键构建并预览
              </button>
            </div>
          ) : previewError ? (
            <div className="max-w-md rounded-2xl border border-rose-500/30 bg-[#12151d] p-8 text-center space-y-4">
              <AlertTriangle className="w-10 h-10 text-rose-400 mx-auto" />
              <h3 className="text-base font-semibold text-white">预览服务启动失败</h3>
              <p className="text-xs text-rose-200 leading-relaxed">{previewError}</p>
              <button
                type="button"
                onClick={bootPreview}
                className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-300 transition cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                重试
              </button>
            </div>
          ) : loadingPreview || !iframeSrc ? (
            <div className="flex items-center gap-2 text-sm text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-cyan-400" />
              正在启动本地预览服务...
            </div>
          ) : (
            <div
              ref={frameContainerRef}
              className="bg-white shadow-2xl transition-all duration-200 overflow-hidden"
              style={
                viewport === "ratio169"
                  ? {
                      aspectRatio: "16 / 9",
                      width: "min(100%, calc((100vh - 96px) * 16 / 9))",
                      maxHeight: "100%",
                      borderRadius: recording ? 0 : 8,
                      border: recording ? "none" : "1px solid rgba(255,255,255,0.12)",
                    }
                  : {
                      height: "100%",
                      width: VIEWPORTS[viewport].width,
                      maxWidth: "100%",
                      borderRadius: viewport === "full" ? 8 : 16,
                      border: viewport === "full" ? "1px solid rgba(255,255,255,0.08)" : "6px solid #0b0d12",
                    }
              }
            >
              <iframe
                ref={iframeRef}
                key={iframeSrc}
                src={iframeSrc}
                title={project.title}
                onLoad={() => {
                  sendEditMode(editMode);
                  postToIframe({ type: "ws:set-hide-cursor", hidden: hideCursor });
                }}
                className="w-full h-full border-0 bg-white"
              />
            </div>
          )}
        </div>

        {/* Right Unified Element Editor Drawer */}
        {editMode && (
          <aside className="w-[340px] shrink-0 border-l border-white/10 bg-[#12151d] flex flex-col overflow-y-auto">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-semibold text-white">网页元素编辑器</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoing || project.historyCount === 0}
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                    project.historyCount > 0
                      ? "bg-amber-500/20 text-amber-200 hover:bg-amber-500/30 cursor-pointer"
                      : "bg-white/5 text-slate-500 cursor-not-allowed"
                  }`}
                  title={project.historyCount > 0 ? "撤销上一次保存的修改（自动备份恢复）" : "暂无可撤销的保存记录"}
                >
                  <Undo2 className="w-3 h-3" />
                  撤销{project.historyCount > 0 ? ` (${project.historyCount})` : ""}
                </button>
                <button
                  type="button"
                  onClick={() => setEditMode(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 space-y-5 flex-1">
              {picked ? (
                <>
                  {/* Selected Element Meta */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                          picked.kind === "image"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : picked.kind === "svg"
                              ? "bg-violet-500/20 text-violet-300"
                              : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {picked.kind === "image"
                          ? "图片"
                          : picked.kind === "svg"
                            ? "SVG 图标"
                            : picked.kind === "text"
                              ? "文字"
                              : "组件"}
                      </span>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[11px] font-mono text-slate-300">
                        &lt;{picked.tagName}&gt;
                      </span>
                      {picked.width && picked.height && (
                        <span className="text-[10px] text-slate-500">
                          {picked.width}×{picked.height}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPicked(null);
                        setDraftText("");
                      }}
                      className="text-[11px] text-slate-400 hover:text-white cursor-pointer shrink-0"
                    >
                      取消
                    </button>
                  </div>

                  {/* 1. Zero-Token Image Replacement */}
                  {picked.kind === "image" && picked.imageSrc && (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                          <ImageIcon className="w-3.5 h-3.5" />
                          本地换图
                        </span>
                        <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                          0 Token · 改代码直换
                        </span>
                      </div>

                      <div className="flex items-center justify-center rounded-lg bg-black/40 border border-white/10 p-2 max-h-36 overflow-hidden">
                        <img
                          src={picked.resolvedSrc || picked.imageSrc}
                          alt=""
                          className="max-h-32 max-w-full object-contain rounded"
                        />
                      </div>

                      <input
                        ref={imgInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (f) handleReplaceImageFile(f);
                        }}
                      />

                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setImgDragOver(true);
                        }}
                        onDragLeave={() => setImgDragOver(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setImgDragOver(false);
                          const f = e.dataTransfer.files?.[0];
                          if (f) handleReplaceImageFile(f);
                        }}
                        onClick={() => imgInputRef.current?.click()}
                        className={`rounded-xl border border-dashed p-3 text-center transition cursor-pointer ${
                          imgDragOver
                            ? "border-emerald-400 bg-emerald-500/20"
                            : "border-emerald-400/40 bg-black/25 hover:bg-emerald-500/10"
                        }`}
                      >
                        {replacingImg ? (
                          <div className="flex items-center justify-center gap-2 text-xs text-emerald-200 py-1">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            正在替换图片...
                          </div>
                        ) : (
                          <div className="flex flex-col items-center gap-1">
                            <Upload className="w-4 h-4 text-emerald-300" />
                            <span className="text-xs font-medium text-emerald-200">点击上传或拖入本地新图替换</span>
                            <span className="text-[10px] text-slate-400">支持 PNG / JPG / WebP / GIF / SVG，无需重新打包</span>
                          </div>
                        )}
                      </div>
                      {/* External CLI / MCP Image Generator */}
                      <div className="border-t border-emerald-500/20 pt-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-300">
                            <Terminal className="w-3.5 h-3.5" />
                            CLI / MCP 生图直换
                          </span>
                          <button
                            type="button"
                            onClick={onOpenSettings}
                            className="text-[10px] text-cyan-300/80 hover:text-cyan-200 underline cursor-pointer"
                          >
                            配置工具
                          </button>
                        </div>
                        {enabledTools.length === 0 ? (
                          <button
                            type="button"
                            onClick={onOpenSettings}
                            className="w-full rounded-lg border border-dashed border-cyan-400/30 bg-cyan-500/5 py-2 text-[11px] text-cyan-200/80 hover:bg-cyan-500/15 transition cursor-pointer"
                          >
                            + 配置 Higgsfield / 即梦等 CLI 或 MCP 生图工具
                          </button>
                        ) : (
                          <div className="space-y-2">
                            <select
                              value={selectedToolId}
                              onChange={(e) => setSelectedToolId(e.target.value)}
                              className="w-full rounded-lg border border-white/10 bg-black/50 px-2 py-1.5 text-[11px] text-cyan-200 outline-none"
                            >
                              {enabledTools.map((t) => (
                                <option key={t.id} value={t.id} className="bg-[#12151d]">
                                  {t.name} ({t.kind})
                                </option>
                              ))}
                            </select>
                            <input
                              value={extPrompt}
                              onChange={(e) => setExtPrompt(e.target.value)}
                              placeholder="输入生图提示词（如：3D 紫蓝玻璃月亮图标，纯黑背景）"
                              className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white outline-none focus:border-cyan-400"
                            />
                            <button
                              type="button"
                              onClick={handleRunExternalTool}
                              disabled={extRunning || !extPrompt.trim()}
                              className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500/20 border border-cyan-400/40 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30 transition cursor-pointer disabled:opacity-40"
                            >
                              {extRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Terminal className="w-3.5 h-3.5" />}
                              {extRunning ? "正在调用外部工具生图..." : "生成并原地替换"}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* 2. Zero-Token Text Editor */}
                  {(picked.rawText || picked.renderedText) && (
                    <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                          <Type className="w-3.5 h-3.5" />
                          修改文字
                        </span>
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                          0 Token · 实时预览
                        </span>
                      </div>

                      <textarea
                        rows={3}
                        value={draftText}
                        onChange={(e) => handleDraftChange(e.target.value)}
                        className="w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-2 text-xs text-white outline-none focus:border-amber-400 resize-y"
                      />

                      <button
                        type="button"
                        onClick={handleSavePickedText}
                        disabled={saving || draftText === (picked.rawText || "")}
                        className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-amber-400 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-300 transition cursor-pointer disabled:opacity-40"
                      >
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        保存文字修改
                      </button>
                      {/* External CLI / MCP Image Generator */}
                      <div className="border-t border-emerald-500/20 pt-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-300">
                            <Terminal className="w-3.5 h-3.5" />
                            CLI / MCP 生图直换
                          </span>
                          <button
                            type="button"
                            onClick={onOpenSettings}
                            className="text-[10px] text-cyan-300/80 hover:text-cyan-200 underline cursor-pointer"
                          >
                            配置工具
                          </button>
                        </div>
                        {enabledTools.length === 0 ? (
                          <button
                            type="button"
                            onClick={onOpenSettings}
                            className="w-full rounded-lg border border-dashed border-cyan-400/30 bg-cyan-500/5 py-2 text-[11px] text-cyan-200/80 hover:bg-cyan-500/15 transition cursor-pointer"
                          >
                            + 配置 Higgsfield / 即梦等 CLI 或 MCP 生图工具
                          </button>
                        ) : (
                          <div className="space-y-2">
                            <select
                              value={selectedToolId}
                              onChange={(e) => setSelectedToolId(e.target.value)}
                              className="w-full rounded-lg border border-white/10 bg-black/50 px-2 py-1.5 text-[11px] text-cyan-200 outline-none"
                            >
                              {enabledTools.map((t) => (
                                <option key={t.id} value={t.id} className="bg-[#12151d]">
                                  {t.name} ({t.kind})
                                </option>
                              ))}
                            </select>
                            <input
                              value={extPrompt}
                              onChange={(e) => setExtPrompt(e.target.value)}
                              placeholder="输入生图提示词（如：3D 紫蓝玻璃月亮图标，纯黑背景）"
                              className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white outline-none focus:border-cyan-400"
                            />
                            <button
                              type="button"
                              onClick={handleRunExternalTool}
                              disabled={extRunning || !extPrompt.trim()}
                              className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500/20 border border-cyan-400/40 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30 transition cursor-pointer disabled:opacity-40"
                            >
                              {extRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Terminal className="w-3.5 h-3.5" />}
                              {extRunning ? "正在调用外部工具生图..." : "生成并原地替换"}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded-xl border border-dashed border-cyan-400/30 bg-cyan-500/5 p-4 text-center space-y-2">
                  <MousePointerClick className="w-6 h-6 text-cyan-400 mx-auto" />
                  <p className="text-xs font-medium text-cyan-200">点击左侧网页里的任意元素</p>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    • 点<strong>图片</strong>：可直接拖入本地新图替换（0 Token）
                    <br />• 点<strong>文字</strong>：直接修改并保存（0 Token）
                    <br />• 点<strong>图标 / 按钮 / 区块</strong>：用下方 Gemini 重做样式或重绘 SVG
                  </p>
                </div>
              )}

              {/* 3. Gemini AI Element Editor */}
              <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-violet-300">
                    <Wand2 className="w-3.5 h-3.5" />
                    Gemini 重做 / 改元素
                  </span>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="text-[10px] text-violet-300/80 hover:text-violet-200 underline cursor-pointer"
                  >
                    模型设置
                  </button>
                </div>

                {sourceFiles.length > 0 && (
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">目标源文件（已自动定位）</label>
                    <select
                      value={targetFile}
                      onChange={(e) => setTargetFile(e.target.value)}
                      className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-[11px] text-slate-200 outline-none focus:border-violet-400"
                    >
                      {sourceFiles.map((f) => (
                        <option key={f} value={f} className="bg-[#12151d]">
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {quickAiChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setAiPrompt(chip)}
                      className="rounded-md border border-violet-400/25 bg-violet-500/10 px-2 py-1 text-[10px] text-violet-200 hover:bg-violet-500/20 transition text-left cursor-pointer"
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                {/* Reference Images Upload (Click / Drag / Paste) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] text-slate-400">参考图（可选，最多 4 张，支持拖拽或粘贴）</label>
                    {refImages.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setRefImages([])}
                        className="text-[10px] text-slate-400 hover:text-rose-300 cursor-pointer"
                      >
                        清空
                      </button>
                    )}
                  </div>
                  <input
                    ref={refImgInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) addReferenceImageFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setRefDragOver(true);
                    }}
                    onDragLeave={() => setRefDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setRefDragOver(false);
                      if (e.dataTransfer.files?.length) addReferenceImageFiles(e.dataTransfer.files);
                    }}
                    className={`rounded-lg border border-dashed p-2 transition ${
                      refDragOver
                        ? "border-violet-400 bg-violet-500/20"
                        : "border-violet-400/30 bg-black/25 hover:border-violet-400/50"
                    }`}
                  >
                    {refImages.length > 0 ? (
                      <div className="flex flex-wrap gap-2 items-center">
                        {refImages.map((img) => (
                          <div key={img.id} className="relative group w-12 h-12 rounded-md overflow-hidden border border-white/15 bg-black/50">
                            <img src={img.previewUrl} alt={img.name} className="w-full h-full object-cover" />
                            <button
                              type="button"
                              onClick={() => setRefImages((prev) => prev.filter((x) => x.id !== img.id))}
                              className="absolute top-0.5 right-0.5 rounded-full bg-black/75 p-0.5 text-white opacity-0 group-hover:opacity-100 transition cursor-pointer"
                              title="移除参考图"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        ))}
                        {refImages.length < 4 && (
                          <button
                            type="button"
                            onClick={() => refImgInputRef.current?.click()}
                            className="w-12 h-12 rounded-md border border-dashed border-violet-400/40 flex items-center justify-center text-violet-300 hover:bg-violet-500/15 transition cursor-pointer"
                            title="继续添加参考图"
                          >
                            <Upload className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => refImgInputRef.current?.click()}
                        className="w-full flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-violet-200/85 hover:text-violet-100 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5 text-violet-300" />
                        点击或拖入参考 Icon / 图片发给 Gemini
                      </button>
                    )}
                  </div>
                </div>

                <textarea
                  rows={3}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  onPaste={(e) => {
                    const items = Array.from(e.clipboardData?.items || []);
                    const imgFiles = items
                      .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
                      .map((it) => it.getAsFile())
                      .filter(Boolean) as File[];
                    if (imgFiles.length > 0) {
                      addReferenceImageFiles(imgFiles);
                    }
                  }}
                  placeholder="描述你希望 Gemini 怎么重做这个图标、按钮或样式（也可直接 Ctrl+V 粘贴参考图）..."
                  className="w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-2 text-xs text-white outline-none focus:border-violet-400 resize-y"
                />

                <button
                  type="button"
                  onClick={handleAiEdit}
                  disabled={aiRunning || (!aiPrompt.trim() && refImages.length === 0) || buildJob?.status === "running"}
                  className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-500 to-fuchsia-500 py-2.5 text-xs font-semibold text-white hover:opacity-90 transition cursor-pointer disabled:opacity-40"
                >
                  {aiRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  {aiRunning ? "Gemini 正在修改代码..." : "让 Gemini 修改这个元素"}
                </button>
                <p className="text-[10px] text-slate-500 leading-relaxed">
                  修改前会自动备份（支持一键撤销），React 项目改完会自动重新 build 并刷新预览。
                </p>
              </div>

              {/* 4. Direct Search & Replace */}
              <div className="border-t border-white/10 pt-4 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <Search className="w-3.5 h-3.5 text-cyan-400" />
                  精准搜索替换文字（0 Token）
                </div>
                <input
                  value={findText}
                  onChange={(e) => setFindText(e.target.value)}
                  placeholder="要替换的原文字（如 Mina）"
                  className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white outline-none focus:border-cyan-400"
                />
                <input
                  value={replaceText}
                  onChange={(e) => setReplaceText(e.target.value)}
                  placeholder="替换成的新文字（如 Coco）"
                  className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-white outline-none focus:border-cyan-400"
                />
                <button
                  type="button"
                  onClick={handleManualReplace}
                  disabled={saving || !findText.trim()}
                  className="w-full rounded-lg border border-cyan-400/30 bg-cyan-500/15 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/25 transition cursor-pointer disabled:opacity-40"
                >
                  执行替换并刷新
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-medium shadow-2xl border ${
            toast.type === "ok"
              ? "bg-emerald-950/90 border-emerald-500/40 text-emerald-200"
              : "bg-rose-950/90 border-rose-500/40 text-rose-200"
          }`}
        >
          {toast.type === "ok" ? <Check className="w-4 h-4 text-emerald-400" /> : <AlertTriangle className="w-4 h-4 text-rose-400" />}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
};
