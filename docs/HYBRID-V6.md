# UCXP Messenger v6.0.0 — real messaging, newer Blood Native, lighter site

| Item | Value |
| --- | --- |
| Full APK v6 | `download/UCXPMESSENGER-APK-V6.apk` (release copy: `release/v6.0.0/UCXPMESSENGER-APK-V6.apk`) |
| Requested-name copy | `download/UCXPMESSENGER APK V6.apk` (same bytes) |
| Full APK size / SHA-256 | 4,350,823 bytes / `5610f119a9d559c8ee229d492f0209d5e4d54e44268bedb07488b3a9d7be68b3` |
| Hybrid version | `6.0.0`, versionCode `601`, target SDK 37, arm64-v8a |
| Pure-Blood APK v6 | `release/v6.0.0/UCXPMESSENGER-Blood-Native-v6.apk` — version `6.0.0`, versionCode `600`, 414,640 bytes, SHA-256 `b6039ddacb8733e3d83fa3c8fb2ab8aceb3c9f3bea1c96b0ec65567362bee396` |
| Signing key | v1 UCXP release key, cert SHA-256 `c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6` |
| Toolchain | Blood `0.0.28`; Blood Native commit `01ffab73441025663b8a2c9824f96c3660292f45`; JDK 21; Android SDK platform 36/37 and build-tools 36.0.0/37.0.0; NDK 27.1.12297006 |

Both APKs replace v4.0.0 installs (601 > 401, 600 > 400). Version 5 was
skipped.

## Launchers in the hybrid APK

| Launcher label | Activity | What it opens |
| --- | --- | --- |
| **UCXP Messenger** (main) | `space.z.ucxp.messenger.MainActivity` (Capacitor) | The full web messenger in the website's Nothing OS design: real E2EE send/receive, calls, files, camera/mic, notifications |
| **UCXP Blood** (second) | `dev.bloodnative.tour.MainActivity` (Blood Native) | Pure-Blood directory, QR scanner, sessions, message activity |

The pure-Blood APK keeps the label `UCXP Messenger` and is the standalone
Blood Native build.

### Why the full messenger is the main launcher

The pure-Blood app cannot decrypt or send E2EE messages: Blood has no
WebCrypto, no ML-KEM and no WebSocket/WebRTC. Showing a "messenger" that only
lists encrypted envelopes did not meet the request to send and receive real
messages. The hybrid APK therefore makes the full encrypted messenger the main
"UCXP Messenger" launcher, with the pure-Blood app as a second launcher
"UCXP Blood". E2EE was not weakened, bypassed, or moved to the server.

## Website changes

### Blood WebAssembly v4 — message search

- `blood-site/src/main.blood`: new private `find(records, query, mut out)` and
  exported `ucxp_search(records_ptr, records_len, query_ptr, query_len,
  out_ptr, out_len)`; `ucxp_version()` now returns 4. Records are repeated
  UTF-8 `u32 len` + bytes; output is matching indexes in input order; empty
  query returns 0; every read/write is bounds-checked.
- `blood-site/package.blood`: ffi symbols now include `ucxp_search`.
- `blood-site/src/tests.blood`: 2 new tests (order, case, empty/broken input,
  small output buffer), 6 total; both compile native and pass.
- `scripts/blood-site-build.sh` rebuilt `public/blood/ucxp-list.wasm`
  (11,045 bytes, SHA-256
  `62f9fdeedb9cdd1ddeeee7bc97b3de8d8f2ebe7ff0d578d5a007b21f1a391c2a`).
- `src/lib/blood-list.ts`: `BLOOD_ENGINE_VERSION = 4`; engine interface adds
  `search(texts, query)`; loader rejects other versions; exported reference
  `searchIndexes(texts, query)`.
- `tests/blood-list-engine.ts`: 69 comparisons (was 56) check Blood against the
  reference for case, accents, empty queries and 120 texts.

### In-chat search (new)

`src/components/shell/messages/chat.tsx` now has a Search button in the chat
header. It opens a find bar (`.ucxp-findbar`, CSS in `src/app/globals.css`):

- searches decrypted text of visible messages in the open chat through
  `bloodEngine.search` with TypeScript fallback;
- shows `hit/total` or "no results";
- prev/next buttons, Enter / Shift+Enter;
- scrolls to `#ucxp-msg-<id>`, adds `.is-search-hit` (blue outline);
- closes with Esc or X; resets on conversation change;
- reuses the existing `search.*` translation keys (all languages).

### Global search

`src/components/shell/search.tsx` runs message text search through the Blood
module per conversation, with `searchIndexes` as fallback and the same 40-hit
cap and ordering.

### Lighter install

- `package.json` dependencies: 78 → 31. Removed unused packages: `next-auth`,
  `next-intl`, `@reactuses/core`, `@tanstack/react-query`,
  `@tanstack/react-table`, `react-markdown`, `@dnd-kit/*`, `zod`,
  `@hookform/resolvers`, `class-variance-authority`, `cmdk`,
  `embla-carousel-react`, `input-otp`, `next-themes`, `react-day-picker`,
  `react-hook-form`, `react-resizable-panels`, `recharts`, `sonner`, `vaul`,
  and every `@radix-ui/*` package except `react-switch` and `react-slider`.
  Kept: `uuid` (used by `src/lib/calls.ts`) and all server/runtime packages.
- Deleted 46 unused `src/components/ui/*` files (kept `switch.tsx`,
  `slider.tsx`, used by `privacy-view.tsx`) and `src/hooks/use-mobile.ts`,
  `src/hooks/use-toast.ts` (48 files).
- `package-lock.json` refreshed with `npm install`.

## Bug fixes (found in browser preview)

- `src/components/marketing/landing.module.css` and
  `src/components/marketing/auth.module.css`: the Nothing OS `.page` rule set
  `background-color: transparent` but left the light `background` gradient
  image from the base rule. Home and `/signin` showed light Nothing OS text on
  a near-white gradient. Both rules now use `background: transparent`, so the
  black dotted body shows through. Team sign-in keeps its own dark gradient
  (`.page[data-kind='team']` has higher specificity).
- `src/app/globals.css`: `.ucxp-seg` had a fixed 46 px height and no wrap, so
  the three sign-in tabs clipped "Link via QR" at 432 px width. It now has
  `flex-wrap: wrap; height: auto; min-height: 46px; max-width: 100%`, and
  `.ucxp-seg-item` has `flex: 1 1 auto; min-width: 0` with tighter padding
  under 420 px. Preview check: first row "Sign in" + "Create account", second
  row "Link via QR", all inside the card.

## Blood Native app changes

- `scripts/blood-apk-build.sh`: pinned `UPSTREAM_REV` to
  `01ffab73441025663b8a2c9824f96c3660292f45`; `git checkout -f` so earlier
  patches do not block the switch; builds with `PLASMA_COMPACT=1`.
- Compact build: R8 shrinking, full LTO, `--opt z`, symbol strip. Result:
  pure-Blood APK 414,640 bytes (was 754,608), hybrid 4,350,823 bytes (was
  4,636,747). Pure APK contents: `classes.dex` 240,464 bytes,
  `libbloodapp.so` 384,552, `libbloodnative.so` 21,400, `liblayout.so` 65,432.
- `blood/plasma.json`: `6.0.0`, build `600`. `blood/src/main.blood`: account
  footer `UCXP Messenger v6.0.0 · Blood Native Plasma · Blood 0.0.28`.
  `blood/src/tests.blood`: footer assertion updated.
- `android/app/build.gradle`: versionCode `601`, versionName `6.0.0`.
- `AndroidManifest.xml` / `strings.xml`: Capacitor activity label
  `@string/app_name` (`UCXP Messenger`); Blood activity label `UCXP Blood`.
- `scripts/full-apk-build.sh`: outputs `UCXPMESSENGER-APK-V6.apk` /
  `UCXPMESSENGER APK V6.apk`, checks version 601/6.0.0, entries file
  `.build/apk-v6-entries.txt`.
- `scripts/blood-audit.py`: checks version 6.0.0 / build 600 (pure) and
  versionCode > 400.

## Verification

- `npx tsc --noEmit` — passed.
- `npm run build` — passed.
- `npm audit` — 0 vulnerabilities; `npx tsx scripts/security-regression.mjs` —
  61/61 passed.
- `npx tsx tests/blood-list-engine.ts` — passed (69 comparisons, Blood WASM
  v4).
- `bash scripts/blood-site-build.sh` — Blood check ok, 6/6 `ucxp_list.*`
  tests pass, WASM rebuilt.
- Blood native: `blood check` ok, `blood test 'app.'` 32/32 passed (inside
  audit checks 3 and 4); `python3 scripts/blood-audit.py` — 40/40 passed.
- `bash scripts/full-apk-build.sh` — exit 0; Gradle `assembleRelease` BUILD
  SUCCESSFUL.
- `aapt2 dump badging release/v6.0.0/UCXPMESSENGER-APK-V6.apk`:
  `package: name='space.z.ucxp.messenger' versionCode='601' versionName='6.0.0'`,
  launchables `space.z.ucxp.messenger.MainActivity label='UCXP Messenger'` and
  `dev.bloodnative.tour.MainActivity label='UCXP Blood'`.
- `aapt2 dump badging download/UCXPMESSENGER-Blood-Native.apk`:
  versionCode `600`, versionName `6.0.0`, label `UCXP Messenger`.
- `apksigner verify --print-certs` — valid, certificate SHA-256 matches the
  pin for both APKs; hybrid contains `libbloodapp.so`, `libbloodnative.so`,
  `liblayout.so`.
- Local standalone server: `/` 200, `/signin` 200, `/signup` 200,
  `/team/signin` 200, `/chat` 307, `/blood/ucxp-list.wasm` 200 (11,045 bytes),
  `/api/health` 200 `{"status":"ok"}` in ~0.19 s.
- Browser preview of the preview host at 432 px width, Nothing OS default:
  - home: body `rgb(0,0,0)`, `.page` background-image `none`, H1
    `rgb(244,244,241)`; dots, dot-matrix headline and red accents visible;
  - `/signin`: page background `rgba(0,0,0,0)` with no gradient, card
    `rgba(8,8,8,0.96)`, input `rgb(3,3,3)`, light text; tab control 88 px high,
    all three tabs inside the card (`left 56`, `right 361`, card `right 397`);
  - `/signup`: same dark theme, tabs wrap, switch (`role=switch`, `is-on`) and
    Create account button render in the theme.
  - The preview browser logs a CSP block for the preview host's own
    Cloudflare Insights script and a 403 for `/manifest.webmanifest` from the
    preview proxy. On `127.0.0.1:3000` the manifest returns 200
    `application/manifest+json`.

## Limits

- No Android device or emulator: APK install, startup, screens, on-device
  E2EE send/receive, calls, camera/mic, notifications, keep-alive services and
  the find bar layout were not run-tested or viewed.
- Live website `https://ucxpmessenger-67kj.zai-ai.site` still serves the older
  build; v6 website/APK-visible changes arrive after an external redeploy.
- Pure-Blood app cannot decrypt message text (no WebCrypto/ML-KEM/WebSocket in
  Blood). Message text works only in the full-messenger launcher.

## Release

`.github/workflows/release-apk.yml` publishes tag `v6.0.0` on pushes touching
`release/v6.0.0/**` or the workflow file, using the built-in `GITHUB_TOKEN`
with `contents: write` limited to the release job. Both APKs are committed
under `release/v6.0.0/`; v4.0.0 artifacts remain under `release/v4.0.0/`.
