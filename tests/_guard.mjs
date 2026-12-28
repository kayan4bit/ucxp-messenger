// ─────────────────────────────────────────────────────────────
// Shared guard for suites that CREATE data.
//
// These suites register real accounts, open real conversations and post real
// messages through the app. Whatever DATABASE_URL the app is running against
// receives all of it — which, on a deployment box, is production. A "local"
// test run has already written dozens of throwaway accounts into a live
// Supabase project once. This guard makes that impossible to do by accident.
//
// Local hosts pass. Anything else needs an explicit acknowledgement:
//   UCXP_ALLOW_REMOTE_TESTS=1 npm run test:e2e
// ─────────────────────────────────────────────────────────────

import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', 'postgres', 'db', 'host.docker.internal'])

function fromEnvFile(name) {
  for (const file of ['.env.local', '.env']) {
    const path = join(ROOT, file)
    if (!existsSync(path)) continue
    const m = new RegExp(`^${name}=(.+)$`, 'm').exec(readFileSync(path, 'utf8'))
    if (m) return m[1].trim().replace(/^["']|["']$/g, '')
  }
  return null
}

/** Provider declared in prisma/schema.prisma — the store the app really uses. */
export function schemaProvider() {
  const path = join(ROOT, 'prisma', 'schema.prisma')
  if (!existsSync(path)) return null
  const m = /^\s*provider\s*=\s*"(\w+)"/m.exec(readFileSync(path, 'utf8'))
  return m ? m[1] : null
}

export function databaseHost() {
  const raw = process.env.DATABASE_URL ?? fromEnvFile('DATABASE_URL')
  if (!raw) return null
  try {
    return new URL(raw).hostname
  } catch {
    return null
  }
}

/** Exit unless the target database is local or the operator said yes. */
export function assertTestDatabase(scriptName) {
  if (process.env.UCXP_ALLOW_REMOTE_TESTS === '1') return
  // A SQLite checkout cannot reach a remote database at all, so a stale
  // postgres URL left in .env.local is not a production risk here.
  if (schemaProvider() === 'sqlite') return
  // AUDIT FIX: the app's src/lib/db.ts prefers DATABASE_URL from
  // .persistence.conf over the environment, so a local .env (sqlite file)
  // does NOT mean the app under test writes locally. When the conf carries
  // a postgres URL the suites would create data in PRODUCTION unless the
  // operator set UCXP_LOCAL_DB=1 (the app's own local-DB escape hatch).
  if (process.env.UCXP_LOCAL_DB !== '1') {
    try {
      const conf = readFileSync(join(ROOT, '.persistence.conf'), 'utf8')
      if (/^\s*DATABASE_URL\s*=\s*['"]?postgres/i.test(conf) || /^\s*UCXP_PG_URL\s*=\s*['"]?postgres/i.test(conf)) {
        console.error(`\n✘ ${scriptName} refuses to run.`)
        console.error('  .persistence.conf points the APP at a remote PostgreSQL store —')
        console.error('  these suites would create accounts in production (observed 2026-12-29).')
        console.error('  For a disposable local run restart the stack with UCXP_LOCAL_DB=1,')
        console.error('  or acknowledge explicitly with UCXP_ALLOW_REMOTE_TESTS=1.\n')
        process.exit(2)
      }
    } catch {
      /* no .persistence.conf — the env check above is authoritative */
    }
  }
  const host = databaseHost()
  if (!host || LOCAL_HOSTS.has(host)) return
  console.error(`\n✘ ${scriptName} refuses to run.`)
  console.error(`  DATABASE_URL points at ${host}, which is not a local database.`)
  console.error('  This suite creates accounts, conversations and messages in whatever')
  console.error('  database the app uses. Use a disposable database, or acknowledge with:')
  console.error(`    UCXP_ALLOW_REMOTE_TESTS=1 node tests/${scriptName}\n`)
  process.exit(2)
}
