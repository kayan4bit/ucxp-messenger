# UCXP Messenger v8.0.0 — Blood Native app with the full messenger and calls

| Item | Value |
| --- | --- |
| Blood Native APK v8 | `download/UCXPMESSENGER-Blood-Native.apk` (gitignored; build with `bash scripts/blood-apk-build.sh`) |
| Package / version | `space.z.ucxp.messenger`, `8.0.0`, versionCode `800`, target SDK 36, arm64-v8a |
| Size / SHA-256 | 422,832 bytes / `9b6eaac14b263642fe5d955c8750da649bc896b2425cc811d51530536683e7aa` |
| Signing key | v1 UCXP release key, cert SHA-256 `c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6` |
| Toolchain | Blood `0.0.28`; Blood Native commit `01ffab73441025663b8a2c9824f96c3660292f45` (compact profile); JDK 21; Android SDK platform 36, build-tools 36.0.0; NDK 27.1.12297006 |
| Permissions | `INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA`, `RECORD_AUDIO` |

## What changed

### The Blood Native app is now the full messenger

- New **Messenger** tab (second of four: Chats, Messenger, Account, Security).
  It hosts the UCXP web messenger on `https://ucxpmessenger-67kj.zai-ai.site/`
  inside an Android WebView panel. It has the full set of main-launcher
  features: end-to-end encrypted chats read and send, photos, files,
  reactions, polls, secret ink, burn-after-read, search, voice notes, and
  voice and video calls (1:1 and group WebRTC).
- The panel stays mounted while you are signed in, even on other tabs, so an
  active call or incoming ring is not cut off when you check Chats, Account
  or Security. It is hidden and releases its space off-tab.
- Failed page loads show a native Blood error panel with **Try again**; the
  toolbar shows Loading / Encrypted chats and calls / Could not load with a
  status dot and a **Reload** button.
- **Open in messenger** on a conversation, on an empty chat list, and on the
  Account tab switches to the Messenger tab. The old `ucxp-full://open` deep
  link (which did nothing in the pure APK) is gone.
- Sign out (and an expired session) clears the token, clears the messenger's
  cookies and web storage through the native `ucxpWeb.clear` call, and
  destroys the panel.
- The Scan button moved to the Chats header; the bottom bar is now Chats,
  Messenger, Account, Security.

### Native host overlay (`blood/android-src/WebPanel.java`)

- One vetted WebView subclass in package `dev.bloodnative.tour`, compiled into
  the same APK by the build script (a small reproducible patch to Blood
  Native's `run.sh`, `Renderer.java` and `MainActivity.java`).
- Loads only the fixed UCXP HTTPS origin. `shouldOverrideUrlLoading` keeps
  same-origin `https` links inside the panel; other `https`/`http`/`mailto`/
  `tel` links open in the phone browser; everything else is blocked.
- No JavaScript bridge, no script injection, no debugging. File access,
  content access, popups (multiple windows), mixed content and file-URL
  access are off. Console messages are dropped. Safe Browsing is on.
- Microphone and camera for `getUserMedia` are granted to the UCXP origin
  only after Android's runtime permission prompt. A denied result denies the
  page request. The file input is forwarded to the system file picker.
- `ucxpWeb.reload` and `ucxpWeb.clear` are handled in `MainActivity.call`;
  `WebPanel.close()` runs when the Blood tree drops the panel
  (`Renderer.discard` / `Renderer.stopMedia`).
- Blood source has no WebView or bridge plumbing. Renderer maps the
  `UCXPWeb` node kind to `WebPanel`, wires `topLoaded` / `topError` to Blood's
  `onLoaded` / `onError` events, and passes the `url` prop.

### Blood app

- `model.blood`: `MESSENGER_URL`, `WebEvent`, `web_error_text` (plain text,
  max 160 bytes, drops markup/control bytes).
- `main.blood`: `web_loading`, `web_loaded`, `web_error` state; `WebLoaded`,
  `WebError`, `WebReload` messages; new tab map (0 Chats, 1 Messenger,
  2 Account, 3 Security); `web_host`, `web_bar`, `web_error_panel`; updated
  login, account, empty-list and conversation text; version footer v8.0.0.
- `plasma.json`: version `8.0.0`, build `800`, camera and microphone purposes
  (keeps `RECORD_AUDIO` and the microphone feature not-required in the
  manifest).
- `tests_messenger.blood`: 5 new Blood tests (mount/URL/hidden off-tab,
  load-error + retry/reload, mounted across tab changes, sign-out clears web
  session, error text hardening). Total Blood tests: 37.

### Website Nothing OS dot-matrix UI pass

- `src/app/nothing-os.css` v8 section: missing `.dot-grid-bg` and `.font-ndot`
  utilities; dot-matrix display type on chat header, details, calls and call
  takeover titles; uppercase mono micro-type for sender names, row times and
  message meta; dotted incoming bubbles with 4px tails corners, outlined
  outgoing bubbles, dotted typing bubble, dotted composer with red focus
  ring, visible dotted column seam, dotted day/system pills with red dot
  markers, dot-grid call stage and dark call surfaces, white accept button,
  hidden aurora/call-wave layers, and Tailwind colour fixes (`text-black/*`,
  `border-black/*`, `ring-black/*`, `bg-black/*`, hover states) that were
  invisible or light on the black theme.
- `landing.module.css` / `themes.module.css`: dot texture on `card3d` and
  `floatCard`, red `●●●` marker after landing headings, and readable counter
  colours on Nothing OS.
- Shell inline light surfaces (reply/edit strips, avatars, forward and
  schedule modals, security/settings cards, notification banners) now use
  the theme tokens `--card`, `--card-strong`, `--track`, `--edge`.

## Verification

- `bash scripts/blood-apk-build.sh`: exit 0. Blood `check` ok, 37/37 tests.
  Host Java overlay compiled with `javac --release 11` (no errors).
- `python3 scripts/blood-audit.py`: 40/40 passed:
  - check 04 now enforces that WebView code exists only in
    `blood/android-src/WebPanel.java` with the origin allowlist, required
    safe settings and forbidden bridge/script APIs; Blood source stays clean.
  - check 30 permissions = `ACCESS_NETWORK_STATE, CAMERA, INTERNET, RECORD_AUDIO`.
  - check 36 `classes.dex` contains `WebPanel` and no Capacitor or
    `addJavascriptInterface`.
  - checks 23/28 `plasma.json` and APK are v8.0.0 / build 800.
- `aapt2 dump badging`: label `UCXP Messenger`, launchable
  `dev.bloodnative.tour.MainActivity`, arm64-v8a, version 8.0.0 (800).
- APK size 422,832 bytes (under 1 MiB); signed with the v1 key; signature
  verified.
- Website: see the website section below for the checks run in this session.

## Limits

- End-to-end encryption and WebRTC run in the Android WebView, not in Blood
  code. The web messenger's E2EE protocol is not ported to Blood. The Blood
  screens list encrypted envelopes only.
- No Android device or emulator: the APK, the WebView panel, permission
  prompts, sign-in inside the WebView, message send/read, calls, the error
  panel and tab switching were not run-tested or viewed on a screen.
- The APK loads the live site, which still serves an older build until the
  host is redeployed. The Freebuff Sites Worker was not deployed or published.
- Background ringing relies on the WebView socket staying alive while the
  app is open; there is no background call service. Calls need a direct route
  or an operator TURN relay (`UCXP_TURN_URL`) on strict NAT networks.
- The v7 hybrid APK remains under `release/v7.0.0/` for history. v8 uses the
  same package id and replaces it on upgrade.
