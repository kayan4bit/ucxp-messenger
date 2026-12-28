#!/usr/bin/env python3
"""UCXP real notification sound pack — additive synthesis, 44.1 kHz stereo,
16-bit WAV masters -> mp3 (ffmpeg) for web + Android res/raw.

Sounds (real, warm, recognizable — not chip beeps):
  ping    message notification  — glass/marimba double blip with shimmer
  chime   success / join        — ascending 3-note bell sparkle
  ring    incoming call ring    — classic double-burst telephone ring
  alarm   urgent attention      — fast smoothed two-tone pulse
  pop     UI tap / send         — short sub-pop with click transient
  swoosh  transition            — filtered noise sweep (open/close)

Write WAVs to public/sounds/real-src/ and mp3s to public/sounds/real/.
"""
import math
import os
import struct
import subprocess
import wave

import numpy as np

SR = 44100
ROOT = "/home/z/my-project"
SRC_DIR = os.path.join(ROOT, "public", "sounds", "real-src")
OUT_DIR = os.path.join(ROOT, "public", "sounds", "real")
os.makedirs(SRC_DIR, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)


def t(dur):
    return np.arange(int(SR * dur)) / SR


def adsr(n, attack=0.004, release=0.15):
    env = np.ones(n)
    a = max(1, int(SR * attack))
    r = max(1, int(SR * release))
    env[:a] = np.linspace(0, 1, a)
    tail = env[-r:]
    env[-r:] = tail * np.linspace(1, 0, r)
    return env


def partials(freq, dur, amp=0.6, bright=1.0, inharm=0.0, decay=6.0):
    """Additive bell/marimba tone: partials with per-partial decay."""
    n = int(SR * dur)
    out = np.zeros(n)
    spec = [
        (1.0, 1.00, 1.0),
        (2.0, 0.45, 1.6),
        (3.01, 0.22, 2.4),
        (4.02, 0.12, 3.2),
        (5.04, 0.07, 4.2),
    ]
    for i, (ratio, level, dec) in enumerate(spec):
        if level * bright < 0.02:
            continue
        f = freq * ratio * (1.0 + inharm * i * i)
        phase = np.random.uniform(0, 2 * math.pi)
        d = decay * (0.6 + 0.4 * level) * (1.0 + 0.35 * i)
        env = np.exp(-t(dur) * d)
        out += level * bright * np.sin(2 * math.pi * f * t(dur) + phase) * env
    return amp * out


def strike(freq, dur, amp=0.6, bright=1.0, decay=6.0):
    """Marimba-like struck tone: pitched body + soft mallet click."""
    n = int(SR * dur)
    body = partials(freq, dur, 1.0, bright, 0.0, decay)
    click_n = int(SR * 0.012)
    click = np.zeros(n)
    click[:click_n] = np.random.uniform(-1, 1, click_n) * np.exp(-t(0.012) * 260)
    click = np.convolve(click, np.ones(24) / 24, mode="same") * 0.5
    return amp * (body + click) * adsr(n, 0.002, min(0.25, dur * 0.4))


def bell(freq, dur, amp=0.5):
    """Glassy bell: inharmonic partials, long shimmer."""
    return amp * partials(freq, dur, 1.0, bright=1.35, inharm=0.004, decay=3.2) * adsr(
        int(SR * dur), 0.002, min(0.6, dur * 0.5)
    )


def reverb(sig, mix=0.22, times=(0.021, 0.037, 0.059), fb=0.36):
    """Cheap multi-tap feedback delay — airy tail without mud."""
    n = len(sig)
    out = sig.copy()
    for tap in times:
        d = int(SR * tap)
        for k in range(0, 4):
            start = d * (k + 1)
            if start >= n:
                break
            gain = mix * (fb ** k)
            end = min(start + n, n)
            out[start:end] += sig[: end - start] * gain
    return out


def stereo(sig, width=0.0012, pan=0.0):
    """Haas-style stereo widening + pan (-1 left, +1 right)."""
    d = int(SR * width)
    left = np.concatenate([sig, np.zeros(d)])
    right = np.concatenate([np.zeros(d), sig])
    l_gain = math.sqrt((1 - pan) / 2 + 0.5) * 0.999
    r_gain = math.sqrt((1 + pan) / 2 + 0.5) * 0.999
    return l_gain * left, r_gain * right


def normalize(sig, peak=0.88):
    m = np.max(np.abs(sig))
    return sig * (peak / m) if m > 0 else sig


def save_wav(name, left, right):
    dur = max(len(left), len(right))
    L = np.zeros(dur)
    R = np.zeros(dur)
    L[: len(left)] = left
    R[: len(right)] = right
    data = np.empty(dur * 2)
    data[0::2] = L
    data[1::2] = R
    pcm = (np.clip(data, -1, 1) * 32767).astype("<i2")
    path = os.path.join(SRC_DIR, name + ".wav")
    with wave.open(path, "w") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print("wav", path, f"{dur/SR:.2f}s")
    return path


# ── 1. PING — message notification (warm glass double blip) ──
def make_ping():
    dur = 0.55
    sig = np.zeros(int(SR * dur))
    a = strike(784.0, 0.30, 0.62, bright=0.9, decay=9)      # G5
    b = strike(1318.5, 0.34, 0.5, bright=0.8, decay=8)      # E6
    sig[: len(a)] += a
    off = int(SR * 0.14)
    sig[off: off + len(b)] += b
    sig = reverb(sig, mix=0.18)
    L, R = stereo(normalize(sig), width=0.0009, pan=0.0)
    return save_wav("ping", L, R)


# ── 2. CHIME — success / join (ascending bell sparkle) ──
def make_chime():
    dur = 1.15
    sig = np.zeros(int(SR * dur))
    notes = [(1046.5, 0.00, 0.42), (1318.5, 0.11, 0.40), (1568.0, 0.22, 0.44)]  # C6 E6 G6
    for f, at, amp in notes:
        tone = bell(f, 0.8, amp)
        off = int(SR * at)
        sig[off: off + len(tone)] += tone
    sig = reverb(sig, mix=0.3)
    L, R = stereo(normalize(sig), width=0.0016, pan=0.0)
    return save_wav("chime", L, R)


# ── 3. RING — incoming call (classic double burst, loopable) ──
def make_ring():
    dur = 2.1
    sig = np.zeros(int(SR * dur))
    for burst_at in (0.0, 0.5):
        off = int(SR * burst_at)
        for k in range(14):  # trill: 14 short pulses ~ 28 Hz warble
            if off >= len(sig):
                break
            seg = strike(880, 0.018, 0.5, bright=0.5, decay=22)
            seg += strike(440, 0.018, 0.28, bright=0.5, decay=22)
            end = min(off + len(seg), len(sig))
            sig[off:end] += seg[: end - off]
            off += int(SR * 0.024)
    # band-limit to telephone-ish character, keep warmth
    sig = np.convolve(sig, np.ones(9) / 9, mode="same")
    sig = reverb(sig, mix=0.12)
    L, R = stereo(normalize(sig), width=0.0, pan=0.0)
    return save_wav("ring", L, R)


# ── 4. ALARM — urgent two-tone pulse (smoothed, not harsh) ──
def make_alarm():
    dur = 1.3
    sig = np.zeros(int(SR * dur))
    for i, at in enumerate((0.0, 0.32, 0.64)):
        off = int(SR * at)
        f = 880 if i % 2 == 0 else 660
        n = int(SR * 0.24)
        body = np.zeros(n)
        body += np.sin(2 * math.pi * f * t(0.24))
        body += 0.35 * np.sin(2 * math.pi * f * 2 * t(0.24))
        body += 0.12 * np.sin(2 * math.pi * f * 3 * t(0.24))
        body *= adsr(n, 0.006, 0.07)
        end = min(off + n, len(sig))
        sig[off:end] += body[: end - off] * 0.5
    sig = reverb(sig, mix=0.15)
    L, R = stereo(normalize(sig), width=0.0, pan=0.0)
    return save_wav("alarm", L, R)


# ── 5. POP — UI tap / message send ──
def make_pop():
    dur = 0.16
    n = int(SR * dur)
    f = np.linspace(420, 180, n)  # downward pitch drop
    phase = 2 * math.pi * np.cumsum(f) / SR
    sig = np.sin(phase) * np.exp(-t(dur) * 38)
    click_n = int(SR * 0.004)
    sig[:click_n] += np.random.uniform(-1, 1, click_n) * 0.25 * np.exp(-t(0.004) * 900)
    L, R = stereo(normalize(sig, 0.7), width=0.0004)
    return save_wav("pop", L, R)


# ── 6. SWOOSH — UI transition ──
def make_swoosh():
    dur = 0.45
    n = int(SR * dur)
    noise = np.random.uniform(-1, 1, n)
    # moving bandpass: convolve with a window whose width sweeps
    sig = np.zeros(n)
    win = 60
    for i in range(0, n, win // 3):
        frac = i / n
        w = int(win * (1.6 - frac)) + 8
        seg = noise[i: i + w * 2]
        if len(seg) < w:
            break
        sig[i: i + win] = np.convolve(seg, np.ones(w) / w, mode="same")[:win]
    sig *= np.hanning(n) ** 1.5
    # upward shimmer
    f = np.linspace(300, 900, n)
    sig += 0.14 * np.sin(2 * math.pi * np.cumsum(f) / SR) * np.hanning(n)
    L, R = stereo(normalize(sig, 0.55), width=0.002, pan=-0.15)
    return save_wav("swoosh", L, R)


def to_mp3(wav_path, name, rate="112k"):
    out = os.path.join(OUT_DIR, name + ".mp3")
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", wav_path,
         "-codec:a", "libmp3lame", "-b:a", rate, "-ar", "44100", out],
        check=True,
    )
    print("mp3", out, os.path.getsize(out), "bytes")


if __name__ == "__main__":
    np.random.seed(20261229)
    for maker, name in (
        (make_ping, "ping"),
        (make_chime, "chime"),
        (make_ring, "ring"),
        (make_alarm, "alarm"),
        (make_pop, "pop"),
        (make_swoosh, "swoosh"),
    ):
        wav = maker()
        to_mp3(wav, name)
    print("ALL SOUNDS DONE")
