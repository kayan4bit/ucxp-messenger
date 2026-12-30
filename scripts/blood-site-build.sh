#!/usr/bin/env bash
# blood-site-build.sh - compile the website's Blood list engine to WebAssembly.
# Source: blood-site/src/*.blood   Output: public/blood/ucxp-list.wasm
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

[ -x "$ROOT/.blood-home/bin/blood" ] || { echo "blood-site: missing .blood-home/bin/blood (Blood 0.0.28)" >&2; exit 1; }
if [ -z "${BLOOD_WASM_LD:-}" ]; then
  if [ -x "$ROOT/.clang/bin/wasm-ld" ]; then
    export BLOOD_WASM_LD="$ROOT/.clang/bin/wasm-ld"
  elif command -v wasm-ld >/dev/null 2>&1; then
    export BLOOD_WASM_LD="$(command -v wasm-ld)"
  else
    echo "blood-site: wasm-ld not found. Install LLVM lld 18 and set BLOOD_WASM_LD." >&2
    exit 1
  fi
fi
export PATH="$ROOT/.clang/bin:$ROOT/.blood-home/bin:$PATH"
if [ -x "$ROOT/.clang/bin/clang" ]; then export BLOOD_CC="$ROOT/.clang/bin/clang"; fi
mkdir -p "$ROOT/public/blood"

echo "[blood-site] 1/2 test Blood site module"
(cd "$ROOT/blood-site" && blood check && blood test 'ucxp_list.')

echo "[blood-site] 2/2 build WebAssembly"
(cd "$ROOT/blood-site" && blood build ucxp_list --release --target wasm32-unknown-unknown --emit cdylib -o "$ROOT/public/blood/ucxp-list.wasm")
ls -l "$ROOT/public/blood/ucxp-list.wasm"
sha256sum "$ROOT/public/blood/ucxp-list.wasm"
