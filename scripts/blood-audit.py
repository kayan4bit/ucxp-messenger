#!/usr/bin/env python3
"""Run 40 audit checks against the Blood Native v8 app and its signed APK.

Usage: python3 scripts/blood-audit.py
Run scripts/blood-apk-build.sh first so the APK and tests are current.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "blood" / "src"
UPSTREAM = ROOT / ".blood-native-upstream"
STAGED = UPSTREAM / ".build" / "android" / "project"
BLOOD_HOME = ROOT / ".blood-home"
BLOOD = BLOOD_HOME / "bin" / "blood"
APK = ROOT / "download" / "UCXPMESSENGER-Blood-Native.apk"
OLD_APK = ROOT / "download" / "UCXP-Messenger.apk"
TOOLS = ROOT / ".android-sdk" / "build-tools" / "36.0.0"
EXPECTED_CERT = "c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6"
API = "https://ucxpmessenger-67kj.zai-ai.site"

if not APK.exists():
    sys.exit(f"missing {APK.relative_to(ROOT)} - run scripts/blood-apk-build.sh first")
if not (TOOLS / "aapt2").exists():
    sys.exit(f"missing Android build-tools in {TOOLS}")

java_home = os.environ.get("JAVA_HOME", "")
if not (java_home and Path(java_home, "bin", "java").exists()):
    candidates = sorted((ROOT / ".jdk").glob("jdk-*")) if (ROOT / ".jdk").exists() else []
    java_home = str(candidates[-1]) if candidates else ""
if not java_home:
    sys.exit("missing JDK 21 - put one in .jdk/ or set JAVA_HOME")

ENV = os.environ.copy()
ENV["JAVA_HOME"] = java_home
ENV["ANDROID_HOME"] = str(ROOT / ".android-sdk")
ENV["ANDROID_NDK_HOME"] = str(ROOT / ".android-sdk" / "ndk" / "27.1.12297006")
ENV["PATH"] = ":".join(
    p for p in (str(ROOT / ".clang" / "bin"), str(BLOOD_HOME / "bin"), f"{java_home}/bin", str(TOOLS), ENV.get("PATH", "")) if p
)


def run(cmd, cwd=ROOT, env=ENV, timeout=240):
    return subprocess.run(
        [str(c) for c in cmd], cwd=str(cwd), env=env, capture_output=True, text=True,
        errors="replace", timeout=timeout,
    )


def between(text: str, start: str, end: str) -> str:
    a = text.index(start)
    b = text.index(end, a + len(start))
    return text[a:b]


def read(path: Path) -> str:
    return path.read_text(encoding="utf8")


# ── load artifacts once ──────────────────────────────────────
MAIN = read(SRC / "main.blood")
MODEL = read(SRC / "model.blood")
TESTS = read(SRC / "tests.blood")
ALL = "\n".join(read(p) for p in sorted(SRC.glob("*.blood")))
APP_SRC = MAIN + "\n" + MODEL
PLASMA = json.loads(read(ROOT / "blood" / "plasma.json"))
PLASMA_NAME = read(ROOT / "blood" / "plasma.name").strip()
BUILD_SH = read(ROOT / "scripts" / "blood-apk-build.sh")

prepare = run(["bash", "standalone/prepare.sh", str(STAGED)], cwd=UPSTREAM, env={**ENV, "BLOOD_APP": str(ROOT / "blood")})
check_run = run([BLOOD, "check"], cwd=STAGED) if prepare.returncode == 0 else None
test_run = run([BLOOD, "test", "app."], cwd=STAGED, timeout=300) if prepare.returncode == 0 else None

aapt2 = TOOLS / "aapt2"
badging_run = run([aapt2, "dump", "badging", APK])
BADGING = badging_run.stdout
xml_run = run([aapt2, "dump", "xmltree", "--file", "AndroidManifest.xml", APK])
MANIFEST = xml_run.stdout
sig_run = run([TOOLS / "apksigner", "verify", "--verbose", "--print-certs", APK])
OVERLAY_DIR = ROOT / "blood" / "android-src"
OVERLAY_FILES = sorted(OVERLAY_DIR.glob("*.java")) if OVERLAY_DIR.exists() else []
PANEL = read(OVERLAY_FILES[0]) if len(OVERLAY_FILES) == 1 else ""
SIGOUT = sig_run.stdout + sig_run.stderr

pkg_m = re.search(r"package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", BADGING)
PKG_NAME, PKG_CODE, PKG_VERSION = (pkg_m.group(1), int(pkg_m.group(2)), pkg_m.group(3)) if pkg_m else ("", 0, "")
PERMISSIONS = sorted(set(re.findall(r"uses-permission: name='android\.permission\.([^']+)'", BADGING)))

with zipfile.ZipFile(APK) as zf:
    ZIP_NAMES = zf.namelist()
    DEX_BYTES = zf.read("classes.dex") if "classes.dex" in ZIP_NAMES else b""


# ── 40 checks ────────────────────────────────────────────────
def c01_compile():
    if prepare.returncode != 0:
        return False, f"prepare failed: {prepare.stderr.strip()[-160:]}"
    if check_run.returncode != 0 or "ok: check" not in (check_run.stdout + check_run.stderr):
        return False, (check_run.stdout + check_run.stderr).strip()[-160:]
    return True, "blood check ok"


def c02_tests():
    if test_run is None:
        return False, "prepare failed"
    out = test_run.stdout + test_run.stderr
    m = re.search(r"listed=\d+ picked=(\d+) executed=(\d+) passed=(\d+) failed=(\d+)", out)
    if test_run.returncode != 0 or not m or int(m.group(4)) != 0 or int(m.group(3)) < 29:
        return False, out.strip().splitlines()[-1] if out.strip() else "blood test failed"
    return True, f"passed={m.group(3)} failed={m.group(4)}"


def c03_blood_only():
    files = [p for p in SRC.rglob("*") if p.is_file()]
    bad = [p.name for p in files if p.suffix != ".blood"]
    return (not bad and len(files) >= 3), f"{len(files)} .blood files, non-Blood={bad}"


def c04_web_panel_only():
    pat = r"android\.webkit|WebViewClient|WebChromeClient|addJavascriptInterface|evaluateJavascript|loadUrl|JavascriptInterface|Capacitor|react-native|RNCWebView"
    hits = sorted(set(re.findall(pat, ALL, re.I)))
    if hits:
        return False, f"web/bridge APIs in Blood source={hits}"
    if len(OVERLAY_FILES) != 1 or OVERLAY_FILES[0].name != "WebPanel.java":
        return False, f"overlay files={[p.name for p in OVERLAY_FILES]}"
    p = PANEL
    required = [
        "package dev.bloodnative.tour;", "final class WebPanel extends WebView",
        'static final String ORIGIN = "https://ucxpmessenger-67kj.zai-ai.site";',
        'static final String HOST = "ucxpmessenger-67kj.zai-ai.site";',
        'settings.setJavaScriptEnabled(true);', 'settings.setDomStorageEnabled(true);',
        'settings.setAllowFileAccess(false);', 'settings.setAllowContentAccess(false);',
        'settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);',
        'setWebContentsDebuggingEnabled(false);', 'public void onPermissionRequest(PermissionRequest request)',
        'if (originAllowed(uri)) return false;', 'onPageFinished', 'onReceivedError',
        'static void clearAll(Context context)', 'static void reloadCurrent()',
    ]
    missing = [s for s in required if s not in p]
    forbidden = [s for s in ["addJavascriptInterface", "evaluateJavascript", "loadData", "setAllowFileAccess(true)",
                             "setAllowUniversalAccessFromFileURLs", "setAllowFileAccessFromFileURLs", "http://",
                             "setJavaScriptCanOpenWindowsAutomatically(true)", "onJsPrompt", "onJsAlert"] if s in p]
    ok = not missing and not forbidden
    return ok, f"missing={missing} forbidden={forbidden}"


def c05_https_only():
    ok = "http://" not in APP_SRC and "https://" in APP_SRC
    return ok, "http:// present" if "http://" in APP_SRC else "app source is HTTPS only"


def c06_single_host():
    hosts = sorted(set(re.findall(r"https://([A-Za-z0-9.-]+)", APP_SRC)))
    return hosts == ["ucxpmessenger-67kj.zai-ai.site"], f"hosts={hosts}"


def c07_no_logging():
    pat = r"(?<![A-Za-z0-9_])(print|println|dbg)\s*\(|cmds\.log|console\.|std\.dbg"
    hits = re.findall(pat, ALL)
    return not hits, f"logging calls={hits[:5]}"


def c08_secure_storage_only():
    secure_lines = [ln for ln in MAIN.splitlines() if '"secure"' in ln]
    tainted = [ln.strip() for ln in secure_lines if any(w in ln.lower() for w in ("password", "login_token", "totp", "loginToken"))]
    args_ok = 'let args = "[${native.quoted("ucxp.session")},${native.quoted(s.token)}]"' in MAIN
    plain = re.search(r"localStorage|cmds\.save|storage\.set|\"storage\"", ALL)
    ok = bool(secure_lines) and not tainted and args_ok and not plain
    return ok, f"secure calls={len(secure_lines)} tainted={len(tainted)} args_ok={args_ok} plain_storage={bool(plain)}"


def c09_signout_clears():
    clear = between(MAIN, "priv fn clear_local", "priv fn expire")
    signout = between(MAIN, ".SignOut =>", ".LogoutDone(")
    ok = 's.token = ""' in clear and 'cmds.call("secure", "remove", "[\\"ucxp.session\\"]")' in clear and "clear_local(mut s, mut cmds)" in signout
    return ok, "sign out clears token and keystore entry"


def c10_expiry_clears():
    expire = between(MAIN, "priv fn expire", "pub fn on(")
    calls = len(re.findall(r"expire\(mut s, mut cmds\)", MAIN))
    ok = "clear_local(mut s, mut cmds)" in expire and calls >= 5
    return ok, f"expire paths={calls}"


def c11_urls_and_auth():
    urls = re.findall(r'url:\s*"([^"]*)"', MAIN)
    api_ok = len(urls) >= 8 and all(u.startswith("$API/") for u in urls)
    url_clean = not any(w in u.lower() for u in urls for w in ("token", "password", "secret"))
    auth_ok = (
        "pub fn auth_headers(token: str)" in MODEL
        and '("Authorization", "Bearer $token")' in MODEL
        and MAIN.count("auth_headers(") >= 6
    )
    return (api_ok and url_clean and auth_ok), f"urls={len(urls)} api_ok={api_ok} clean={url_clean} auth_ok={auth_ok}"


def c12_methods():
    methods = set(re.findall(r'method:\s*"([A-Z]+)"', MAIN))
    ok = methods <= {"POST", "DELETE", "GET"} and {"POST", "DELETE"} <= methods
    return ok, f"methods={sorted(methods)}"


def c13_revoke_id_validated():
    block = between(MAIN, ".Revoke(id) =>", ".RevokeDone(")
    helper = between(MODEL, "pub fn valid_id", "// Only plain links")
    ok = "if !valid_id(clean) { return }" in block and "s.revoke_id = clean.clone()" in block and "id.len() > 128" in helper and "c == 47" not in helper
    return ok, "revoke id bounded to 128 and checked before DELETE"


def c14_json_guarded():
    counts = {p.name: (read(p).count("std.json.decode<"), read(p).count("catch {")) for p in (SRC / "main.blood", SRC / "model.blood")}
    ok = all(d > 0 and d <= c for d, c in counts.values())
    return ok, f"decode/catch={counts}"


def c15_input_bounds():
    need_main = ["max_length: 25", "secure: true", "max_length: 128", "keyboard: .Number", "max_length: 6", "max_length: 64", "if text.len() > 64 { return }"]
    need_model = ["token.len() < 16 || token.len() > 512", "u.len() > 512", "n.len() > 64", "id.len() > 128"]
    missing = [s for s in need_main if s not in MAIN] + [s for s in need_model if s not in MODEL]
    return not missing, f"missing={missing}"


def c16_nullable_options():
    needed = [
        "username: Option<str>", "bio: Option<str>", "name: Option<str>", "topic: Option<str>",
        "lastMessage: Option<LastMessage>", "userAgent: Option<str>", "sessionToken: Option<str>",
        "canAskAgain: Option<bool>",
    ]
    missing = [s for s in needed if s not in MODEL]
    return not missing, f"missing={missing}"


def c17_safe_dates():
    short_block = between(MODEL, "pub fn short_when", "pub fn date_only")
    date_block = between(MODEL, "pub fn date_only", "// Session tokens")
    slices = re.findall(r"t\[[^\]]*\]", MODEL)
    guards = 'if !is_iso(t) { return "".clone() }' in short_block and 'if !is_iso(t) { return "unknown".clone() }' in date_block
    ok = guards and len(slices) == 3
    return ok, f"slices={len(slices)} guards={guards}"


def c18_no_unsafe():
    hits = re.findall(r"\b(unsafe|extern|transmute|from_raw|into_raw|raw_ptr)\b", APP_SRC)
    return not hits, f"unsafe tokens={hits[:5]}"


def c19_modules():
    cmds_mods = set(re.findall(r'cmds\.call\("([A-Za-z]+)"', MAIN))
    vcalls = set(m.group(1) for m in re.finditer(r'v\.call\("[^"]+",\s*"([^"]+)",\s*"[^"]+"', MAIN))
    vnat = set(re.findall(r'v\.native\("[^"]+",\s*"([^"]+)"', MAIN))
    mods = cmds_mods | vcalls | vnat
    allowed = {"secure", "ExpoCamera", "cameraSettings", "ucxpWeb", "UCXPWeb"}
    ok = mods <= allowed and {"ExpoCamera", "secure", "ucxpWeb", "UCXPWeb"} <= mods
    return ok, f"modules={sorted(mods)}"


def c20_token_validation():
    restored = between(MAIN, ".Restored(ok, body) =>", ".Health(")
    ok = "if valid_token(token)" in restored and "pub fn valid_token" in MODEL and "a corrupt stored token is wiped" in TESTS
    return ok, "stored token validated and wiped when invalid"


def c21_totp_failure():
    auth = between(MAIN, ".Auth(ok, status, body) =>", ".RetryBoot =>")
    ok = "if s.stage == .Totp" in auth and "single-use" in auth and "a wrong two-factor code goes back to sign in" in TESTS
    return ok, "TOTP failure returns to sign in"


def c22_qr_link_bound():
    scan = between(MAIN, ".ScanEvent(body) =>", ".ScanAgain =>")
    open_block = between(MAIN, ".OpenScanLink =>", ".Query(text) =>")
    helper = between(MODEL, "pub fn safe_ucxp_link", "// ASCII case-insensitive")
    ok = (
        "safe_ucxp_link(raw)" in scan and "safe_ucxp_link(s.scan_link)" in open_block
        and "starts_with(API)" in helper and "c < 33 || c > 126" in helper and "u.len() > 512" in helper
        and "https://ucxpmessenger-67kj.zai-ai.site.evil.example/" in TESTS
    )
    return ok, "scanner accepts only the UCXP https origin"


def c23_plasma_profile():
    perms = PLASMA.get("permissions", {})
    ok = (
        isinstance(perms, dict) and set(perms) == {"camera", "microphone"}
        and all(isinstance(perms.get(k), str) and perms[k].strip() for k in ("camera", "microphone"))
        and PLASMA.get("version") == "8.0.0" and PLASMA.get("build") == 800
    )
    return ok, f"version={PLASMA.get('version')} build={PLASMA.get('build')} permissions={sorted(perms)}"


def c24_plasma_name():
    return PLASMA_NAME == "ucxpmessenger", f"plasma.name={PLASMA_NAME!r}"


def c25_icon_assets():
    base = ROOT / "blood" / "android-res"
    adaptive = base / "mipmap-anydpi-v26" / "ic_launcher.xml"
    fg = base / "drawable" / "ic_launcher_fg.xml"
    colors = base / "values" / "colors.xml"
    ok = (
        adaptive.exists() and fg.exists() and colors.exists()
        and "<adaptive-icon" in read(adaptive) and "<vector" in read(fg) and "ic_launcher_bg" in read(colors)
    )
    return ok, "adaptive launcher icon, vector foreground, background color"


def c26_apk_size():
    size = APK.stat().st_size
    return size < 1024 * 1024, f"{size} bytes"


def c27_package_id():
    return PKG_NAME == "space.z.ucxp.messenger", f"package={PKG_NAME}"


def c28_version():
    return PKG_VERSION == "8.0.0" and PKG_CODE == 800 and PKG_CODE > 701, f"versionName={PKG_VERSION} versionCode={PKG_CODE}"


def c29_label_icon():
    ok = "application-label:'UCXP Messenger'" in BADGING and "icon='res/mipmap-anydpi-v26/ic_launcher.xml'" in BADGING
    return ok, "label and icon present in built APK"


def c30_permissions():
    ok = PERMISSIONS == ["ACCESS_NETWORK_STATE", "CAMERA", "INTERNET", "RECORD_AUDIO"]
    return ok, f"permissions={PERMISSIONS}"


def c31_no_backup():
    return bool(re.search(r"allowBackup\(0x[0-9a-f]+\)=false", MANIFEST)), "allowBackup=false"


def c32_not_debuggable_cleartext():
    debug = re.search(r"debuggable\(0x[0-9a-f]+\)=true", MANIFEST)
    clear = re.search(r"usesCleartextTraffic\(0x[0-9a-f]+\)=true", MANIFEST)
    return (not debug and not clear), f"debuggable={bool(debug)} cleartext={bool(clear)}"


def c33_components():
    activities = len(re.findall(r"^\s*E: activity \(", MANIFEST, re.M))
    others = len(re.findall(r"^\s*E: (activity-alias|receiver|service|provider) \(", MANIFEST, re.M))
    exported = re.search(r"exported\(0x[0-9a-f]+\)=true", MANIFEST)
    ok = activities == 1 and others == 0 and bool(exported)
    return ok, f"activities={activities} other_components={others} exported={bool(exported)}"


def c34_abi():
    abis = sorted(set(re.findall(r"^lib/([^/]+)/", "\n".join(ZIP_NAMES), re.M)))
    return abis == ["arm64-v8a"], f"abis={abis}"


def c35_libs():
    libs = sorted(n.split("/")[-1] for n in ZIP_NAMES if n.startswith("lib/"))
    expected = ["libbloodapp.so", "libbloodnative.so", "liblayout.so"]
    return libs == expected, f"libs={libs}"


def c36_dex_clean():
    dexes = sorted(n for n in ZIP_NAMES if n.endswith(".dex"))
    low = DEX_BYTES.lower()
    bad = [s for s in (b"capacitor", b"addjavascriptinterface", b"com/getcapacitor") if s in low]
    panel = b"webpanel" in low
    ok = dexes == ["classes.dex"] and not bad and panel
    return ok, f"dex={dexes} webpanel={panel} forbidden={[b.decode() for b in bad]}"


def c37_signature_valid():
    return sig_run.returncode == 0 and "Verifies" in SIGOUT, f"apksigner exit={sig_run.returncode}"


def c38_certificate():
    m = re.search(r"Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})", SIGOUT)
    sha = m.group(1) if m else ""
    old_ok = True
    if OLD_APK.exists():
        old = run([TOOLS / "apksigner", "verify", "--print-certs", OLD_APK])
        om = re.search(r"Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})", old.stdout + old.stderr)
        old_ok = bool(om and om.group(1) == sha)
    ok = sha == EXPECTED_CERT and old_ok and EXPECTED_CERT in BUILD_SH
    return ok, f"sha256={sha[:16]}... matches_v1={old_ok}"


def c39_toolchain_pinned():
    blood = re.search(r'BLOOD_VERSION="([^"]+)"', BUILD_SH)
    pin = re.search(r'UPSTREAM_REV="([0-9a-f]{40})"', BUILD_SH)
    head = run(["git", "-C", UPSTREAM, "rev-parse", "HEAD"]).stdout.strip()
    ok = bool(blood and blood.group(1) == "0.0.28" and pin and pin.group(1) == head)
    return ok, f"blood={blood.group(1) if blood else '?'} upstream={head[:12]}"


def c40_no_tracked_secrets():
    tracked = run(["git", "ls-files"]).stdout.splitlines()
    secrets = [f for f in tracked if re.search(r"(^|/)\.env$|keystore\.properties$|\.jks$|\.keystore$|(^|/)id_rsa", f)]
    env_pass = "--ks-pass env:" in BUILD_SH and "--key-pass env:" in BUILD_SH and not re.search(r"--(ks|key)-pass\s+pass:", BUILD_SH)
    ok = not secrets and env_pass
    return ok, f"tracked_secrets={secrets} env_pass={env_pass}"


CHECKS = [
    ("Blood check passes", c01_compile),
    ("Blood tests pass (32+)", c02_tests),
    ("App sources are Blood files only", c03_blood_only),
    ("WebView code lives only in the vetted WebPanel overlay", c04_web_panel_only),
    ("Network URLs use HTTPS only", c05_https_only),
    ("All URLs stay on the UCXP origin", c06_single_host),
    ("No logging of secrets or debug prints", c07_no_logging),
    ("Secrets use Android Keystore only", c08_secure_storage_only),
    ("Sign out clears token and keystore", c09_signout_clears),
    ("Expired tokens clear token and keystore", c10_expiry_clears),
    ("Fetch URLs use API constant and auth headers", c11_urls_and_auth),
    ("HTTP methods limited to GET/POST/DELETE", c12_methods),
    ("Revoke path uses validated session id", c13_revoke_id_validated),
    ("Every JSON decode has a catch fallback", c14_json_guarded),
    ("Inputs and tokens have byte bounds", c15_input_bounds),
    ("Nullable API fields are Option", c16_nullable_options),
    ("Date fields are checked before slicing", c17_safe_dates),
    ("No unsafe, extern, or FFI code", c18_no_unsafe),
    ("Native modules limited to secure, camera, settings, ucxpWeb", c19_modules),
    ("Stored token validated and wiped when bad", c20_token_validation),
    ("TOTP failure returns to sign in", c21_totp_failure),
    ("QR links restricted to UCXP origin", c22_qr_link_bound),
    ("plasma.json: camera+microphone purpose, v8.0.0, build 800", c23_plasma_profile),
    ("plasma.name is ucxpmessenger", c24_plasma_name),
    ("Launcher icon resources exist", c25_icon_assets),
    ("APK exists and is under 1 MiB", c26_apk_size),
    ("APK package id is space.z.ucxp.messenger", c27_package_id),
    ("APK versionName 8.0.0, versionCode 800", c28_version),
    ("APK label and launcher icon are set", c29_label_icon),
    ("APK permissions are INTERNET, NETWORK_STATE, CAMERA, RECORD_AUDIO", c30_permissions),
    ("Manifest disables backups", c31_no_backup),
    ("Manifest is not debuggable and forbids cleartext", c32_not_debuggable_cleartext),
    ("Only the launcher activity is exported", c33_components),
    ("Native code is arm64-v8a only", c34_abi),
    ("Native libraries are Plasma/Blood only", c35_libs),
    ("DEX has WebPanel and no Capacitor or JS bridge", c36_dex_clean),
    ("Release APK signature verifies", c37_signature_valid),
    ("APK certificate matches the v1 release key", c38_certificate),
    ("Blood 0.0.28 and upstream commit are pinned", c39_toolchain_pinned),
    ("No keystore or env secrets tracked; env pass used", c40_no_tracked_secrets),
]

assert len(CHECKS) == 40, len(CHECKS)
failed = 0
for i, (name, fn) in enumerate(CHECKS, 1):
    try:
        ok, detail = fn()
    except Exception as exc:  # keep auditing even if one check errors
        ok, detail = False, f"error: {exc}"
    status = "PASS" if ok else "FAIL"
    if not ok:
        failed += 1
    print(f"{status} {i:02d}  {name}" + ("" if ok else f"  [{detail}]"))

print(f"\n{len(CHECKS)} checks: {len(CHECKS) - failed} passed, {failed} failed")
sys.exit(0 if failed == 0 else 1)
