#!/usr/bin/env bash
# blood-apk-build.sh — build, release-sign and package the Blood Native v8 APK.
#
# App logic lives in blood/src/*.blood. The vetted host overlay in
# blood/android-src/ adds one WebView panel for the full encrypted messenger
# and calls (the Blood screens stay in charge of sign in, chats, scan,
# account and sessions). The script drives the public Blood Native Plasma
# toolchain and our own release keystore:
#   1. Blood 0.0.28 compiler -> .blood-home (gitignored)
#   2. Blood Native (github.com/erkamyaman/blood-native, pinned commit) -> .blood-native-upstream (gitignored)
#   3. Android SDK 36 / build-tools 36.0.0 / NDK 27.1.12297006 -> .android-sdk (gitignored)
#   4. Release keystore -> ucxp-release.keystore + android/keystore.properties (gitignored)
#
# Output: download/UCXPMESSENGER-Blood-Native.apk (Blood Native v8, build 800)
# Built with the Blood Native compact profile (full LTO, R8, stripped native
# libraries) for the smallest APK.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

BLOOD_VERSION="0.0.28"
UPSTREAM_URL="https://github.com/erkamyaman/blood-native.git"
UPSTREAM_REV="01ffab73441025663b8a2c9824f96c3660292f45"
UPSTREAM="$ROOT/.blood-native-upstream"
BLOOD_HOME="$ROOT/.blood-home"
BUILD_TOOLS_VERSION="36.0.0"
NDK_VERSION="27.1.12297006"
APP_ID="space.z.ucxp.messenger"
OUT_PRIMARY="download/UCXPMESSENGER-Blood-Native.apk"
EXPECTED_CERT_SHA256="c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6"

die() { echo "blood-apk: $*" >&2; exit 1; }

# ── Java ─────────────────────────────────────────────────────
if [ -z "${JAVA_HOME:-}" ]; then
  for cand in "$ROOT/.jdk" "$ROOT"/.jdk/jdk-*; do
    if [ -x "$cand/bin/java" ]; then export JAVA_HOME="$cand"; break; fi
  done
fi
[ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/java" ] || die "No JDK 21 found. Put one in .jdk/ or set JAVA_HOME."

# ── Android SDK + NDK ────────────────────────────────────────
export ANDROID_HOME="${ANDROID_HOME:-$ROOT/.android-sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$ANDROID_HOME/ndk/$NDK_VERSION}"
TOOLS="$ANDROID_HOME/build-tools/$BUILD_TOOLS_VERSION"
[ -f "$ANDROID_HOME/platforms/android-36/android.jar" ] || die "Missing SDK platform 36 in $ANDROID_HOME. Install it with sdkmanager."
for tool in aapt2 d8 apksigner zipalign; do
  [ -x "$TOOLS/$tool" ] || die "Missing Android build-tool $tool ($BUILD_TOOLS_VERSION). Install it with sdkmanager."
done
[ -x "$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/"*/bin/clang ] || die "Missing NDK $NDK_VERSION at $ANDROID_NDK_HOME."

export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$TOOLS:$PATH"

# ── Blood compiler ───────────────────────────────────────────
if [ ! -x "$BLOOD_HOME/bin/blood" ]; then
  echo "[blood-apk] installing Blood $BLOOD_VERSION into .blood-home..."
  tmp="$(mktemp)"
  curl -fsSL https://blood-lang.org/install.sh -o "$tmp"
  sh "$tmp" --version "$BLOOD_VERSION" --root "$BLOOD_HOME"
  rm -f "$tmp"
fi
export PATH="$BLOOD_HOME/bin:$PATH"
blood --version | grep -Fq "blood $BLOOD_VERSION " || die "Expected Blood $BLOOD_VERSION. Remove .blood-home and rerun to reinstall."

# ── Blood Native toolchain (pinned) ──────────────────────────
if [ ! -d "$UPSTREAM/.git" ]; then
  echo "[blood-apk] fetching Blood Native..."
  git clone --depth 1 "$UPSTREAM_URL" "$UPSTREAM"
fi
if [ "$(git -C "$UPSTREAM" rev-parse HEAD 2>/dev/null || true)" != "$UPSTREAM_REV" ]; then
  git -C "$UPSTREAM" fetch --depth 1 origin "$UPSTREAM_REV" >/dev/null 2>&1 || true
  if git -C "$UPSTREAM" rev-parse --verify -q "$UPSTREAM_REV^{commit}" >/dev/null 2>&1; then
    # -f discards the build script's own patches from earlier builds.
    git -C "$UPSTREAM" checkout -q -f "$UPSTREAM_REV"
  else
    echo "[blood-apk] warning: pinned commit $UPSTREAM_REV not fetched; using $(git -C "$UPSTREAM" rev-parse --short HEAD)" >&2
  fi
fi

# Keep the store identity of v1 so this v2 APK upgrades the installed app,
# and give it the proper display name (Plasma derives both from plasma.name).
python3 - "$UPSTREAM/standalone/identity.sh" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding="utf8").read()
marker = 'if [ "$slug" = "ucxpmessenger" ]; then'
if marker not in s:
    old = '  android_id="$ios_id"\nelif'
    new = (
        '  android_id="$ios_id"\n'
        '  if [ "$slug" = "ucxpmessenger" ]; then\n'
        '    android_id="space.z.ucxp.messenger"\n'
        '    ios_id="space.z.ucxp.messenger"\n'
        '    slug="UCXP Messenger"\n'
        '  fi\n'
        'elif'
    )
    if old not in s:
        raise SystemExit("identity.sh changed upstream; cannot bind app id")
    s = s.replace(old, new, 1)
    open(p, "w", encoding="utf8").write(s)
PY

# Give plasma apps an optional android-res overlay (launcher icon, colors).
python3 - "$UPSTREAM/standalone/android/run.sh" <<'PATCH_RUNSH'
import sys
p = sys.argv[1]
s = open(p, encoding="utf8").read()
marker = "# UCXP_RES_OVERLAY"
if marker not in s:
    old = """  mv "$out/AndroidManifest.xml" "$out/profile.xml"
  manifest="$out/profile.xml"
else"""
    new = """  mv "$out/AndroidManifest.xml" "$out/profile.xml"
  manifest="$out/profile.xml"
  # UCXP_RES_OVERLAY
  if [ -d "$app_dir/android-res" ]; then
    cp -R "$app_dir/android-res/." "$out/res/"
    sed -i 's/<application /<application android:icon="@mipmap\\/ic_launcher" android:roundIcon="@mipmap\\/ic_launcher" /' "$manifest"
    "$tools/aapt2" compile --dir "$out/res" -o "$out/res.zip"
    resources=(-R "$out/res.zip")
  fi
else"""
    if old not in s:
        raise SystemExit("run.sh changed upstream; cannot add the icon overlay")
    s = s.replace(old, new, 1)
    open(p, "w", encoding="utf8").write(s)
PATCH_RUNSH

# Compile the UCXP host overlay (blood/android-src/*.java) with the Blood host.
python3 - "$UPSTREAM/standalone/android/run.sh" <<'PATCH_RUNSH_APP'
import sys
p = sys.argv[1]
s = open(p, encoding="utf8").read()
marker = "# UCXP_APP_SOURCES"
if marker not in s:
    old = 'sources=(standalone/android/src/dev/bloodnative/tour/*.java)'
    new = ('sources=(standalone/android/src/dev/bloodnative/tour/*.java)\n'
           '  # UCXP_APP_SOURCES\n'
           '  if [ -d "$app_dir/android-src" ]; then\n'
           '    mkdir -p "$out/app-src/dev/bloodnative/tour"\n'
           '    cp "$app_dir/android-src/"*.java "$out/app-src/dev/bloodnative/tour/"\n'
           '    sources+=("$out/app-src/dev/bloodnative/tour/"*.java)\n'
           '  fi')
    if old not in s:
        raise SystemExit("run.sh changed upstream; cannot add the host overlay sources")
    s = s.replace(old, new, 1)
    open(p, "w", encoding="utf8").write(s)
PATCH_RUNSH_APP

# Host hooks: create/update/close the UCXPWeb panel, wire its events, and
# route the ucxpWeb reload/clear calls. Blood source stays free of WebView
# plumbing; only blood/android-src/WebPanel.java talks to android.webkit.
python3 - "$UPSTREAM/standalone/android/src/dev/bloodnative/tour/Renderer.java" <<'PATCH_RENDERER'
import sys
p = sys.argv[1]
s = open(p, encoding="utf8").read()
marker = "UCXP_WEB_PANEL"
if marker not in s:
    edits = [
        ('            case "ExpoCamera": return new CameraView(context);\n            case "RNCWebView": return new LiquidView(context);',
         '            case "ExpoCamera": return new CameraView(context);\n            case "UCXPWeb": return new WebPanel(context); // UCXP_WEB_PANEL\n            case "RNCWebView": return new LiquidView(context);'),
        ('            if (view instanceof CameraView) ((CameraView) view).close();',
         '            if (view instanceof CameraView) ((CameraView) view).close();\n            if (view instanceof WebPanel) ((WebPanel) view).close();'),
        ('            ((CameraView)v).configure(str(n,"facing"),Boolean.TRUE.equals(props.get("barcodeScannerEnabled")));\n        } else if (v instanceof Film) {',
         '            ((CameraView)v).configure(str(n,"facing"),Boolean.TRUE.equals(props.get("barcodeScannerEnabled")));\n        } else if (v instanceof WebPanel) { // UCXP_WEB_PANEL\n            WebPanel panel = (WebPanel)v;\n            panel.onLoaded = () -> send(n,"topLoaded");\n            panel.onError = message -> send(n,"topError","message",message);\n            panel.load(str(n,"url"));\n        } else if (v instanceof Film) {'),
        ('        if (view instanceof Film) ((Film)view).release();\n        if (view.getParent() != null)',
         '        if (view instanceof Film) ((Film)view).release();\n        if (view instanceof WebPanel) ((WebPanel)view).close();\n        if (view.getParent() != null)'),
    ]
    for old, new in edits:
        if old not in s:
            raise SystemExit("Renderer.java changed upstream; cannot hook the UCXPWeb panel")
        s = s.replace(old, new, 1)
    open(p, "w", encoding="utf8").write(s)
PATCH_RENDERER

python3 - "$UPSTREAM/standalone/android/src/dev/bloodnative/tour/MainActivity.java" <<'PATCH_MAIN'
import sys
p = sys.argv[1]
s = open(p, encoding="utf8").read()
marker = "UCXP_WEB_PANEL"
if marker not in s:
    edits = [
        ('            switch(name+"."+method) {\n                case "fonts.load":',
         '            switch(name+"."+method) {\n                case "ucxpWeb.reload": // UCXP_WEB_PANEL\n                    WebPanel.reloadCurrent();\n                    engine.reply(token,true,200,"");\n                    return;\n                case "ucxpWeb.clear":\n                    WebPanel.clearAll(this);\n                    engine.reply(token,true,200,"");\n                    return;\n                case "fonts.load":'),
        ('        super.onRequestPermissionsResult(request,names,results);\n        devices.onRequestPermissionsResult(request,names,results);',
         '        super.onRequestPermissionsResult(request,names,results);\n        WebPanel.onPermissionResult(request,names,results); // UCXP_WEB_PANEL\n        devices.onRequestPermissionsResult(request,names,results);'),
        ('        pickers.onActivityResult(request,result,data);\n    }',
         '        pickers.onActivityResult(request,result,data);\n        WebPanel.onFileResult(request,result,data); // UCXP_WEB_PANEL\n    }'),
    ]
    for old, new in edits:
        if old not in s:
            raise SystemExit("MainActivity.java changed upstream; cannot hook the UCXPWeb panel")
        s = s.replace(old, new, 1)
    open(p, "w", encoding="utf8").write(s)
PATCH_MAIN

# ── Release keystore ─────────────────────────────────────────
[ -f "$ROOT/ucxp-release.keystore" ] && [ -f "$ROOT/android/keystore.properties" ] \
  || die "Release keystore or android/keystore.properties is missing. Restore them before building."

# ── Build (Blood -> arm64 .so -> APK) ────────────────────────
echo "[blood-apk] building Blood Native app from blood/src/*.blood + android-src host overlay (compact profile)..."
(cd "$UPSTREAM" && PLASMA_COMPACT=1 bash standalone/build android "$ROOT/blood")

RAW="$UPSTREAM/.build/android/unsigned.apk"
[ -f "$RAW" ] || die "Expected build output at $RAW"

# ── Align + release-sign + name ──────────────────────────────
mkdir -p "$ROOT/.build/blood" "$ROOT/download"
ALIGNED="$ROOT/.build/blood/UCXPMESSENGER-Blood-Native-aligned.apk"
"$TOOLS/zipalign" -f -p 4 "$RAW" "$ALIGNED"

KS_PASS="$(sed -n 's/^storePassword=//p' "$ROOT/android/keystore.properties")"
KEY_PASS="$(sed -n 's/^keyPassword=//p' "$ROOT/android/keystore.properties")"
KEY_ALIAS="$(sed -n 's/^keyAlias=//p' "$ROOT/android/keystore.properties")"
KEY_ALIAS="${KEY_ALIAS:-ucxp}"
[ -n "$KS_PASS" ] && [ -n "$KEY_PASS" ] || die "android/keystore.properties is missing storePassword or keyPassword."

UCXP_KS_PASS="$KS_PASS" UCXP_KEY_PASS="$KEY_PASS" "$TOOLS/apksigner" sign \
  --ks "$ROOT/ucxp-release.keystore" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass env:UCXP_KS_PASS \
  --key-pass env:UCXP_KEY_PASS \
  --out "$ROOT/$OUT_PRIMARY" \
  "$ALIGNED"
rm -f "$ROOT/$OUT_PRIMARY.idsig"

# ── Verify identity and signature ────────────────────────────
BADGING="$("$TOOLS/aapt2" dump badging "$ROOT/$OUT_PRIMARY")"
echo "$BADGING" | grep -Fq "package: name='$APP_ID'" || die "Unexpected package id in built APK."
EXPECTED_BUILD="$(python3 -c 'import json; print(json.load(open("blood/plasma.json"))["build"])')"
echo "$BADGING" | grep -Fq "versionCode='$EXPECTED_BUILD'" || die "Unexpected versionCode in built APK."
"$TOOLS/apksigner" verify --verbose "$ROOT/$OUT_PRIMARY" >/dev/null || die "APK signature verification failed."
CERT_SHA="$("$TOOLS/apksigner" verify --print-certs "$ROOT/$OUT_PRIMARY" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | head -1)"
[ "$CERT_SHA" = "$EXPECTED_CERT_SHA256" ] || die "Signing certificate mismatch: $CERT_SHA"

echo "[blood-apk] built $OUT_PRIMARY ($(du -h "$ROOT/$OUT_PRIMARY" | cut -f1))"
echo "$BADGING" | grep -E "^(package:|sdkVersion:|targetSdkVersion:|application-label:|native-code:)" || true
sha256sum "$ROOT/$OUT_PRIMARY"
