#!/usr/bin/env node
/**
 * UCXP — WAL checkpoint utility.
 * Folds the SQLite write-ahead log back into the main database file so the
 * on-disk custom.db is always a complete, copyable snapshot (safe to zip,
 * rsync or commit to a backup disk). Run before backups or shutdowns.
 *
 *   node scripts/wal-checkpoint.mjs [optional-path-to-custom.db]
 */
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

const arg = process.argv[2]
function resolveDb() {
  if (arg) return arg
  const env = process.env.DATABASE_URL
  if (env?.startsWith('file:')) return env.slice(5)
  try {
    const envFile = readFileSync(join(process.cwd(), '.env'), 'utf8')
    const m = envFile.match(/^DATABASE_URL=file:(.+)$/m)
    if (m) return m[1].trim()
  } catch { /* fall through */ }
  return join(process.cwd(), 'db', 'custom.db')
}

const dbPath = resolveDb()
if (!existsSync(dbPath)) {
  console.error(`[WAL] database not found: ${dbPath}`)
  process.exit(1)
}
const before = statSync(dbPath).size
const db = new DatabaseSync(dbPath)
const result = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
const integrity = db.prepare('PRAGMA quick_check').get()
db.close()
const after = statSync(dbPath).size
console.log(`[WAL] checkpointed ${dbPath}`)
console.log(`[WAL] busy/logged/checkpointed: ${JSON.stringify(result)}`)
console.log(`[WAL] quick_check: ${integrity.quick_check}`)
console.log(`[WAL] main file: ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB`)
if (integrity.quick_check !== 'ok') process.exit(1)
