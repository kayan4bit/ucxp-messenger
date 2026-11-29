// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — DATABASE EXPORT
//
// Builds the `databases/` folder (a complete, self-contained snapshot
// of every persistence tier on this machine) and a compressed archive
// you can download and store:
//
//   databases/custom.db          — main SQLite database (WAL merged in)
//   databases/accounts/          — per-user account JSON mirrors (v3)
//   databases/messages/          — per-user mailboxes: contacts + last
//                                  500 ciphertext messages per conversation
//   databases/groups/            — group mirrors: members + last 500 msgs
//   databases/uploads/           — encrypted media blobs (E2EE ciphertext)
//   databases/sync/              — sync daemon state + recovery dumps
//   databases/matrix/            — Matrix bridge homeserver DB (if present)
//   databases/ucxp-databases-*.zip — compressed archive of all of the above
//
// Run:  bun scripts/export-databases.mjs
// Safe to run while the server is live (works on a copy, never touches
// the live DB files).
// ─────────────────────────────────────────────────────────────
import { Database } from 'bun:sqlite'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'fs'
import { join } from 'path'

const ROOT = process.cwd()
const DB_DIR = join(ROOT, 'db')
const OUT = join(ROOT, 'databases')

function dirSize(dir) {
  let total = 0
  for (const f of readdirSync(dir)) {
    const s = statSync(join(dir, f))
    total += s.isDirectory() ? dirSize(join(dir, f)) : s.size
  }
  return total
}

// ── 1) Fresh output dir ──
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

// ── 2) Main SQLite DB — copy db + WAL sidecars, then replay/checkpoint the
//       copy so `databases/custom.db` is fully self-contained.
const mainDb = join(DB_DIR, 'custom.db')
if (!existsSync(mainDb)) throw new Error('db/custom.db not found')
cpSync(mainDb, join(OUT, 'custom.db'))
for (const ext of ['-wal', '-shm']) {
  const src = mainDb + ext
  if (existsSync(src)) cpSync(src, join(OUT, 'custom.db') + ext)
}
{
  const snap = new Database(join(OUT, 'custom.db')) // read-write open replays WAL into the copy
  snap.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  const integ = snap.query('PRAGMA integrity_check;').get()
  const counts = {}
  for (const t of ['User', 'Conversation', 'ConversationMember', 'Message', 'Contact', 'Session', 'AccountLedger', 'SecurityEvent']) {
    try {
      counts[t] = snap.query(`SELECT COUNT(*) c FROM ${t}`).get().c
    } catch {
      counts[t] = 'n/a'
    }
  }
  snap.close()
  console.log('[export] main DB checkpointed:', JSON.stringify(integ))
  console.log('[export] row counts:', JSON.stringify(counts))
}

// ── 3) JSON mirror tiers + uploads + sync state ──
const TIERS = ['accounts', 'messages', 'groups', 'uploads', 'sync']
for (const tier of TIERS) {
  const src = join(DB_DIR, tier)
  if (existsSync(src)) cpSync(src, join(OUT, tier), { recursive: true })
}

// ── 4) Matrix bridge homeserver DB (mini-service), if present ──
const matrixDb = join(ROOT, 'mini-services', 'erkama-matrix', 'homeserver.db')
if (existsSync(matrixDb)) {
  mkdirSync(join(OUT, 'matrix'), { recursive: true })
  cpSync(matrixDb, join(OUT, 'matrix', 'homeserver.db'))
}

// ── 5) README ──
const stamp = new Date().toISOString()
writeFileSync(
  join(OUT, 'README.txt'),
  [
    'UCXP MESSENGER — DATABASE SNAPSHOT',
    `Generated: ${stamp}`,
    '',
    'Contents:',
    '  custom.db    Main SQLite database (Prisma). Holds users (scrypt password',
    '               hashes, E2EE public identity keys), conversations, membership,',
    '               AES-256-GCM ciphertext messages, sessions, audit ledgers.',
    '               NOTE: message content is END-TO-END ENCRYPTED ciphertext —',
    '               the server never stored plaintext.',
    '  accounts/    Per-user v3 account mirrors (recovery tier 1).',
    '  messages/    Per-user mailboxes: contacts + every DIRECT conversation with',
    '               the last 500 ciphertext messages each (recovery tier 2).',
    '  groups/      Group mirrors: members with roles + last 500 messages (tier 3).',
    '  uploads/     Encrypted media blobs (E2EE ciphertext on disk).',
    '  sync/        Sync-daemon state, auto-sync status, recovery dumps.',
    '  matrix/      Matrix bridge homeserver DB (mini-services/erkama-matrix).',
    '',
    'The *.zip in this folder is the same snapshot, compressed for storage.',
    'Rebuild anytime with:  bun scripts/export-databases.mjs',
    '',
    'RESTORE: stop the server, copy custom.db (+ accounts/ messages/ groups/',
    'uploads/ sync/) back over db/, delete db/custom.db-wal and db/custom.db-shm,',
    'start the server. Boot hydration rebuilds anything missing from the JSON tiers.',
    '',
    'SENSITIVE: contains password hashes + key material mirrors. Do NOT commit',
    'to git (databases/ is gitignored) and do not share publicly.',
  ].join('\n'),
  'utf8',
)

// ── 6) Compressed archive ──
const ts = stamp.replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-')
const zipName = `ucxp-databases-${ts}.zip`
for (const f of readdirSync(OUT)) {
  if (f.endsWith('.zip')) rmSync(join(OUT, f), { force: true })
}
const proc = Bun.spawnSync(['zip', '-r', '-q', '-9', zipName, '.', '-x', '*.zip'], {
  cwd: OUT,
  stdout: 'pipe',
  stderr: 'pipe',
})
if (proc.exitCode !== 0) {
  console.error('[export] zip failed:', new TextDecoder().decode(proc.stderr))
  process.exit(1)
}
// Drop sidecar leftovers from the WAL replay — the .db is self-contained now.
rmSync(join(OUT, 'custom.db-wal'), { force: true })
rmSync(join(OUT, 'custom.db-shm'), { force: true })

// ── 7) Summary ──
const zipSize = statSync(join(OUT, zipName)).size
const fmt = (n) => (n / 1024 / 1024).toFixed(1) + ' MB'
console.log('[export] ── databases/ snapshot complete ──')
for (const f of readdirSync(OUT).sort()) {
  const p = join(OUT, f)
  const size = statSync(p).isDirectory() ? dirSize(p) : statSync(p).size
  console.log(`[export]   ${f.padEnd(36)} ${fmt(size)}`)
}
console.log(`[export] archive: databases/${zipName} (${fmt(zipSize)})`)
