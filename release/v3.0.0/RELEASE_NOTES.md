# UCXP Messenger v3.0.0

Signed Android APK: the Blood Native shell plus the full encrypted web messenger in one app.

| Item | Value |
|---|---|
| Asset | `UCXPMESSENGER-APK-V3.apk` |
| Size | 4,620,323 bytes (4.4 MiB) |
| SHA-256 | `a3b7ec3173bc97a51b15a02e476eef7758aeaf03be46f835d810622a01c9afba` |
| Package | `space.z.ucxp.messenger` |
| Version | `3.0.0`, versionCode `301` |
| Signing certificate SHA-256 | `c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6` |
| Platform | Android 9+, `arm64-v8a` |

## What is new in v3

- **Blood Native main app.** 20 new Blood modules add search ranking, slash commands, secret masking, mention scanning, link policy, unread digest, username rules, TOTP helpers, date helpers, UTF-8-safe text trimming, search operators, session expiry labels, retry guidance, password hints, progress/paging helpers, contrast checks, navigation policy, quick replies and dot-matrix pieces. `blood check` passes and 29 Blood tests pass.
- **Website logic in Blood.** The website conversation list filter, search and ordering now run in a Blood WebAssembly module (`public/blood/ucxp-list.wasm`, source `blood-site/`). The JS-side test compares 56 cases against the old rules. If WebAssembly cannot load, the same rules run in TypeScript, so the list keeps working.
- **Nothing OS dot-matrix theme.** The website and the Blood Native app now use black, white, red, dot-matrix display type and mono body type. The site self-hosts Doto and Space Mono (SIL OFL, license files in `public/fonts/`). The E2EE, vault, API and crypto code is unchanged.
- **Security.** No new Android permissions. `allowBackup=false`, cleartext HTTP off, release key kept out of the repo, links restricted to the UCXP origin, token/ID validation unchanged. The hybrid app keeps the original E2EE, calls, camera, microphone and notification bridge.
- **Build fixes.** Fixed the APK verify step on build-tools 37 (certificate line format and a pipefail/SIGPIPE issue in the library check).

## Install

1. Download `UCXPMESSENGER-APK-V3.apk`.
2. Allow install from the browser or Files app when Android asks.
3. Open it. The `UCXP Messenger` launcher is the Blood Native app. Its conversation screen opens `UCXP Full`, the complete web messenger, inside the same app for E2EE messages, calls, voice notes and notifications.

Upgrading from v1/v2 keeps the same signing key. If v2 is already installed, this build (versionCode 301) installs over it.

## Checks done

- Hybrid Gradle release build: `BUILD SUCCESSFUL`; APK signature verifies with the original release key.
- `aapt2`: package `space.z.ucxp.messenger`, version `3.0.0` (301), target SDK 37, `arm64-v8a`, both launchers present, Blood libraries present, `allowBackup=false`, `usesCleartextTraffic=false`.
- Pure-Blood v3 APK (`UCXPMESSENGER-Blood-Native.apk`, build 300): 40/40 audit checks pass.
- Blood: `blood check` ok; `blood test 'app.'`: 29 passed, 0 failed.
- Website: `npx tsc --noEmit` exit 0; `npm run build` completed; Blood WASM test passed (56 comparisons).
- Blood site WASM SHA-256: `6c04d6f67ac393ea8902a0eab37432a5583ce5891a2b23253ec918169bfb975d`.

## Not verified

- No Android phone or emulator was available. The APK was not installed. Screens, E2EE send/decrypt, calls, microphone, camera, notifications and the Blood Native launcher inside the hybrid APK were not exercised at runtime.
- The website was built and typechecked, but the new theme was not reviewed in a browser here.
- A full rewrite of the website UI and E2EE client in Blood was not done: Blood compiles to native/WASM and has no DOM, WebCrypto, WebSocket or WebRTC layer. Moving the list engine to Blood WASM and reskinning the UI is what v3 delivers without breaking the working site.
