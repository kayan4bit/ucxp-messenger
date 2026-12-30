# UCXP Messenger v2 hybrid APK (Blood Native + original web engine)

## Deliverable

| Item | Value |
|---|---|
| APK | `download/UCXPMESSENGER-APK-V2.apk` |
| Copy with requested name | `download/UCXPMESSENGER APK V2.apk` |
| SHA-256 | `5d563d2472136ae5f9d132d3f277e6b91e736a499242652de2313bf511c69c1f` |
| Size | 4,620,323 bytes (about 4.4 MiB) |
| Package | `space.z.ucxp.messenger` |
| Version | `2.0.0`, versionCode `202` (upgrades the pure-Blood build `201`) |
| ABIs | `arm64-v8a` (shared with Blood libs) |
| Signing | APK Signature Scheme v2, v1 release key, cert SHA-256 `c489ffa6…04a6` |
| Build | `bash scripts/full-apk-build.sh` |

## How the hybrid works

The APK has two activities in one package and one signature:

1. **Blood Native app — primary launcher `UCXP Messenger`** (`dev.bloodnative.tour.MainActivity`).
   Its logic is `blood/src/main.blood` + `model.blood`, compiled with Blood `0.0.28`
   and Blood Native Plasma (`7a3a2e9`). It provides the native sign-in with
   TOTP, Keystore-sealed session, conversation directory with search/unread
   filter, account, session revocation, sign-out, and camera QR scanner. It
   carries its own adaptive blood-drop icon. It is the native app that starts
   when the user taps the main UCXP icon.
2. **Original web engine — `UCXP Full`** (`space.z.ucxp.messenger.MainActivity`,
   Capacitor shell). It loads the live HTTPS website
   (`https://ucxpmessenger-67kj.zai-ai.site`) with the existing WebView
   hardening and keeps the original E2EE cryptography, calls, microphone,
   notifications, full-screen call screen and keep-alive services unchanged.
   The Blood screens open it in-app with `cmds.open_url("ucxp-full://open")`.

So E2EE, WebRTC calling, microphone, push-style notifications and background
keep-alive stay in their original TypeScript/browser implementation. Blood
Native owns the main app shell where Blood can do the job safely.

The website code was **not rewritten in Blood**. The website files and API are
unchanged; the Next.js server, Prisma schema and TypeScript E2EE client remain
the working "normal stack". `npx tsc --noEmit` passes (after the normal Prisma
client generate).

## Permissions requested

`INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA`, `RECORD_AUDIO`,
`MODIFY_AUDIO_SETTINGS`, `USE_FULL_SCREEN_INTENT`, `VIBRATE`, `WAKE_LOCK`,
`FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE`,
`FOREGROUND_SERVICE_CAMERA`, `FOREGROUND_SERVICE_MICROPHONE`,
`POST_NOTIFICATIONS` (plus Capacitor's package-scoped
`DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`). No location, SMS, contacts or
storage permissions.

## Verification run

- Gradle `assembleRelease`: **BUILD SUCCESSFUL** (1m 33s).
- `aapt2 dump badging`: package `space.z.ucxp.messenger`, version `2.0.0`
  (202), target SDK 37, label `UCXP Messenger`, two launcher entries
  (`UCXP Full` and `UCXP Messenger`), native code `arm64-v8a`.
- `apksigner verify`: verifies; signature digest matches the v1 release key
  (`c489ffa6…04a6`).
- APK contains `lib/arm64-v8a/libbloodapp.so`, `libbloodnative.so` and
  `liblayout.so`.
- Manifest: both activities present; `allowBackup=false`;
  `usesCleartextTraffic=false`; `plasma.modules=enabled,ExpoCamera`;
  `ucxp-full://open` intent filter present.
- `blood check`: ok. `blood test 'app.'`: 16 passed, 0 failed (includes the
  new test that the conversation screen opens `ucxp-full://open`).
- `npx tsc --noEmit`: exit 0.
- No website source files changed.

## Limits and not done

- **Not installed or run on a phone or emulator.** No Android device is
  available in this workspace. Build, manifest, signature, Blood tests and
  TypeScript check passed, but screens, E2EE send/decrypt, calls, camera and
  notifications were not exercised at runtime. Test on a real phone first.
- **The main Blood app still does not send/decrypt E2EE messages itself.**
  It opens the original full messenger inside the same APK for that. Sending
  or decrypting in Blood would need a full audited port of X25519/P-256,
  AES-GCM, ML-KEM-1024 and the ratchet; Blood's standard library here exposes
  AES-GCM/Ed25519 building blocks but not the full website crypto stack, so a
  half-port would risk message loss or plaintext leaks. It was not done.
- **Website rewritten in Blood:** not done. The user asked to keep the website
  workable and use Blood where possible; no website rewrite was attempted
  because a partial Blood server would risk breaking the working site.
- **Audit:** the 40-check `scripts/blood-audit.py` covers the pure-Blood APK
  (`download/UCXPMESSENGER-Blood-Native.apk`). It was not re-run for the
  hybrid APK's manifest (extra permissions/activities). The hybrid was
  checked with the manual `aapt2`/`apksigner` commands above.
- **GitHub release:** a GitHub Release with the APK needs the connected
  repository's release permission. The available Git tool could only push a
  branch/commit and open a PR. The APK is in `download/` (gitignored) and is
  pushed to the branch as a release asset only if the release could be
  created; see the final message for the exact release status.
