// ─────────────────────────────────────────────────────────────
// DIGEST REPAIR — recompute tamper-seal digests after the email
// scrub so the entity-store hydration accepts the files again.
//   db/accounts/*.json + db/messages/*.json + db/groups/*.json
//     → sha256(canonicalJson(body-without-digest))  [sorted keys]
//   db/accounts/*.snap
//     → sha256(JSON.stringify(body-without-digest)) [insertion order]
// Idempotent — safe to run any time.
// ─────────────────────────────────────────────────────────────
import { createHash } from 'crypto'
import { readdirSync } from 'fs'
import { readEntityFile, writeEntityFile } from './lib/entity-file.mjs'
import { join } from 'path'

function canonicalJson(value) {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object') {
    const rec = value
    const keys = Object.keys(rec).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** Strip any leftover "email" key recursively (idempotent). */
function stripEmail(v) {
  if (Array.isArray(v)) return v.map(stripEmail)
  if (v && typeof v === 'object') {
    const out = {}
    for (const [k, val] of Object.entries(v)) {
      if (k === 'email') continue
      out[k] = stripEmail(val)
    }
    return out
  }
  return v
}

function fixFile(p, scheme) {
  let parsed
  try {
    parsed = readEntityFile(p)
  } catch {
    return 'unreadable'
  }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.digest !== 'string') return 'no-digest'
  parsed = stripEmail(parsed)
  const body = { ...parsed }
  delete body.digest
  const digest =
    scheme === 'canonical'
      ? createHash('sha256').update(canonicalJson(body)).digest('hex')
      : createHash('sha256').update(JSON.stringify(body)).digest('hex')
  if (digest === parsed.digest) return 'ok'
  const out = {}
  for (const k of Object.keys(body).sort()) out[k] = body[k]
  out.digest = digest
  writeEntityFile(p, out)
  return 'fixed'
}

const base = join(process.cwd(), 'db')
let fixed = 0
for (const [dir, exts, scheme] of [
  ['accounts', ['.json'], 'canonical'],
  ['messages', ['.json'], 'canonical'],
  ['groups', ['.json'], 'canonical'],
  ['accounts', ['.snap'], 'snap'],
]) {
  let files = []
  try {
    files = readdirSync(join(base, dir)).filter((f) => exts.some((e) => f.endsWith(e)))
  } catch {
    continue
  }
  for (const f of files) {
    const r = fixFile(join(base, dir, f), scheme)
    if (r === 'fixed') fixed++
    console.log(`${dir}/${f}: ${r}`)
  }
}
console.log(`\ndigests repaired: ${fixed}`)
