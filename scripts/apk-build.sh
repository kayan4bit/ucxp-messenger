#!/usr/bin/env bash
# apk-build.sh — one-command signed release APK for UCXP Messenger.
# Wraps the Capacitor android project: regenerates web assets, syncs,
# and runs gradlew assembleRelease with the repo-local Android toolchain.
set -e
cd "$(dirname "$0")/.."

export ANDROID_HOME=/home/z/my-project/.android-sdk
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export GRADLE_USER_HOME=/home/z/my-project/.gradle-home
export JAVA_HOME=${JAVA_HOME:-/home/z/my-project/.jdk}

# Keystore (generate once if missing)
if [ ! -f ucxp-release.keystore ]; then
  keytool -genkey -v -keystore ucxp-release.keystore -alias ucxp -keyalg RSA \
    -keysize 2048 -validity 10000 -storepass ucxprelease2026 -keypass ucxprelease2026 \
    -dname "CN=UCXP Messenger, OU=Erkama, O=UCXP, C=NL"
fi

# Sync web shell (redirect page + capacitor config)
npx cap sync android

cd android
./gradlew --no-daemon assembleRelease "$@"
cd ..

APK=android/app/build/outputs/apk/release/app-release.apk
if [ -f "$APK" ]; then
  mkdir -p download
  cp "$APK" download/UCXP-Messenger.apk
  echo "APK-OK download/UCXP-Messenger.apk ($(du -h download/UCXP-Messenger.apk | cut -f1))"
else
  echo "APK-MISSING: $APK"
  exit 1
fi
