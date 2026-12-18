import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { getProjectsDir, touchProjectUpdated } from "./projects";

export interface SfxPreset {
  id: string;
  name: string;
  desc: string;
  durationSec: number;
  file: string; // e.g. "__studio_sfx__/whoosh.wav"
}

export interface SfxEvent {
  id: string;
  presetId: string;
  name: string;
  file: string; // "__studio_sfx__/whoosh.wav" or "__custom_audio__/xxx.mp3"
  frame: number;
  volume: number; // 0..1.5
  durationFrames: number;
}

export interface BgmTrack {
  name: string;
  file: string; // "__custom_audio__/bgm-xxx.mp3"
  volume: number; // 0..1
  startOffsetSec: number; // trim start of BGM
  loop: boolean;
}

export interface AudioLayersConfig {
  sfx: SfxEvent[];
  bgm: BgmTrack | null;
}

export const BUILTIN_SFX_PRESETS: SfxPreset[] = [
  { id: "whoosh", name: "转场呼啸", desc: "丝滑甩镜/画面切换", durationSec: 0.45, file: "__studio_sfx__/whoosh.wav" },
  { id: "impact", name: "低沉重拍", desc: "锚词大字砸落高潮", durationSec: 0.85, file: "__studio_sfx__/impact.wav" },
  { id: "pop", name: "气泡弹出", desc: "卡片/标签/图标出现", durationSec: 0.16, file: "__studio_sfx__/pop.wav" },
  { id: "stamp", name: "印章盖下", desc: "章节盖章/重点定格", durationSec: 0.32, file: "__studio_sfx__/stamp.wav" },
  { id: "shutter", name: "相机快门", desc: "白闪/历史老照片切入", durationSec: 0.24, file: "__studio_sfx__/shutter.wav" },
  { id: "tear", name: "纸张撕裂", desc: "撕纸转场/纸面翻页", durationSec: 0.42, file: "__studio_sfx__/tear.wav" },
  { id: "ding", name: "清亮提示", desc: "金句亮出/提问互动", durationSec: 0.9, file: "__studio_sfx__/ding.wav" },
  { id: "tick", name: "轻脆滴答", desc: "打字机/日期时间戳", durationSec: 0.09, file: "__studio_sfx__/tick.wav" },
  { id: "riser", name: "蓄力上升", desc: "高潮前 0.5~1 秒铺垫", durationSec: 0.95, file: "__studio_sfx__/riser.wav" },
  { id: "boom", name: "电影震撼", desc: "大反转/核心真相揭晓", durationSec: 1.25, file: "__studio_sfx__/boom.wav" },
];

export function getBuiltinSfxDir(rootDir: string): string {
  return path.join(rootDir, "assets", "sfx");
}

export function ensureBuiltinSfx(rootDir: string): string {
  const sfxDir = getBuiltinSfxDir(rootDir);
  const allExist = BUILTIN_SFX_PRESETS.every((p) => fs.existsSync(path.join(sfxDir, `${p.id}.wav`)));
  if (!allExist) {
    fs.mkdirSync(sfxDir, { recursive: true });
    const genScript = path.join(rootDir, "server", "sfx_gen.py");
    const res = spawnSync("python", ["-X", "utf8", genScript, sfxDir], {
      cwd: rootDir,
      windowsHide: true,
      encoding: "utf-8",
    });
    if (res.status !== 0) {
      throw new Error(`初始化内置音效库失败：${res.stderr || res.stdout}`);
    }
  }
  return sfxDir;
}

export function getAudioLayersPath(rootDir: string, projectId: string): string {
  return path.join(getProjectsDir(rootDir), projectId, "audio-layers.json");
}

export function loadAudioLayers(rootDir: string, projectId: string): AudioLayersConfig {
  const fp = getAudioLayersPath(rootDir, projectId);
  if (!fs.existsSync(fp)) {
    return { sfx: [], bgm: null };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(fp, "utf-8"));
    return {
      sfx: Array.isArray(raw.sfx) ? raw.sfx : [],
      bgm: raw.bgm || null,
    };
  } catch {
    return { sfx: [], bgm: null };
  }
}

export function saveAudioLayers(rootDir: string, projectId: string, config: AudioLayersConfig): AudioLayersConfig {
  const fp = getAudioLayersPath(rootDir, projectId);
  const normalized: AudioLayersConfig = {
    sfx: (config.sfx || []).sort((a, b) => a.frame - b.frame),
    bgm: config.bgm || null,
  };
  fs.writeFileSync(fp, JSON.stringify(normalized, null, 2), "utf-8");
  touchProjectUpdated(rootDir, projectId);
  return normalized;
}

export function saveUploadedAudio(
  rootDir: string,
  projectId: string,
  filename: string,
  buf: Buffer
): { file: string; name: string } {
  const customDir = path.join(getProjectsDir(rootDir), projectId, "public", "__custom_audio__");
  fs.mkdirSync(customDir, { recursive: true });
  const ext = path.extname(filename).toLowerCase() || ".mp3";
  const safeBase = path
    .basename(filename, ext)
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "_")
    .slice(0, 40);
  const storedName = `${Date.now()}_${safeBase || "audio"}${ext}`;
  fs.writeFileSync(path.join(customDir, storedName), buf);
  return {
    file: `__custom_audio__/${storedName}`,
    name: path.basename(filename, ext),
  };
}

/**
 * Automatically place matching transition SFX at every scene boundary (reading ENTER transition kinds if present).
 */
export function autoGenerateTransitionSfx(
  rootDir: string,
  projectId: string,
  scenes: Array<{ name: string; from: number; to: number }>,
  fps = 30
): AudioLayersConfig {
  ensureBuiltinSfx(rootDir);
  const projectDir = path.join(getProjectsDir(rootDir), projectId);
  const episodeFile = path.join(projectDir, "src", "Episode.tsx");
  const enterKinds: Record<string, string> = {};

  if (fs.existsSync(episodeFile)) {
    const code = fs.readFileSync(episodeFile, "utf-8");
    const m = code.match(/ENTER[^=]*=\s*\{([\s\S]*?)\};/);
    if (m) {
      const re = /([a-zA-Z0-9_-]+)\s*:\s*["']([a-zA-Z0-9_-]+)["']/g;
      let em: RegExpExecArray | null;
      while ((em = re.exec(m[1])) !== null) {
        enterKinds[em[1]] = em[2];
      }
    }
  }

  const kindToPreset: Record<string, string> = {
    iris: "whoosh",
    whip: "whoosh",
    whipUp: "whoosh",
    tear: "tear",
    flash: "shutter",
    cut: "impact",
    fade: "stamp",
  };

  const presetMap = new Map(BUILTIN_SFX_PRESETS.map((p) => [p.id, p]));
  const current = loadAudioLayers(rootDir, projectId);
  const generated: SfxEvent[] = [];

  // Opening subtle stamp/tick
  if (scenes.length > 0) {
    const p0 = presetMap.get("tick")!;
    generated.push({
      id: `sfx-auto-0-${Date.now()}`,
      presetId: p0.id,
      name: `开场 · ${p0.name}`,
      file: p0.file,
      frame: Math.min(12, Math.max(0, scenes[0].from + 6)),
      volume: 0.45,
      durationFrames: Math.max(10, Math.ceil(p0.durationSec * fps)),
    });
  }

  for (let i = 1; i < scenes.length; i++) {
    const s = scenes[i];
    const kind = enterKinds[s.name];
    let presetId = (kind && kindToPreset[kind]) || "whoosh";
    if (s.name.includes("climax") || s.name.includes("anchor")) {
      presetId = "impact";
    } else if (s.name.includes("question") || s.name.includes("outro") || s.name.includes("fix")) {
      presetId = "ding";
    }

    // Add pre-climax riser right before impact!
    if (presetId === "impact" && s.from >= fps) {
      const riser = presetMap.get("riser")!;
      generated.push({
        id: `sfx-auto-riser-${i}-${Date.now()}`,
        presetId: riser.id,
        name: `高潮蓄力 · ${riser.name}`,
        file: riser.file,
        frame: Math.max(0, s.from - Math.round(riser.durationSec * fps) + 4),
        volume: 0.45,
        durationFrames: Math.max(12, Math.ceil(riser.durationSec * fps)),
      });
    }

    const preset = presetMap.get(presetId) || presetMap.get("whoosh")!;
    generated.push({
      id: `sfx-auto-${i}-${Date.now()}`,
      presetId: preset.id,
      name: `${s.name} · ${preset.name}`,
      file: preset.file,
      frame: Math.max(0, s.from),
      volume: presetId === "impact" ? 0.85 : 0.6,
      durationFrames: Math.max(10, Math.ceil(preset.durationSec * fps)),
    });
  }

  return saveAudioLayers(rootDir, projectId, {
    ...current,
    sfx: generated,
  });
}
