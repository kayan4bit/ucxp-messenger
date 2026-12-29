// Rebuild the committed release APK from its base64 mirror in
// binary-assets/ (the repo cannot carry raw binaries):
//   node scripts/restore-apk-from-repo.mjs download/UCXP-Messenger.apk
// Verifies the SHA-256 recorded in the file name comments below, so a
// corrupted mirror is caught before anyone installs it.
//
// Current committed build: v1.2.0 (versionCode 3)
//   sha256 0830ea6623513094c8c134db82fa3be5ed505ed59e804598ad0404598122fefa
//   size   3566722 bytes
//   new: ConnectionKeeperService (background connector for calling — the
//   WebView socket never freezes, incoming calls ring with the screen off).
//   signed with the operator-local ucxp-release.keystore (random password,
//   never committed — scripts/apk-build.sh regenerates it if missing; note
//   a regenerated keystore means a different signature, so users must
//   uninstall/reinstall to update).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'

const EXPECTED_SHA256 = '0830ea6623513094c8c134db82fa3be5ed505ed59e804598ad0404598122fefa'
const out = process.argv[2] ?? 'download/UCXP-Messenger-v1.2.0.apk'

const raw = readFileSync('binary-assets/UCXP-Messenger-v1.2.0.apk.b64', 'utf8')
// the mirror carries leading `//` comment lines (sha/size provenance) —
// strip them so only the base64 payload is decoded.
const b64 = raw
  .split('\n')
  .filter((l) => l.trim() !== '' && !l.trim().startsWith('//'))
  .join('')
  .trim()
const buf = Buffer.from(b64, 'base64')
const sha = createHash('sha256').update(buf).digest('hex')
if (sha !== EXPECTED_SHA256) {
  console.error(`SHA-256 MISMATCH — mirror is corrupt.\nexpected ${EXPECTED_SHA256}\ngot      ${sha}`)
  process.exit(1)
}
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, buf, { mode: 0o600 })
console.log(`APK restored: ${out} (${buf.length} bytes, sha256 ${sha})`)
