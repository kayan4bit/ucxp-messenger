// ─────────────────────────────────────────────────────────────
// UCXP sync/ops token resolution — ONE resolver for every server
// side consumer (presence push, sync export, durability ops).
//
// Resolution order (first hit wins):
//   1. process.env.UCXP_SYNC_TOKEN      (platform env on Function Compute)
//   2. <root>/.env UCXP_SYNC_TOKEN=…    (workspace secret file)
//   3. <root>/db/sync/sync-token        (durable secret file — ships with
//                                        the database snapshot, survives
//                                        platform .env reverts + restarts)
//
// Fails closed: empty string → every gated route 401s. No committed
// default (audit C-1). The file lives inside db/ — the same trust
// boundary as the database itself (scrypt hashes + sealed vaults).
//
// BUGFIX (standalone cwd): the standalone production server
// chdir's into .next/standalone, so process.cwd()-relative reads
// missed the ROOT .env and token file — instant revocation
// silently degraded to the relay TTL (observed in the relay-revoke
// battery). Both reads now resolve through projectRoot(), which
// walks up from cwd and honours UCXP_PROJECT_ROOT.
// ─────────────────────────────────────────────────────────────
import { readFileSync } from 'fs'
import { join } from 'path'
import { projectRoot } from '@/lib/paths'

let cached: string | null = null

function readEnvFile(): string | null {
  try {
    const m = /^UCXP_SYNC_TOKEN=(.+)$/m.exec(readFileSync(join(projectRoot(), '.env'), 'utf8'))
    const t = m?.[1]?.trim()
    return t || null
  } catch {
    return null
  }
}

function readTokenFile(): string | null {
  try {
    const t = readFileSync(join(projectRoot(), 'db', 'sync', 'sync-token'), 'utf8').trim()
    return t || null
  } catch {
    return null
  }
}

/** Resolve once per process; cheap re-reads are avoided on purpose. */
export function resolveSyncToken(): string {
  if (cached !== null) return cached
  const t = process.env.UCXP_SYNC_TOKEN || readEnvFile() || readTokenFile() || ''
  cached = t
  return t
}
