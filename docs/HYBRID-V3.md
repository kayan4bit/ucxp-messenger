# UCXP Messenger v3 hybrid APK (Blood Native + website in Blood WASM)

## Deliverables

| Item | Value |
|---|---|
| Full APK v3 | `download/UCXPMESSENGER-APK-V3.apk` (release copy: `release/v3.0.0/UCXPMESSENGER-APK-V3.apk`) |
| Requested-name copy | `download/UCXPMESSENGER APK V3.apk` (same bytes) |
| SHA-256 | `a3b7ec3173bc97a51b15a02e476eef7758aeaf03be46f835d810622a01c9afba` |
| Size | 4,620,323 bytes (about 4.4 MiB) |
| Package | `space.z.ucxp.messenger` |
| Version | `3.0.0`, versionCode `301` (upgrades hybrid v2 build 202) |
| Pure-Blood APK v3 | `download/UCXPMESSENGER-Blood-Native.apk` — version `3.0.0`, versionCode `300`, 742,320 bytes, SHA-256 `a07898e8bf6fdd9e188a2ebbafa4319eb3448e2bf5d6ee3a53d5d43b622d1a0e` |
| Signing | APK Signature Scheme v2, original v1 release key, cert SHA-256 `c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6` |
| Hybrid build | `bash scripts/full-apk-build.sh` |
| Pure-Blood build | `bash scripts/blood-apk-build.sh` |

The APK is committed at `release/v3.0.0/UCXPMESSENGER-APK-V3.apk` so the
`Publish APK release` GitHub Actions workflow can attach it to the
`v3.0.0` GitHub Release with the workflow's built-in token. No token or
signing secret is stored in the repository; the keystore and
`android/keystore.properties` stay gitignored.

## App architecture (unchanged from v2, expanded in Blood)

1. **Blood Native app — launcher `UCXP Messenger`**
   (`dev.bloodnative.tour.MainActivity`). Logic in `blood/src/*.blood`,
   compiled with Blood `0.0.28` and Blood Native Plasma (`7a3a2e9`).
   Sign-in with TOTP, Keystore-sealed session, conversation directory with
   search and unread filter, account, session revocation, sign-out, camera QR
   scanner, and a button that opens the full messenger in-app with
   `ucxp-full://open`.
2. **Original web engine — launcher `UCXP Full`**
   (`space.z.ucxp.messenger.MainActivity`, Capacitor shell) loading the live
   HTTPS site. It keeps the original E2EE, calls, microphone/camera,
   notifications, full-screen call UI and keep-alive services.

### 20 new Blood Native modules (v3)

`search_rank`, `command`, `redact`, `mentions`, `links`, `digest`, `handles`,
`totp`, `dates`, `texttrim`, `filters`, `session_guard`, `backoff`,
`password_hint`, `ring`, `paging`, `contrast`, `policy`, `snippets`,
`dotmatrix`. Their tests live in `blood/src/tests_features.blood`
(13 test blocks). The app palette in `Look.make()` now uses the Nothing OS
black / white / red colours.

## Website changes in v3

- **Conversation list in Blood WebAssembly.** `blood-site/src/main.blood`
  (namespace `ucxp_list`) filters, searches and orders the conversation list.
  It builds to `public/blood/ucxp-list.wasm` via
  `bash scripts/blood-site-build.sh`. The TS wrapper `src/lib/blood-list.ts`
  loads it once in the browser and falls back to identical TypeScript rules
  if WASM is unavailable. `tests/blood-list-engine.ts` compares 56 filter and
  search cases against the reference rules.
- **Nothing OS dot-matrix theme.** `src/app/nothing-os.css` overrides every
  skin token to pure black, white ink and red accent, adds the dot grid,
  dotted borders and pill controls, and maps the fixed Tailwind colours used
  by marketing/legal pages. `landing.module.css` and `auth.module.css` have
  Nothing OS overrides. Doto and Space Mono are self-hosted in
  `public/fonts/` with their OFL licence files. `layout.tsx` now defaults to
  the dark dot-matrix surface and `themeColor #000000`.
- **Not done:** deleting every existing UI file and rewriting the whole
  website in Blood. Blood targets native/WASM and has no DOM, WebCrypto,
  WebSocket or WebRTC layer; removing the TypeScript UI and E2EE client would
  break the working messenger. The site stays workable with E2EE intact, and
  the list engine is real Blood code running in the browser.

## Verification run

- `bash scripts/full-apk-build.sh`: Gradle `BUILD SUCCESSFUL`; Blood Native
  build ok; `download/UCXPMESSENGER-APK-V3.apk` sha256 matches the release copy.
- `aapt2 dump badging`: package `space.z.ucxp.messenger`, version `3.0.0`
  (301), target SDK 37, label `UCXP Messenger`, launchers `UCXP Messenger`
  (Blood) and `UCXP Full`, native code `arm64-v8a`.
- `apksigner verify`: verifies with APK Signature Scheme v2; cert SHA-256 is
  `c489ffa6…04a6`.
- APK contains `lib/arm64-v8a/libbloodapp.so`, `libbloodnative.so`,
  `liblayout.so`; manifest has `allowBackup=false`,
  `usesCleartextTraffic=false`, `ucxp-full://open`.
- Permissions: `INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA`, `RECORD_AUDIO`,
  `MODIFY_AUDIO_SETTINGS`, `USE_FULL_SCREEN_INTENT`, `VIBRATE`, `WAKE_LOCK`,
  `FOREGROUND_SERVICE*`, `POST_NOTIFICATIONS`, plus Capacitor's package-scoped
  receiver permission. No location, contacts, SMS or storage.
- Pure-Blood v3: `python3 scripts/blood-audit.py` — 40/40 checks passed
  (version 3.0.0, build 300, same signing key, permissions INTERNET +
  NETWORK_STATE + CAMERA only).
- Blood checks: `blood check` ok; `blood test 'app.'` — 29 passed, 0 failed.
- Website: `npx tsc --noEmit` exit 0; `npm run build` completed; Blood WASM
  module build and tests passed (4 Blood tests, 56 JS comparisons).
- Build-script fixes: `full-apk-build.sh` now checks APK entries through a
  file (no `pipefail`/SIGPIPE race) and accepts both build-tools 36 and 37
  certificate output formats.

## Limits and not verified

- **No Android device or emulator.** The APK was not installed or run.
  Screens, E2EE send/decrypt, calls, camera, microphone, notifications, the
  Blood launcher inside the hybrid, and the GitHub Release workflow were not
  exercised on a device or in a browser here.
- **E2EE and calls remain in the web engine.** Blood Native still does not
  send or decrypt E2EE messages itself; it opens `ucxp-full://open`.
- **Website UI was not viewed in a browser during this build.** It passed
  typecheck, production build and the WASM comparison test.
- **GitHub Release:** created by `.github/workflows/release-apk.yml` from the
  committed signed APK when the branch is pushed. Check the repository's
  Releases page for `v3.0.0`; if Actions is disabled or token permissions are
  restricted, publish `release/v3.0.0/UCXPMESSENGER-APK-V3.apk` manually.
