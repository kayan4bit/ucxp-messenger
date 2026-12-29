// Rebuild the committed release APK from its base64 mirror in
// binary-assets/ (the repo cannot carry raw binaries):
//   node scripts/restore-apk-from-repo.mjs download/UCXP-Messenger.apk
// Verifies the SHA-256 recorded in the file name comments below, so a
// corrupted mirror is caught before anyone installs it.
//
// Current committed build: v1.1.0 (versionCode 2)
//   sha256 f55d5ddbbe8599c8076c7a95f2331a9a26512f3ed43db04bd1806e49a080dcc0
//   size   3566014 bytes
//   signed with the operator-local ucxp-release.keystore (random password,
//   never committed — scripts/apk-build.sh regenerates it if missing; note
//   a regenerated keystore means a different signature, so users must
//   uninstall/reinstall to update).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'

const EXPECTED_SHA256 = 'f55d5ddbbe8599c8076c7a95f2331a9a26512f3ed43db04bd1806e49a080dcc0'
const out = process.argv[2] ?? 'download/UCXP-Messenger.apk'

const b64 = readFileSync('binary-assets/UCXP-Messenger-v1.1.0.apk.b64', 'utf8').trim()
const buf = Buffer.from(b64, 'base64')
const sha = createHash('sha256').update(buf).digest('hex')
if (sha !== EXPECTED_SHA256) {
  console.error(`SHA-256 MISMATCH — mirror is corrupt.\nexpected ${EXPECTED_SHA256}\ngot      ${sha}`)
  process.exit(1)
}
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, buf, { mode: 0o600 })
console.log(`APK restored: ${out} (${buf.length} bytes, sha256 ${sha})`)
