# UCXP Messenger v4.0.0 — performance and bug-fix release

| Item | Value |
| --- | --- |
| Full APK v4 | `download/UCXPMESSENGER-APK-V4.apk` (release copy: `release/v4.0.0/UCXPMESSENGER-APK-V4.apk`) |
| Requested-name copy | `download/UCXPMESSENGER APK V4.apk` (same bytes) |
| Full APK size / SHA-256 | 4,636,747 bytes / `04248caebe3dca91ff22c053fe546a9a75579bf30ffc93dc2d9bd4db2dbacabf` |
| Hybrid version | `4.0.0`, versionCode `401`, target SDK 37, arm64-v8a |
| Pure-Blood APK v4 | `release/v4.0.0/UCXPMESSENGER-Blood-Native-v4.apk` — version `4.0.0`, versionCode `400`, 754,608 bytes, SHA-256 `b75de999ebf3d5f7e78149d480b8cafd6e8ed8006c1204daa2bb5e0e1b639729` |
| Signing key | v1 UCXP release key, cert SHA-256 `c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6` |
| Toolchain | Blood `0.0.28`; Blood Native commit `7a3a2e93d87ebdb7ffcd66c601866597b0e2fa0e`; JDK 21; Android SDK platform 36/37 and build-tools 36.0.0/37.0.0; NDK 27.1.12297006 |

Both APKs replace v3.0.0 installs (versionCode 401 and 400 are higher than
301 and 300). The full APK keeps both launchers: the Blood Native `UCXP
Messenger` app and the Capacitor `UCXP Full` web messenger.

## What changed in v4

### Website startup speed

1. **Lazy language dictionaries** (`src/lib/i18n/index.tsx`). Only English is
   imported statically. The other 21 dictionaries are separate dynamic chunks
   loaded by `ensureLookup(lang)` when a language is selected. The 928 KB
   all-language chunk no longer loads on any page.
2. **On-demand screens and dialogs** (`app-root.tsx`, `messages/view.tsx`,
   `chat-pane.tsx`). `next/dynamic` splits calls, privacy, chat pane, settings,
   search, command palette, optional overlays (QR, legal, new chat, verify,
   goodbye), security consoles and the call takeover/bar. Each mounts only
   when its state is active. The chat pane mounts only when a conversation is
   open. Face editor, video privacy modal and GIF picker load on demand.
   `live-overlays.tsx` keeps the always-needed overlay code separate from the
   large optional overlay bundle.
3. **Nothing OS CSS cost** (`src/app/nothing-os.css`). Flat surfaces without
   `backdrop-filter`, tiled panel gradients, light orbs, grain or heavy
   animation; one fixed dotted body layer; panel background is solid `#070707`.
4. **Health probe** (`src/app/api/health/route.ts`). One query proves the
   database connection and checks the schema, replacing two sequential queries.
   Warm local response: ~0.08 s (was ~0.34 s).
5. **Deep links**. The 300 ms interval that consumed contact/pair links is
   replaced by one call on mount plus a `popstate` listener.

Initial JS measured after `npm run build`:

| Page | Scripts | Raw JS | Gzip JS | Raw CSS |
| --- | --- | --- | --- | --- |
| `/chat` (redirects to `/signin` when signed out) | 18 | 976 KB | 309 KB | 328 KB |
| `/signin` | 15 | 679 KB | 216 KB | 344 KB |
| `/` | 13 | 639 KB | 199 KB | 338 KB |

Before v4, `/chat` and `/signin` loaded the 928 KB i18n chunk and the 552 KB
overlay/legal/QR chunk as static initial scripts.

### Theme bugs

- v3 had no `nothing` entry in the theme registry and forced
  `data-theme='nothing'` before paint, so the theme picker could not change the
  theme. v4 adds `NOTHING OS` to `THEMES`, makes it `DEFAULT_THEME_ID`, and
  stores default settings as `theme: 'dark'`, `themeId: 'nothing'`.
- The pre-paint script in `layout.tsx` restores `ucxp.theme` and
  `ucxp.theme-mode` (falling back to Nothing OS dark) instead of forcing them.
- `nothing-os.css`, the Nothing block in `landing.module.css` and the Nothing
  block in `auth.module.css` are scoped to `html[data-theme='nothing']`. The
  auth Nothing rules now sit after the base rules and were verified in a
  browser: default Nothing OS is black with dotted background; stored Silk
  light reloads with light background and dark text.

### Android startup speed

- `MainActivity` no longer calls `ensureFullScreenCallPermission()` in
  `onCreate`, so the Android 14+ full-screen-intent Settings page no longer
  opens on first launch. `UcxpCallBridge` still uses a full-screen intent for
  incoming calls; Android may show a heads-up notification until the user
  grants the permission in system settings.
- `requestUcxpPermissions()` asks only for `POST_NOTIFICATIONS` on Android 13+.
  Capacitor's `BridgeWebChromeClient` requests camera/microphone when the page
  first calls `getUserMedia`.
- New `applyWebViewPerformance()`: `LOAD_DEFAULT` cache, zoom controls off,
  file/content access off, JavaScript/DOM/database/media settings kept,
  `RENDERER_PRIORITY_IMPORTANT` on API 26+, and a hardware layer.
- Manifest `<application>` adds `android:hardwareAccelerated="true"` and
  `android:largeHeap="true"`.

## Blood Native additions (same v4 release)

- Opening a conversation in the pure-Blood app now loads message activity from
  `GET /api/conversations/{id}/messages?limit=50` with the Bearer token. Rows
  show sender, kind and time, and state that message text is end-to-end
  encrypted and opens only in the full messenger. Conversation ids pass
  `valid_id` before they enter a URL; replies for another conversation are
  ignored; 401/403 signs out; errors show plain text.
- The account screen footer now shows v4.0.0.
- Three new Blood tests (32 total) cover the message list, reload, error, sign
  out and unsafe conversation id cases.

## Security and delivery hardening

- `package.json` overrides pin `ws` 8.23.4, `glob` 15.0.20 and `minimatch`
  11.0.31. `npm audit` drops from 6 advisories (4 high, 2 moderate) to 0.
- `.github/workflows/*.yml` pin `actions/checkout` and `actions/setup-node` to
  commit SHAs, set `persist-credentials: false` on checkouts, and limit write
  permission to the release job.
- `layout.tsx` preloads the two default Nothing OS font files; `next.config.ts`
  adds a one-week cache header for `/fonts/*` and `/blood/*`.

## Verification

- `npx tsc --noEmit` — passed.
- `npm run build` — passed.
- `npm audit` — 0 vulnerabilities; `npx tsx scripts/security-regression.mjs` —
  61/61 passed.
- `npx tsx tests/blood-list-engine.ts` — passed (56 comparisons).
- Blood: `blood check` ok; `blood test 'app.'` 32/32 passed; pure-Blood audit
  40/40 passed.
- `aapt2 dump badging download/UCXPMESSENGER-APK-V4.apk`:
  `package: name='space.z.ucxp.messenger' versionCode='401' versionName='4.0.0'`,
  target SDK 37, label `UCXP Messenger`, native code `arm64-v8a`.
- `apksigner verify --print-certs` — valid, certificate SHA-256 matches the pin.
- Local production server (`node .next/standalone/server.js`): `/`, `/signin`,
  `/api/health` return 200; `/api/health` warm ~0.08 s.
- Browser preview: theme `nothing` (dark, black dotted body); localStorage
  `silk` + `light` after reload gives `theme=silk`, `html.light`, body
  `rgb(246, 248, 251)`, page text `rgb(24, 35, 47)`.

## Limits

- No Android device or emulator: APK cold-start time, screens, E2EE, calls,
  camera/mic, notifications and keep-alive services were not run-tested.
- The hybrid APK loads `https://ucxpmessenger-67kj.zai-ai.site`. That live site
  still serves the older build until this branch is deployed; the speed fixes
  reach the APK after the website is redeployed.

## Release

`.github/workflows/release-apk.yml` publishes tag `v4.0.0` on pushes touching
`release/v4.0.0/**` or the workflow file, using the built-in `GITHUB_TOKEN`
with `contents: write`. Both APKs are committed under `release/v4.0.0/`; old
v3.0.0 artifacts remain under `release/v3.0.0/`.
