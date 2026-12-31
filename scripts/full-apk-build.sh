#!/usr/bin/env bash
# full-apk-build.sh - hybrid UCXP v7 APK:
#   * Capacitor web shell (primary launcher "UCXP Messenger") for the full
#     website in its Nothing OS design: real E2EE message send/receive, calls,
#     camera/mic, notifications and keep-alive services.
#   * Blood Native app (secondary launcher "UCXP Blood", pure Blood logic)
#     with the directory, QR scanner, sessions and message activity.
# The website is loaded from its live HTTPS URL and must stay untouched.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ -z "${JAVA_HOME:-}" ]; then
  for cand in "$ROOT/.jdk" "$ROOT"/.jdk/jdk-*; do
    if [ -x "$cand/bin/java" ]; then export JAVA_HOME="$cand"; break; fi
  done
fi
[ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/java" ] || { echo "missing JDK 21 in .jdk or JAVA_HOME" >&2; exit 1; }
export ANDROID_HOME="${ANDROID_HOME:-$ROOT/.android-sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$ROOT/.gradle-home}"
export PATH="$JAVA_HOME/bin:$ROOT/.clang/bin:$ROOT/.blood-home/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/build-tools/37.0.0:$ANDROID_HOME/build-tools/36.0.0:$PATH"

die() { echo "full-apk: $*" >&2; exit 1; }
[ -d "$ROOT/node_modules/@capacitor/android" ] || die "node_modules missing. Run: npm ci --ignore-scripts"
[ -f "$ROOT/android/keystore.properties" ] && [ -f "$ROOT/ucxp-release.keystore" ] || die "release keystore or android/keystore.properties missing"
[ -x "$ROOT/android/gradlew" ] || die "android/gradlew missing"

echo "[full-apk] 1/4 build Blood Native app and libraries"
bash "$ROOT/scripts/blood-apk-build.sh"
LIBDIR="$ROOT/android/app/src/main/jniLibs/arm64-v8a"
mkdir -p "$LIBDIR"
rm -f "$LIBDIR"/*.so
cp "$ROOT/.blood-native-upstream/.build/android/apk/lib/arm64-v8a/"*.so "$LIBDIR/"
for lib in libbloodnative.so libbloodapp.so liblayout.so; do
  [ -f "$LIBDIR/$lib" ] || die "missing Blood native library $lib"
done

echo "[full-apk] 2/4 sync Capacitor web shell"
mkdir -p "$ROOT/www"
if [ ! -f "$ROOT/www/index.html" ]; then
  cat > "$ROOT/www/index.html" <<'HTML'
<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>UCXP Messenger</title>
<meta http-equiv="refresh" content="0;url=https://ucxpmessenger-67kj.zai-ai.site/">
<style>body{background:#0b0b10;color:#e8e6f0;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}a{color:#c9b8ff}</style>
</head><body><p>Opening UCXP Messenger... <a href="https://ucxpmessenger-67kj.zai-ai.site/">Tap here if it does not open.</a></p></body></html>
HTML
fi
npx cap sync android

echo "[full-apk] 3/4 Gradle release build"
(cd "$ROOT/android" && chmod +x gradlew && bash ./gradlew --no-daemon assembleRelease)
RAW="$ROOT/android/app/build/outputs/apk/release/app-release.apk"
[ -f "$RAW" ] || die "expected Gradle output at $RAW"
OUT_PRIMARY="download/UCXPMESSENGER-APK-V7.apk"
OUT_NAMED="download/UCXPMESSENGER APK V7.apk"
mkdir -p "$ROOT/download"
cp "$RAW" "$ROOT/$OUT_PRIMARY"
cp "$ROOT/$OUT_PRIMARY" "$ROOT/$OUT_NAMED"
rm -f "$ROOT/$OUT_PRIMARY.idsig"

echo "[full-apk] 4/4 verify hybrid APK"
TOOLS="$ANDROID_HOME/build-tools/37.0.0"
[ -x "$TOOLS/aapt2" ] || TOOLS="$ANDROID_HOME/build-tools/36.0.0"
BADGING="$("$TOOLS/aapt2" dump badging "$ROOT/$OUT_PRIMARY")"
echo "$BADGING" | grep -Fq "package: name='space.z.ucxp.messenger'" || die "unexpected package id"
echo "$BADGING" | grep -Fq "versionCode='701' versionName='7.0.0'" || die "unexpected version"
echo "$BADGING" | grep -Fq "native-code: 'arm64-v8a'" || die "expected arm64 native code"
for perm in CAMERA RECORD_AUDIO POST_NOTIFICATIONS INTERNET; do
  echo "$BADGING" | grep -Fq "uses-permission: name='android.permission.$perm'" || die "missing permission $perm"
done
MANIFEST="$("$TOOLS/aapt2" dump xmltree --file AndroidManifest.xml "$ROOT/$OUT_PRIMARY")"
echo "$MANIFEST" | grep -Fq 'dev.bloodnative.tour.MainActivity' || die "Blood activity missing from manifest"
echo "$MANIFEST" | grep -Fq 'ucxp-full' || die "in-app full messenger scheme missing"
# Write the entry list to a file: `unzip -l | grep -q` can fail under pipefail
# when grep exits early and unzip gets SIGPIPE.
mkdir -p "$ROOT/.build"
unzip -Z1 "$ROOT/$OUT_PRIMARY" > "$ROOT/.build/apk-v7-entries.txt" || die "cannot list APK entries"
grep -Fq 'lib/arm64-v8a/libbloodapp.so' "$ROOT/.build/apk-v7-entries.txt" || die "Blood app library missing from APK"
grep -Fq 'lib/arm64-v8a/libbloodnative.so' "$ROOT/.build/apk-v7-entries.txt" || die "Blood host library missing from APK"
grep -Fq 'assets/public/offline.html' "$ROOT/.build/apk-v7-entries.txt" || die "offline retry page missing from APK"
unzip -p "$ROOT/$OUT_PRIMARY" assets/capacitor.config.json | grep -Fq '"errorPath": "offline.html"' || die "offline errorPath missing from Capacitor config"
"$TOOLS/apksigner" verify --verbose "$ROOT/$OUT_PRIMARY" >/dev/null || die "APK signature failed"
# Build-tools 37 prints `V2 Signer: certificate SHA-256 digest:` for a
# v2-only signer; older build-tools print `Signer #1 certificate SHA-256
# digest:`. Accept both so the pin below is checked on every tool version.
CERT_SHA="$("$TOOLS/apksigner" verify --print-certs "$ROOT/$OUT_PRIMARY" | sed -n -e 's/^Signer #1 certificate SHA-256 digest: //p' -e 's/^V2 Signer: certificate SHA-256 digest: //p' | head -1)"
[ "$CERT_SHA" = "c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6" ] || die "signing certificate mismatch: $CERT_SHA"
echo "[full-apk] built $OUT_PRIMARY ($(du -h "$ROOT/$OUT_PRIMARY" | cut -f1))"
echo "$BADGING" | grep -E "^(package:|application-label:|native-code:)" || true
sha256sum "$ROOT/$OUT_PRIMARY"
