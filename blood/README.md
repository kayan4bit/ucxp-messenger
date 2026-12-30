# UCXP Messenger — Blood Native v3 app

This folder is the native Android app. All app logic is written in Blood
(`blood/src/*.blood`) and runs on Blood Native Plasma, with no WebView and no
JavaScript inside this activity.

- Package: `space.z.ucxp.messenger`
- Version: `3.0.0`, build `300` (upgrades v2.0.0, build 201)
- Toolchain: Blood `0.0.28`, Blood Native `7a3a2e93d87ebdb7ffcd66c601866597b0e2fa0e`
- Pure-Blood output: `download/UCXPMESSENGER-Blood-Native.apk`
- Hybrid full APK: `download/UCXPMESSENGER-APK-V3.apk` (version 3.0.0, build 301)
  (same bytes as `download/UCXPMESSENGER APK V3.apk`). It wraps this app and
  the original full web messenger; see `docs/HYBRID-V3.md`.

## What the app does

- **Sign in** against the UCXP HTTPS API. Wrong details, rate limits, bans,
  and locked accounts show plain messages.
- **Two-factor sign-in**: asks for the 6-digit code when the server requests
  it. A wrong or expired code returns to sign in for a fresh challenge.
- **Keystore session**: the session token is sealed with the Android Keystore
  through Plasma's `secure` module. The password is never stored.
- **Conversations**: list from `/api/conversations`, local search by title,
  handle, member, or topic, unread-only filter, and a detail view with members
  and latest activity. A message panel states clearly that encrypted message
  text is not readable in this build and offers the web messenger.
- **Account**: profile, server status, endpoint, open web messenger, sign out.
- **Security**: list signed-in sessions, revoke one after a confirmation, or
  revoke all other sessions.
- **QR link scanner**: uses the Blood Native camera module (`ExpoCamera`) to
  scan a QR code. Only plain links on `https://ucxpmessenger-67kj.zai-ai.site`
  are accepted. Other codes show an error. Camera frames never leave the phone.
- **Offline recovery**: keeps the session when the phone has no connection and
  offers retry or a local sign-in reset.

## Permissions

| Permission | Why |
|---|---|
| `INTERNET` | Call the UCXP HTTPS API |
| `ACCESS_NETWORK_STATE` | Network status supplied by the Plasma host |
| `CAMERA` | Read QR codes on the Scan screen only |

The app does not request microphone, location, contacts, storage, or
notification permissions. It has no call, voice-note, or push feature that
would need them. Adding unused permissions would weaken trust and privacy.

## Build

From the repo root:

```bash
bash scripts/blood-apk-build.sh
python3 scripts/blood-audit.py
```

The build script clones Blood Native at the pinned commit into
`.blood-native-upstream/`, installs Blood `0.0.28` into `.blood-home/` when
missing, patches the app ID and launcher icon into the upstream build, builds
with Blood Native Plasma, aligns the APK, signs it with `ucxp-release.keystore`
(passwords read from `android/keystore.properties` through environment
variables), and checks the release certificate fingerprint.

Prerequisites, all gitignored: JDK 21 in `.jdk/`, Android SDK platform 36,
build-tools `36.0.0`, NDK `27.1.12297006` in `.android-sdk/`, host `clang` for
`blood test`, and the release keystore files.

Manual checks:

```bash
cd .blood-native-upstream
BLOOD_APP="$PWD/../blood" bash standalone/prepare.sh "$PWD/.build/android/project"
cd .build/android/project
blood check
blood test 'app.'
```

## Files

- `src/model.blood` — JSON models, API origin, text/link/token helpers.
- `src/main.blood` — state, messages, network triggers, all screens.
- `src/tests.blood` — 16 core Blood tests.
- `src/tests_features.blood` — 13 tests for the v3 modules (29 total).
- 20 v3 helper modules (all pure Blood): `search_rank`, `command`, `redact`,
  `mentions`, `links`, `digest`, `handles`, `totp`, `dates`, `texttrim`,
  `filters`, `session_guard`, `backoff`, `password_hint`, `ring`, `paging`,
  `contrast`, `policy`, `snippets`, `dotmatrix`.
- `src/package.blood` — Plasma package manifest.
- `plasma.name`, `plasma.json` — app slug, version, camera permission purpose.
- `android-res/` — adaptive launcher icon resources used by the build script.

## Honest limits

- This build does **not** read or send end-to-end encrypted messages. UCXP
  messages use X3DH, ratchets, and browser crypto (`src/lib/e2ee/`). Plasma
  does not provide WebCrypto, WebSocket, WebRTC, or those E2EE primitives.
  Decrypting in Blood would need a full, audited crypto port first. Sending
  plaintext would be unsafe, so the app does not do it.
- No realtime message updates, calls, voice notes, background service, push
  notifications, or message compose are in this build.
- The APK supports Android 9+ on `arm64-v8a` only.
- No Android device or emulator was available. The APK was verified by build,
  Blood tests, 40 audit checks, manifest inspection, and signature checks, but
  it was not installed or viewed on a screen. Check the UI and camera on a real
  phone before release.
- The website is still Next.js/TypeScript. Its conversation list filter,
  search and ordering now run in a Blood WebAssembly module
  (`blood-site/`, `public/blood/ucxp-list.wasm`), and the site uses a Nothing
  OS dot-matrix theme. The server APIs and E2EE client were not rewritten in
  Blood and stay as they are.

See `docs/HYBRID-V3.md` for v3 verification output and limits, and
`docs/BLOOD-NATIVE-V2.md` for the earlier 40-check audit notes.
