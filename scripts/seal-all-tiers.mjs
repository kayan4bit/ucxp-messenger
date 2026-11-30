// ─────────────────────────────────────────────────────────────
// UCXP — ONE-SHOT: seal every entity-tier JSON file at rest.
// Reads each tier file (legacy plaintext passes through), then
// rewrites the body machine-sealed (AES-256-GCM, db/.machine-key).
// Idempotent: already-sealed files are rewritten sealed as well.
// Usage: bun scripts/seal-all-tiers.mjs
// ─────────────────────────────────────────────────────────────
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openEntity, sealEntity } from './lib/entity-file.mjs'

const TIERS = ['db/accounts', 'db/messages', 'db/groups']
let sealed = 0
let already = 0
let skipped = 0

for (const tier of TIERS) {
  let files = []
  try {
    files = readdirSync(tier).filter((f) => f.endsWith('.json') && !f.endsWith('.tmp'))
  } catch {
    continue
  }
  for (const f of files) {
    const p = join(tier, f)
    try {
      const raw = readFileSync(p, 'utf8')
      if (raw.startsWith('enc1:')) {
        already += 1
        continue
      }
      // Validate it parses as JSON before sealing (never seal garbage).
      const body = openEntity(raw)
      JSON.parse(body)
      writeFileSync(p, sealEntity(JSON.stringify(JSON.parse(body), null, 2)))
      sealed += 1
    } catch (err) {
      skipped += 1
      console.warn(`SKIP ${p}: ${err instanceof Error ? err.message : err}`)
    }
  }
}

console.log(`[SEAL-TIERS] sealed=${sealed} already-sealed=${already} skipped=${skipped}`)
