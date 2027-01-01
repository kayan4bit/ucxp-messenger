#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// PRE-BOOT LIVE-DATA GUARD (runs before the app in both deploy
// entrypoints: .zscripts/start.sh and scripts/deploy/start-zcode-sites.sh)
//
// Refuses to start a production host when:
//   • no durable PostgreSQL database is configured (would boot on
//     ephemeral SQLite and ship the packaged vault snapshot),
//   • the configured database is unreachable (would fall back to the
//     stale packaged snapshot),
//   • the configured database has 0 accounts (would look like a wipe).
//
// Explicit opt-ins (fresh install / throwaway preview):
//   UCXP_ALLOW_EMPTY_DB=1        allow a 0-account PostgreSQL database
//   UCXP_ALLOW_EPHEMERAL_DB=1    allow a SQLite-only boot
//
// The connection string is never printed.
// ─────────────────────────────────────────────────────────────
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decidePrebootGuard, resolveDbConfig } from './lib/data-safety.mjs'

const roots = [
  ...new Set([process.env.UCXP_STAGE_DIR, process.env.UCXP_PROJECT_ROOT, process.cwd()].filter(Boolean)),
]
let confText = ''
for (const root of roots) {
  const candidate = join(root, '.persistence.conf')
  if (!existsSync(candidate)) continue
  try {
    confText = readFileSync(candidate, 'utf8')
    break
  } catch {
    /* try next candidate */
  }
}

const config = resolveDbConfig({ env: process.env, confText })
let userCount = null
let error = null

if (config.provider === 'postgres') {
  let client = null
  try {
    const pg = (await import('pg')).default
    client = new pg.Client({
      connectionString: config.url,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 10_000,
      query_timeout: 10_000,
      statement_timeout: 10_000,
    })
    await client.connect()
    const res = await client.query('SELECT count(*)::int AS n FROM "User"')
    userCount = Number(res.rows[0]?.n ?? 0)
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'unknown error'
    error = raw.replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted]').slice(0, 200)
  } finally {
    if (client) await client.end().catch(() => {})
  }
}

const decision = decidePrebootGuard({ provider: config.provider, userCount, error, env: process.env })
if (!decision.ok) {
  console.error(`[data-guard] FATAL: ${decision.message}`)
  process.exit(1)
}
console.log(`[data-guard] ${decision.message}`)
