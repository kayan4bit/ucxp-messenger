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
  const host = databaseHost()
  if (!host || LOCAL_HOSTS.has(host)) return
  console.error(`\n✘ ${scriptName} refuses to run.`)
  console.error(`  DATABASE_URL points at ${host}, which is not a local database.`)
  console.error('  This suite creates accounts, conversations and messages in whatever')
  console.error('  database the app uses. Use a disposable database, or acknowledge with:')
  console.error(`    UCXP_ALLOW_REMOTE_TESTS=1 node tests/${scriptName}\n`)
  process.exit(2)
}
