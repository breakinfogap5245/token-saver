"""Generate 10 clean, studio-quality procedural WAV sound effects for Video Studio.
Uses only Python standard library (math, random, struct, wave) - zero external deps!
"""
import math
import random
import struct
import sys
import wave
from pathlib import Path

SR = 44100


def write_wav(path: Path, samples: list[float]):
    path.parent.mkdir(parents=True, exist_ok=True)
    peak = max((abs(s) for s in samples), default=1.0)
    scale = 0.88 / max(peak, 1e-6)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        frames = bytearray()
        for s in samples:
            v = max(-1.0, min(1.0, s * scale))
            frames.extend(struct.pack("<h", int(v * 32767)))
        wf.writeframes(bytes(frames))


def lowpass(samples: list[float], alpha: float) -> list[float]:
    out = []
    y = 0.0
    for x in samples:
        y = y + alpha * (x - y)
        out.append(y)
    return out


def gen_whoosh() -> list[float]:
    dur = 0.45
    n = int(SR * dur)
    rng = random.Random(11)
    raw = [rng.uniform(-1, 1) for _ in range(n)]
    out = []
    lp = 0.0
    for i in range(n):
        t = i / SR
        p = t / dur
        env = math.sin(math.pi * p) ** 1.6
        cutoff = 0.04 + 0.32 * math.sin(math.pi * p)
        lp = lp + cutoff * (raw[i] - lp)
        tone = math.sin(2 * math.pi * (140 + 380 * math.sin(math.pi * p)) * t) * 0.18
        out.append((lp * 0.9 + tone) * env)
    return out


def gen_impact() -> list[float]:
    dur = 0.85
    n = int(SR * dur)
    rng = random.Random(22)
    out = []
    phase = 0.0
    for i in range(n):
        t = i / SR
        freq = 44 + 135 * math.exp(-t * 16)
        phase += 2 * math.pi * freq / SR
        sub = math.sin(phase) * math.exp(-t * 3.6)
        punch = math.sin(2 * math.pi * 190 * t) * math.exp(-t * 28) * 0.6
        thump_noise = rng.uniform(-1, 1) * math.exp(-t * 22) * 0.45
        out.append(sub + punch + thump_noise)
    return lowpass(out, 0.35)


def gen_pop() -> list[float]:
    dur = 0.16
    n = int(SR * dur)
    out = []
    phase = 0.0
    for i in range(n):
        t = i / SR
        freq = 280 + 520 * math.exp(-t * 26)
        phase += 2 * math.pi * freq / SR
        env = math.sin(min(1.0, t / 0.015) * math.pi * 0.5) * math.exp(-t * 24)
        out.append(math.sin(phase) * env)
    return out


def gen_stamp() -> list[float]:
    dur = 0.32
    n = int(SR * dur)
    rng = random.Random(33)
    out = []
    for i in range(n):
        t = i / SR
        body = math.sin(2 * math.pi * (95 + 140 * math.exp(-t * 35)) * t) * math.exp(-t * 14)
        wood = math.sin(2 * math.pi * 420 * t) * math.exp(-t * 30) * 0.35
        click = rng.uniform(-1, 1) * math.exp(-t * 45) * 0.7
        out.append(body + wood + click)
    return lowpass(out, 0.42)


def gen_shutter() -> list[float]:
    dur = 0.24
    n = int(SR * dur)
    rng = random.Random(44)
    out = []
    for i in range(n):
        t = i / SR
        c1 = math.exp(-((t - 0.02) / 0.008) ** 2)
        c2 = math.exp(-((t - 0.085) / 0.011) ** 2) * 0.75
        noise = rng.uniform(-1, 1) * (c1 + c2)
        metal = (math.sin(2 * math.pi * 2400 * t) * 0.25 + math.sin(2 * math.pi * 4100 * t) * 0.15) * (c1 + c2)
        out.append(noise * 0.8 + metal)
    return out


def gen_tear() -> list[float]:
    dur = 0.42
    n = int(SR * dur)
    rng = random.Random(55)
    raw = [rng.uniform(-1, 1) for _ in range(n)]
    out = []
    prev = 0.0
    for i in range(n):
        t = i / SR
        p = t / dur
        env = math.sin(math.pi * p) ** 0.7
        flutter = 0.55 + 0.45 * math.sin(2 * math.pi * (38 + 25 * p) * t)
        hp = raw[i] - 0.72 * prev
        prev = raw[i]
        out.append(hp * env * flutter)
    return out


def gen_ding() -> list[float]:
    dur = 0.9
    n = int(SR * dur)
    out = []
    for i in range(n):
        t = i / SR
        attack = min(1.0, t / 0.006)
        s = (
            math.sin(2 * math.pi * 1046.5 * t) * math.exp(-t * 3.8)
            + 0.45 * math.sin(2 * math.pi * 2093.0 * t) * math.exp(-t * 5.2)
            + 0.2 * math.sin(2 * math.pi * 3136.0 * t) * math.exp(-t * 7.5)
        )
        out.append(s * attack)
    return out


def gen_tick() -> list[float]:
    dur = 0.09
    n = int(SR * dur)
    rng = random.Random(66)
    out = []
    for i in range(n):
        t = i / SR
        env = math.exp(-t * 75)
        s = (math.sin(2 * math.pi * 1650 * t) * 0.6 + rng.uniform(-1, 1) * 0.5) * env
        out.append(s)
    return out


def gen_riser() -> list[float]:
    dur = 0.95
    n = int(SR * dur)
    rng = random.Random(77)
    out = []
    lp = 0.0
    phase = 0.0
    for i in range(n):
        t = i / SR
        p = t / dur
        env = (p ** 2.2) * (1.0 - max(0.0, (p - 0.92) / 0.08))
        freq = 120 + 620 * (p ** 2)
        phase += 2 * math.pi * freq / SR
        cutoff = 0.03 + 0.42 * p
        lp = lp + cutoff * (rng.uniform(-1, 1) - lp)
        out.append((math.sin(phase) * 0.45 + lp * 0.85) * env)
    return out


def gen_boom() -> list[float]:
    dur = 1.25
    n = int(SR * dur)
    rng = random.Random(88)
    out = []
    phase = 0.0
    for i in range(n):
        t = i / SR
        freq = 34 + 90 * math.exp(-t * 9)
        phase += 2 * math.pi * freq / SR
        sub = math.sin(phase) * math.exp(-t * 2.2)
        over = math.sin(phase * 1.5) * math.exp(-t * 4.5) * 0.35
        rumble = rng.uniform(-1, 1) * math.exp(-t * 7.0) * 0.35
        out.append(sub + over + rumble)
    return lowpass(out, 0.22)


GENERATORS = {
    "whoosh": gen_whoosh,
    "impact": gen_impact,
    "pop": gen_pop,
    "stamp": gen_stamp,
    "shutter": gen_shutter,
    "tear": gen_tear,
    "ding": gen_ding,
    "tick": gen_tick,
    "riser": gen_riser,
    "boom": gen_boom,
}


def main():
    out_dir = Path(sys.argv[1])
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, fn in GENERATORS.items():
        target = out_dir / f"{name}.wav"
        if not target.exists():
            write_wav(target, fn())
    print("SFX_READY", len(GENERATORS), flush=True)


if __name__ == "__main__":
    main()
