#!/usr/bin/env bash
# android-toolchain-install.sh — Android SDK + Temurin JDK into the project.
set -x
ROOT=/home/z/my-project
SDK=$ROOT/.android-sdk
GHOME=$ROOT/.gradle-home
mkdir -p "$SDK" "$GHOME"

echo "[1/5] Temurin JDK 21..."
if [ ! -x "$ROOT/.jdk/bin/javac" ]; then
  curl -sSL --max-time 500 -o /tmp/jdk21.tar.gz \
    "https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse" || exit 1
  mkdir -p "$ROOT/.jdk"
  tar -xzf /tmp/jdk21.tar.gz -C "$ROOT/.jdk" --strip-components=1
  rm /tmp/jdk21.tar.gz
fi
"$ROOT/.jdk/bin/javac" -version || exit 1

echo "[2/5] cmdline-tools..."
cd "$SDK"
if [ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
  curl -sSL --max-time 500 -o cmdtools.zip \
    https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip || exit 1
  unzip -q cmdtools.zip && rm cmdtools.zip
  mkdir -p cmdline-tools/latest
  mv cmdline-tools/bin cmdline-tools/lib cmdline-tools/source.properties cmdline-tools/NOTICE.txt cmdline-tools/latest/ 2>/dev/null || true
fi
ls "$SDK/cmdline-tools/latest/bin/sdkmanager" || exit 1

export ANDROID_HOME="$SDK"
export ANDROID_SDK_ROOT="$SDK"
export GRADLE_USER_HOME="$GHOME"
export JAVA_HOME="$ROOT/.jdk"

echo "[3/5] licenses..."
yes | "$SDK/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK" --licenses >"$SDK/license.log" 2>&1

echo "[4/5] packages..."
yes | "$SDK/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK" \
  "platform-tools" "platforms;android-34" "build-tools;34.0.0" >"$SDK/install.log" 2>&1

echo "[5/5] verify..."
ls "$SDK/platforms" "$SDK/build-tools" "$SDK/platform-tools/adb" >/dev/null || exit 1
echo "TOOLCHAIN-OK"
