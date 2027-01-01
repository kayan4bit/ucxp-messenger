# UCXP Messenger — Blood Native v8.0.0 (APK)

- **APK:** `UCXPMESSENGER-Blood-Native-v8.apk`
- **Package / version:** `space.z.ucxp.messenger`, `8.0.0`, versionCode `800`, target SDK 36, arm64-v8a
- **Size / SHA-256:** 422,832 bytes / `9b6eaac14b263642fe5d955c8750da649bc896b2425cc811d51530536683e7aa`
- **Signing cert SHA-256:** `c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6` (same v1 release key)
- **Upgrade:** replaces v7.0.0 (versionCode 800 > 701); same package id

## What is new

### The Blood Native app now has the full messenger and calls

- New **Messenger** tab inside the Blood Native app with the full UCXP web
  messenger: read and send end-to-end encrypted text, photos, files, reactions,
  polls, secret ink, burn-after-read messages, search, voice notes, and voice
  and video calls (1:1 and group WebRTC).
- The Messenger panel stays mounted while you use the other Blood tabs, so a
  call or ring is not cut off. Failed loads show a native error panel with
  **Try again**; the toolbar has a status dot and **Reload**.
- **Open in messenger** on conversations, empty chat list and Account switches
  straight to the Messenger tab. The dead `ucxp-full://open` link is removed.
- Sign out (and an expired session) clears the token and wipes the messenger's
  cookies and web storage.
- New permissions: `RECORD_AUDIO` for calls and voice notes (camera already
  present for scanning). Location, contacts, storage and notifications are
  still not requested.

### How it works (plain words)

The Blood screens (sign in, two-factor, chats list, message activity, QR
scanner, account, security, tabs, errors) are written in Blood and run on
Blood Native Plasma. The encrypted chat content and calls run in Android's
WebView engine through one small reviewed host panel
(`blood/android-src/WebPanel.java`): one fixed HTTPS origin, no JavaScript
bridge, no script injection, file access and popups off, camera and
microphone only for that origin after the Android prompt. Blood Native has no
WebCrypto or WebRTC runtime, so the site's end-to-end encryption is not ported
to Blood.

### Website — Nothing OS dot-matrix UI pass

- Dot-matrix headings on chat header, details, calls and call takeover.
- Dotted incoming bubbles, outlined outgoing bubbles, dotted composer with red
  focus ring, dotted day/system pills with red dot markers, visible dotted
  column seam.
- Dot-grid call stage, dark call surfaces, white accept button, removed
  aurora/wave layers on this theme.
- Fixed missing `.dot-grid-bg` / `.font-ndot` utilities and light inline
  surfaces (reply strips, forward/schedule modals, security/settings cards,
  notification banners) now use theme tokens.
- Landing: dot texture on cards, red `●●●` after headings, readable theme
  counters, fixed Tailwind borders/rings/hover/text on the black theme.

## Verification

- `bash scripts/blood-apk-build.sh`: exit 0; Blood check ok; 37/37 Blood tests;
  host Java overlay compiled.
- `python3 scripts/blood-audit.py`: 40/40 passed (WebPanel-only WebView check,
  origin allowlist, no JS bridge, permissions, version 8.0.0/800, DEX, signature).
- APK signed with the v1 release key; certificate pin verified.
- Website: `npx tsc --noEmit` clean; `npm run build` exit 0; landing and sign-in
  pages viewed in the browser preview.

## Limits

- End-to-end encryption and WebRTC run in the Android WebView; the Blood
  screens list encrypted envelopes only.
- No Android device or emulator: install, WebView sign-in, message send/read,
  calls, permission prompts and the error panel were not run-tested.
- The APK loads `https://ucxpmessenger-67kj.zai-ai.site`, whose live host
  still serves an older website build until it is redeployed.
- Background ringing relies on the WebView socket staying alive while the app
  is open; calls need a direct route or an operator TURN relay on strict NAT.
