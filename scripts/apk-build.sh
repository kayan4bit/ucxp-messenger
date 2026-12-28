#!/usr/bin/env bash
# apk-build.sh — one-command signed release APK for UCXP Messenger.
# Wraps the Capacitor android project: creates the local www shell, syncs,
# and runs gradlew assembleRelease using project-local JDK/SDK/Gradle homes.
#
# Tooling (all gitignored, never committed):
#   .jdk/           JDK 21 (from Adoptium)
#   .android-sdk/   Android cmdline-tools + platform + build-tools
#   .gradle-home/   Gradle wrapper + dependency cache
#
# Signing: a release keystore (ucxp-release.keystore) and
# android/keystore.properties are generated once with a RANDOM password and
# chmod 600. Neither file is committed. Back them up safely — you need the
# same keystore for every future update of the app.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

export ANDROID_HOME="${ANDROID_HOME:-$ROOT/.android-sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$ROOT/.gradle-home}"

if [ -z "${JAVA_HOME:-}" ]; then
  for cand in "$ROOT/.jdk" "$ROOT"/.jdk/jdk-*; do
    if [ -x "$cand/bin/java" ]; then
      export JAVA_HOME="$cand"
      break
    fi
  done
fi
if [ -z "${JAVA_HOME:-}" ] || [ ! -x "$JAVA_HOME/bin/java" ]; then
  echo "No JDK found. Install JDK 21 into .jdk/ or set JAVA_HOME." >&2
  exit 1
fi
export PATH="$JAVA_HOME/bin:$PATH"

KS_PROPS="android/keystore.properties"
if [ ! -f "$KS_PROPS" ]; then
  if [ ! -f ucxp-release.keystore ]; then
    umask 077
    KS_PASS="$(openssl rand -hex 24 2>/dev/null || head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    "$JAVA_HOME/bin/keytool" -genkeypair -v -keystore ucxp-release.keystore -alias ucxp \
      -keyalg RSA -keysize 4096 -validity 10000 \
      -storepass "$KS_PASS" -keypass "$KS_PASS" \
      -dname "CN=UCXP Messenger, OU=Erkama, O=UCXP, C=NL" >/dev/null 2>&1
    printf 'storeFile=../ucxp-release.keystore\nstorePassword=%s\nkeyAlias=ucxp\nkeyPassword=%s\n' \
      "$KS_PASS" "$KS_PASS" > "$KS_PROPS"
    chmod 600 "$KS_PROPS" ucxp-release.keystore
    echo "[apk] generated release keystore + android/keystore.properties (gitignored, chmod 600)"
  else
    echo "ucxp-release.keystore exists but $KS_PROPS is missing — restore the properties file." >&2
    exit 1
  fi
fi

# Local web shell (Capacitor requires webDir to exist; the app loads the live
# site via server.url, so this is only an offline fallback page).
mkdir -p www
if [ ! -f www/index.html ]; then
  cat > www/index.html <<'HTML'
<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>UCXP Messenger</title>
<meta http-equiv="refresh" content="0;url=https://ucxpmessenger-67kj.zai-ai.site/">
<style>body{background:#0b0b10;color:#e8e6f0;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}a{color:#c9b8ff}</style>
</head><body><p>Opening UCXP Messenger… <a href="https://ucxpmessenger-67kj.zai-ai.site/">Tap here if it does not open.</a></p></body></html>
HTML
fi

echo "[apk] syncing Capacitor android project..."
npx cap sync android

echo "[apk] building release APK..."
(cd android && chmod +x gradlew && bash ./gradlew --no-daemon assembleRelease "$@")

APK=android/app/build/outputs/apk/release/app-release.apk
if [ -f "$APK" ]; then
  mkdir -p download
  cp "$APK" download/UCXP-Messenger.apk
  echo "APK-OK download/UCXP-Messenger.apk ($(du -h download/UCXP-Messenger.apk | cut -f1))"
else
  echo "APK-MISSING: $APK"
  echo "Check android/app/build/outputs/apk/ for the actual output name."
  ls -R android/app/build/outputs/apk 2>/dev/null || true
  exit 1
fi
