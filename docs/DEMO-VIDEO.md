# Demo video — how this cut was produced

The investor/demo recording at `public/demo/ucxp-demo.mp4` (also served by the marketing site at `/demo/ucxp-demo.mp4`) is generated from the running application. Nothing in it is a mockup:
every frame is a screenshot of the app talking to the seeded Postgres database, and the narration is
synthesised from `scripts/demo-video/scenes.json`.

## Pipeline

```
scripts/demo-video/scenes.json     narration + scene titles (single source of truth)
scripts/demo-video/narrate.py      neural TTS (male, en-US) → /tmp/demo/audio/*.mp3 + durations.json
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
- The two-device conversation is a real second session signing in as another seeded account and
  sending over the socket relay; the stills are captured after that message has landed.
- The clip does not claim end-to-end encryption beyond what `docs/ENCRYPTION.md` and
  `docs/SECURITY-PROPERTIES.md` document. The "sealed on your device" line refers to the existing
  client-side sealing path, and the known limits are listed in those documents.
