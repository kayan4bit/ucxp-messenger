#!/usr/bin/env bash
# Background installer: Android SDK cmdline-tools + platform + build-tools.
# Installs into /home/z/my-project/.android-sdk (gitignored), Gradle user home
# redirected to /home/z/my-project/.gradle-home so nothing lands outside the project.
set -x
SDK=/home/z/my-project/.android-sdk
GHOME=/home/z/my-project/.gradle-home
mkdir -p "$SDK" "$GHOME"
cd "$SDK"

echo "[1/4] downloading cmdline-tools..."
curl -sSL --max-time 500 -o cmdtools.zip \
  https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip || exit 1
echo "[2/4] unzipping..."
unzip -q cmdtools.zip && rm cmdtools.zip
mkdir -p cmdline-tools/latest
mv cmdline-tools/bin cmdline-tools/lib cmdline-tools/source.properties cmdline-tools/NOTICE.txt cmdline-tools/latest/ 2>/dev/null || true
ls cmdline-tools/latest/bin || exit 1

export ANDROID_HOME="$SDK"
export ANDROID_SDK_ROOT="$SDK"
export GRADLE_USER_HOME="$GHOME"
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64

echo "[3/4] accepting licenses..."
yes | "$SDK/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK" --licenses >"$SDK/license.log" 2>&1

echo "[4/4] installing packages..."
yes | "$SDK/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK" \
  "platform-tools" "platforms;android-34" "build-tools;34.0.0" >"$SDK/install.log" 2>&1

echo "SDK-INSTALL-DONE rc=$?"
ls "$SDK"
