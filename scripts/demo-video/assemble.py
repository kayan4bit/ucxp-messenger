#!/usr/bin/env python3
"""Assembles the investor demo: narration + cinematic stills + title cards.

Each scene is built on its own (slow zoom on real screenshots, narration
starting 0.8 s in), then the scenes are concatenated. Everything is driven by
scenes.json and durations.json so re-recording a scene only reruns that scene.
"""
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = "/tmp/demo"
AUDIO = os.path.join(WORK, "audio")
SHOTS = os.path.join(WORK, "shots")
BUILD = os.path.join(WORK, "build")
FPS = 30
LEAD = 0.8      # narration starts this far into a scene
TAIL = 1.6      # breathing room after the last word
CARD_INTRO = 7.0
CARD_OUTRO = 9.0

# scene id → stills, in order. Stills are reused only where the page repeats.
SHOT_MAP = {
    "01-landing": ["01-landing-hero", "02-landing-features", "03-landing-teams", "04-landing-scroll", "05-landing-footer"],
    "02-signup": ["06-signup-filled", "07-messenger-empty"],
    "03-realtime": ["08-chat-thread", "09-chat-live"],
    "04-privacy": ["10-privacy-overview", "11-privacy-sessions"],
    "05-teams": ["12-team-signin", "13-team-console", "14-team-members"],
    "06-close": ["05-landing-footer", "01-landing-hero"],
}


def run(args, **kw):
    proc = subprocess.run(args, capture_output=True, text=True, **kw)
    if proc.returncode != 0:
        sys.stderr.write(proc.stderr[-3000:])
        raise SystemExit(f"ffmpeg failed: {' '.join(args[:8])}…")
    return proc


def font(name="DejaVuSans-Bold.ttf"):
    for base in ("/usr/share/fonts/truetype/dejavu", "/usr/share/fonts/truetype/liberation"):
        path = os.path.join(base, name)
        if os.path.exists(path):
            return path
    out = subprocess.run(["fc-match", "-f", "%{file}", "sans:bold"], capture_output=True, text=True).stdout.strip()
    return out or "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def card(path, seconds, kicker, title, subtitle=""):
    """A quiet brand card: deep navy field, thin rule, two lines of type."""
    bold = font()
    out = [
        f"color=c=0x0b1020:s=1920x1080:d={seconds}:r={FPS}",
        "format=yuv420p",
    ]
    draw = [
        f"drawbox=x=0:y=540:w=1920:h=1080:color=0x101a33@1:t=fill",
        f"drawtext=fontfile={bold}:text='{kicker}':fontcolor=0x7c9bff:fontsize=26:x=(w-text_w)/2:y=470:alpha='min(1,t/0.8)'",
        f"drawtext=fontfile={bold}:text='{title}':fontcolor=0xffffff:fontsize=76:x=(w-text_w)/2:y=530:alpha='min(1,t/0.9)'",
    ]
    if subtitle:
        draw.append(
            f"drawtext=fontfile={bold}:text='{subtitle}':fontcolor=0x9aa8c7:fontsize=30:x=(w-text_w)/2:y=640:alpha='min(1,(t-0.6)/0.9)'"
        )
    draw.append("drawbox=x=(iw-160)/2:y=760:w=160:h=3:color=0x3b6bff@0.9:t=fill")
    draw.append(f"fade=t=in:st=0:d=0.7,fade=t=out:st={seconds - 0.8}:d=0.8")
    args = ["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", out[0]],
    run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", out[0],
         "-vf", ",".join(draw), "-t", str(seconds), "-c:v", "libx264", "-preset", "medium",
         "-pix_fmt", "yuv420p", "-r", str(FPS), path])
    return path


def zoom_clip(shot, seconds, index, path):
    """Ken Burns pass: real UI, very slow push or pull, no jitter."""
    src = os.path.join(SHOTS, f"{shot}.png")
    zoom_in = index % 2 == 0
    frames = int(seconds * FPS) + 2
    if zoom_in:
        z = f"min(1+0.00055*on,1.09)"
    else:
        z = f"max(1.09-0.00055*on,1.0)"
    vf = (
        "scale=2400:1350:force_original_aspect_ratio=increase,crop=2400:1350,"
        f"zoompan=z='{z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=1920x1080:fps={FPS},"
        f"trim=duration={seconds},setpts=PTS-STARTPTS,fade=t=in:st=0:d=0.35,fade=t=out:st={seconds - 0.35}:d=0.35,format=yuv420p"
    )
    run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-i", src, "-vf", vf,
         "-t", str(seconds), "-r", str(FPS), "-c:v", "libx264", "-preset", "medium",
         "-crf", "19", "-pix_fmt", "yuv420p", path])
    return path


def scene_segment(scene_id, duration, audio_path, shots, out_path):
    clip_dir = tempfile.mkdtemp(dir=BUILD)
    total = duration
    per = total / len(shots)
    clips = []
    for i, shot in enumerate(shots):
        length = per * (1.12 if i % 2 == 0 else 0.88)
        clips.append(zoom_clip(shot, round(length, 3), i, os.path.join(clip_dir, f"{i}.mp4")))
    listing = os.path.join(clip_dir, "list.txt")
    with open(listing, "w") as fh:
        for c in clips:
            fh.write(f"file '{c}'\n")
    silent = os.path.join(clip_dir, "video.mp4")
    run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", listing,
         "-t", str(total), "-c", "copy", silent])

    # narration starts LEAD seconds in, tail padded with room tone (silence)
    run(["ffmpeg", "-y", "-v", "error", "-i", audio_path,
         "-af", f"adelay={int(LEAD * 1000)}|{int(LEAD * 1000)},loudnorm=I=-16:TP=-1.5:LRA=11,apad=pad_dur={TAIL + 1}",
         "-t", str(total), "-ar", "48000", "-ac", "2", "-c:a", "aac", "-b:a", "192k",
         os.path.join(clip_dir, "narration.m4a")])
    run(["ffmpeg", "-y", "-v", "error", "-i", silent, "-i", os.path.join(clip_dir, "narration.m4a"),
         "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", out_path])
    return out_path


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "..", "..", "docs", "media", "ucxp-demo-2026.mp4")
    os.makedirs(BUILD, exist_ok=True)
    scenes = json.load(open(os.path.join(ROOT, "scenes.json")))["scenes"]
    durations = json.load(open(os.path.join(AUDIO, "durations.json")))

    only = set(filter(None, (os.environ.get("ONLY") or "").split(",")))
    parts = []
    parts.append(card(os.path.join(BUILD, "00-intro.mp4"), CARD_INTRO,
                      "UCXP MESSENGER", "Encrypted chat that stays yours",
                      "A three minute walkthrough"))

    for scene in scenes:
        sid = scene["id"]
        audio = durations[sid]["audio"]
        length = round(durations[sid]["duration"] + LEAD + TAIL, 3)
        seg = os.path.join(BUILD, f"{sid}.mp4")
        if only and sid not in only:
            parts.append(seg)
            print(f"  {sid}: reused")
            continue
        scene_segment(sid, length, audio, SHOT_MAP[sid], seg)
        parts.append(seg)
        print(f"  {sid}: {length}s")

    parts.append(card(os.path.join(BUILD, "99-outro.mp4"), CARD_OUTRO,
                      "UCXP MESSENGER", "ucxpmessenger-67kj.zai-ai.site",
                      "Personal and team workspaces — isolated by design"))

    listing = os.path.join(BUILD, "final.txt")
    with open(listing, "w") as fh:
        for p in parts:
            fh.write(f"file '{p}'\n")
    # A partial re-render can copy the untouched segments straight through.
    codec = ["-c", "copy"] if only else ["-c:v", "libx264", "-preset", "slow", "-crf", "20",
                                        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k"]
    run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", listing,
         *codec, "-movflags", "+faststart", out])
    probe = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of",
                 "default=nw=1:nk=1", out]).stdout.strip()
    print(f"wrote {out} — {float(probe) / 60:.2f} min")


if __name__ == "__main__":
    main()
