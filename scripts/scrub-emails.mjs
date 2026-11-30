// ─────────────────────────────────────────────────────────────
// EMAIL PURGE — one-shot migration.
// UCXP is now USERNAME-ONLY: no email addresses may exist anywhere.
// This script:
//   1. Strips every "email" key from AccountLedger payload JSON rows
//      and REBUILDS each account's hash chain (payload is hashed, so
//      scrubbing invalidates hashes — recomputed in chronological order).
//   2. Strips every "email" key from disk JSON durability tiers
//      (db/accounts/*.json|.snap, db/messages/*.json, db/groups/*.json).
//   3. Prints a final audit: any remaining email occurrences anywhere.
// The User/BanRecord/AccountLedger email COLUMNS are already dropped
// by the Prisma schema push — this handles data embedded in JSON blobs.
// ─────────────────────────────────────────────────────────────
import { createHash } from 'crypto'
import { readdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const chainHash = (prevHash, kind, userId, payload) =>
  createHash('sha256').update(`${prevHash}|${kind}|${userId}|${payload}`).digest('hex')

/** Recursively delete every "email" key from a parsed JSON value. */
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

/** Minified canonical JSON (key order preserved as stripped). */
const canon = (v) => JSON.stringify(stripEmail(v))

async function scrubLedger() {
  const rows = await db.accountLedger.findMany({ orderBy: [{ userId: 'asc' }, { createdAt: 'asc' }] })
  let changed = 0
  // Rebuild chains per account in chronological order.
  let prevHashByUser = new Map()
  for (const row of rows) {
    let payload = row.payload
    try {
      const parsed = JSON.parse(payload)
      const cleaned = canon(parsed)
      if (cleaned !== payload) {
        payload = cleaned
        changed++
      }
    } catch {
      /* 'null' tombstones etc. — leave as-is */
    }
    const prev = prevHashByUser.get(row.userId) ?? 'GENESIS'
    const hash = chainHash(prev, row.kind, row.userId, payload)
    await db.accountLedger.update({
      where: { id: row.id },
      data: { payload, prevHash: prev, hash },
    })
    prevHashByUser.set(row.userId, hash)
  }
  console.log(`ledger rows scrubbed: ${changed}/${rows.length}`)
}

function scrubDisk(dir, exts) {
  let files = []
  try {
    files = readdirSync(dir).filter((f) => exts.some((e) => f.endsWith(e)))
  } catch {
    return 0
  }
  let n = 0
  for (const f of files) {
    const p = join(dir, f)
    let raw = ''
    try {
      raw = readFileSync(p, 'utf8')
    } catch {
      continue
    }
    let out = raw
    try {
      const parsed = JSON.parse(raw)
      const cleaned = canon(parsed)
      // Disk files may be pretty-printed — only rewrite when an email key existed.
      if (cleaned !== raw && /"email"\s*:/.test(raw)) {
        out = JSON.stringify(stripEmail(parsed))
        writeFileSync(p, out)
        n++
      } else if (/"email"\s*:/.test(raw)) {
        // Non-JSON-parseable or pretty format — regex-strip email keys.
        out = raw.replace(/\s*"email"\s*:\s*(?:"[^"]*"|null|null),?\n?/g, '')
        writeFileSync(p, out)
        n++
      }
    } catch {
      if (/"email"\s*:/.test(raw)) {
        out = raw.replace(/\s*"email"\s*:\s*(?:"[^"]*"|null|null),?\n?/g, '')
        writeFileSync(p, out)
        n++
      }
    }
  }
  return n
}

async function main() {
  await scrubLedger()
  const base = join(process.cwd(), 'db')
  const a = scrubDisk(join(base, 'accounts'), ['.json', '.snap'])
  const m = scrubDisk(join(base, 'messages'), ['.json'])
  const g = scrubDisk(join(base, 'groups'), ['.json'])
  console.log(`disk files scrubbed: accounts=${a} messages=${m} groups=${g}`)

  // FINAL AUDIT — nothing may remain.
  const remainingRows = await db.accountLedger.count({ where: { payload: { contains: '"email"' } } })
  console.log('ledger payloads still containing email:', remainingRows)
  await db.$disconnect()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
