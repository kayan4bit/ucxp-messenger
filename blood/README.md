# UCXP Messenger — Blood Native v8 app

This folder is the native Android app. The screens, state, network calls and
navigation are written in Blood (`blood/src/*.blood`) and run on Blood Native
Plasma. Version 8 adds the full messenger inside this app: end-to-end
encrypted chats, files, voice calls and video calls, all from the one
**UCXP Messenger** launcher.

- Package: `space.z.ucxp.messenger`
- Version: `8.0.0`, build `800` (upgrades v7.0.0, build 700)
- Toolchain: Blood `0.0.28`, Blood Native `01ffab73441025663b8a2c9824f96c3660292f45`
  (newest upstream, built with the compact profile: full LTO, R8, stripped
  native libraries)
- Output: `download/UCXPMESSENGER-Blood-Native.apk`
- The v7 hybrid APK (`release/v7.0.0/UCXPMESSENGER-APK-V7.apk`) is replaced by
  this build: it uses the same package id and a higher version code.

## What the app does

- **Sign in** against the UCXP HTTPS API. Wrong details, rate limits, bans,
  and locked accounts show plain messages.
- **Two-factor sign-in**: asks for the 6-digit code when the server requests
  it. A wrong or expired code returns to sign in for a fresh challenge.
- **Keystore session**: the session token is sealed with the Android Keystore
  through Plasma's `secure` module. The password is never stored.
- **Full messenger (built-in)**: the **Messenger** tab opens the UCXP web
  messenger on the one fixed HTTPS origin in a native WebView panel. It has
  every chat feature of the web app: read and send end-to-end encrypted text,
  photos, files, reactions, polls, secret ink, burn-after-read messages,
  global and in-chat search, voice notes, and **voice and video calls**
  (WebRTC, including group calls). The panel stays mounted while you use
  other Blood tabs, so a call or ring is not cut off. Load failures show a
  plain Blood error page with a **Try again** button.
- **Conversations**: list from `/api/conversations`, local search by title,
  handle, member, or topic, unread-only filter, and a detail view with members
  and latest activity. A conversation can open straight into the messenger.
- **Message activity**: opening a conversation calls
  `GET /api/conversations/{id}/messages?limit=50` with the Bearer token and
  lists the newest senders, kinds and times. Message text is read in the
  messenger. Conversation ids must pass `valid_id` before use; stale replies
  are ignored; an expired session signs out.
- **Account**: profile, server status, endpoint, open the messenger, sign out.
  Sign out also clears the messenger's web session and cookies.
- **Security**: list signed-in sessions, revoke one after a confirmation, or
  revoke all other sessions.
- **QR link scanner**: uses the Blood Native camera module (`ExpoCamera`) to
  scan a QR code. Only plain links on `https://ucxpmessenger-67kj.zai-ai.site`
  are accepted. Other codes show an error. Camera frames never leave the phone.
- **Offline recovery**: keeps the session when the phone has no connection and
  offers retry or a local sign-in reset.

## How the messenger is mounted (honest design)

Blood Native has no WebCrypto, WebSocket or WebRTC runtime. The site's
end-to-end encryption (P-256, ML-KEM-1024, ratchets, composite seals) and
WebRTC calls therefore run in Android's WebView engine, which has those
primitives. That engine is wrapped in one small, audited host class,
`android-src/WebPanel.java`, compiled into the same APK:

- one hard-coded origin, `https://ucxpmessenger-67kj.zai-ai.site`; other links
  open in the phone browser;
- no JavaScript bridge is exposed to pages and no script is injected;
- file access, content access, popups, mixed content and WebView debugging
  are off;
- camera and microphone are granted to that origin only, after the normal
  Android permission prompt, and only during a call or voice-note recording;
- the file picker is forwarded for photo and file attachments.

All app logic around it stays in Blood: sign in, tabs, the conversation
directory, message activity, scanner, account, session management, error
handling and sign-out. The audit script checks that WebView code exists only
in this overlay and that the Blood source stays free of bridge APIs.

## Permissions

| Permission | Why |
|---|---|
| `INTERNET` | Call the UCXP HTTPS API and load the messenger |
| `ACCESS_NETWORK_STATE` | Network status supplied by the Plasma host |
| `CAMERA` | Read QR codes on the Scan screen and show your camera in video calls |
| `RECORD_AUDIO` | Microphone for voice and video calls and voice notes |

The app does not request location, contacts, storage, or notification
permissions.

## Build

From the repo root:

```bash
bash scripts/blood-apk-build.sh
python3 scripts/blood-audit.py
```

The build script clones Blood Native at the pinned commit into
`.blood-native-upstream/`, installs Blood `0.0.28` into `.blood-home/` when
missing, patches the app ID, launcher icon and the small host hooks into the
upstream build, compiles `blood/android-src/*.java` with the host, builds with
Blood Native Plasma, aligns the APK, signs it with `ucxp-release.keystore`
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

- `src/model.blood` — JSON models, API and messenger origins, text/link/token helpers.
- `src/main.blood` — state, messages, network triggers, all screens, built-in messenger tab.
- `src/tests.blood` — 19 core Blood tests (includes message activity).
- `src/tests_features.blood` — 13 tests for the v3 modules.
- `src/tests_messenger.blood` — 5 tests for the v8 built-in messenger panel.
- 20 v3 helper modules (all pure Blood): `search_rank`, `command`, `redact`,
  `mentions`, `links`, `digest`, `handles`, `totp`, `dates`, `texttrim`,
  `filters`, `session_guard`, `backoff`, `password_hint`, `ring`, `paging`,
  `contrast`, `policy`, `snippets`, `dotmatrix`.
- `android-src/WebPanel.java` — the vetted WebView panel for the full messenger.
- `src/package.blood` — Plasma package manifest.
- `plasma.name`, `plasma.json` — app slug, version, camera and microphone purposes.
- `android-res/` — adaptive launcher icon resources used by the build script.

## Honest limits

- The messenger's encryption and calls run in the Android WebView, not in
  Blood code. The site's E2EE protocol is not ported to Blood. The Blood
  screens do not decrypt or send messages themselves; they show envelopes.
- WebRTC media is peer-to-peer, so a call needs a direct route or an operator
  TURN relay (`UCXP_TURN_URL`). Background ringing depends on the WebView's
  socket staying alive; there is no background call service in this build.
- The APK supports Android 9+ on `arm64-v8a` only.
- No Android device or emulator was available. The APK was verified by build,
  37 Blood tests, 40 audit checks, manifest inspection, DEX inspection and
  signature checks, but it was not installed or viewed on a screen. Check the
  UI, WebView sign-in, camera/microphone prompts and a real call on a phone
  before relying on it.
- The website is still Next.js/TypeScript. Its conversation list filter,
  ordering, global message search and in-chat search run in a Blood
  WebAssembly module (`blood-site/`, `public/blood/ucxp-list.wasm`), and the
  site uses a Nothing OS dot-matrix theme.

See `docs/BLOOD-NATIVE-V8.md` for v8 verification output and limits,
`docs/HYBRID-V7.md` and `docs/HYBRID-V6.md` for earlier notes, and
`docs/BLOOD-NATIVE-V2.md` for the original audit notes.
