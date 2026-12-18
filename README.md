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
    <a href="https://github.com/breakinfogap5245/token-saver/releases/latest">
      <img src="https://img.shields.io/github/v/release/breakinfogap5245/token-saver?style=for-the-badge&color=F5A623&label=Download" alt="Download Latest Release" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-2ea44f?style=for-the-badge" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="#-中文说明">中文说明</a> ·
    <a href="#-english">English</a> ·
    <a href="https://github.com/breakinfogap5245/token-saver/releases/latest">下载安装包 / Download</a> ·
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

#### 🎬 AI 视频工作台（Remotion Video Studio）
- 导入 AI 生成的 Remotion 代码视频项目，可视化预览、编辑台词与配音（Edge TTS / 自定义 TTS）、调整画布元素位置/显隐、添加音效与 BGM，并一键渲染导出 MP4。

#### 🎨 暖色浅色 / 深色双主题 & 软件内自动更新
- 内置与小猪存钱罐图标呼应的 **暖奶油浅色主题** 与 **暖炭黑深色主题**，支持中/英双语界面。
- 内置 **GitHub Releases 自动更新**：打开软件自动检测新版本，Windows 支持软件内一键下载并拉起覆盖安装，macOS 支持一键下载最新 `.dmg`。

### 快速下载安装（推荐）

前往 [Releases 页面](https://github.com/breakinfogap5245/token-saver/releases/latest) 直接下载对应系统的安装包：
- **Windows**：`Token Saver Setup x.x.x.exe`
- **macOS**：`Token Saver-x.x.x.dmg`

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

#### 🎬 AI Video Studio (Remotion)
- Import AI-generated Remotion projects to visually preview, edit scripts & voiceovers (Edge TTS / custom TTS), tweak element placement, layer SFX/BGM, and render MP4s locally.

#### 🎨 Warm Light / Dark Themes & In-App GitHub Auto-Update
- Switch freely between the warm cream **Light Theme** and warm charcoal **Dark Theme**, plus Chinese / English UI.
- Built-in **GitHub Releases Auto-Updater**: checks for new releases automatically, with one-click download & install on Windows and `.dmg` download on macOS.

### Download

Grab the latest pre-built installer from [GitHub Releases](https://github.com/breakinfogap5245/token-saver/releases/latest):
- **Windows**: `Token Saver Setup x.x.x.exe`
- **macOS**: `Token Saver-x.x.x.dmg`

### Development

```bash
git clone https://github.com/breakinfogap5245/token-saver.git
cd token-saver
npm install
npm run electron:dev
```

---

<div align="center">
  Made with ❤️ by <a href="https://www.breakinfogap.com"><strong>breakinfogap.com</strong></a> · MIT License
</div>
