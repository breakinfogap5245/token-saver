<div align="center">
  <img src="build/icon.png" alt="Token Saver" width="128" height="128" />
  <h1>Token Saver</h1>
  <p>
    <strong>零 Token 本地预览、点选改字换图、16:9 纯画布录屏的 AI 网页 & 视频桌面工作台</strong><br/>
    <strong>Zero-Token Local Preview, Visual Editing & 16:9 Canvas Recording Workbench for AI-Generated Web Pages & Remotion Videos</strong>
  </p>

  <p>
    <a href="https://www.breakinfogap.com" target="_blank">
      <img src="https://img.shields.io/badge/Website-www.breakinfogap.com-E86A4A?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Website" />
    </a>
    <a href="https://breakinfogap.com/toolbox/ai-web" target="_blank">
      <img src="https://img.shields.io/badge/12%20Web%20Templates-%E6%9F%A5%E7%9C%8B%E6%A8%A1%E6%9D%BF%E6%A0%B7%E5%BC%8F-7C3AED?style=for-the-badge&logo=sparkles&logoColor=white" alt="12 Web Templates" />
    </a>
    <a href="https://github.com/breakinfogap5245/token-saver/releases/latest">
      <img src="https://img.shields.io/github/v/release/breakinfogap5245/token-saver?style=for-the-badge&color=F5A623&label=Download" alt="Download Latest Release" />
    </a>
    <a href="https://paypal.me/YaningZhu5245" target="_blank">
      <img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-PayPal-0070BA?style=for-the-badge&logo=paypal&logoColor=white" alt="Buy Me a Coffee via PayPal" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-2ea44f?style=for-the-badge" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="#-中文说明">中文说明</a> ·
    <a href="#-english">English</a> ·
    <a href="https://breakinfogap.com/toolbox/ai-web" target="_blank">🎨 查看 12 套模板样式 / Live Templates</a> ·
    <a href="https://github.com/breakinfogap5245/token-saver/releases/latest">下载安装包 / Download</a> ·
    <a href="https://www.modelscope.cn/datasets/BIG5245/token-saver" target="_blank">国内高速下载（魔搭）</a> ·
    <a href="https://www.breakinfogap.com">作者网站 / Author Website</a>
  </p>
</div>

---

## 🇨🇳 中文说明

### 为什么做 Token Saver？

当你用 **Claude Code / ChatGPT / Cursor / Codex** 生成交互网页或 Remotion 代码视频时，AI 自己反复启动浏览器检查、为了改一个标题或换一张图又重新对话，会白白烧掉大量 Token。

**Token Saver** 的思路很简单：
> **让 AI 只负责写代码与生图，把预览、改字、换图、局部重做、自动滚屏录屏与打包交付全部放到本地零 Token 完成。**

### 核心功能

#### 🌐 AI 网页工作台（Web Studio）
- **拖入即预览（0 Token）**：直接拖入或选择本地网页文件夹 / `.zip` / `.html`，自动识别 `dist/`、Vite/React 源码或静态站点并启动独立本地预览服务；支持挂载模式，修改直接写回原目录。
- **点选改字 & 换图（0 Token + 自动备份撤销）**：像编辑 PPT 一样点击页面任意文字直接修改，实时同步源码与预览；支持本地换图（重构不丢失）和常驻一键「撤销」。
- **16:9 纯画布 MP4 录屏 & 自动滚屏**：内置 `16:9` 录屏视口、隐藏滚动条、循环演示模式（`?rec=1`）、60fps 平滑自动滚屏与 **「一键录全页 MP4」**，自动裁剪掉软件 UI，只录干净网页画面。
- **Gemini 多模态改元素 + CLI / MCP 扩展**：选中页面元素可附带最多 4 张参考图调用 Gemini 局部重做；内置 **Higgsfield / 即梦 CLI** 一键安装与授权检测，并支持粘贴标准 **MCP JSON** 接入任意外部生图工具。
- **AI 网页规范提示词 & 一键导出 ZIP**：内置给 Claude Code / ChatGPT 用的省 Token 提示词模板；精修完成后一键导出可直接部署的静态 `.zip`。

> 🎨 **在线查看 12 套 AI 网页模板样式（开箱即用）**  
> 想先看看用 AI + Token Saver 能做出什么效果？点击在线预览 12 套精选交互网页样式：  
> 👉 [点击查看 12 套网页模板样式 · breakinfogap.com/toolbox/ai-web](https://breakinfogap.com/toolbox/ai-web)

#### 🎬 AI 视频工作台（Remotion Video Studio）
让 AI（Claude Code / ChatGPT / Gemini）帮你写好 Remotion 代码视频，拖进 **Token Saver** 就能像用剪映一样做可视化精修与成片导出，**不再为改一句台词、挪一个元素或调一下配音反复消耗 Token**：
- **拖入即剪（支持文件夹 / `.zip`）**：直接选择本地 Remotion 项目文件夹或拖入压缩包，自动复制安全副本到工作台作品库，不破坏原始目录；支持内置 **AI 代码视频格式规范提示词**，一键发给 AI 生成即拖即用的标准项目。
- **台词编辑 + 多语言配音（Edge TTS / 自定义 TTS）**：支持中/英多语言台词管理与时间轴分镜预览，内置免费微软 **Edge TTS** 一键合成配音与字幕精准对齐，也支持接入任意自定义 HTTP TTS 接口。
- **0 Token 可视化画布精修**：在视频画布上直接点选、多选、精细选择任意元素，支持 **0 Token 拖拽位移、缩放、隐藏**，实时生效并支持撤销。
- **Gemini 局部改分镜代码**：选中某个画面元素或分镜，直接用自然语言让 Gemini 精准修改对应场景的 React/SVG 代码，自动备份并支持一键撤销。
- **音效（SFX）+ BGM + 语速调节 + 一键渲染 MP4**：内置多种程序化转场/强调音效预设，支持按分镜自动配音效、上传自定义音频/BGM、全局倍速调节，精修完成后一键本地渲染导出 1080p MP4 成片。

#### 🎨 暖色浅色 / 深色双主题 & 软件内自动更新
- 内置与小猪存钱罐图标呼应的 **暖奶油浅色主题** 与 **暖炭黑深色主题**，支持中/英双语界面。
- 内置 **GitHub Releases 自动更新**：打开软件自动检测新版本，Windows 支持软件内一键下载并拉起覆盖安装，macOS 支持一键下载最新 `.dmg`。

### 快速下载安装（推荐）

前往 [GitHub Releases 页面](https://github.com/breakinfogap5245/token-saver/releases/latest) 或 [魔搭国内高速镜像（免翻墙）](https://www.modelscope.cn/datasets/BIG5245/token-saver/files) 直接下载对应系统的安装包：
- **Windows**：`Token Saver Setup x.x.x.exe`
- **macOS**：`Token Saver-x.x.x-arm64.dmg`

> **💡 首次安装安全提示（重要）**  
> 本项目为个人免费开源软件，暂未购买昂贵的商业代码签名证书（OV/Apple Developer 证书），所有源码完全公开透明。首次安装时系统可能会弹出常规拦截提示，按以下步骤放行即可：
> - **Windows**：若弹出「Windows 已保护你的电脑（SmartScreen）」，点击左侧 **「更多信息」** → 点击 **「仍要运行」** 即可正常安装。
> - **macOS**：若提示「无法验证开发者」或「已损坏」，请前往 **系统设置 → 隐私与安全性** 点击 **「仍要打开」**，或在终端执行：
>   ```bash
>   xattr -cr "/Applications/Token Saver.app"
>   ```

### 开发者本地运行

```bash
git clone https://github.com/breakinfogap5245/token-saver.git
cd token-saver
npm install

# 浏览器开发模式
npm run dev

# Electron 桌面端开发模式
npm run electron:dev

# 打包安装包
npm run electron:build:win   # Windows .exe
npm run electron:build:mac   # macOS .dmg
```

---

## 🇺🇸 English

### Why Token Saver?

When generating interactive websites or Remotion code-driven videos with **Claude Code, ChatGPT, Cursor, or Codex**, letting the AI spin up browsers to self-check or burning extra turns just to tweak a headline or swap an image wastes huge amounts of tokens.

**Token Saver** solves this with a simple workflow:
> **Let AI focus strictly on writing code and generating assets — handle previewing, text editing, image swapping, targeted element restyling, smooth auto-scroll recording, and deployment packaging locally for 0 tokens.**

### Key Features

#### 🌐 AI Web Studio
- **Drag-and-Drop Instant Preview (0 Tokens)**: Drop or pick any local project folder (React/Vite/HTML/ZIP). Auto-detects `dist/` or source files and spins up an isolated local preview server with direct write-back.
- **Click-to-Edit Text & Swap Images (0 Tokens + Auto-Backup Undo)**: Click any text or image on the live page to edit or replace it locally without touching your AI token budget. Overrides survive rebuilds, with one-click Undo.
- **16:9 Canvas-Only MP4 Recording & Smooth Auto-Scroll**: Dedicated `16:9` viewport, hidden scrollbar, loop mode (`?rec=1`), 60fps smooth auto-scroll, and one-click **Record Full Page to MP4** — crops out all app chrome automatically.
- **Gemini Multimodal Element Editor + CLI & MCP Connectors**: Select any element and attach up to 4 reference images for targeted Gemini edits; built-in CLI connector setup (Higgsfield / Jimeng) and standard **MCP JSON** import.
- **Built-in AI Prompt Specs & 1-Click ZIP Export**: Copy-ready prompt templates that instruct AI agents to skip browser self-checks and save tokens; export a clean, deployable `.zip` in one click.

> 🎨 **Browse 12 Live AI Web Templates & Styles**  
> Curious what you can build with AI + Token Saver? Preview 12 ready-to-use interactive web templates online:  
> 👉 [View 12 Web Templates · breakinfogap.com/toolbox/ai-web](https://breakinfogap.com/toolbox/ai-web)

#### 🎬 AI Video Studio (Remotion)
Let AI (Claude Code / ChatGPT / Gemini) generate Remotion code-driven videos, then drop them into **Token Saver** for visual fine-tuning and MP4 rendering — **zero wasted tokens for tweaking a subtitle, moving an element, or regenerating voiceovers**:
- **Drop-and-Edit Workflow (Folder / `.zip`)**: Pick a local Remotion folder or drop a `.zip` to import safely into your library without touching source files. Includes a built-in **AI Video Project Spec Prompt** so AI outputs ready-to-import projects every time.
- **Script Editing & Bilingual Voiceovers (Edge TTS / Custom TTS)**: Edit multilingual (`zh` / `en`) scripts on a visual timeline, synthesize voiceovers with built-in free **Edge TTS** (with automatic subtitle cue alignment), or connect any custom HTTP TTS API.
- **0-Token Visual Canvas Overrides**: Click, multi-select, or fine-select elements directly on the video stage to **move, scale, or hide** them with 0 tokens — instant preview and non-destructive overrides.
- **Targeted Gemini Scene Code Editing**: Select a scene or element and ask Gemini to restyle or refactor just that React/SVG scene component, with automatic backups and one-click undo.
- **SFX Presets, BGM Layering, Speed Control & 1-Click MP4 Render**: Includes procedural transition SFX presets (with auto-SFX placement per scene), custom audio/BGM uploads, playback speed control, and one-click local 1080p MP4 export.

#### 🎨 Warm Light / Dark Themes & In-App GitHub Auto-Update
- Switch freely between the warm cream **Light Theme** and warm charcoal **Dark Theme**, plus Chinese / English UI.
- Built-in **GitHub Releases Auto-Updater**: checks for new releases automatically, with one-click download & install on Windows and `.dmg` download on macOS.

### Download

Grab the latest pre-built installer from [GitHub Releases](https://github.com/breakinfogap5245/token-saver/releases/latest):
- **Windows**: `Token Saver Setup x.x.x.exe`
- **macOS**: `Token Saver-x.x.x.dmg`

> **💡 First-Time Install Notice**  
> Token Saver is a free, open-source project without a paid commercial code-signing certificate (all source code is publicly auditable in this repo). Your OS may show an unsigned-app warning on first launch:
> - **Windows (SmartScreen)**: Click **"More info"** → **"Run anyway"**.
> - **macOS (Gatekeeper)**: Go to **System Settings → Privacy & Security → Open Anyway**, or run:
>   ```bash
>   xattr -cr "/Applications/Token Saver.app"
>   ```

### Development

```bash
git clone https://github.com/breakinfogap5245/token-saver.git
cd token-saver
npm install
npm run electron:dev
```

---

## ☕ 支持作者 / Buy Me a Coffee

如果 **Token Saver** 帮你省下了不少 Token 和时间，欢迎请作者喝杯咖啡，支持项目持续迭代！  
If **Token Saver** saves you tokens and time, consider buying me a coffee to support ongoing development!

<p align="left">
  <a href="https://paypal.me/YaningZhu5245" target="_blank">
    <img src="https://img.shields.io/badge/PayPal-Buy%20Me%20a%20Coffee-0070BA?style=for-the-badge&logo=paypal&logoColor=white" alt="Donate with PayPal" />
  </a>
  <a href="https://www.breakinfogap.com" target="_blank">
    <img src="https://img.shields.io/badge/More%20Works-breakinfogap.com-E86A4A?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Visit breakinfogap.com" />
  </a>
</p>

---

<div align="center">
  Made with ❤️ by <a href="https://www.breakinfogap.com"><strong>breakinfogap.com</strong></a> · MIT License
</div>
