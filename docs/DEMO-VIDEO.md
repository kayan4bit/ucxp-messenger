# Demo video — how this cut was produced

The investor/demo recording at `public/demo/ucxp-demo.mp4` (also served by the marketing site at `/demo/ucxp-demo.mp4`) is generated from the running application. Nothing in it is a mockup:
every frame is a screenshot of the app talking to the seeded file vault, and the narration is
synthesised from `scripts/demo-video/scenes.json`.

Current cut: **3:23**, 6 scenes, 3.6 MB (1280x720, 400 kbps) at `public/demo/ucxp-demo.mp4` (served at
`/demo/ucxp-demo.mp4`, poster `public/demo/ucxp-demo-poster.jpg`). The older 55 s
recording stays at `docs/media/ucxp-demo.mp4` for the README link.

## Pipeline

```
scripts/demo-video/scenes.json     narration + scene titles (single source of truth)
scripts/demo-video/narrate.py      neural TTS (male, en-US) → /tmp/demo/audio/*.mp3 + durations.json
scripts/demo-video/seed.mjs        creates the cast (ava, ben, alex@acme) if missing, idempotent
scripts/demo-video/auth-states.mjs logs in once per persona → /tmp/demo/states/*.json
scripts/demo-video/shots.mjs       1920x1080 stills of the real UI → /tmp/demo/shots/
scripts/demo-video/assemble.py     Ken Burns clips + narration → final MP4
```

Why stills rather than a screen recording: Playwright's video writer needs its own `ffmpeg`
download, and a 30 fps capture of a scrolling page is both heavier and softer than a slow push on a
1:1 screenshot. The zoom pass runs on a 2400x1350 upscale and crops back to 1920x1080, so the UI
stays pin-sharp and the motion is perfectly smooth.

## Reproduce

```bash
# 1. app running with the demo data
node scripts/serve.mjs                       # or the standalone server on :7861

# 2. narration (writes /tmp/demo/audio, prints a duration per scene)
python3 scripts/demo-video/narrate.py /tmp/demo/audio
#    UCXP_TTS_ONLY=05-teams re-renders one scene; UCXP_TTS_LOCK_VOICE=1 forbids voice fallback

# 3. login states + stills
node scripts/demo-video/auth-states.mjs /tmp/demo/states
node scripts/demo-video/shots.mjs /tmp/demo/shots /tmp/demo/states

# 4. assembly
python3 scripts/demo-video/assemble.py public/demo/ucxp-demo.mp4
```

Editing the script: change `scenes.json`, re-run steps 2 and 4. Scene length is driven by the
narration duration, so the picture never drifts out of sync with the voice.

## Honesty notes

- The narrator voice is synthetic (edge-tts, `en-US-AndrewNeural`) — not a person.
- The thread on screen is real: `scripts/demo-video/seed.mjs` creates two consumer accounts and one
  team workspace, both accounts then send their lines through the app, and the stills are captured
  from that conversation.
- The recording device had no keys, so it passes the same "Unlock your vault" screen a returning
  user sees; `unlockVault()` in `lib.mjs` fills it, nothing is bypassed.
- The clip does not claim end-to-end encryption beyond what `docs/ENCRYPTION.md` and
  `docs/SECURITY-PROPERTIES.md` document. The "sealed on your device" line refers to the existing
  client-side sealing path, and the known limits are listed in those documents.

## Narration revision (2026-12-23)

`scenes.json` was rewritten as a sharper six-beat cut (481 words): a cold open
about verification instead of trust, a concrete signup beat, the new message
edit flow folded into the realtime scene, a privacy beat built on deletion and
session revocation, the team wall, and a close about the sealed vault and the
multi-host build. Scene ids are unchanged, so `shots.mjs` / `record.mjs` keep
their action scripts.

The checked-in `public/demo/ucxp-demo.mp4` still carries the OLD narration —
re-render it before publishing:

```bash
python3 scripts/demo-video/narrate.py /tmp/demo/audio      # new audio + durations.json
BASE_URL=http://127.0.0.1:3000 node scripts/demo-video/record.mjs
python3 scripts/demo-video/assemble.py                     # writes public/demo/ucxp-demo.mp4
```

This needs Playwright + Chromium and ffmpeg, which are not installed in every
build environment; the repository copy was not re-rendered here.
