import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import AdmZip from "adm-zip";
import { loadSettings } from "./settings";

export type WebProjectKind = "vite-dist" | "static" | "unbuilt-vite";
export type WebProjectMode = "linked" | "imported";

export interface WebEditHistoryEntry {
  id: string;
  timestamp: string;
  oldText: string;
  newText: string;
  files: string[];
}

export interface WebProjectSummary {
  id: string;
  title: string;
  mode: WebProjectMode;
  kind: WebProjectKind;
  rootPath: string;
  serveDir: string;
  entryHtml: string;
  hasSrc: boolean;
  distStale: boolean;
  genAssetsPath?: string;
  previewUrl?: string;
  previewPort?: number;
  historyCount: number;
  importedAt: string;
  updatedAt: string;
  coverGradient: string;
}

interface StoredWebProject {
  id: string;
  title: string;
  mode: WebProjectMode;
  rootPath: string;
  importedAt: string;
  updatedAt: string;
  coverGradient: string;
}

interface EditTransaction {
  id: string;
  timestamp: string;
  oldText: string;
  newText: string;
  backups: Array<{ filePath: string; content: string }>;
}

export interface WebBuildJob {
  jobId: string;
  projectId: string;
  status: "running" | "done" | "error";
  phase: string;
  logs: string[];
  error?: string;
}

const GRADIENTS = [
  "from-cyan-500/30 via-blue-500/20 to-indigo-600/30",
  "from-emerald-500/30 via-teal-500/20 to-cyan-600/30",
  "from-violet-500/30 via-purple-500/20 to-fuchsia-600/30",
  "from-amber-500/30 via-orange-500/20 to-rose-600/30",
  "from-sky-500/30 via-indigo-500/20 to-purple-600/30",
];

const MIME_MAP: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".wasm": "application/wasm",
};

const EDIT_BRIDGE_SCRIPT = `
<style id="__web_studio_hide_scrollbar__">
html, body { scrollbar-width: none !important; -ms-overflow-style: none !important; }
html::-webkit-scrollbar, body::-webkit-scrollbar, *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
</style>
<script id="__web_studio_bridge__">
(function () {
  if (window.__wsBridgeLoaded) return;
  window.__wsBridgeLoaded = true;

  var editMode = false;
  var hoverEl = null;
  var selectedEl = null;
  var imageOverrides = {};

  // Preserve & restore scroll position across preview reloads
  var SCROLL_KEY = "__ws_scroll_pos__";
  var scrollTimer = 0;
  function saveScrollPos() {
    try {
      sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ x: window.scrollX || 0, y: window.scrollY || 0 }));
    } catch (e) {}
  }
  window.addEventListener("scroll", function () {
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(saveScrollPos, 120);
  }, { passive: true });
  window.addEventListener("beforeunload", saveScrollPos);

  function restoreScrollPos() {
    try {
      var raw = sessionStorage.getItem(SCROLL_KEY);
      if (!raw) return;
      var pos = JSON.parse(raw);
      if (!pos || (pos.x === 0 && pos.y === 0)) return;
      var attempts = 0;
      var tryScroll = function () {
        window.scrollTo(pos.x || 0, pos.y || 0);
        attempts++;
        if (attempts < 8 && Math.abs((window.scrollY || 0) - (pos.y || 0)) > 20) {
          setTimeout(tryScroll, 120);
        }
      };
      requestAnimationFrame(tryScroll);
    } catch (e) {}
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", restoreScrollPos);
  } else {
    restoreScrollPos();
  }

  function applyImageOverrides() {
    var keys = Object.keys(imageOverrides || {});
    if (keys.length === 0) return;
    var imgs = document.querySelectorAll("img");
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      var cur = img.getAttribute("src") || "";
      var resolved = img.currentSrc || img.src || "";
      if (imageOverrides[cur]) {
        if (!img.dataset.wsOrigSrc) img.dataset.wsOrigSrc = cur;
        img.src = imageOverrides[cur];
      } else if (imageOverrides[resolved]) {
        if (!img.dataset.wsOrigSrc) img.dataset.wsOrigSrc = resolved;
        img.src = imageOverrides[resolved];
      } else {
        for (var k = 0; k < keys.length; k++) {
          var key = keys[k];
          if (key.length > 10 && (cur.indexOf(key) >= 0 || resolved.indexOf(key) >= 0)) {
            if (!img.dataset.wsOrigSrc) img.dataset.wsOrigSrc = resolved || cur;
            img.src = imageOverrides[key];
            break;
          }
        }
      }
    }
    var all = document.querySelectorAll("[style*='background-image']");
    for (var j = 0; j < all.length; j++) {
      var el = all[j];
      var bg = el.style.backgroundImage || "";
      for (var m = 0; m < keys.length; m++) {
        var kk = keys[m];
        if (bg.indexOf(kk) >= 0) {
          el.style.backgroundImage = bg.split(kk).join(imageOverrides[kk]);
        }
      }
    }
  }

  fetch("/ws-overrides.json?t=" + Date.now())
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (data && data.images) {
        imageOverrides = data.images;
        applyImageOverrides();
        var obs = new MutationObserver(function () { applyImageOverrides(); });
        if (document.body) obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "style"] });
      }
    })
    .catch(function () {});

  var overlay = document.createElement("div");
  overlay.id = "__ws_hover_overlay__";
  overlay.style.cssText =
    "position:fixed;pointer-events:none;z-index:2147483646;border:2px dashed #38bdf8;background:rgba(56,189,248,0.12);border-radius:6px;display:none;transition:all 60ms ease;";

  var badge = document.createElement("div");
  badge.style.cssText =
    "position:absolute;left:0;top:-22px;background:#0ea5e9;color:#fff;font:600 11px/1 system-ui,sans-serif;padding:4px 7px;border-radius:4px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.3);";
  badge.textContent = "点击编辑元素";
  overlay.appendChild(badge);

  function ensureOverlay() {
    if (!overlay.parentNode && document.body) {
      document.body.appendChild(overlay);
    }
  }

  function extractBgUrl(el) {
    if (!el || el.nodeType !== 1) return "";
    var bg = "";
    try { bg = window.getComputedStyle(el).backgroundImage || ""; } catch (e) {}
    if (!bg || bg === "none") return "";
    var m = bg.match(/url\\(["']?([^"')]+)["']?\\)/i);
    return m ? m[1] : "";
  }

  function hasDirectText(el) {
    if (!el || el.nodeType !== 1) return false;
    var tag = el.tagName.toLowerCase();
    if (["script", "style", "svg", "path", "canvas", "video", "audio", "img", "iframe", "html", "body"].indexOf(tag) >= 0) {
      return false;
    }
    for (var i = 0; i < el.childNodes.length; i++) {
      var n = el.childNodes[i];
      if (n.nodeType === 3 && n.textContent && n.textContent.trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  function findTarget(startEl) {
    if (!startEl || startEl.nodeType !== 1) return null;
    if (startEl.id === "__ws_hover_overlay__") return null;

    // 1. Direct IMG
    if (startEl.tagName.toLowerCase() === "img") {
      return { el: startEl, kind: "image" };
    }

    // 2. Inside SVG -> pick whole SVG
    var svgParent = startEl.closest ? startEl.closest("svg") : null;
    if (svgParent) {
      return { el: svgParent, kind: "svg" };
    }

    // 3. Walk up for button / a / img wrapper / bg-image / direct text
    var el = startEl;
    while (el && el !== document.body && el !== document.documentElement) {
      if (el.id === "__ws_hover_overlay__") return null;
      var tag = el.tagName.toLowerCase();
      if (tag === "img") return { el: el, kind: "image" };
      if (tag === "button" || tag === "a") return { el: el, kind: "element" };
      var bgUrl = extractBgUrl(el);
      if (bgUrl) return { el: el, kind: "image", bgUrl: bgUrl };
      if (hasDirectText(el)) return { el: el, kind: "text" };
      el = el.parentElement;
    }

    if (startEl !== document.body && startEl !== document.documentElement) {
      return { el: startEl, kind: "element" };
    }
    return null;
  }

  function labelForKind(kind, isSelected) {
    if (isSelected) return "已选中 · 在右侧编辑";
    if (kind === "image") return "图片 · 点击替换或 Gemini 重做";
    if (kind === "svg") return "SVG 图标 · 点击用 Gemini 重做";
    if (kind === "text") return "文字 · 点击修改或 Gemini 改样式";
    return "组件元素 · 点击编辑或 Gemini 重做";
  }

  function positionOverlay(el, kind, isSelected) {
    ensureOverlay();
    if (!el) {
      overlay.style.display = "none";
      return;
    }
    var r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      overlay.style.display = "none";
      return;
    }
    overlay.style.display = "block";
    overlay.style.left = Math.max(0, r.left - 3) + "px";
    overlay.style.top = Math.max(0, r.top - 3) + "px";
    overlay.style.width = r.width + 6 + "px";
    overlay.style.height = r.height + 6 + "px";
    var color = isSelected ? "#f59e0b" : (kind === "image" ? "#10b981" : "#38bdf8");
    overlay.style.borderColor = color;
    overlay.style.background = isSelected
      ? "rgba(245,158,11,0.16)"
      : (kind === "image" ? "rgba(16,185,129,0.14)" : "rgba(56,189,248,0.12)");
    badge.style.background = color;
    badge.textContent = labelForKind(kind, isSelected);
  }

  function extractEditableText(el) {
    var directParts = [];
    for (var i = 0; i < el.childNodes.length; i++) {
      var n = el.childNodes[i];
      if (n.nodeType === 3) {
        var s = (n.textContent || "").trim();
        if (s) directParts.push(s);
      }
    }
    var rawText = directParts.length > 0 ? directParts.join(" ") : (el.textContent || "").trim();
    var renderedText = (el.innerText || rawText).trim();
    return { rawText: rawText.slice(0, 500), renderedText: renderedText.slice(0, 500) };
  }

  document.addEventListener("mousemove", function (e) {
    if (!editMode) return;
    var hit = findTarget(e.target);
    hoverEl = hit ? hit.el : null;
    if (hit) {
      positionOverlay(hit.el, hit.kind, hit.el === selectedEl);
    } else if (selectedEl) {
      positionOverlay(selectedEl, "element", true);
    } else {
      overlay.style.display = "none";
    }
  }, true);

  document.addEventListener("click", function (e) {
    if (!editMode) return;
    var hit = findTarget(e.target);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    var target = hit.el;
    selectedEl = target;
    positionOverlay(target, hit.kind, true);

    var info = extractEditableText(target);
    var origText = target.dataset && target.dataset.wsOrigText ? target.dataset.wsOrigText : info.rawText;
    var rect = target.getBoundingClientRect();
    var imageSrc = "";
    var resolvedSrc = "";
    var isBackgroundImage = false;
    if (hit.kind === "image") {
      if (target.tagName.toLowerCase() === "img") {
        imageSrc = target.dataset.wsOrigSrc || target.getAttribute("src") || target.src || "";
        resolvedSrc = target.currentSrc || target.src || imageSrc;
      } else {
        imageSrc = hit.bgUrl || extractBgUrl(target);
        resolvedSrc = imageSrc;
        isBackgroundImage = true;
      }
    }

    var cls = typeof target.className === "string" ? target.className : (target.getAttribute("class") || "");
    var outer = "";
    try { outer = (target.outerHTML || "").slice(0, 1500); } catch (err) {}

    window.parent.postMessage({
      type: "ws:element-picked",
      kind: hit.kind,
      tagName: target.tagName.toLowerCase(),
      rawText: origText,
      renderedText: info.renderedText,
      imageSrc: imageSrc,
      resolvedSrc: resolvedSrc,
      isBackgroundImage: isBackgroundImage,
      className: cls.slice(0, 400),
      id: target.id || "",
      outerHTML: outer,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      pageTitle: document.title || ""
    }, "*");
  }, true);

  window.addEventListener("message", function (e) {
    var msg = e.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "ws:set-edit-mode") {
      editMode = !!msg.enabled;
      document.documentElement.style.cursor = editMode ? "crosshair" : "";
      if (!editMode) {
        hoverEl = null;
        selectedEl = null;
        overlay.style.display = "none";
      }
    } else if (msg.type === "ws:preview-text" && selectedEl) {
      if (selectedEl.dataset && !selectedEl.dataset.wsOrigText) {
        var origInfo = extractEditableText(selectedEl);
        selectedEl.dataset.wsOrigText = origInfo.rawText || origInfo.renderedText || "";
      }
      var newVal = String(msg.text || "");
      var updatedDirect = false;
      for (var i = 0; i < selectedEl.childNodes.length; i++) {
        var n = selectedEl.childNodes[i];
        if (n.nodeType === 3 && n.textContent && n.textContent.trim().length > 0) {
          n.textContent = newVal;
          updatedDirect = true;
          break;
        }
      }
      if (!updatedDirect) {
        selectedEl.textContent = newVal;
      }
      positionOverlay(selectedEl, "text", true);
    } else if (msg.type === "ws:commit-text" && selectedEl) {
      if (selectedEl.dataset) {
        selectedEl.dataset.wsOrigText = String(msg.text || "");
      }
    } else if (msg.type === "ws:apply-image") {
      var newUrl = String(msg.newUrl || "");
      var oldSrc = String(msg.oldSrc || "");
      var resolvedSrc = String(msg.resolvedSrc || "");
      if (newUrl) {
        if (oldSrc) imageOverrides[oldSrc] = newUrl;
        if (resolvedSrc) imageOverrides[resolvedSrc] = newUrl;
        if (selectedEl) {
          if (selectedEl.tagName.toLowerCase() === "img") {
            if (!selectedEl.dataset.wsOrigSrc) selectedEl.dataset.wsOrigSrc = oldSrc || selectedEl.getAttribute("src") || "";
            selectedEl.src = newUrl;
          } else if (selectedEl.style && selectedEl.style.backgroundImage) {
            selectedEl.style.backgroundImage = 'url("' + newUrl + '")';
          }
        }
        applyImageOverrides();
      }
    } else if (msg.type === "ws:set-hide-cursor") {
      var hcId = "__ws_hide_cursor__";
      var hcEl = document.getElementById(hcId);
      if (msg.hidden) {
        if (!hcEl) {
          hcEl = document.createElement("style");
          hcEl.id = hcId;
          hcEl.textContent = "html, body, *, *::before, *::after { cursor: none !important; }";
          (document.head || document.documentElement).appendChild(hcEl);
        }
      } else if (hcEl) {
        hcEl.remove();
      }
    } else if (msg.type === "ws:scroll-top") {
      stopAllScroll();
      try { sessionStorage.removeItem(SCROLL_KEY); } catch (e) {}
      window.scrollTo({ top: 0, behavior: msg.instant ? "auto" : "smooth" });
      scrollYAcc = 0;
    } else if (msg.type === "ws:autoscroll-set") {
      if (typeof msg.speed === "number" && msg.speed > 0) autoSpeed = msg.speed;
      setAutoScroll(!!msg.running);
    } else if (msg.type === "ws:key-state") {
      handleSmoothKey(msg.key, !!msg.down);
    } else if (msg.type === "ws:get-page-info") {
      window.parent.postMessage({
        type: "ws:page-info",
        pageTitle: document.title || ""
      }, "*");
    }
  });

  // ==================== 60fps Cinematic Smooth Scroll Engine ====================
  var autoScrolling = false;
  var autoSpeed = 1; // 0.5x | 1x | 2x
  var keyDir = 0;    // -1 up, +1 down, 0 idle
  var curVel = 0;    // px/sec
  var scrollYAcc = window.scrollY || 0;
  var glideAnim = null; // { startY, targetY, startTs, duration }
  var rafId = 0;
  var lastTs = 0;

  function getMaxScroll() {
    return Math.max(0, (document.documentElement.scrollHeight || document.body.scrollHeight || 0) - window.innerHeight);
  }

  function stopAllScroll() {
    autoScrolling = false;
    keyDir = 0;
    curVel = 0;
    glideAnim = null;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function ensureRaf() {
    if (!rafId) {
      lastTs = performance.now();
      scrollYAcc = window.scrollY || 0;
      rafId = requestAnimationFrame(stepScroll);
    }
  }

  function setAutoScroll(running) {
    autoScrolling = running;
    glideAnim = null;
    if (running) {
      keyDir = 0;
      ensureRaf();
    }
    window.parent.postMessage({ type: "ws:autoscroll-state", running: autoScrolling }, "*");
  }

  function startPageGlide(deltaY) {
    autoScrolling = false;
    window.parent.postMessage({ type: "ws:autoscroll-state", running: false }, "*");
    keyDir = 0;
    curVel = 0;
    var startY = window.scrollY || 0;
    var targetY = Math.max(0, Math.min(getMaxScroll(), startY + deltaY));
    glideAnim = { startY: startY, targetY: targetY, startTs: performance.now(), duration: 1050 };
    ensureRaf();
  }

  function handleSmoothKey(key, isDown) {
    if (key === "ArrowDown") {
      if (isDown) {
        autoScrolling = false;
        window.parent.postMessage({ type: "ws:autoscroll-state", running: false }, "*");
        glideAnim = null;
        keyDir = 1;
        ensureRaf();
      } else if (keyDir === 1) {
        keyDir = 0;
      }
    } else if (key === "ArrowUp") {
      if (isDown) {
        autoScrolling = false;
        window.parent.postMessage({ type: "ws:autoscroll-state", running: false }, "*");
        glideAnim = null;
        keyDir = -1;
        ensureRaf();
      } else if (keyDir === -1) {
        keyDir = 0;
      }
    } else if (isDown && key === "PageDown") {
      startPageGlide(window.innerHeight * 0.92);
    } else if (isDown && key === "PageUp") {
      startPageGlide(-window.innerHeight * 0.92);
    }
  }

  function stepScroll(now) {
    var dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    var maxY = getMaxScroll();

    if (glideAnim) {
      var t = Math.min(1, (now - glideAnim.startTs) / glideAnim.duration);
      var eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      var y = glideAnim.startY + (glideAnim.targetY - glideAnim.startY) * eased;
      window.scrollTo(0, y);
      scrollYAcc = y;
      if (t >= 1) glideAnim = null;
      rafId = requestAnimationFrame(stepScroll);
      return;
    }

    var targetVel = 0;
    if (autoScrolling) {
      targetVel = 260 * autoSpeed;
    } else if (keyDir !== 0) {
      targetVel = keyDir * 520 * autoSpeed;
    }

    // Smooth acceleration & gentle ease-out braking
    var smoothFactor = targetVel !== 0 ? Math.min(1, dt * 8) : Math.min(1, dt * 7);
    curVel += (targetVel - curVel) * smoothFactor;

    if (Math.abs(curVel) < 2 && targetVel === 0) {
      curVel = 0;
      rafId = 0;
      return;
    }

    scrollYAcc = Math.max(0, Math.min(maxY, scrollYAcc + curVel * dt));
    window.scrollTo(0, scrollYAcc);

    if (autoScrolling && scrollYAcc >= maxY - 1) {
      autoScrolling = false;
      curVel = 0;
      rafId = 0;
      window.parent.postMessage({ type: "ws:autoscroll-state", running: false }, "*");
      window.parent.postMessage({ type: "ws:autoscroll-done", scrollable: maxY > 20 }, "*");
      return;
    }

    rafId = requestAnimationFrame(stepScroll);
  }

  function isTypingInInput(el) {
    if (!el) return false;
    var tag = (el.tagName || "").toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
  }

  window.addEventListener("keydown", function (e) {
    if (editMode || isTypingInInput(e.target)) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "PageDown" || e.key === "PageUp") {
      e.preventDefault();
      handleSmoothKey(e.key, true);
    } else if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) setAutoScroll(!autoScrolling);
    }
  }, { passive: false });

  window.addEventListener("keyup", function (e) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      handleSmoothKey(e.key, false);
    }
  });
})();
</script>
`;

const activeServers = new Map<string, { server: http.Server; port: number; serveDir: string; entryHtml: string }>();
const buildJobs = new Map<string, WebBuildJob>();
let nextPreviewPort = 4120;

export function getWebProjectsDir(rootDir: string): string {
  const dir = path.join(rootDir, "web-projects");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getRegistryPath(rootDir: string): string {
  return path.join(rootDir, "web-projects.json");
}

function getHistoryDir(rootDir: string, projectId: string): string {
  const dir = path.join(getWebProjectsDir(rootDir), ".history", projectId);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function loadRegistry(rootDir: string): StoredWebProject[] {
  const p = getRegistryPath(rootDir);
  if (!fs.existsSync(p)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(p, "utf-8"));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveRegistry(rootDir: string, list: StoredWebProject[]): void {
  fs.writeFileSync(getRegistryPath(rootDir), JSON.stringify(list, null, 2), "utf-8");
}

function makeProjectId(baseName: string): string {
  const slug = baseName
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "web";
  return `${slug}-${Date.now().toString(36).slice(-5)}`;
}

function isUnbuiltViteHtml(htmlPath: string): boolean {
  try {
    const content = fs.readFileSync(htmlPath, "utf-8");
    return /<script[^>]+type=["']module["'][^>]+src=["']\/src\//i.test(content);
  } catch {
    return false;
  }
}

function getLatestMtimeInDir(dir: string, exts?: Set<string>): number {
  let maxMtime = 0;
  if (!fs.existsSync(dir)) return 0;
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name === "node_modules" || ent.name === ".git" || ent.name === "dist") continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        if (exts && !exts.has(path.extname(ent.name).toLowerCase())) continue;
        try {
          const st = fs.statSync(full);
          if (st.mtimeMs > maxMtime) maxMtime = st.mtimeMs;
        } catch {
          // ignore
        }
      }
    }
  }
  return maxMtime;
}

export interface DetectedWebProject {
  rootPath: string;
  serveDir: string;
  entryHtml: string;
  kind: WebProjectKind;
  hasSrc: boolean;
  distStale: boolean;
  genAssetsPath?: string;
}

export function detectWebProject(inputDir: string): DetectedWebProject | null {
  const resolved = path.resolve(inputDir);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return null;
  }

  const checkOne = (dir: string): DetectedWebProject | null => {
    const distDir = path.join(dir, "dist");
    const distHtml = path.join(distDir, "index.html");
    const buildDir = path.join(dir, "build");
    const buildHtml = path.join(buildDir, "index.html");
    const rootHtml = path.join(dir, "index.html");
    const srcDir = path.join(dir, "src");
    const hasSrc = fs.existsSync(srcDir) && fs.statSync(srcDir).isDirectory();

    const siblingGen = path.join(path.dirname(dir), `${path.basename(dir)}-gen`);
    const genAssetsPath = fs.existsSync(siblingGen) && fs.statSync(siblingGen).isDirectory() ? siblingGen : undefined;

    if (fs.existsSync(distHtml)) {
      const distMtime = fs.statSync(distHtml).mtimeMs;
      let latestSrc = hasSrc ? getLatestMtimeInDir(srcDir) : 0;
      if (fs.existsSync(rootHtml)) {
        const rootMtime = fs.statSync(rootHtml).mtimeMs;
        if (rootMtime > latestSrc) latestSrc = rootMtime;
      }
      return {
        rootPath: dir,
        serveDir: distDir,
        entryHtml: "index.html",
        kind: "vite-dist",
        hasSrc,
        distStale: latestSrc > distMtime + 2000,
        genAssetsPath,
      };
    }

    if (fs.existsSync(buildHtml)) {
      const buildMtime = fs.statSync(buildHtml).mtimeMs;
      const latestSrc = hasSrc ? getLatestMtimeInDir(srcDir) : 0;
      return {
        rootPath: dir,
        serveDir: buildDir,
        entryHtml: "index.html",
        kind: "vite-dist",
        hasSrc,
        distStale: latestSrc > buildMtime + 2000,
        genAssetsPath,
      };
    }

    if (fs.existsSync(rootHtml)) {
      if (isUnbuiltViteHtml(rootHtml) && fs.existsSync(path.join(dir, "package.json"))) {
        return {
          rootPath: dir,
          serveDir: dir,
          entryHtml: "index.html",
          kind: "unbuilt-vite",
          hasSrc,
          distStale: true,
          genAssetsPath,
        };
      }
      return {
        rootPath: dir,
        serveDir: dir,
        entryHtml: "index.html",
        kind: "static",
        hasSrc,
        distStale: false,
        genAssetsPath,
      };
    }

    // Any top-level .html file (e.g. ChatGPT exported page.html)
    const files = fs.readdirSync(dir, { withFileTypes: true });
    const htmlFile = files.find((f) => f.isFile() && /\.html?$/i.test(f.name));
    if (htmlFile) {
      return {
        rootPath: dir,
        serveDir: dir,
        entryHtml: htmlFile.name,
        kind: "static",
        hasSrc,
        distStale: false,
        genAssetsPath,
      };
    }

    return null;
  };

  const direct = checkOne(resolved);
  if (direct) return direct;

  // Check immediate subdirectories (ignoring *-gen, node_modules, .git)
  const subs = fs
    .readdirSync(resolved, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules" && !d.name.endsWith("-gen"));

  for (const sub of subs) {
    const found = checkOne(path.join(resolved, sub.name));
    if (found) return found;
  }

  return null;
}

function getHistoryTransactions(rootDir: string, projectId: string): EditTransaction[] {
  const dir = getHistoryDir(rootDir, projectId);
  const p = path.join(dir, "history.json");
  if (!fs.existsSync(p)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(p, "utf-8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistoryTransactions(rootDir: string, projectId: string, list: EditTransaction[]): void {
  const dir = getHistoryDir(rootDir, projectId);
  fs.writeFileSync(path.join(dir, "history.json"), JSON.stringify(list.slice(-30), null, 2), "utf-8");
}

function toSummary(rootDir: string, stored: StoredWebProject): WebProjectSummary | null {
  const detected = detectWebProject(stored.rootPath);
  if (!detected) return null;
  const active = activeServers.get(stored.id);
  const hist = getHistoryTransactions(rootDir, stored.id);
  return {
    id: stored.id,
    title: stored.title,
    mode: stored.mode,
    kind: detected.kind,
    rootPath: detected.rootPath,
    serveDir: detected.serveDir,
    entryHtml: detected.entryHtml,
    hasSrc: detected.hasSrc,
    distStale: detected.distStale,
    genAssetsPath: detected.genAssetsPath,
    previewUrl: active ? `http://127.0.0.1:${active.port}/` : undefined,
    previewPort: active?.port,
    historyCount: hist.length,
    importedAt: stored.importedAt,
    updatedAt: stored.updatedAt,
    coverGradient: stored.coverGradient,
  };
}

export function listWebProjects(rootDir: string): WebProjectSummary[] {
  const reg = loadRegistry(rootDir);
  const out: WebProjectSummary[] = [];
  for (const item of reg) {
    const s = toSummary(rootDir, item);
    if (s) out.push(s);
  }
  return out.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

export function getWebProject(rootDir: string, id: string): WebProjectSummary | null {
  const reg = loadRegistry(rootDir);
  const item = reg.find((r) => r.id === id);
  if (!item) return null;
  return toSummary(rootDir, item);
}

export function linkLocalWebFolder(rootDir: string, folderPath: string, title?: string): WebProjectSummary {
  const cleaned = folderPath.trim().replace(/^["']|["']$/g, "");
  const detected = detectWebProject(cleaned);
  if (!detected) {
    throw new Error(
      `未在「${cleaned}」中找到可预览的网页文件（需要包含 dist/index.html、index.html 或 .html 文件）。如果这是 *-gen 原图素材目录，请改选旁边的网页项目目录。`
    );
  }

  const reg = loadRegistry(rootDir);
  const existing = reg.find((r) => path.resolve(r.rootPath).toLowerCase() === path.resolve(detected.rootPath).toLowerCase());
  const now = new Date().toISOString();

  if (existing) {
    existing.updatedAt = now;
    if (title?.trim()) existing.title = title.trim();
    saveRegistry(rootDir, reg);
    return toSummary(rootDir, existing)!;
  }

  const baseName = path.basename(detected.rootPath);
  const item: StoredWebProject = {
    id: makeProjectId(baseName),
    title: title?.trim() || baseName,
    mode: "linked",
    rootPath: detected.rootPath,
    importedAt: now,
    updatedAt: now,
    coverGradient: GRADIENTS[reg.length % GRADIENTS.length],
  };
  reg.unshift(item);
  saveRegistry(rootDir, reg);
  return toSummary(rootDir, item)!;
}

export function importWebZip(rootDir: string, zipBuffer: Buffer, filename: string): WebProjectSummary {
  const baseName = filename.replace(/\.zip$/i, "") || "web-project";
  const id = makeProjectId(baseName);
  const destDir = path.join(getWebProjectsDir(rootDir), id);
  fs.mkdirSync(destDir, { recursive: true });

  const zip = new AdmZip(zipBuffer);
  zip.extractAllTo(destDir, true);

  const detected = detectWebProject(destDir);
  if (!detected) {
    fs.rmSync(destDir, { recursive: true, force: true });
    throw new Error("压缩包中未找到可预览的网页文件（index.html / dist/index.html）。");
  }

  const reg = loadRegistry(rootDir);
  const now = new Date().toISOString();
  const item: StoredWebProject = {
    id,
    title: baseName,
    mode: "imported",
    rootPath: detected.rootPath,
    importedAt: now,
    updatedAt: now,
    coverGradient: GRADIENTS[reg.length % GRADIENTS.length],
  };
  reg.unshift(item);
  saveRegistry(rootDir, reg);
  return toSummary(rootDir, item)!;
}

export function importWebFiles(
  rootDir: string,
  title: string,
  files: Array<{ relPath: string; contentBase64: string }>
): WebProjectSummary {
  if (!files || files.length === 0) {
    throw new Error("未收到任何文件。");
  }
  const safeTitle = title.trim() || "web-page";
  const id = makeProjectId(safeTitle);
  const destDir = path.join(getWebProjectsDir(rootDir), id);
  fs.mkdirSync(destDir, { recursive: true });

  for (const f of files) {
    const normRel = f.relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normRel || normRel.includes("..")) continue;
    const outPath = path.join(destDir, normRel);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.from(f.contentBase64, "base64"));
  }

  const detected = detectWebProject(destDir);
  if (!detected) {
    fs.rmSync(destDir, { recursive: true, force: true });
    throw new Error("拖入的内容中未找到可预览的网页文件（index.html / dist/index.html / .html）。");
  }

  const reg = loadRegistry(rootDir);
  const now = new Date().toISOString();
  const item: StoredWebProject = {
    id,
    title: path.basename(detected.rootPath) === id ? safeTitle : path.basename(detected.rootPath),
    mode: "imported",
    rootPath: detected.rootPath,
    importedAt: now,
    updatedAt: now,
    coverGradient: GRADIENTS[reg.length % GRADIENTS.length],
  };
  reg.unshift(item);
  saveRegistry(rootDir, reg);
  return toSummary(rootDir, item)!;
}

export function renameWebProject(rootDir: string, id: string, title: string): WebProjectSummary {
  const reg = loadRegistry(rootDir);
  const item = reg.find((r) => r.id === id);
  if (!item) throw new Error("网页项目不存在");
  item.title = title.trim() || item.title;
  item.updatedAt = new Date().toISOString();
  saveRegistry(rootDir, reg);
  return toSummary(rootDir, item)!;
}

export function stopWebPreviewServer(id: string): void {
  const active = activeServers.get(id);
  if (active) {
    try {
      active.server.close();
    } catch {
      // ignore
    }
    activeServers.delete(id);
  }
}

export function deleteWebProject(rootDir: string, id: string): void {
  stopWebPreviewServer(id);
  const reg = loadRegistry(rootDir);
  const idx = reg.findIndex((r) => r.id === id);
  if (idx >= 0) {
    const item = reg[idx];
    reg.splice(idx, 1);
    saveRegistry(rootDir, reg);
    // Only delete files on disk if we imported a copy; never delete user's linked local folder!
    if (item.mode === "imported") {
      const importedDir = path.join(getWebProjectsDir(rootDir), id);
      if (fs.existsSync(importedDir)) {
        fs.rmSync(importedDir, { recursive: true, force: true });
      }
    }
  }
}

export async function ensureWebPreviewServer(rootDir: string, id: string): Promise<{ url: string; port: number }> {
  const project = getWebProject(rootDir, id);
  if (!project) throw new Error("网页项目不存在");

  const existing = activeServers.get(id);
  if (existing && existing.serveDir === project.serveDir && existing.entryHtml === project.entryHtml) {
    return { url: `http://127.0.0.1:${existing.port}/`, port: existing.port };
  }
  if (existing) {
    stopWebPreviewServer(id);
  }

  const serveDir = project.serveDir;
  const entryHtml = project.entryHtml;

  const server = http.createServer((req, res) => {
    try {
      const parsed = new URL(req.url || "/", "http://127.0.0.1");
      let relPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
      if (!relPath) relPath = entryHtml;

      let filePath = path.resolve(serveDir, relPath);
      if (!filePath.startsWith(path.resolve(serveDir))) {
        res.statusCode = 403;
        res.end("Forbidden");
        return;
      }

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        // SPA fallback to entryHtml when route has no extension
        if (!path.extname(relPath)) {
          filePath = path.join(serveDir, entryHtml);
        } else {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }
      }

      const ext = path.extname(filePath).toLowerCase();
      const mime = MIME_MAP[ext] || "application/octet-stream";
      res.setHeader("Content-Type", mime);
      res.setHeader("Cache-Control", "no-store, must-revalidate");

      if (ext === ".html" || ext === ".htm") {
        let html = fs.readFileSync(filePath, "utf-8");
        if (parsed.searchParams.get("__ws_bridge") !== "0") {
          if (html.includes("</body>")) {
            html = html.replace("</body>", `${EDIT_BRIDGE_SCRIPT}\n</body>`);
          } else {
            html += EDIT_BRIDGE_SCRIPT;
          }
        }
        res.statusCode = 200;
        res.end(html);
        return;
      }

      res.statusCode = 200;
      fs.createReadStream(filePath).pipe(res);
    } catch (err: any) {
      res.statusCode = 500;
      res.end(err?.message || "Internal Server Error");
    }
  });

  const port = await new Promise<number>((resolve, reject) => {
    const tryListen = (p: number) => {
      server.once("error", (err: any) => {
        if (err.code === "EADDRINUSE") {
          tryListen(p + 1);
        } else {
          reject(err);
        }
      });
      server.listen(p, "127.0.0.1", () => {
        nextPreviewPort = p + 1;
        resolve(p);
      });
    };
    tryListen(nextPreviewPort);
  });

  activeServers.set(id, { server, port, serveDir, entryHtml });
  return { url: `http://127.0.0.1:${port}/`, port };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectFiles(dir: string, exts: Set<string>, maxDepth = 6): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  const walk = (cur: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name === "node_modules" || ent.name === ".git" || ent.name === ".history") continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && exts.has(path.extname(ent.name).toLowerCase())) {
        out.push(full);
      }
    }
  };
  walk(dir, 0);
  return out;
}

type MatchTier = "exact-literal" | "ci-literal" | "body-substring";

function replaceInHtmlBodyOnly(
  content: string,
  replacer: (bodySegment: string) => { updated: string; changed: boolean }
): { updated: string; changed: boolean } {
  const bodyStart = content.search(/<body\b[^>]*>/i);
  if (bodyStart < 0) return replacer(content);
  const head = content.slice(0, bodyStart);
  const body = content.slice(bodyStart);
  const res = replacer(body);
  if (!res.changed) return { updated: content, changed: false };
  return { updated: head + res.updated, changed: true };
}

function replaceTextByTier(
  content: string,
  candidates: string[],
  newText: string,
  fileKind: "code" | "html",
  tier: MatchTier
): { updated: string; changed: boolean } {
  for (const cand of candidates) {
    if (!cand) continue;

    if (fileKind === "code") {
      // Tier 1: Exact quoted string literal ("COOK", 'COOK', `COOK`) or exact JSX text node (>COOK<)
      if (tier === "exact-literal") {
        for (const q of ['"', "'", "`"]) {
          const escapedOld = JSON.stringify(cand).slice(1, -1);
          const escapedNew = JSON.stringify(newText).slice(1, -1);
          const needle = `${q}${escapedOld}${q}`;
          const idx = content.indexOf(needle);
          if (idx >= 0) {
            return {
              updated: content.slice(0, idx) + `${q}${escapedNew}${q}` + content.slice(idx + needle.length),
              changed: true,
            };
          }
        }
        const jsxRe = new RegExp(`(>\\s*)(${escapeRegExp(cand)})(\\s*<)`);
        const jm = jsxRe.exec(content);
        if (jm) {
          return {
            updated: content.slice(0, jm.index) + jm[1] + newText + jm[3] + content.slice(jm.index + jm[0].length),
            changed: true,
          };
        }
      }

      // Tier 2: Case-insensitive quoted string literal or JSX text node (for CSS text-transform: uppercase)
      if (tier === "ci-literal" && cand.length >= 2) {
        const escapedNew = JSON.stringify(newText).slice(1, -1);
        for (const q of ['"', "'", "`"]) {
          const escapedOld = JSON.stringify(cand).slice(1, -1);
          const re = new RegExp(`${escapeRegExp(q)}${escapeRegExp(escapedOld)}${escapeRegExp(q)}`, "i");
          const m = re.exec(content);
          if (m) {
            return {
              updated: content.slice(0, m.index) + `${q}${escapedNew}${q}` + content.slice(m.index + m[0].length),
              changed: true,
            };
          }
        }
        const jsxRe = new RegExp(`(>\\s*)(${escapeRegExp(cand)})(\\s*<)`, "i");
        const jm = jsxRe.exec(content);
        if (jm) {
          return {
            updated: content.slice(0, jm.index) + jm[1] + newText + jm[3] + content.slice(jm.index + jm[0].length),
            changed: true,
          };
        }
      }

      // Tier 3: Substring fallback ONLY for multi-word or CJK phrases inside quotes/JSX (never corrupt JS identifiers!)
      if (tier === "body-substring" && (/\s/.test(cand) || /[\u4e00-\u9fff]/.test(cand))) {
        const idx = content.indexOf(cand);
        if (idx >= 0) {
          return {
            updated: content.slice(0, idx) + newText + content.slice(idx + cand.length),
            changed: true,
          };
        }
      }
    } else {
      // HTML files: ONLY search inside <body> so we never accidentally patch <title> or <link href="/cook/...">
      if (tier === "exact-literal") {
        const res = replaceInHtmlBodyOnly(content, (body) => {
          const re = new RegExp(`(>\\s*)(${escapeRegExp(cand)})(\\s*<)`);
          const m = re.exec(body);
          if (!m) return { updated: body, changed: false };
          return {
            updated: body.slice(0, m.index) + m[1] + newText + m[3] + body.slice(m.index + m[0].length),
            changed: true,
          };
        });
        if (res.changed) return res;
      }

      if (tier === "ci-literal" && cand.length >= 2) {
        const res = replaceInHtmlBodyOnly(content, (body) => {
          const re = new RegExp(`(>\\s*)(${escapeRegExp(cand)})(\\s*<)`, "i");
          const m = re.exec(body);
          if (!m) return { updated: body, changed: false };
          return {
            updated: body.slice(0, m.index) + m[1] + newText + m[3] + body.slice(m.index + m[0].length),
            changed: true,
          };
        });
        if (res.changed) return res;
      }

      if (tier === "body-substring" && (/\s/.test(cand) || /[\u4e00-\u9fff]/.test(cand))) {
        const res = replaceInHtmlBodyOnly(content, (body) => {
          const idx = body.indexOf(cand);
          if (idx < 0) return { updated: body, changed: false };
          return {
            updated: body.slice(0, idx) + newText + body.slice(idx + cand.length),
            changed: true,
          };
        });
        if (res.changed) return res;
      }
    }
  }
  return { updated: content, changed: false };
}

export function editWebProjectText(
  rootDir: string,
  id: string,
  params: { rawText: string; renderedText?: string; newText: string }
): { updatedFiles: string[]; historyCount: number; updatedDist: boolean; updatedSrc: boolean } {
  const project = getWebProject(rootDir, id);
  if (!project) throw new Error("网页项目不存在");

  const rawText = (params.rawText || "").trim();
  const renderedText = (params.renderedText || "").trim();
  const newText = params.newText;

  if (!rawText && !renderedText) {
    throw new Error("原文字不能为空");
  }
  if (newText === rawText) {
    return { updatedFiles: [], historyCount: project.historyCount, updatedDist: false, updatedSrc: false };
  }

  const candidates = Array.from(new Set([rawText, renderedText].filter(Boolean)));
  const backups: Array<{ filePath: string; content: string }> = [];
  const updatedFiles: string[] = [];
  let updatedSrc = false;
  let updatedDist = false;

  const tiers: MatchTier[] = ["exact-literal", "ci-literal", "body-substring"];

  const patchFirstAcrossFiles = (files: string[]): boolean => {
    for (const tier of tiers) {
      for (const filePath of files) {
        if (!fs.existsSync(filePath)) continue;
        const content = fs.readFileSync(filePath, "utf-8");
        const isHtml = /\.html?$/i.test(filePath);
        const res = replaceTextByTier(content, candidates, newText, isHtml ? "html" : "code", tier);
        if (res.changed) {
          backups.push({ filePath, content });
          fs.writeFileSync(filePath, res.updated, "utf-8");
          updatedFiles.push(path.relative(project.rootPath, filePath) || path.basename(filePath));
          return true;
        }
      }
    }
    return false;
  };

  // 1. Patch source files if project has src/ or root index.html (multi-pass: exact string/JSX match across ALL files first!)
  if (project.hasSrc) {
    const srcFiles = collectFiles(path.join(project.rootPath, "src"), new Set([".tsx", ".ts", ".jsx", ".js", ".json"]));
    const rootHtml = path.join(project.rootPath, "index.html");
    if (fs.existsSync(rootHtml)) srcFiles.push(rootHtml);
    if (patchFirstAcrossFiles(srcFiles)) {
      updatedSrc = true;
    }
  }

  // 2. Patch serveDir (dist/ or static HTML) so preview updates immediately even without rebuilding
  const serveHtml = path.join(project.serveDir, project.entryHtml);
  const serveFiles = collectFiles(project.serveDir, new Set([".js", ".mjs", ".html", ".htm"]), 3);
  // Prioritize the exact JS bundle(s) referenced in dist/index.html so an orphaned old-hash JS file can NEVER shadow the active bundle!
  const activeJsPaths = new Set<string>();
  if (fs.existsSync(serveHtml)) {
    const htmlStr = fs.readFileSync(serveHtml, "utf-8");
    const scriptMatches = htmlStr.matchAll(/<script[^>]+src=["']([^"']+)["']/gi);
    for (const m of scriptMatches) {
      const rel = m[1].replace(/^\/+/, "").split(/[?#]/)[0];
      const full = path.resolve(project.serveDir, rel);
      if (fs.existsSync(full)) activeJsPaths.add(full);
    }
  }
  const activeJsFiles = serveFiles.filter((f) => activeJsPaths.has(path.resolve(f)));
  const otherJsFiles = serveFiles.filter((f) => /\.m?js$/i.test(f) && !activeJsPaths.has(path.resolve(f)));
  const orderedServeFiles = [
    ...activeJsFiles,
    ...otherJsFiles,
    ...(fs.existsSync(serveHtml) ? [serveHtml] : []),
    ...serveFiles.filter((f) => !/\.m?js$/i.test(f) && path.resolve(f) !== path.resolve(serveHtml)),
  ];
  if (patchFirstAcrossFiles(orderedServeFiles)) {
    updatedDist = true;
  }

  if (updatedFiles.length === 0) {
    throw new Error(`未在项目文件中精准找到「${rawText || renderedText}」（可能是动态拼接的文字）。`);
  }

  // Keep dist entryHtml mtime fresh when dist was already synced so distStale doesn't falsely trigger
  if (updatedDist && fs.existsSync(serveHtml)) {
    const now = new Date();
    try {
      fs.utimesSync(serveHtml, now, now);
    } catch {
      // ignore
    }
  }

  const hist = getHistoryTransactions(rootDir, id);
  hist.push({
    id: `tx-${Date.now().toString(36)}`,
    timestamp: new Date().toISOString(),
    oldText: rawText || renderedText,
    newText,
    backups,
  });
  saveHistoryTransactions(rootDir, id, hist);

  const reg = loadRegistry(rootDir);
  const item = reg.find((r) => r.id === id);
  if (item) {
    item.updatedAt = new Date().toISOString();
    saveRegistry(rootDir, reg);
  }

  return { updatedFiles, historyCount: hist.length, updatedDist, updatedSrc };
}

export function undoWebProjectText(
  rootDir: string,
  id: string
): { restoredFiles: string[]; historyCount: number; buildJob: WebBuildJob | null } {
  const project = getWebProject(rootDir, id);
  const hist = getHistoryTransactions(rootDir, id);
  if (hist.length === 0) {
    throw new Error("没有可撤销的修改记录");
  }
  const last = hist.pop()!;
  const restoredFiles: string[] = [];
  let restoredDist = false;
  let restoredSrc = false;
  let needsRebuildForOrphanDist = false;
  const serveRoot = project ? path.resolve(project.serveDir) : "";

  for (const b of last.backups) {
    const resolved = path.resolve(b.filePath);
    const isDistFile = Boolean(serveRoot && resolved.startsWith(serveRoot));
    // If a dist/assets/index-OLDHASH.js no longer exists because a later Vite build replaced it with a new hash,
    // do NOT write an orphaned file; rebuild dist from the restored src/ instead!
    if (isDistFile && !fs.existsSync(resolved)) {
      needsRebuildForOrphanDist = true;
      continue;
    }
    if (fs.existsSync(path.dirname(b.filePath))) {
      fs.writeFileSync(b.filePath, b.content, "utf-8");
      restoredFiles.push(path.basename(b.filePath));
      if (isDistFile) {
        restoredDist = true;
      } else {
        restoredSrc = true;
      }
    }
  }
  saveHistoryTransactions(rootDir, id, hist);

  let buildJob: WebBuildJob | null = null;
  if (project) {
    const canRebuild = project.hasSrc && fs.existsSync(path.join(project.rootPath, "package.json"));
    if (canRebuild && (needsRebuildForOrphanDist || (!restoredDist && restoredSrc))) {
      // Undid a Gemini/source-only edit OR a text edit whose dist bundle hash changed -> auto-rebuild dist so preview matches src!
      buildJob = startWebProjectRebuild(rootDir, id);
    } else if (restoredDist) {
      // Keep dist entryHtml mtime fresh so distStale doesn't falsely trigger
      const serveHtml = path.join(project.serveDir, project.entryHtml);
      if (fs.existsSync(serveHtml)) {
        const now = new Date();
        try {
          fs.utimesSync(serveHtml, now, now);
        } catch {
          // ignore
        }
      }
    }
  }

  return { restoredFiles, historyCount: hist.length, buildJob };
}

function hasLinuxOnlyNativeModules(projectDir: string): boolean {
  const nm = path.join(projectDir, "node_modules");
  if (!fs.existsSync(nm)) return true;
  const hostTag = process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "win32" : "linux";
  const checks = [
    path.join(nm, "@rolldown"),
    path.join(nm, "@tailwindcss"),
    path.join(nm, "@esbuild"),
    path.join(nm, "lightningcss"),
  ];
  for (const dir of checks) {
    if (!fs.existsSync(dir)) continue;
    try {
      const entries = fs.readdirSync(dir);
      const hasAnyPlatform = entries.some((e) => e.includes("linux") || e.includes("win32") || e.includes("darwin"));
      const hasHost = entries.some((e) => e.includes(hostTag));
      if (hasAnyPlatform && !hasHost) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

export function startWebProjectRebuild(rootDir: string, id: string): WebBuildJob {
  const project = getWebProject(rootDir, id);
  if (!project) throw new Error("网页项目不存在");
  if (!fs.existsSync(path.join(project.rootPath, "package.json"))) {
    throw new Error("该项目没有 package.json，无需构建。");
  }

  const jobId = `webbuild-${Date.now().toString(36)}`;
  const job: WebBuildJob = {
    jobId,
    projectId: id,
    status: "running",
    phase: "准备构建环境...",
    logs: [],
  };
  buildJobs.set(jobId, job);

  const runCmd = (cmd: string, args: string[], cwd: string): Promise<void> =>
    new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { cwd, shell: true, windowsHide: true });
      child.stdout.on("data", (d) => {
        const line = d.toString("utf-8").trim();
        if (line) job.logs.push(line.slice(0, 300));
      });
      child.stderr.on("data", (d) => {
        const line = d.toString("utf-8").trim();
        if (line) job.logs.push(line.slice(0, 300));
      });
      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`命令退出码 ${code}`));
      });
      child.on("error", reject);
    });

  (async () => {
    try {
      const needInstall = hasLinuxOnlyNativeModules(project.rootPath);
      if (needInstall) {
        job.phase = "检测到跨平台依赖，正在清理旧的 Linux node_modules...";
        const nm = path.join(project.rootPath, "node_modules");
        if (fs.existsSync(nm)) {
          try {
            fs.rmSync(nm, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 });
          } catch {
            // On Windows, AV or Explorer may briefly hold a handle -> rename aside so npm install can proceed cleanly
            const aside = path.join(project.rootPath, `.node_modules_old_${Date.now().toString(36)}`);
            fs.renameSync(nm, aside);
            setTimeout(() => {
              try {
                fs.rmSync(aside, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 });
              } catch {
                // ignore
              }
            }, 2000);
          }
        }
        job.phase = "正在为当前系统安装 node_modules（首次约需 20~60 秒）...";
        await runCmd("npm", ["install", "--no-audit", "--no-fund", "--include=optional"], project.rootPath);
      }
      job.phase = "正在执行 npm run build...";
      await runCmd("npm", ["run", "build"], project.rootPath);
      stopWebPreviewServer(id);
      job.phase = "构建完成";
      job.status = "done";
    } catch (err: any) {
      job.status = "error";
      const tail = job.logs.slice(-3).join(" | ");
      job.error = `${err?.message || String(err)}${tail ? ` (${tail})` : ""}`;
      job.phase = "构建失败";
    }
  })();

  return job;
}

export function getWebBuildJob(jobId: string): WebBuildJob | null {
  return buildJobs.get(jobId) || null;
}

export function pushWebEditTransaction(
  rootDir: string,
  id: string,
  tx: { oldText: string; newText: string; backups: Array<{ filePath: string; content: string }> }
): number {
  const hist = getHistoryTransactions(rootDir, id);
  hist.push({
    id: `tx-${Date.now().toString(36)}`,
    timestamp: new Date().toISOString(),
    oldText: tx.oldText,
    newText: tx.newText,
    backups: tx.backups,
  });
  saveHistoryTransactions(rootDir, id, hist);

  const reg = loadRegistry(rootDir);
  const item = reg.find((r) => r.id === id);
  if (item) {
    item.updatedAt = new Date().toISOString();
    saveRegistry(rootDir, reg);
  }
  return hist.length;
}

function extractImageTokens(url: string): string[] {
  const tokens: string[] = [];
  if (!url) return tokens;
  const cleaned = url.trim();
  // Strip local preview origin if present (e.g. http://127.0.0.1:4120/images/bg1.webp -> /images/bg1.webp)
  const localPathMatch = cleaned.match(/^https?:\/\/(?:127\.0\.0\.1|localhost):\d+(\/.*)$/i);
  if (localPathMatch) {
    tokens.push(localPathMatch[1]);
  }
  tokens.push(cleaned);

  // Extract Higgs/Cloudfront hf_<id>.png pattern
  const hfMatch = decodeURIComponent(cleaned).match(/hf_([a-zA-Z0-9_-]{12,})\.(?:png|jpg|jpeg|webp)/i);
  if (hfMatch) tokens.push(hfMatch[1]);

  // Extract last path segment filename (e.g. moon_icon.11395d36.png)
  try {
    const u = new URL(cleaned, "http://127.0.0.1");
    const seg = path.basename(u.pathname);
    if (seg && seg.includes(".") && seg.length >= 4) {
      tokens.push(seg);
    }
  } catch {
    const seg = path.basename(cleaned.split("?")[0]);
    if (seg && seg.includes(".") && seg.length >= 4) tokens.push(seg);
  }

  return Array.from(new Set(tokens));
}

export function replaceWebProjectImage(
  rootDir: string,
  id: string,
  params: { imageSrc: string; resolvedSrc?: string; filename: string; contentBase64: string }
): { newUrl: string; updatedFiles: string[]; historyCount: number } {
  const project = getWebProject(rootDir, id);
  if (!project) throw new Error("网页项目不存在");

  const ext = path.extname(params.filename || ".png").toLowerCase() || ".png";
  const baseSlug = path
    .basename(params.filename || "image", ext)
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .slice(0, 28) || "img";
  const savedName = `${baseSlug}-${Date.now().toString(36)}${ext}`;
  const newUrl = `/ws-replaced/${savedName}`;
  const imgBuf = Buffer.from(params.contentBase64, "base64");

  // 1. Write image into serveDir/ws-replaced/ and public/ws-replaced/ (if hasSrc)
  const serveAssetsDir = path.join(project.serveDir, "ws-replaced");
  fs.mkdirSync(serveAssetsDir, { recursive: true });
  fs.writeFileSync(path.join(serveAssetsDir, savedName), imgBuf);

  if (project.hasSrc) {
    const publicAssetsDir = path.join(project.rootPath, "public", "ws-replaced");
    fs.mkdirSync(publicAssetsDir, { recursive: true });
    fs.writeFileSync(path.join(publicAssetsDir, savedName), imgBuf);
  }

  const backups: Array<{ filePath: string; content: string }> = [];
  const updatedFiles: string[] = [];

  const tokens = Array.from(
    new Set([...extractImageTokens(params.imageSrc), ...extractImageTokens(params.resolvedSrc || "")])
  );

  // 2. Patch source files if project has src/ or static HTML
  const candidateFiles: string[] = [];
  if (project.hasSrc) {
    candidateFiles.push(
      ...collectFiles(path.join(project.rootPath, "src"), new Set([".tsx", ".ts", ".jsx", ".js", ".css", ".json"]))
    );
    const rootHtml = path.join(project.rootPath, "index.html");
    if (fs.existsSync(rootHtml)) candidateFiles.push(rootHtml);
  } else {
    candidateFiles.push(...collectFiles(project.serveDir, new Set([".html", ".htm", ".css", ".js"]), 3));
  }

  for (const filePath of candidateFiles) {
    if (!fs.existsSync(filePath)) continue;
    const orig = fs.readFileSync(filePath, "utf-8");
    let next = orig;
    let changed = false;

    for (const tok of tokens) {
      if (!tok || tok.length < 4) continue;
      // Pattern A: expression concatenation like F + 'moon_icon.11395d36.png'
      const concatRe = new RegExp(`[A-Za-z_$][\\w$.]*\\s*\\+\\s*(['"])${escapeRegExp(tok)}\\1`, "g");
      if (concatRe.test(next)) {
        next = next.replace(concatRe, `'${newUrl}'`);
        changed = true;
        break;
      }
      // Pattern B: helper function call like img('20260412_055344_...')
      const callRe = new RegExp(`\\b[A-Za-z_$][\\w$]*\\(\\s*(['"])${escapeRegExp(tok)}\\1\\s*\\)`, "g");
      if (callRe.test(next)) {
        next = next.replace(callRe, `'${newUrl}'`);
        changed = true;
        break;
      }
      // Pattern C: direct quoted URL or /images/bg1.webp
      if (next.includes(tok) && (tok.startsWith("/") || tok.startsWith("http") || tok.includes("/"))) {
        next = next.split(tok).join(newUrl);
        changed = true;
        break;
      }
    }

    if (changed && next !== orig) {
      backups.push({ filePath, content: orig });
      fs.writeFileSync(filePath, next, "utf-8");
      updatedFiles.push(path.relative(project.rootPath, filePath) || path.basename(filePath));
    }
  }

  // 3. Always update ws-overrides.json in serveDir AND public/ so preview reflects immediately AND survives npm run build!
  const overridePath = path.join(project.serveDir, "ws-overrides.json");
  const publicOverridePath = project.hasSrc ? path.join(project.rootPath, "public", "ws-overrides.json") : null;
  const seedContent = fs.existsSync(overridePath)
    ? fs.readFileSync(overridePath, "utf-8")
    : publicOverridePath && fs.existsSync(publicOverridePath)
      ? fs.readFileSync(publicOverridePath, "utf-8")
      : '{"images":{}}';
  const prevOverrideContent = fs.existsSync(overridePath) ? fs.readFileSync(overridePath, "utf-8") : '{"images":{}}';
  let overrideData: { images: Record<string, string> } = { images: {} };
  try {
    const parsed = JSON.parse(seedContent);
    if (parsed && typeof parsed.images === "object") overrideData = parsed;
  } catch {
    overrideData = { images: {} };
  }

  if (params.imageSrc) overrideData.images[params.imageSrc] = newUrl;
  if (params.resolvedSrc) overrideData.images[params.resolvedSrc] = newUrl;
  for (const tok of tokens) {
    if (tok.startsWith("/") || tok.startsWith("http") || tok.length >= 16) {
      overrideData.images[tok] = newUrl;
    }
  }

  const nextOverrideJson = JSON.stringify(overrideData, null, 2);
  backups.push({ filePath: overridePath, content: prevOverrideContent });
  fs.writeFileSync(overridePath, nextOverrideJson, "utf-8");
  updatedFiles.push("ws-overrides.json");

  if (publicOverridePath) {
    fs.mkdirSync(path.dirname(publicOverridePath), { recursive: true });
    const prevPubContent = fs.existsSync(publicOverridePath) ? fs.readFileSync(publicOverridePath, "utf-8") : '{"images":{}}';
    backups.push({ filePath: publicOverridePath, content: prevPubContent });
    fs.writeFileSync(publicOverridePath, nextOverrideJson, "utf-8");
    updatedFiles.push("public/ws-overrides.json");
  }

  // Keep dist entryHtml mtime fresh so replacing an image does NOT falsely trigger the "stale dist / rebuild" banner
  const serveHtmlPath = path.join(project.serveDir, project.entryHtml);
  if (fs.existsSync(serveHtmlPath)) {
    const now = new Date();
    try {
      fs.utimesSync(serveHtmlPath, now, now);
    } catch {
      // ignore
    }
  }

  const historyCount = pushWebEditTransaction(rootDir, id, {
    oldText: `[图片] ${path.basename(params.imageSrc || "image")}`,
    newText: `[图片] ${savedName}`,
    backups,
  });

  return { newUrl, updatedFiles, historyCount };
}

export function listWebProjectSourceFiles(rootDir: string, id: string): string[] {
  const project = getWebProject(rootDir, id);
  if (!project) throw new Error("网页项目不存在");

  const exts = new Set([".tsx", ".ts", ".jsx", ".js", ".html", ".htm", ".css"]);
  const files: string[] = [];
  if (project.hasSrc) {
    files.push(...collectFiles(path.join(project.rootPath, "src"), exts, 6));
    const rootHtml = path.join(project.rootPath, "index.html");
    if (fs.existsSync(rootHtml)) files.push(rootHtml);
  } else {
    files.push(...collectFiles(project.serveDir, exts, 3));
  }

  return files
    .map((f) => path.relative(project.rootPath, f).replace(/\\/g, "/"))
    .filter((rel) => !rel.startsWith("dist/assets/") && !rel.endsWith(".d.ts"))
    .sort();
}

export function locateWebElementFile(
  rootDir: string,
  id: string,
  element: { rawText?: string; renderedText?: string; imageSrc?: string; resolvedSrc?: string; className?: string; id?: string; tagName?: string }
): { relPath: string | null; candidates: string[] } {
  const project = getWebProject(rootDir, id);
  if (!project) throw new Error("网页项目不存在");

  const relFiles = listWebProjectSourceFiles(rootDir, id);
  if (relFiles.length === 0) return { relPath: null, candidates: [] };

  const imgTokens = Array.from(
    new Set([...extractImageTokens(element.imageSrc || ""), ...extractImageTokens(element.resolvedSrc || "")])
  ).filter((t) => t.length >= 4);

  const textTokens = Array.from(
    new Set([(element.rawText || "").trim(), (element.renderedText || "").trim()].filter((t) => t.length >= 2))
  );

  const classTokens = (element.className || "")
    .split(/\s+/)
    .map((c) => c.trim())
    .filter((c) => c.length >= 3 && !c.startsWith("text-") && !c.startsWith("flex"));

  const isPureDataFile = (rel: string, content: string): boolean => {
    if (/\.(tsx|jsx|css|scss|html|htm)$/i.test(rel)) return false;
    // Plain .ts/.js/.json copy/data files (content.ts, data.ts, copy.ts, i18n.ts, etc.) hold text, not UI/styles
    if (/(?:^|\/)(?:content|copy|data|texts?|strings?|i18n|locale|constants?|config)\.(?:ts|js|json)$/i.test(rel)) {
      return true;
    }
    return !/<[a-zA-Z]/.test(content);
  };

  let bestRel: string | null = null;
  let bestScore = -1;

  for (const rel of relFiles) {
    const full = path.join(project.rootPath, rel);
    let content = "";
    try {
      content = fs.readFileSync(full, "utf-8");
    } catch {
      continue;
    }

    const isUiFile = /\.(tsx|jsx|html|htm)$/i.test(rel);
    const isStyleFile = /\.(css|scss)$/i.test(rel);
    const dataOnly = isPureDataFile(rel, content);

    let score = 0;
    for (const tok of imgTokens) {
      if (content.includes(tok)) score += isUiFile ? 35 : 15;
    }
    if (element.id && (content.includes(`id="${element.id}"`) || content.includes(`#${element.id}`))) {
      score += 25;
    }
    for (const cls of classTokens.slice(0, 8)) {
      if (content.includes(cls)) {
        score += isUiFile || isStyleFile ? 14 : 2;
      }
    }
    for (const txt of textTokens) {
      if (content.includes(txt)) {
        // Text in a UI component is a strong signal; text in a pure copy/data file is NOT where Gemini should edit styles!
        score += isUiFile ? 22 : dataOnly ? 3 : 8;
      } else if (content.toLowerCase().includes(txt.toLowerCase())) {
        score += isUiFile ? 12 : dataOnly ? 1 : 4;
      }
    }

    // Strongly prefer UI components (App.tsx / sections / components) over plain .ts data files or root index.html
    if (isUiFile && /\.(tsx|jsx)$/i.test(rel)) {
      score += 10;
      if (/(?:^|\/)App\.(?:tsx|jsx)$/i.test(rel)) score += 4;
    } else if (isStyleFile) {
      score += 5;
    } else if (dataOnly) {
      score = Math.floor(score * 0.25);
    }

    if (score > bestScore) {
      bestScore = score;
      bestRel = rel;
    }
  }

  return { relPath: bestRel || relFiles.find((r) => /\.(tsx|jsx)$/i.test(r)) || relFiles[0] || null, candidates: relFiles };
}

export function exportWebProjectZip(rootDir: string, id: string): { filename: string; buffer: Buffer } {
  const project = getWebProject(rootDir, id);
  if (!project) throw new Error("网页项目不存在");

  const zip = new AdmZip();
  const serveDir = project.serveDir;
  const hasOverrides = fs.existsSync(path.join(serveDir, "ws-overrides.json"));

  const standaloneOverrideScript = `<script>(function(){fetch("/ws-overrides.json").then(function(r){return r.ok?r.json():null}).then(function(d){if(!d||!d.images)return;var map=d.images,keys=Object.keys(map);function apply(){document.querySelectorAll("img").forEach(function(img){var s=img.getAttribute("src")||"",c=img.currentSrc||img.src||"";if(map[s])img.src=map[s];else if(map[c])img.src=map[c];else{for(var i=0;i<keys.length;i++){if(keys[i].length>10&&(s.indexOf(keys[i])>=0||c.indexOf(keys[i])>=0)){img.src=map[keys[i]];break}}}});}apply();if(document.body)new MutationObserver(apply).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["src"]});}).catch(function(){});})();</script>`;

  const addDir = (curDir: string, zipPrefix: string) => {
    const entries = fs.readdirSync(curDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name === ".git" || ent.name === "node_modules" || ent.name === ".history") continue;
      const full = path.join(curDir, ent.name);
      const relZip = zipPrefix ? `${zipPrefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        addDir(full, relZip);
      } else if (ent.isFile()) {
        if (hasOverrides && relZip === project.entryHtml) {
          let html = fs.readFileSync(full, "utf-8");
          if (html.includes("</body>")) {
            html = html.replace("</body>", `${standaloneOverrideScript}\n</body>`);
          } else {
            html += standaloneOverrideScript;
          }
          zip.addFile(relZip, Buffer.from(html, "utf-8"));
        } else {
          zip.addFile(relZip, fs.readFileSync(full));
        }
      }
    }
  };

  addDir(serveDir, "");
  const safeName = project.title.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "-") || "web-export";
  return { filename: `${safeName}-deploy.zip`, buffer: zip.toBuffer() };
}

function findFfmpegBinary(rootDir: string): string {
  const candidateRoots = [
    rootDir,
    process.cwd(),
    (process as any).resourcesPath ? path.join((process as any).resourcesPath, "app.asar.unpacked") : "",
  ].filter(Boolean);

  for (const base of candidateRoots) {
    const remotionDir = path.join(base, "node_modules", "@remotion");
    if (!fs.existsSync(remotionDir)) continue;
    try {
      for (const entry of fs.readdirSync(remotionDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith("compositor-")) continue;
        for (const binName of ["ffmpeg.exe", "ffmpeg"]) {
          const candidate = path.join(remotionDir, entry.name, binName);
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    } catch {
      // ignore
    }
  }
  return "ffmpeg";
}

export async function exportWebRecordingMp4(
  rootDir: string,
  id: string,
  webmBuffer: Buffer,
  crop: { rx?: number; ry?: number; rw?: number; rh?: number; x?: number; y?: number; w?: number; h?: number }
): Promise<{ filePath: string; dirPath: string; filename: string; sizeBytes: number }> {
  const project = getWebProject(rootDir, id);
  if (!project) throw new Error("网页项目不存在");
  if (!webmBuffer || webmBuffer.length === 0) throw new Error("未收到录屏数据");

  const settings = loadSettings(rootDir);
  const defaultRecDir = path.join(
    os.homedir(),
    process.platform === "darwin" ? "Movies" : "Videos",
    "Token Saver"
  );
  const outDir = settings.recordingOutputDir?.trim()
    ? path.resolve(settings.recordingOutputDir.trim())
    : defaultRecDir;
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const safeTitle = project.title.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "-") || "web";
  const filename = `${safeTitle}-${ts}.mp4`;
  const tmpWebm = path.join(outDir, `.tmp-${Date.now().toString(36)}.webm`);
  const outMp4 = path.join(outDir, filename);

  fs.writeFileSync(tmpWebm, webmBuffer);

  let vf = "scale=trunc(iw/2)*2:trunc(ih/2)*2";
  if (
    typeof crop.rw === "number" &&
    typeof crop.rh === "number" &&
    crop.rw > 0.05 &&
    crop.rh > 0.05 &&
    crop.rw <= 1.01 &&
    crop.rh <= 1.01
  ) {
    const rx = Math.max(0, Math.min(0.95, crop.rx || 0));
    const ry = Math.max(0, Math.min(0.95, crop.ry || 0));
    const rw = Math.max(0.05, Math.min(1 - rx, crop.rw));
    const rh = Math.max(0.05, Math.min(1 - ry, crop.rh));
    vf = `crop=trunc(iw*${rw.toFixed(6)}/2)*2:trunc(ih*${rh.toFixed(6)}/2)*2:trunc(iw*${rx.toFixed(6)}):trunc(ih*${ry.toFixed(6)})`;
  } else if (crop.w && crop.h && crop.w >= 64 && crop.h >= 64) {
    const cw = Math.max(2, Math.floor(Math.round(crop.w) / 2) * 2);
    const ch = Math.max(2, Math.floor(Math.round(crop.h) / 2) * 2);
    const cx = Math.max(0, Math.round(crop.x || 0));
    const cy = Math.max(0, Math.round(crop.y || 0));
    vf = `crop=min(${cw}\\,iw-${cx}):min(${ch}\\,ih-${cy}):${cx}:${cy},scale=trunc(iw/2)*2:trunc(ih/2)*2`;
  }

  const ffmpegBin = findFfmpegBinary(rootDir);
  const args = [
    "-y",
    "-i",
    tmpWebm,
    "-vf",
    vf,
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-an",
    outMp4,
  ];

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegBin, args, { windowsHide: true });
      let errLog = "";
      child.stderr.on("data", (d) => (errLog += d.toString("utf-8")));
      child.on("error", (err) => reject(new Error(`启动 FFmpeg 失败 (${ffmpegBin})：${err.message}`)));
      child.on("close", (code) => {
        if (code === 0 && fs.existsSync(outMp4)) resolve();
        else reject(new Error(`FFmpeg 转码 MP4 失败 (code ${code})：${errLog.slice(-300)}`));
      });
    });
  } finally {
    try {
      if (fs.existsSync(tmpWebm)) fs.rmSync(tmpWebm, { force: true });
    } catch {
      // ignore
    }
  }

  const stat = fs.statSync(outMp4);
  return { filePath: outMp4, dirPath: outDir, filename, sizeBytes: stat.size };
}

export function pickLocalFolderDialog(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    if (process.platform === "win32") {
      const psScript = [
        "Add-Type -AssemblyName System.Windows.Forms;",
        "$f = New-Object System.Windows.Forms.FolderBrowserDialog;",
        "$f.Description = '选择 AI 生成的网页项目文件夹（如 D:\\Claude\\mina）';",
        "$f.UseDescriptionForTitle = $true;",
        "$f.ShowNewFolderButton = $false;",
        "if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath }",
      ].join(" ");
      const child = spawn("powershell.exe", ["-NoProfile", "-STA", "-Command", psScript], {
        windowsHide: false,
      });
      let out = "";
      child.stdout.on("data", (d) => (out += d.toString("utf-8")));
      child.on("close", () => {
        const picked = out.trim();
        resolve(picked || null);
      });
      child.on("error", reject);
      return;
    }

    if (process.platform === "darwin") {
      const child = spawn("osascript", ["-e", 'POSIX path of (choose folder with prompt "选择网页项目文件夹")']);
      let out = "";
      child.stdout.on("data", (d) => (out += d.toString("utf-8")));
      child.on("close", () => resolve(out.trim() || null));
      child.on("error", reject);
      return;
    }

    resolve(null);
  });
}
