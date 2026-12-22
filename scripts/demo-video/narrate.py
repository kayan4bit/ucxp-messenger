#!/usr/bin/env python3
"""Render the narration for each scene with a neural male voice and print durations."""
import asyncio, json, subprocess, sys, os
import edge_tts

ROOT = os.path.dirname(os.path.abspath(__file__))
cfg = json.load(open(os.path.join(ROOT, "scenes.json")))
out_dir = sys.argv[1] if len(sys.argv) > 1 else "/tmp/demo/audio"
os.makedirs(out_dir, exist_ok=True)

VOICES = ["en-US-AndrewNeural", "en-GB-RyanNeural", "en-US-GuyNeural"]

async def render(scene, voice):
    """Render one scene, retrying transient 1006 closes and falling back to
    another male neural voice if the primary one is rate limited."""
    path = os.path.join(out_dir, f"{scene['id']}.mp3")
    lock = os.environ.get("UCXP_TTS_LOCK_VOICE") == "1"
    for attempt in range(20):
        v = voice if lock else (VOICES[min(attempt // 4, len(VOICES) - 1)] if attempt >= 4 else voice)
        try:
            comm = edge_tts.Communicate(scene["narration"], v, rate="-10%")
            await comm.save(path)
            if os.path.getsize(path) > 1024:
                if v != voice:
                    print(f"  ({scene['id']} fell back to {v})")
                return path
        except Exception as exc:  # network flake, rate limit, connection reset
            print(f"  retry {attempt + 1} for {scene['id']}: {type(exc).__name__}")
        await asyncio.sleep(4 + attempt * 3)
    raise SystemExit(f"could not synthesise {scene['id']}")

def duration(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=nw=1:nk=1", path],
        capture_output=True, text=True, check=True).stdout.strip()
    return round(float(out), 3)

async def main():
    meta = {}
    only = set(filter(None, (os.environ.get("UCXP_TTS_ONLY") or "").split(",")))
    for scene in cfg["scenes"]:
        if only and scene["id"] not in only:
            continue
        path = await render(scene, cfg["voice"])
        meta[scene["id"]] = {"audio": path, "duration": duration(path), "title": scene["title"]}
        print(f"{scene['id']}: {meta[scene['id']]['duration']}s")
    dpath = os.path.join(out_dir, "durations.json")
    existing = json.load(open(dpath)) if os.path.exists(dpath) else {}
    existing.update(meta)
    json.dump(existing, open(dpath, "w"), indent=2)
    print("total:", round(sum(m["duration"] for m in meta.values()), 1), "s")

asyncio.run(main())
