# Blood Native v2 APK — build and audit report

> **Updated hybrid release (same day, commit after this report):**
> `download/UCXPMESSENGER-APK-V2.apk` is now the **hybrid v2 APK** (4,620,323 bytes,
> SHA-256 `5d563d2472136ae5f9d132d3f277e6b91e736a499242652de2313bf511c69c1f`).
> It contains the **Blood Native app as the main launcher** (`UCXP Messenger`,
> pure Blood screens) plus the original **Capacitor web shell** (`UCXP Full`)
> for E2EE messages, calls, camera/microphone, notifications, and keep-alive
> services. Build: `bash scripts/full-apk-build.sh`. The pure-Blood standalone
> APK remains at `download/UCXPMESSENGER-Blood-Native.apk`. The notes below
> describe the pure-Blood APK and its 40-check audit.

Date: 2026-12-30

## Deliverable

| Item | Value |
|---|---|
| APK | `download/UCXPMESSENGER-APK-V2.apk` |
| Requested-name copy | `download/UCXPMESSENGER APK V2.apk` (identical bytes) |
| SHA-256 | `81f812e19d90aeb4b51ef1377172bdb9cd2590fcc6aa2b45f120505dfc43b997` |
| Size | 742,320 bytes (about 725 KiB) |
| Package | `space.z.ucxp.messenger` |
| Version | `2.0.0` (versionCode `201`; v1.2.0 was `3`) |
| Label / icon | `UCXP Messenger`, adaptive blood-drop icon |
| ABIs | `arm64-v8a` only |
| Permissions | `INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA` |
| Signing | APK Signature Scheme v3, release key from `ucxp-release.keystore` |
| Signer cert SHA-256 | `c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6` (same as v1.2.0) |

The APK is built from the repo's own app code and the public toolchains below.
`download/` is gitignored, so the APK is a workspace deliverable, not a Git
blob.

## Toolchain

- Blood `0.0.28` (`#de7e0ab5`)
- Blood Native (`github.com/erkamyaman/blood-native`), commit
  `7a3a2e93d87ebdb7ffcd66c601866597b0e2fa0e`, Plasma standalone Android host
- Android SDK platform 36, build-tools `36.0.0`, NDK `27.1.12297006`, JDK 21
- Build driver: `scripts/blood-apk-build.sh`
- Audit driver: `scripts/blood-audit.py`

## What was built

The app is pure Blood source (`blood/src/main.blood`, `model.blood`,
`tests.blood`, `package.blood`) on Blood Native Plasma.

- Keystore-sealed session token (Plasma `secure`, Android Keystore AES-GCM).
- HTTPS-only sign-in, TOTP two-factor step, account view, conversation
  directory, conversation detail, session list, revoke one, revoke all others,
  sign out with server notification.
- Local conversation search (title, member, handle, topic) and unread-only
  filter with a clear-filters empty state.
- Camera QR scanner (`ExpoCamera`) that accepts only links on
  `https://ucxpmessenger-67kj.zai-ai.site` and opens them in the browser.
  Permission denial, Settings fallback, mount errors, and bad QR codes have
  their own states.
- Adaptive UCXP launcher icon, proper app label, offline retry.
- The old v1.2.0 WebView/Capacitor app is not used for this APK.

## Bugs and gaps fixed during this rebuild

- **Upgrade path**: set `versionCode` 201 so the v2 APK installs over v1.2.0
  (build 3) with the same key and package.
- **Identity**: bound the build to `space.z.ucxp.messenger` and label
  `UCXP Messenger`; the upstream default was `dev.bloodnative.plasma.ucxpmessenger`.
- **Icon**: added an adaptive launcher icon overlay; the plain Plasma build had
  no icon.
- **Session restore**: reject and wipe tokens that are not 16–512 ASCII
  token characters. Server tokens are 64 hex characters.
- **Two-factor**: a non-OK TOTP reply now returns to sign-in and clears the
  single-use challenge instead of leaving a dead retry screen.
- **Revoke path**: session IDs must pass `valid_id` (1–128 chars, alnum plus
  `-_.`) before going into the DELETE URL.
- **Scanner trigger**: the camera permission request is emitted from the
  scanner screen; tests cover granted, denied, blocked, Settings, invalid QR,
  valid QR, open link, mount error, and missing module.
- **Reproducible build**: Blood `0.0.28` and the full upstream commit are
  pinned; the build fails if the signing certificate is not the v1 key.

## Verification that ran

| Check | Result |
|---|---|
| `blood check` | `ok: check` |
| `blood test 'app.'` | `passed=16 failed=0` |
| `python3 scripts/blood-audit.py` | `40 checks: 40 passed, 0 failed` |
| `apksigner verify --verbose --print-certs` | verifies, v3 scheme, 1 signer |
| Certificate compare with `download/UCXP-Messenger.apk` | equal SHA-256 |
| `aapt2 dump badging` | package, version 2.0.0/201, label, icon, arm64 only |
| Manifest inspection | only launcher activity exported; no receivers/services/providers; `allowBackup=false`; not debuggable; no cleartext flag |

### The 40 audit checks

1. Blood check passes
2. Blood tests pass (16)
3. App sources are Blood files only
4. No WebView, JavaScript bridge, or Capacitor
5. Network URLs use HTTPS only
6. All URLs stay on the UCXP origin
7. No logging of secrets or debug prints
8. Secrets use Android Keystore only
9. Sign out clears token and keystore
10. Expired tokens clear token and keystore
11. Fetch URLs use API constant and auth headers
12. HTTP methods limited to GET/POST/DELETE
13. Revoke path uses validated session id
14. Every JSON decode has a catch fallback
15. Inputs and tokens have byte bounds
16. Nullable API fields are Option
17. Date fields are checked before slicing
18. No unsafe, extern, or FFI code
19. Native modules limited to secure, camera, settings
20. Stored token validated and wiped when bad
21. TOTP failure returns to sign in
22. QR links restricted to UCXP origin
23. `plasma.json`: camera purpose, v2.0.0, build 201
24. `plasma.name` is `ucxpmessenger`
25. Launcher icon resources exist
26. APK exists and is under 1 MiB
27. APK package id is `space.z.ucxp.messenger`
28. APK versionName 2.0.0, versionCode 201
29. APK label and launcher icon are set
30. APK permissions are INTERNET, NETWORK_STATE, CAMERA
31. Manifest disables backups
32. Manifest is not debuggable and forbids cleartext
33. Only the launcher activity is exported
34. Native code is arm64-v8a only
35. Native libraries are Plasma/Blood only
36. DEX has no Capacitor or WebView bridge
37. Release APK signature verifies
38. APK certificate matches the v1 release key
39. Blood 0.0.28 and upstream commit are pinned
40. No keystore or env secrets tracked; env pass used

This is one automated 40-check audit, not 40 separate manual bug-fix rounds.

## Not verified and not done

- **Not installed or run on a phone or emulator.** There is no Android device
  in this workspace. Build, Blood tests, audit checks, manifest, and signature
  passed, but screens, layout, camera preview, and QR scanning were not seen.
  Test the APK on a real arm64 Android 9+ phone before release.
- **No E2EE message reading or sending.** UCXP message text is encrypted with
  X3DH and ratchets using browser crypto. Plasma has no WebCrypto, WebSocket,
  WebRTC, or E2EE primitives. The app says so in the conversation screen and
  links to the web messenger instead of sending plaintext.
- **No realtime, calls, voice notes, push, or background service.** There are
  no corresponding Plasma modules for a full messenger stack here.
- **No microphone or notification permission.** No feature uses them yet.
  Only camera is requested, for QR scanning.
- **Website not rewritten in Blood.** The Next.js site, API routes, Prisma
  store, and E2EE client remain TypeScript. Rewriting server auth and E2EE in
  Blood is a separate project and must not be faked.
- **"Only Blood, no other file types"** is met for app logic
  (`blood/src/*.blood`). Android still needs a manifest, icon XML resources,
  Gradle-free Plasma host code from the upstream toolchain, and a signing
  keystore. Those are packaging material, not app logic.
