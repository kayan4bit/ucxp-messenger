# UCXP Messenger — Android APK Build Guide

Three build paths exist:

- **Hybrid v3 (full app, current)** — `download/UCXPMESSENGER-APK-V3.apk`,
  version `3.0.0` build `301`, built with `bash scripts/full-apk-build.sh`.
  It combines the Blood Native launcher (`UCXP Messenger`) with the original
  web engine launcher (`UCXP Full`) for E2EE, calls, camera/mic and
  notifications. The website's conversation list engine is Blood WASM and the
  site uses the Nothing OS dot-matrix theme. See `docs/HYBRID-V3.md`.
- **Blood Native v3 (pure Blood, no WebView)** —
  `download/UCXPMESSENGER-Blood-Native.apk` (version `3.0.0`, build `300`),
  built from `blood/src/*.blood` with Blood `0.0.28` and Blood Native Plasma.
  Build with `bash scripts/blood-apk-build.sh`; audit with
  `python3 scripts/blood-audit.py` (40/40 pass). It covers sign-in/TOTP,
  Keystore session, conversation directory with search, session revocation,
  a camera QR scanner, and 20 new pure Blood helper modules. It does **not**
  read or send E2EE messages, calls, realtime events, or push. See
  `blood/README.md` and `docs/BLOOD-NATIVE-V2.md`.
- **Blood Native v2 (previous)** — `download/UCXPMESSENGER-APK-V2.apk`,
  version `2.0.0`. Superseded by v3.
- **Capacitor WebView wrapper** — full E2EE chat, WebRTC camera/mic calls,
  service-worker features through the live site.
- **TWA/Bubblewrap** — lighter, no native code.

The web app already serves `public/manifest.webmanifest`, `public/sw.js` (safe caching), 192/512 + maskable icons, and `viewport-fit=cover` — so the Capacitor and TWA paths work out of the box.

## Path A — Capacitor (recommended)

```bash
npm i @capacitor/core @capacitor/cli @capacitor/android
mkdir www && echo '<meta http-equiv="refresh" content="0;url=https://ucxpmessenger.space-z.ai">' > www/index.html
npx cap add android
npx cap sync
npx cap open android
```

`capacitor.config.json` in this repo already points `server.url` at the live site.

### AndroidManifest.xml — REQUIRED permissions

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.CAMERA" />
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
<uses-permission android:name="android.permission.VIBRATE" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" /> <!-- API 33+ -->
```

### WebView camera/mic — MainActivity.java

Android WebView does NOT grant `getUserMedia` by default. Override
`onPermissionRequest` in a custom `WebChromeClient` (request must originate
from a user gesture — UCXP already requests media only on call accept,
which is a gesture):

```java
public class MainActivity extends BridgeActivity {
  @Override public void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
    webView.getSettings().setDomStorageEnabled(true);          // localStorage vault
    webView.getSettings().setJavaScriptCanOpenWindowsAutomatically(true);
    webView.setWebChromeClient(new WebChromeClient() {
      @Override public void onPermissionRequest(final PermissionRequest req) {
        runOnUiThread(() -> req.grant(req.getResources()));    // CAMERA + MICROPHONE
      }
    });
    // navigator.storage.persist() keeps the E2EE vault from eviction:
    webView.getSettings().setDatabaseEnabled(true);
  }
}
```

WebRTC audio routes to the earpiece/speakerphone automatically once the
audio track is live; UCXP unlocks the Web Audio engine inside the
accept-call gesture (Safari-safe pattern that also works on WebView).

### Front camera default + switching

The web app requests `facingMode: 'user'` (front selfie camera) by default
with a graceful no-constraint fallback, and exposes an in-call
**Switch Camera** button that re-acquires the opposite camera and
`replaceTrack`s it live.

### Signing (release)

```bash
keytool -genkey -v -keystore ucxp-release.keystore -alias ucxp -keyalg RSA -keysize 4096 -validity 10000
cd android && ./gradlew assembleRelease   # point signingConfig at the keystore
```

## Path B — TWA / Bubblewrap

```bash
npm i -g @bubblewrap/cli
bubblewrap init --manifest=https://ucxpmessenger.space-z.ai/manifest.webmanifest
bubblewrap build
```

Note: TWA delegates camera/mic to the system browser, so for full in-app
calling use Path A.

## PWA / storage readiness (already live in the repo)

- `manifest.webmanifest`: standalone, portrait, black theme, maskable icons.
- `sw.js`: caches ONLY same-origin static assets (network-first); `/api/**`
  and `/socket.io` are never intercepted — realtime + API stay live.
- `navigator.storage.persist()` is requested at app load (`src/lib/pwa.ts`)
  so the E2EE vault and room keys survive storage pressure.
- Safe areas: `viewport-fit=cover` + `env(safe-area-inset-*)` CSS, and
  `interactive-widget=resizes-content` so the on-screen keyboard never
  covers the composer or the call takeover.
