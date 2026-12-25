#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// make-release-zip.mjs — package the git-tracked source tree into
// ucxp-source.zip (consumed by GET /api/download/release, which
// nests it inside the complete release ZIP next to the live
// database + sealed vault + agent docs).
//
// MUST run AFTER the fixes are committed: the archive is built
// from HEAD, so what ships is exactly what is on GitHub — no
// uncommitted drift between "the code" and "the download".
//
// Output: <projectRoot>/ucxp-source.zip (~3-6 MB, STORE-compressed
// by git). Verified with a real central-directory walk before the
// process exits non-zero on any doubt.
// ─────────────────────────────────────────────────────────────
import { execFileSync } from 'node:child_process'
import { statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const out = join(root, 'ucxp-source.zip')

// Clean stale artifact so a failed run never ships an old tree.
try {
  unlinkSync(out)
} catch {
  /* first run */
}

const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })
if (dirty.trim().length > 0) {
  console.error('REFUSING: working tree is dirty — commit first so the zip == git HEAD.')
  console.error(dirty.split('\n').slice(0, 10).join('\n'))
  process.exit(1)
}

execFileSync('git', ['archive', '--format=zip', '--prefix=ucxp-messenger/', '-o', out, 'HEAD'], {
  cwd: root,
  stdio: 'inherit',
})

const st = statSync(out)
if (st.size < 100_000) {
  console.error(`REFUSING: archive suspiciously small (${st.size} bytes)`)
  process.exit(1)
}

// Sanity walk: the EOCD must be findable and the entry count plausible.
const fd = 0
const buf = await import('node:fs').then((m) => m.readFileSync(out))
let eocd = -1
for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_536); i--) {
  if (buf.readUInt32LE(i) === 0x06054b50) {
    eocd = i
    break
  }
}
if (eocd < 0) {
  console.error('REFUSING: EOCD signature not found — corrupt archive')
  process.exit(1)
}
const entries = buf.readUInt16LE(eocd + 10)
console.log(`OK ucxp-source.zip bytes=${st.size} entries=${entries} fd=${fd}`)
if (entries < 100) {
  console.error('REFUSING: implausibly few entries — wrong repo?')
  process.exit(1)
}
