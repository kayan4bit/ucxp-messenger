# UCXP Messenger — Blood Native v7 app

This folder is the native Android app. All app logic is written in Blood
(`blood/src/*.blood`) and runs on Blood Native Plasma, with no WebView and no
JavaScript inside this activity.

- Package: `space.z.ucxp.messenger`
- Version: `7.0.0`, build `700` (upgrades v6.0.0, build 600)
- Toolchain: Blood `0.0.28`, Blood Native `01ffab73441025663b8a2c9824f96c3660292f45`
  (newest upstream, built with the compact profile: full LTO, R8, stripped
  native libraries)
- Pure-Blood output: `download/UCXPMESSENGER-Blood-Native.apk`
- Hybrid full APK: `download/UCXPMESSENGER-APK-V7.apk` (version 7.0.0, build 701)
  (same bytes as `download/UCXPMESSENGER APK V7.apk`). It wraps this app and
  the original full web messenger; see `docs/HYBRID-V7.md`.
- In the hybrid APK the main launcher **UCXP Messenger** opens the full
  encrypted web messenger (website design, real E2EE send/receive). This pure
  Blood app is the second launcher, shown as **UCXP Blood**.

## What the app does

- **Sign in** against the UCXP HTTPS API. Wrong details, rate limits, bans,
  and locked accounts show plain messages.
- **Two-factor sign-in**: asks for the 6-digit code when the server requests
  it. A wrong or expired code returns to sign in for a fresh challenge.
- **Keystore session**: the session token is sealed with the Android Keystore
  through Plasma's `secure` module. The password is never stored.
- **Conversations**: list from `/api/conversations`, local search by title,
  handle, member, or topic, unread-only filter, and a detail view with members
  and latest activity.
- **Message activity**: opening a conversation calls
  `GET /api/conversations/{id}/messages?limit=50` with the Bearer token and
  lists the newest senders, kinds and times. A note states that message text is
  end-to-end encrypted and opens only in the full messenger. Conversation ids
  must pass `valid_id` before use; stale replies are ignored; an expired
  session signs out.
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
- `src/tests.blood` — 19 core Blood tests (includes message activity).
- `src/tests_features.blood` — 13 tests for the v3 modules (32 total).
- 20 v3 helper modules (all pure Blood): `search_rank`, `command`, `redact`,
  `mentions`, `links`, `digest`, `handles`, `totp`, `dates`, `texttrim`,
  `filters`, `session_guard`, `backoff`, `password_hint`, `ring`, `paging`,
  `contrast`, `policy`, `snippets`, `dotmatrix`.
- `src/package.blood` — Plasma package manifest.
- `plasma.name`, `plasma.json` — app slug, version, camera permission purpose.
- `android-res/` — adaptive launcher icon resources used by the build script.

## Honest limits

- This build does **not** decrypt or send end-to-end encrypted messages. It
  lists only message envelopes (sender, kind, time). UCXP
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
  ordering, global message search and in-chat search now run in a Blood
  WebAssembly module (`blood-site/`, `public/blood/ucxp-list.wasm`), and the
  site uses a Nothing OS dot-matrix theme. The server APIs and E2EE client were
  not rewritten in Blood and stay as they are.

See `docs/HYBRID-V7.md` for v7 verification output and limits,
`docs/HYBRID-V6.md` and `docs/HYBRID-V4.md` for earlier notes, and
`docs/BLOOD-NATIVE-V2.md` for the original audit notes.
