# PRIVACY SYSTEM — IMPLEMENTATION & HONEST LIMITATIONS

_Implements the "AI Privacy & Protection System" master request (Part 1 faces,
Part 2 capability matrix, Part 3 central dashboard). This file states exactly
what is real, what is partial, and what the web platform cannot do._

## 1. What is implemented and verified (real, tested)

### Face privacy — pictures
- On-device MediaPipe BlazeFace detection (self-hosted `/public/mediapipe`,
  no CDN, CSP `wasm-unsafe-eval` scoped to WASM only).
- FaceEditor modal on every image attach (when enabled): AI boxes + per-face
  toggles + manual drag boxes + blur/pixelate/solid + strength 1-10 + undo
  stack + low-confidence warning + metadata findings panel + GPS send-gate.
- Export = canvas re-encode ⇒ anonymized AND metadata-free; original file
  untouched until confirm.
- Engine health check in the dashboard boots the real detector — verified
  `FACE ENGINE: READY` in-browser (2026-11-25, Chromium 158).

### Face privacy — video files
- Full pipeline: decode → per-frame detect (async, non-blocking) + IoU tracker
  (consistent blur, grace period for leaving faces) → canvas render → capture
  + WebAudio-passthrough audio (A/V sync) → MediaRecorder (VP9/VP8+opus)
  → recheck pass sampling the OUTPUT (8 frames) with honest warnings.
- Wired into the big-file attach flow (opt-out in Privacy Center).

### Face privacy — live calls
- `attachCallAnonymizer` interposes canvas between camera and RTCPeerConnection;
  peers receive only the processed stream; raw track parked (never stopped) so
  toggling is instant and never re-prompts.
- In-call privacy menu: master switch (works mid-call), fail-closed (cover
  frame after 1.5 s without detection), live stats (engine state, detection
  fps, face count), per-face exclusions, mode/strength.
- Fail-visible badge `[FACES::n BLURRED|DEGRADED|PRIVACY HOLD]` in the overlay.
- Camera flip re-routes the new lens through a fresh anonymizer (no raw leak).

### Metadata
- Real binary inspectors: JPEG APPn/Exif/TIFF (incl. GPS IFD, device tags),
  PNG chunks (tEXt/eXIf/tIME), WebP (EXIF/XMP/ICCP) → severity-ranked findings
  shown pre-send; strip = canvas re-encode (guaranteed).
- Default-on for chat images; GIFs bypass (animation preservation — honest note).

### Text privacy
- PII guard pre-send: emails, phones, Luhn-validated cards, IBAN, SSN/BSN
  shapes, API keys, private-key blocks, password fields.
- Link safety: punycode, IP hosts, credential-embedded URLs, shorteners,
  brand-lookalike domains, entropy, plain-HTTP.
- Findings modal with KEEP EDITING / SEND ANYWAY / REDACT+SEND (span masking).

### Server-enforced gates (20/20 harness pass)
blocks (messages/DMs/groups/contacts/calls/statuses, both directions),
whoCanMessage, whoCanCall, whoCanInvite, searchVisible,
showAvatar/showOnline/showLastSeen stripping, TOTP end-to-end (independent
RFC 6238 implementation as oracle).

### Dashboard (Part 3)
14 sections, live engine health check, honest coverage counters
(ON/MANAGED/PARTIAL/UNAVAILABLE/PLANNED), one-tap presets (STANDARD/HIGH/
MAX PRIVACY), audience selectors, block list management, TOTP setup,
permission dashboard (live navigator.permissions), activity history
(security events), full feature matrix with per-row enforcement notes.

## 2. Honest limitations (NOT hidden)

1. **Screenshot protection/notifications** — browsers do not expose OS capture
   events; the Privacy Curtain (blur on focus loss) is deterrence, not a block.
2. **Copy-paste / download restriction / recording prevention** — impossible on
   the web; marked `unavailable` in the registry instead of faked.
3. **OCR-based detection** (documents/addresses/plates/QR/screens in images &
   videos) — `planned`; needs a text-recognition model not yet bundled.
4. **Background replacement/blur in calls** — `planned` (segmentation model).
5. **Video trimming** — anonymize-first workflow; trimming the anonymized
   output is protected, trimming the raw file is outside the app's reach.
6. **Video metadata** — the anonymized re-encode drops container metadata;
   sending a video WITHOUT anonymization keeps (encrypted) original metadata.
7. **Face detection quality** — BlazeFace is short-range; side profiles and
   distant faces may score low (surfaced by the low-confidence warning rather
   than silently dropped). Sensitivity is user-adjustable 0.2–0.8.
8. **Performance** — detection is GPU-delegated where available; on weak
   devices the video pipeline runs slower than realtime (progress is shown,
   never faked).
9. **Passkeys** — implemented track requires a platform authenticator; in
   sandboxed/preview contexts WebAuthn may be unavailable (TOTP is primary).
10. **erkama variant** — the unwired legacy UI does not include the privacy
    system (drift is documented; the live ucxp surface is fully covered).

## 3. AI/data guarantees (architecture-level, not toggle-level)

- No conversation content is readable by the server (E2EE) — nothing to train on;
  no ML training pipeline exists anywhere in the codebase.
- No biometric identities: detection boxes are transient, in-memory, discarded
  with the editor/call session.
- All analysis runs in the user's browser; the self-hosted model makes zero
  network AI calls (verifiable in the CSP + network tab).
- Every optional AI feature has a real off switch wired to the pipelines.
