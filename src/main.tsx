import React from "react";
import * as ReactNS from "react";
import * as ReactJsxRuntime from "react/jsx-runtime";
import ReactDOM from "react-dom/client";
import * as RemotionNS from "remotion";
import * as LucideNS from "lucide-react";
import "./index.css";
import { App } from "./App";
import { I18nProvider } from "./i18n";
import { ThemeProvider } from "./theme";

// Safe browser-preview wrappers for Remotion <OffthreadVideo>/<Video>:
// Chromium's HTMLMediaElement throws NotSupportedError if playbackRate > 16 or < 0.0625
// (while Remotion CLI FFmpeg rendering supports arbitrary fast-forward speeds like 40x).
const clampPreviewPlaybackRate = (props: any) => {
  if (!props || typeof props.playbackRate !== "number" || !Number.isFinite(props.playbackRate)) {
    return props;
  }
  const clamped = Math.min(16, Math.max(0.0625, props.playbackRate));
  return clamped === props.playbackRate ? props : { ...props, playbackRate: clamped };
};

const SafeOffthreadVideo = React.forwardRef((props: any, ref: any) =>
  React.createElement(RemotionNS.OffthreadVideo as any, { ...clampPreviewPlaybackRate(props), ref })
);
const SafeVideo = React.forwardRef((props: any, ref: any) =>
  React.createElement(RemotionNS.Video as any, { ...clampPreviewPlaybackRate(props), ref })
);

// Expose shared React/Remotion/Lucide runtime for dynamically bundled Remotion episodes in packaged Electron
(window as any).__TS_RUNTIME__ = {
  react: { ...ReactNS, default: React },
  "react/jsx-runtime": ReactJsxRuntime,
  "react/jsx-dev-runtime": ReactJsxRuntime,
  remotion: {
    ...RemotionNS,
    OffthreadVideo: SafeOffthreadVideo,
    Video: SafeVideo,
  },
  "lucide-react": LucideNS,
};

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider>
      <I18nProvider>
        <App />
      </I18nProvider>
    </ThemeProvider>
  </React.StrictMode>
);
