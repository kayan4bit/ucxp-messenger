// ─────────────────────────────────────────────────────────────
// MIGRATE — seal existing plaintext durability snapshots (.snap)
// with the machine key (same scheme as src/lib/at-rest.ts).
// Legacy plaintext passes through openAtRest semantics: anything
// already prefixed enc1: is left untouched.
// ─────────────────────────────────────────────────────────────
import { createCipheriv, randomBytes } from 'crypto'
import { readdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

const KEY_PATH = join(process.cwd(), 'db', '.machine-key')
import { existsSync } from 'fs'
if (!existsSync(KEY_PATH)) {
  writeFileSync(KEY_PATH, randomBytes(32).toString('hex') + '\n', { mode: 0o600 })
  console.log('machine key generated:', KEY_PATH)
}
const key = Buffer.from(readFileSync(KEY_PATH, 'utf8').trim(), 'hex')
if (key.length !== 32) throw new Error('machine key corrupt')

function seal(plain) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `enc1:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`
}

const dir = join(process.cwd(), 'db', 'accounts')
let sealed = 0
let already = 0
for (const f of readdirSync(dir).filter((f) => f.endsWith('.snap'))) {
  const p = join(dir, f)
  const raw = readFileSync(p, 'utf8')
  if (raw.startsWith('enc1:')) {
    already++
    continue
  }
  // sanity: must be valid JSON before sealing
  JSON.parse(raw)
  writeFileSync(p, seal(raw))
  sealed++
}
console.log(`snapshots sealed: ${sealed}, already sealed: ${already}`)
