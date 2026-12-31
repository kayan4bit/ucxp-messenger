# UCXP Messenger v4.0.0

Performance and bug-fix release. E2EE, calls, themes and all existing features
stay in place. No encryption or protocol code was weakened.

## Downloads

| File | What it is | Version | Size | SHA-256 |
| --- | --- | --- | --- | --- |
| `UCXPMESSENGER-APK-V4.apk` | Full hybrid APK (Blood Native launcher + full web messenger) | 4.0.0 (401), arm64-v8a, target SDK 37 | 4,636,747 bytes | `04248caebe3dca91ff22c053fe546a9a75579bf30ffc93dc2d9bd4db2dbacabf` |
| `UCXPMESSENGER-Blood-Native-v4.apk` | Pure-Blood native APK (no WebView) | 4.0.0 (400), arm64-v8a | 754,608 bytes | `b75de999ebf3d5f7e78149d480b8cafd6e8ed8006c1204daa2bb5e0e1b639729` |

Both APKs are signed with the same v1 UCXP release key (certificate SHA-256
`c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6`) and
upgrade earlier installs.

## Why the app and site were slow — and what changed

- **Translations loaded every time.** All 22 language dictionaries (~928 KB of
  JS) shipped in the startup bundle, even on the landing and sign-in pages.
  Now only English is in the main bundle; the other 21 dictionaries load as
  separate chunks when the user selects a language.
- **Optional screens loaded up front.** The chat pane, QR scanners, legal
  documents, settings, theme picker, security consoles, call UI, face editor,
  video privacy tool and GIF picker were in the first `/chat` bundle. They are
  now separate chunks loaded only when opened; the chat pane mounts only when
  a conversation is active. The 552 KB overlay/legal/QR chunk no longer loads
  at startup. Initial JS is now about 976 KB on `/chat` and 679 KB on
  `/signin`.
- **Nothing OS CSS was expensive.** Per-element tiled gradients and blur /
  backdrop filters forced heavy repaints in phone WebViews. The Nothing OS
  theme is now flat black with dotted accents, without glass blur, drifting
  light orbs, or tiled panel backgrounds.
- **Health check did two database queries.** `/api/health` now proves the
  connection and checks the schema in one round trip. Warm local response
  dropped from about 0.34 s to 0.08 s.
- **Android cold start jumped to Settings.** On Android 14+ the first launch
  opened the full-screen-intent settings page every time. That auto-jump is
  removed; startup asks only for notification permission, and camera/mic are
  requested when first used. The WebView now uses a hardware layer, important
  renderer priority, HTTP cache, disabled zoom and no file/content access;
  the manifest enables `hardwareAccelerated` and `largeHeap`.

## Bugs fixed

- **Theme picker.** Nothing OS is now a real registered theme and the default.
  The stored theme and mode are restored before first paint. Nothing OS CSS
  is scoped to `html[data-theme='nothing']`, so choosing another theme again
  works (verified in a browser: Nothing OS default and stored Silk light).
- **Light themes on sign-in/landing.** The Nothing overrides were moved to the
  end of the auth CSS and scoped to the Nothing theme; they no longer leak
  white text into light themes.
- **Deep-link polling.** Contact/pair deep links are consumed once and on
  `popstate` instead of polling every 300 ms.
- **Version and release metadata.** Hybrid versionCode 401 / versionName 4.0.0;
  pure Blood versionCode 400 / versionName 4.0.0. Release workflow publishes
  v4.0.0 with both APKs.

## Blood Native app — more in Blood

- **Encrypted message activity in pure Blood.** Opening a conversation now
  asks `GET /api/conversations/{id}/messages?limit=50` through the Blood
  `http.fetch` module. It shows the newest senders, message kinds and times,
  while stating clearly that the text is end-to-end encrypted and readable only
  in the full messenger. The conversation id is checked with `valid_id` before
  it goes into a URL, stale replies for another conversation are ignored, an
  expired session signs out, and every error shows a plain message.
- **Version text.** The account screen now says v4.0.0 instead of v2.0.0.
- **Tests.** 3 new Blood tests cover message loading, auth header use, errors,
  session expiry and an unsafe conversation id (32 tests in total).
- The full-app launcher still uses the pure-Blood screens; the web messenger is
  the only part that runs JavaScript, and only for E2EE/calls/files.

## Security and delivery hardening

- `npm audit`: 6 advisories (4 high, 2 moderate) came from the deploy-only
  tooling (`wrangler`, `miniflare`, `ws`, `glob`, `minimatch`). Overrides now
  pin patched `ws` 8.23.4, `glob` 15.0.20 and `minimatch` 11.0.31. `npm audit`
  now reports 0 vulnerabilities.
- GitHub Actions are pinned to commit SHAs (checkout v4.4.0, setup-node
  v4.4.0), checkouts drop stored credentials, and the release job keeps write
  permission only for itself.
- Default Nothing OS fonts preload with the HTML, and `/fonts/*` and
  `/blood/*` responses carry a one-week cache header.

## Verification

- `npx tsc --noEmit` passed; `npm run build` passed.
- `npx tsx scripts/security-regression.mjs` passed (61/61); `npm audit` 0.
- `npx tsx tests/blood-list-engine.ts` passed (56 comparisons).
- Blood: `blood check` ok; 32/32 tests passed; pure-Blood audit 40/40 passed.
- Hybrid APK: `aapt2 dump badging` shows package `space.z.ucxp.messenger`,
  versionCode `401`, versionName `4.0.0`, arm64-v8a; `apksigner verify` passed
  and the certificate matches the release pin.
- Browser preview: Nothing OS is the default dark page; selecting and storing
  Silk light survives reload with light background and dark text.

## Limits

- No Android phone or emulator was available. APK startup speed, screens,
  calls, notifications, camera/mic and E2EE were not run-tested on a device.
- The APK web launcher loads `https://ucxpmessenger-67kj.zai-ai.site`. Deploy
  the v4 website build there for the website speed fixes to reach the APK.
