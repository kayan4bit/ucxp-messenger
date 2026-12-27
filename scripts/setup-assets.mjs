#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — binary asset restorer.
//
// This repository deliberately does NOT commit large binaries
// verbatim. Everything non-textual is restored byte-identically
// by this script, from one of three sources:
//
//   1. binary-assets/*.b64      — custom assets (wallpaper, PWA
//                                 icons, screenshots) shipped as
//                                 base64 text and decoded here.
//   2. node_modules             — the MediaPipe wasm/js loaders
//                                 are byte-identical copies of the
//                                 installed @mediapipe/tasks-vision
//                                 (run `bun install` first).
//   3. Pinned upstream URL      — the BlazeFace model is fetched
//                                 from Google's storage with a
//                                 hard sha256 pin.
//
// Every restored file is sha256-verified. Re-runnable (idempotent).
//
//   bun scripts/setup-assets.mjs
// ─────────────────────────────────────────────────────────────

import { mkdir, readFile, writeFile, copyFile, access } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

const exists = async (p) => {
  try { await access(p); return true } catch { return false }
}

// ── 1) base64-shipped custom assets ──────────────────────────
const B64_ASSETS = [
  { b64: 'binary-assets/public_wallpaper.jpg.b64',              out: 'public/wallpaper.jpg' },
  { b64: 'binary-assets/public_icons_icon-192.png.b64',         out: 'public/icons/icon-192.png' },
  { b64: 'binary-assets/public_icons_icon-512.png.b64',         out: 'public/icons/icon-512.png' },
  { b64: 'binary-assets/public_icons_maskable-192.png.b64',     out: 'public/icons/maskable-192.png' },
  { b64: 'binary-assets/public_icons_maskable-512.png.b64',     out: 'public/icons/maskable-512.png' },
  { b64: 'binary-assets/.zscripts_eol-desktop.png.b64',         out: '.zscripts/eol-desktop.png' },
  { b64: 'binary-assets/.zscripts_eol-mobile.png.b64',          out: '.zscripts/eol-mobile.png' },
]

// ── 2) MediaPipe loaders: verified copies from node_modules ──
// PINS MUST MATCH the installed @mediapipe/tasks-vision version (the
// FilesetResolver loads THESE files against THAT bundle — a version
// mismatch makes face detection silently fail). Re-hash after any
// dependency bump: sha256sum node_modules/@mediapipe/tasks-vision/wasm/*
const WASM_DIR = 'public/mediapipe/wasm'
const WASM_PKG = 'node_modules/@mediapipe/tasks-vision/wasm'
const WASM_FILES = {
  'vision_wasm_internal.wasm':        '19a52123f13011bc106556d5c40f5deda922e01220ebb9acca9b2c7292bd0122',
  'vision_wasm_module_internal.wasm': '9551169cf8ba633aef26ce709ec4fc9084540b119706440f66ce8f967418cf1a',
  'vision_wasm_internal.js':          '67b4ad679449712b3711f2979a580f893980e05e6ccec74c89149094387ed8b4',
  'vision_wasm_module_internal.js':   '359a23ccd39f2f4184bc5938d5788c859eff7f0760c36dc29b5facc3522210c8',
}

// ── 3) BlazeFace short-range model (pinned upstream) ─────────
const TFLITE_OUT = 'public/mediapipe/blaze_face_short_range.tflite'
const TFLITE_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/' +
  'blaze_face_short_range/float16/1/blaze_face_short_range.tflite'
const TFLITE_SHA = 'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f'

let restored = 0, skipped = 0, failed = 0

async function restoreB64({ b64, out }) {
  const outPath = path.join(ROOT, out)
  const raw = Buffer.from((await readFile(path.join(ROOT, b64), 'utf8')).trim(), 'base64')
  if (await exists(outPath) && sha256(await readFile(outPath)) === sha256(raw)) {
    skipped++; return
  }
  await mkdir(path.dirname(outPath), { recursive: true })
  await writeFile(outPath, raw)
  restored++
  console.log(`restored  ${out} (${raw.length} bytes)`)
}

async function restoreWasm(name, want) {
  const outPath = path.join(ROOT, WASM_DIR, name)
  if (await exists(outPath) && sha256(await readFile(outPath)) === want) {
    skipped++; return
  }
  const src = path.join(ROOT, WASM_PKG, name)
  if (!(await exists(src))) {
    failed++
    console.error(`MISSING   ${WASM_PKG}/${name} — run \`bun install\` first, then re-run this script`)
    return
  }
  const buf = await readFile(src)
  if (sha256(buf) !== want) {
    failed++
    console.error(`HASH MISMATCH for node_modules copy of ${name} — expected ${want}, got ${sha256(buf)}`)
    return
  }
  await mkdir(path.dirname(outPath), { recursive: true })
  await writeFile(outPath, buf)
  restored++
  console.log(`restored  ${WASM_DIR}/${name} (${buf.length} bytes, from node_modules)`)
}

async function restoreTflite() {
  const outPath = path.join(ROOT, TFLITE_OUT)
  if (await exists(outPath) && sha256(await readFile(outPath)) === TFLITE_SHA) {
    skipped++; return
  }
  try {
    const res = await fetch(TFLITE_URL)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    if (sha256(buf) !== TFLITE_SHA) {
      failed++
      console.error(`HASH MISMATCH for downloaded model — expected ${TFLITE_SHA}, got ${sha256(buf)}`)
      return
    }
    await mkdir(path.dirname(outPath), { recursive: true })
    await writeFile(outPath, buf)
    restored++
    console.log(`restored  ${TFLITE_OUT} (${buf.length} bytes, pinned upstream)`)
  } catch (e) {
    failed++
    console.error(`FAILED to fetch ${TFLITE_URL}: ${e.message}`)
  }
}

console.log('── UCXP Messenger · setup-assets ──')
for (const a of B64_ASSETS) await restoreB64(a)
for (const [name, want] of Object.entries(WASM_FILES)) await restoreWasm(name, want)
await restoreTflite()
console.log(`── done · restored ${restored} · already ok ${skipped} · failed ${failed} ──`)
if (failed > 0) {
  // Build images (Cloudflare Pages, CI) may lack network access to the pinned
  // upstream model or an optional package. The sha256 check above still
  // guarantees that nothing unverified is ever written; in soft mode a
  // missing optional asset is a warning rather than a failed build.
  if (process.env.UCXP_ASSETS_SOFT === '1') {
    console.warn('── soft mode: continuing despite failed optional assets ──')
    process.exit(0)
  }
  process.exit(1)
}
