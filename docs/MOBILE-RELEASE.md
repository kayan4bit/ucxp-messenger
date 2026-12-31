# Mobile releases — Android now, iOS next

UCXP Messenger is a web application first (Next.js 16, PWA, service worker,
WebRTC). Mobile apps wrap that web client so the E2EE code, themes and all
features stay identical across platforms. This document is the release plan
and the honest status of each platform.

## Blood Native v4 APK — hybrid full app (current)

`download/UCXPMESSENGER-APK-V4.apk` (package `space.z.ucxp.messenger`, version
`4.0.0`, build `401`, released as `release/v4.0.0/UCXPMESSENGER-APK-V4.apk`,
4,620,363 bytes, SHA-256
`52e4c5c81e5eaf7dffd4a00ba0610cc87601ee356b72e6e74113ec058a1e48ae`, signed with
the v1 release key) is the full hybrid APK. The primary `UCXP Messenger`
launcher is the native Blood app (sign-in/TOTP, Keystore session, chats with
search/filter, sessions, QR scanner, 29 Blood tests, Nothing OS
black/white/red palette). The `UCXP Full` launcher is the original web engine
for E2EE messages, calls, voice notes, notifications and keep-alive. The Blood
conversation screen opens it in-app with `ucxp-full://open`.

v4 focuses on speed and bugs: lazy language dictionaries, on-demand screens and
dialogs (including the chat pane, QR/legal overlays, settings, security, calls
and face/video/GIF tools), flat Nothing OS surfaces with no backdrop blur,
one-query health probe, fixed theme switching and scoped Nothing CSS, and an
Android cold start that no longer jumps to full-screen-intent Settings. See
`docs/HYBRID-V4.md`.

Pure-Blood v4 (`release/v4.0.0/UCXPMESSENGER-Blood-Native-v4.apk`, version
`4.0.0`, build `400`, 742,320 bytes, SHA-256
`7a4cc07735baa7b55beba1a143dd9fc58769512db1da15de809c673d35f7eec9`, only
`INTERNET`, `ACCESS_NETWORK_STATE`, and `CAMERA`) passed the 40-check audit. It
does not read or send E2EE messages itself; use the hybrid APK for full
features. No device or emulator was available, so runtime screens, E2EE calls
and camera were not tested. The APK web launcher loads the live site, which
must be redeployed with this branch's build to get the website speed fixes.

## Blood Native v2 APK — previous native build

v2 (`2.0.0`, build 201/202) was replaced by v3. See `docs/HYBRID-V2.md` and
`docs/BLOOD-NATIVE-V2.md` for the earlier build record. The v1.2.0 Capacitor
notes below describe the WebView wrapper.

## Android — status: buildable, release track defined

Two supported paths (details in `docs/APK-BUILD.md`):

| Path | What it is | When to use |
|---|---|---|
| **Capacitor WebView** (recommended) | Native shell that loads the live site (`capacitor.config.json → server.url`) with a custom `WebChromeClient` that grants camera / microphone to `getUserMedia` | Full WebRTC calls, push via FCM, Play Store |
| **TWA / Bubblewrap** | Trusted Web Activity with Digital Asset Links | Lightest; no native code; calls still work through Chrome |

### Release checklist (Android)

1. **Version and build number** — bump `android:versionName` / `versionCode`
   in `android/app/build.gradle`; the app shows the server's `/api/build-info`
   commit under Settings → About so a user can confirm what they run.
2. **Signing** — create an upload key, store it ONLY in a secure keystore
   outside the repository (`android/keystore.properties` is gitignored), enable
   Play App Signing.
3. **Permissions** — declare exactly: `INTERNET`, `CAMERA`, `RECORD_AUDIO`,
   `MODIFY_AUDIO_SETTINGS`, `WAKE_LOCK`, `VIBRATE`, `POST_NOTIFICATIONS`
   (API 33+). No location, contacts, SMS or storage permissions — the app
   never needs them.
4. **Network security** — `cleartext: false`, `allowMixedContent: false`
   (already set in `capacitor.config.json`). The app refuses plain HTTP.
5. **Privacy labels** — Play Console Data Safety: end-to-end encrypted
   messages (not accessible), account handle, device class, crash-free usage
   diagnostics only if enabled; no ads, no trackers, no sale of data.
6. **Build and verify** — `bun run build && npx cap sync && cd android &&
   ./gradlew bundleRelease`, install the AAB on a physical device, and run the
   golden path: create account → link second device via QR → send/receive a
   message → verify the safety code → audio call → sign out all other sessions.
7. **Publish** — internal testing track for 24 h, then production.

### What the Android app currently does (v1.2.0)

- Full-screen call screen over the lock screen with a looping ring
  (`UcxpCallBridge`, `MainActivity` `showWhenLocked` / `turnScreenOn`), a
  keep-alive foreground service during live calls (`CallKeepService`), and
  native message notifications with the UCXP ping sound.
- `OnlineKeepService`: a low-priority foreground service that keeps the app
  process + realtime socket alive while signed in, so calls and messages
  still arrive with the screen off, the phone locked or the task swiped away.
  It stops on logout, panic wipe and account deletion.

### What the Android app does NOT do yet

- **Closed-app delivery (FCM).** Calls and messages do not arrive after the
  user force-stops the app, after a reboot, or on ROMs that kill background
  services. That needs a Firebase project (`google-services.json` + server
  sender, `@capacitor/push_notifications`) and a native full-screen call
  notification. Android WebView does not support Web Push, so the website's
  service-worker push does not apply inside the APK.
- Background call ringing depends on the app process staying alive; a full
  Android ConnectionService / Telecom integration is future native work.

## iOS — status: planned

The same Capacitor project can target iOS (`npx cap add ios`) on macOS with
Xcode. Required additional work before a release:

| Item | Why |
|---|---|
| `NSCameraUsageDescription`, `NSMicrophoneUsageDescription` | iOS requires purpose strings for camera / mic |
| WKWebView media capture | WKWebView needs `WKUIDelegate` + `AVCaptureDevice` permission bridging; `getUserMedia` is not granted by default |
| App Transport Security | Keep ATS enforced (HTTPS only); no exceptions |
| Push | APNs via `@capacitor/push-notifications` with the same Web Push adapter |
| Background calls | CallKit / PushKit (VoIP) for incoming call UI; without it, calls only ring while the app is foreground |
| Privacy manifest (`PrivacyInfo.xcprivacy`) | Required API reasons for any file-time / disk-space APIs |
| Review | Apple guideline 5.1.1 (account deletion in-app — UCXP has it) and 2.5.2 (no downloaded executable code — satisfied) |

Build steps on macOS:

```bash
bun run build && npx cap sync
npx cap add ios
npx cap open ios            # configure signing team + bundle id space.z.ucxp.messenger
```

Release order: TestFlight (internal → external), review, App Store.

## Keep the server verified

The apps talk to the deployment reported by `/api/build-info`. When the
server changes, rebuild and re-sync the app so the wrapped client and the
server come from the same commit (`docs/REPRODUCIBLE-BUILDS.md`).
