# UCXP Messenger v6.0.0

The app now sends and receives real encrypted messages. The website and the
app use the same Nothing OS design. The Pure-Blood app is smaller, the website
runs more logic in Blood WebAssembly, and unused website code is gone. E2EE,
calls and existing features stay in place. No encryption or protocol code was
weakened.

## Downloads

| File | What it is | Version | Size | SHA-256 |
| --- | --- | --- | --- | --- |
| `UCXPMESSENGER-APK-V6.apk` | Full hybrid APK — **UCXP Messenger** (encrypted web messenger, primary launcher) + **UCXP Blood** (pure-Blood app, second launcher) | 6.0.0 (601), arm64-v8a, target SDK 37 | 4,350,823 bytes | `5610f119a9d559c8ee229d492f0209d5e4d54e44268bedb07488b3a9d7be68b3` |
| `UCXPMESSENGER-Blood-Native-v6.apk` | Pure-Blood native APK (no WebView), compact build | 6.0.0 (600), arm64-v8a | 414,640 bytes | `b6039ddacb8733e3d83fa3c8fb2ab8aceb3c9f3bea1c96b0ec65567362bee396` |

Both APKs are signed with the same v1 UCXP release key (certificate SHA-256
`c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6`) and
upgrade earlier installs. Version code 601 (hybrid) and 600 (pure) replace
v4.0.0 (401 and 400); v5 was skipped.

## The app now really sends and receives messages

- **Main launcher "UCXP Messenger"** opens the full UCXP web messenger inside
  the app: real end-to-end encrypted send and receive, calls, files, camera,
  microphone and notifications. It uses the website's Nothing OS design, so the
  app and the website share one design language.
- **Second launcher "UCXP Blood"** is the pure-Blood app (directory, QR
  scanner, sessions and message activity). Decrypting message text needs
  WebCrypto, ML-KEM and a WebSocket, which the Blood language does not have.
  So the pure-Blood screen still shows encrypted message envelopes only, not
  readable text. Real E2EE messaging runs in the full-messenger launcher.
- The website is loaded from `https://ucxpmessenger-67kj.zai-ai.site`, the
  same origin as before; no origin or security rule changed.

## Bugs fixed

- **White-on-white landing and sign-in pages (Nothing OS default).** The
  Nothing OS rules in `landing.module.css` and `auth.module.css` cleared only
  the background colour of `.page`, so the near-white gradient stayed under
  the light Nothing OS text. The default home page and `/signin` were hard to
  read. Both rules now clear the whole background (`background: transparent`),
  so the black dotted Nothing OS page shows through. Checked in the browser:
  home and `/signin` render black with light text, dark cards and red accents.
- **Sign-in tabs cut off on phones.** The Sign in / Create account / Link via
  QR control had a fixed height and did not wrap, so "Link via QR" was clipped
  on narrow screens. `.ucxp-seg` now wraps and `.ucxp-seg-item` can flex; on
  the preview the third tab sits fully inside the card on a second row.

## Website — more Blood, lighter, same design

- **Blood WebAssembly v4 search.** `blood-site/src/main.blood` adds
  `ucxp_search` (message text search, case-insensitive substring, input
  order, bounds-checked, empty query returns nothing). The module grows from
  4 to 6 Blood tests; `tests/blood-list-engine.ts` compares Blood with a
  TypeScript reference on 69 cases (was 56), including accents, case, empty
  queries and a 120-chat list. The WASM file is 11,045 bytes.
- **Global search** (`src/components/shell/search.tsx`) now runs message text
  search in Blood WebAssembly, with the TypeScript reference as fallback.
- **New in-chat search** in the live chat (`src/components/shell/messages/chat.tsx`):
  a Search button in the chat header opens a find bar over the decrypted
  messages of the open chat. It shows `hit/total` (or "no results"), walks hits
  with the up/down buttons or Enter / Shift+Enter, scrolls to the message,
  outlines it in blue, and closes with Esc or the X. Search runs in Blood
  WebAssembly with the same TypeScript fallback.
- **Smaller install.** `package.json` dependencies drop from 78 to 31. Removed:
  unused shadcn/ui kit files (46 files, only `switch.tsx` and `slider.tsx` are
  kept), 2 unused hooks, and packages the live site never imported
  (`next-auth`, `next-intl`, `@tanstack/react-query`, `@tanstack/react-table`,
  `@reactuses/core`, `react-markdown`, `react-hook-form`, `react-day-picker`,
  `recharts`, `sonner`, `vaul`, `cmdk`, `embla-carousel-react`, `@dnd-kit/*`,
  `zod`, `class-variance-authority`, `next-themes`, `input-otp`,
  `react-resizable-panels`, `@hookform/resolvers`, and the unused
  `@radix-ui/*` packages).

## Blood Native app — newest framework, compact build

- **Upgraded to the newest Blood Native upstream** (`01ffab73441025663b8a2c9824f96c3660292f45`,
  was `7a3a2e9…`). This brings the newer framework fixes and features:
  long-press menus, custom step, TalkBack accessibility, text line layout,
  compact Plasma builds and the sponsors screen.
- **Compact profile.** `scripts/blood-apk-build.sh` builds with
  `PLASMA_COMPACT=1`: full LTO, R8 shrinking, `--opt z`, symbol stripping and
  stripped native libraries. The pure-Blood APK drops from 754,608 bytes (v4)
  to **414,640 bytes** (−45%). The hybrid APK drops from 4,636,747 to
  4,350,823 bytes.
- Build patch still applies: the `UCXP Blood` launcher keeps its blood-drop
  icon and the pure APK keeps the `UCXP Messenger` label.

## Version and launcher changes

- Hybrid `android/app/build.gradle`: versionCode `601`, versionName `6.0.0`.
- `AndroidManifest.xml`: Capacitor activity labelled `UCXP Messenger` (main
  launcher icon), Blood activity labelled `UCXP Blood`.
- Pure Blood: `blood/plasma.json` version `6.0.0`, build `600`; account footer
  says `UCXP Messenger v6.0.0`; audit updated for v6.

## Verification

- `npx tsc --noEmit` passed; `npm run build` passed.
- `npm audit` 0 vulnerabilities; `npx tsx scripts/security-regression.mjs`
  61/61 passed.
- `npx tsx tests/blood-list-engine.ts` passed (69 comparisons, Blood WASM v4).
- Blood: `blood check` ok; `blood test 'app.'` 32/32 passed; pure-Blood audit
  40/40 passed.
- Local standalone server: `/` 200, `/signin` 200, `/signup` 200,
  `/blood/ucxp-list.wasm` 200, `/api/health` 200 (`{"status":"ok"}`, ~0.19 s).
- Browser preview (Nothing OS, 432 px wide): home, `/signin` and `/signup`
  show the black dotted theme, light text, dark cards and red buttons; the
  `/signin` tab control wraps and no tab is cut off.
- Hybrid APK: `aapt2 dump badging` shows package `space.z.ucxp.messenger`,
  versionCode `601`, versionName `6.0.0`, launchable activities
  `UCXP Messenger` and `UCXP Blood`; `apksigner verify` valid, certificate
  SHA-256 matches the release pin.

## Limits

- No Android phone or emulator was available. APK install, startup speed,
  screens, E2EE send/receive on a device, calls, notifications, camera/mic and
  the new find bar were not run-tested or viewed on a screen.
- The APK loads the live website. The live site must be redeployed from this
  branch before the new search, the light-theme fixes, the lighter bundle and
  the new CSS reach the APK and website users.
- Only the full-messenger launcher can decrypt and send message text. The
  pure-Blood launcher lists encrypted envelopes and needs the full messenger
  for message text.
