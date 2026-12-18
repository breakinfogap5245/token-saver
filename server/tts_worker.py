"""TTS & subtitle alignment worker for Video Studio.

Modes:
  python -X utf8 tts_worker.py full <script.json> <out_dir>
  python -X utf8 tts_worker.py line <script.json> <out_dir> <line_index>
  python -X utf8 tts_worker.py align-audio <script.json> <out_dir> <line_index>
  python -X utf8 tts_worker.py preview <text> <voice> <rate> <out_mp3>
"""
import asyncio
import json
import re
import sys
from pathlib import Path

import edge_tts
from mutagen.mp3 import MP3

GAP_AFTER = {"host": 0.25, "cohost": 0.35}
MAX_CUE = {"zh": 20, "en": 64}


def split_cues(text: str, lang: str) -> list[tuple[int, int]]:
    if lang == "zh":
        # Keep every clause separated by Chinese punctuation as its own standalone short subtitle
        parts = list(re.finditer(r"[^，。！？；：、…]+[，。！？；：、…]*", text))
        spans = [(m.start(), m.end()) for m in parts if clean(text[m.start():m.end()])]
    else:
        parts = re.finditer(r"[^,.!?;:]+[,.!?;:]*\s*", text)
        spans, cur_s, cur_e = [], None, None
        limit = MAX_CUE.get(lang, 64)
        for m in parts:
            s, e = m.start(), m.end()
            if cur_s is None:
                cur_s, cur_e = s, e
            elif (e - cur_s) <= limit * 0.75 and (cur_e - cur_s) < limit * 0.4:
                cur_e = e
            else:
                spans.append((cur_s, cur_e))
                cur_s, cur_e = s, e
        if cur_s is not None:
            spans.append((cur_s, cur_e))
    limit = MAX_CUE.get(lang, 20)
    out = []
    for s, e in spans:
        cnt = max(1, -(-(e - s) // limit))
        for k in range(1, cnt):
            target = s + (e - s) // (cnt - k + 1)
            cut = target
            if lang == "en":
                left, right = text.rfind(" ", s, target), text.find(" ", target, e)
                cands = [c for c in (left, right) if c > s]
                cut = min(cands, key=lambda c: abs(c - target)) if cands else target
            out.append((s, cut))
            s = cut
        out.append((s, e))
    return out or [(0, len(text))]


def clean(t: str) -> str:
    return t.strip().rstrip("，。、；：,.;:").strip()


async def _stream_to_file(text: str, voice: str, rate: str, tmp_path: Path):
    comm = edge_tts.Communicate(text, voice, rate=rate, boundary="WordBoundary")
    words = []
    with open(tmp_path, "wb") as f:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                words.append((chunk["offset"] / 1e7, chunk["text"]))
    return words


async def synth(text: str, voice: str, rate: str, path: Path):
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    last_err = None
    for attempt in range(3):
        try:
            words = await asyncio.wait_for(_stream_to_file(text, voice, rate, tmp_path), timeout=25)
            if not tmp_path.exists() or tmp_path.stat().st_size < 100:
                raise RuntimeError("Edge-TTS 返回空音频")
            tmp_path.replace(path)
            return words
        except Exception as e:
            last_err = e
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except Exception:
                    pass
            msg = "连接超时" if isinstance(e, asyncio.TimeoutError) else str(e)
            print(f"RETRY {attempt + 1}/3 {msg}", flush=True)
            await asyncio.sleep(1.5 + attempt * 1.5)
    raise RuntimeError(f"Edge-TTS 合成失败（已重试 3 次，请检查网络或代理）：{last_err}")


def align(text: str, words, duration: float, spans):
    char_times, cursor = [], 0
    for t, w in words:
        idx = text.find(w, cursor)
        if idx >= 0:
            char_times.append((idx, t))
            cursor = idx + len(w)
    cues = []
    for s, e in spans:
        if char_times:
            start = next((t for c, t in char_times if c >= s), duration)
            start = min(start, max(0.0, duration - 0.3))
        else:
            start = duration * s / max(1, len(text))
        cues.append({"start": round(start, 3), "text": clean(text[s:e])})
    for i, c in enumerate(cues):
        c["end"] = cues[i + 1]["start"] if i + 1 < len(cues) else round(duration, 3)
    if cues:
        cues[0]["start"] = 0.0
    return cues


def read_audio_duration(audio_path: Path) -> float:
    try:
        return float(MP3(audio_path).info.length)
    except Exception:
        # Fallback for wav or non-mp3 if custom TTS returned wav
        import wave
        try:
            with wave.open(str(audio_path), "rb") as wf:
                return wf.getnframes() / float(wf.getframerate())
        except Exception:
            return 3.0


async def run_full(script_path: str, out_dir: str):
    script = json.loads(Path(script_path).read_text(encoding="utf-8"))
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    lang, rate = script["lang"], script.get("rate", "+0%")
    manifest = {"lang": lang, "lines": []}
    total_lines = len(script["lines"])
    for i, line in enumerate(script["lines"]):
        fn = f"{i:03d}.mp3"
        voice = script["voices"][line["speaker"]]
        words = await synth(line["text"], voice, rate, out / fn)
        dur = read_audio_duration(out / fn)
        cues = align(line["text"], words, dur, split_cues(line["text"], lang))
        manifest["lines"].append({
            **line,
            "file": fn,
            "duration": round(dur, 3),
            "gap": line.get("gap", GAP_AFTER.get(line["speaker"], 0.25)),
            "cues": cues,
        })
        print(f"PROGRESS {i + 1}/{total_lines} {fn} {dur:5.2f}s", flush=True)
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    total = sum(l["duration"] + l["gap"] for l in manifest["lines"])
    print(f"DONE total={total:.2f}s", flush=True)


async def run_line(script_path: str, out_dir: str, line_index: int, skip_synth: bool = False):
    script = json.loads(Path(script_path).read_text(encoding="utf-8"))
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    lang, rate = script["lang"], script.get("rate", "+0%")
    manifest_path = out / "manifest.json"

    if not manifest_path.exists():
        await run_full(script_path, out_dir)
        return

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    line = script["lines"][line_index]
    fn = f"{line_index:03d}.mp3"
    voice = script["voices"][line["speaker"]]

    words = []
    if not skip_synth:
        words = await synth(line["text"], voice, rate, out / fn)

    dur = read_audio_duration(out / fn)
    cues = align(line["text"], words, dur, split_cues(line["text"], lang))
    entry = {
        **line,
        "file": fn,
        "duration": round(dur, 3),
        "gap": line.get("gap", GAP_AFTER.get(line["speaker"], 0.25)),
        "cues": cues,
    }

    while len(manifest["lines"]) <= line_index:
        manifest["lines"].append(entry)
    manifest["lines"][line_index] = entry

    # Keep line count synced if lines were trimmed
    if len(manifest["lines"]) > len(script["lines"]):
        manifest["lines"] = manifest["lines"][: len(script["lines"])]

    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"LINE_DONE index={line_index} duration={dur:.3f}s", flush=True)


async def run_preview(text: str, voice: str, rate: str, out_mp3: str):
    out_path = Path(out_mp3)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    await synth(text, voice, rate, out_path)
    print("PREVIEW_DONE", flush=True)


async def main():
    mode = sys.argv[1]
    if mode == "full":
        await run_full(sys.argv[2], sys.argv[3])
    elif mode == "line":
        await run_line(sys.argv[2], sys.argv[3], int(sys.argv[4]), skip_synth=False)
    elif mode == "align-audio":
        await run_line(sys.argv[2], sys.argv[3], int(sys.argv[4]), skip_synth=True)
    elif mode == "preview":
        await run_preview(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5])
    else:
        raise ValueError(f"Unknown mode: {mode}")


if __name__ == "__main__":
    asyncio.run(main())
