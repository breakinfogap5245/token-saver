import React, { useEffect, useState } from "react";
import { X, Copy, Check, Globe, Film } from "lucide-react";

const WEB_FORMAT_PROMPT = `请帮我做一个可直接导入「Token Saver」本地预览与 0-Token 微调的网页项目：

【网页需求】
1. 主题/风格：（例如：极简产品展示页 / 个人作品集 / 3D 滚动叙事页）
2. 页面结构：（例如：顶栏导航 + 全屏主视觉 + 交互展示 + 底部联系）
3. 文案与素材：（写明标题、标语或需要用 AI 生图的素材要求）

【Token Saver 省 Token 工程规范（请严格遵守）】
1. 技术栈：React + Vite + TypeScript + Tailwind CSS（或单文件纯 HTML）。
2. 文案集中管理：所有页面展示文字请尽量集中在 src/content.ts（或清晰的纯字符串常量）中，不要拆成零碎拼接，方便我在 Token Saver 里直接点击修改（0 Token）。
3. 图片素材规范：网页实际用到的压缩图请放在 public/images/（或 public/ 下子目录）；如果调用生图模型保留了高清原图，放在同级的 <项目名>-gen 目录下即可，Token Saver 会自动关联。
4. 录屏与动效规范：如果页面包含循环演示模式，可通过 URL 参数 ?rec=1 触发，方便在 Token Saver 里一键 16:9 录屏导出 MP4。
5. 不要开内置浏览器截图自查：代码写完后只需执行一次 npm run build 确保成功生成 dist/ 目录即可，视觉验收、改字、换图和录屏我会在 Token Saver 中完成，帮你省下大量 Token！`;

const VIDEO_FORMAT_PROMPT = `请按以下目录规范为我生成一个可直接拖入「Token Saver」的 Remotion 代码视频项目：

目录结构：
project-name/
├── episodes/<episode_id>/
│   ├── script.zh.json    # 中文台词稿
│   ├── script.en.json    # 英文台词稿（可选，与中文共享场景顺序）
│   └── publish.md        # 第一行写 "# 视频标题"
└── src/
    ├── index.ts          # registerRoot(Root)
    ├── Root.tsx          # 注册 Composition（id 格式为 "<Name>-zh" / "<Name>-en"）
    ├── Episode.tsx       # 导出 Episode 组件与 buildTimeline(manifest) 函数，并用 const SCENES = { sceneKey: SceneComp } 映射场景
    ├── theme.ts          # 导出 W=1920, H=1080, FPS=30 及配色常量 C
    ├── labels.ts         # 多语言画面文字
    ├── common.tsx        # 公共动效组件
    └── scenes/           # 每个阶段/场景组件放在此目录下（React + SVG + Remotion）

script.zh.json 格式要求：
{
  "lang": "zh",
  "voices": { "host": "zh-CN-YunxiNeural", "cohost": "zh-CN-XiaoxiaoNeural" },
  "rate": "+8%",
  "lines": [
    { "scene": "opening", "speaker": "host", "text": "第一句旁白内容..." },
    { "scene": "opening", "speaker": "cohost", "text": "互动提问..." }
  ]
}

注意：
1. Episode 组件接收 { lang, episode, manifest } props，音频使用 staticFile(\`\${episode}/\${lang}/\${line.file}\`)。
2. 画面全部用 React + SVG + Remotion interpolate/spring 编写，不依赖外部未安装的第三方 npm 包。
3. 生成完文件夹后直接拖入 Token Saver，即可可视化编辑字幕配音、用 Gemini 改画面并一键导出 MP4。`;

export const PromptModal: React.FC<{
  open: boolean;
  initialTab?: "web" | "video";
  onClose: () => void;
}> = ({ open, initialTab = "web", onClose }) => {
  const [tab, setTab] = useState<"web" | "video">(initialTab);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setCopied(false);
    }
  }, [open, initialTab]);

  if (!open) return null;

  const currentPrompt = tab === "web" ? WEB_FORMAT_PROMPT : VIDEO_FORMAT_PROMPT;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(currentPrompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-white/10 bg-[#161922] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Token Saver · AI 生成规范提示词</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              让 Claude Code / Gemini / ChatGPT 写新网页或视频时把对应规范发给它，省 Token 且拖进来即用
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex border-b border-white/10 px-6 gap-6 bg-[#12151d]">
          <button
            type="button"
            onClick={() => {
              setTab("web");
              setCopied(false);
            }}
            className={`flex items-center gap-2 py-3 text-sm font-medium border-b-2 transition cursor-pointer ${
              tab === "web"
                ? "border-[#e86a4a] text-[#e86a4a]"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Globe className="w-4 h-4" />
            AI 网页规范（省 Token 推荐）
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("video");
              setCopied(false);
            }}
            className={`flex items-center gap-2 py-3 text-sm font-medium border-b-2 transition cursor-pointer ${
              tab === "video"
                ? "border-amber-400 text-amber-300"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Film className="w-4 h-4" />
            AI 代码视频规范（Remotion）
          </button>
        </div>

        <div className="p-6">
          <pre className="max-h-[55vh] overflow-y-auto rounded-xl border border-white/10 bg-[#0e1015] p-4 text-xs leading-relaxed text-slate-200 whitespace-pre-wrap font-mono">
            {currentPrompt}
          </pre>
        </div>

        <div className="flex justify-end gap-2 border-t border-white/10 px-6 py-4 bg-[#12151d]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm text-slate-300 hover:bg-white/10 cursor-pointer"
          >
            关闭
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-2 rounded-xl bg-[#e86a4a] px-5 py-2 text-sm font-semibold text-white hover:opacity-90 transition cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? "已复制规范提示词" : "一键复制规范提示词"}
          </button>
        </div>
      </div>
    </div>
  );
};
