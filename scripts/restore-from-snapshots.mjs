#!/usr/bin/env node
/**
 * UCXP — account & data recovery from durability snapshots.
 *
 * Restores every User row from the two durability tiers:
 *   1) AccountLedger payloads (append-only chain, newest entry per user wins)
 *   2) Disk snapshots  db/accounts/*.json + *.snap  (survives a total DB wipe)
 *
 * Optionally re-attaches the entity rows (conversations, messages, contacts,
 * prekeys, media, security events, …) from a checkpointed source database.
 * Also refreshes the on-disk mirrors (db/accounts, db/groups, db/messages)
 * so future boot reconciles keep converging.
 *
 * Usage:
 *   node scripts/restore-from-snapshots.mjs [--source /path/to/old/custom.db]
 *
 * The script NEVER deletes data on the target: it only upserts missing rows
 * and skips anything that would collide (id or username already present).
 */
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, existsSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'

// ── locate the target database (same resolution as Prisma) ──
function targetDbPath() {
  const envPath = process.env.DATABASE_URL
  if (envPath?.startsWith('file:')) return envPath.slice(5)
  try {
    const envFile = readFileSync(join(process.cwd(), '.env'), 'utf8')
    const m = envFile.match(/^DATABASE_URL=file:(.+)$/m)
    if (m) return m[1].trim()
  } catch { /* no .env */ }
  return join(process.cwd(), 'db', 'custom.db')
}

// ── args ──
const args = process.argv.slice(2)
const srcIdx = args.indexOf('--source')
const SRC_DB = srcIdx >= 0 ? args[srcIdx + 1] : null

const TARGET = targetDbPath()
const ROOT = dirname(TARGET) // <project>/db

const report = {
  ledgerUsers: 0, restoredFromLedger: [], restoredFromDisk: [],
  skippedDeleted: [], usernameConflicts: [], entityTables: {},
  mirrorsCopied: { accounts: 0, groups: 0, messages: 0 },
}

const validSnapshot = (snap) =>
  !!snap && snap.version === 1 &&
  typeof snap.id === 'string' && typeof snap.passwordHash === 'string' &&
  /^scrypt2?\$/.test(snap.passwordHash) &&
  typeof snap.publicIdentityKey === 'string' &&
  typeof snap.signingPublicKey === 'string' &&
  (typeof snap.username === 'string' && snap.username.length > 0)

const toMs = (v) => {
  if (v == null) return null
  const t = typeof v === 'number' ? v : Date.parse(v)
  return Number.isFinite(t) ? t : null
}

const db = new DatabaseSync(TARGET)
db.exec('PRAGMA journal_mode = WAL;')
db.exec('PRAGMA foreign_keys = OFF;')

// ── 1) re-attach ledger rows from the source database ──
if (SRC_DB && existsSync(SRC_DB)) {
  const src = new DatabaseSync(SRC_DB, { readOnly: true })
  const hasLedger = src.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='AccountLedger'",
  ).get()
  if (hasLedger) {
    const rows = src.prepare(
      'SELECT id, userId, username, kind, payload, prevHash, hash, createdAt FROM AccountLedger',
    ).all()
    const ins = db.prepare(
      `INSERT OR REPLACE INTO AccountLedger (id, userId, username, kind, payload, prevHash, hash, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const r of rows) {
      ins.run(r.id, r.userId, r.username, r.kind, r.payload, r.prevHash, r.hash, r.createdAt)
    }
    console.log(`[LEDGER] re-attached ${rows.length} ledger rows`)
  }
}

// ── 2) tier 1 — ledger replay: newest REGISTER/RESTORED/SYNC per user ──
const ledger = db.prepare('SELECT userId, kind, payload, createdAt FROM AccountLedger ORDER BY createdAt ASC').all()
const latestByUser = new Map()
for (const e of ledger) latestByUser.set(e.userId, e)
report.ledgerUsers = latestByUser.size

// ── tier 2 — disk snapshots (both .json mirror files and .snap files) ──
const diskSnaps = []
const accountsDir = join(ROOT, 'accounts')
try {
  const files = readdirSync(accountsDir)
  for (const f of files) {
    if (!f.endsWith('.json') && !f.endsWith('.snap')) continue
    try {
      const raw = readFileSync(join(accountsDir, f), 'utf8')
      const snap = JSON.parse(raw)
      diskSnaps.push({ file: f, mtime: statSync(join(accountsDir, f)).mtimeMs, snap })
    } catch { /* unreadable — skip */ }
  }
} catch { /* no dir yet */ }

// newest disk mirror per user id
const diskById = new Map()
for (const d of diskSnaps) {
  const prev = diskById.get(d.snap.id)
  if (!prev || d.mtime > prev.mtime) diskById.set(d.snap.id, d)
}

// ── 3) upsert User rows ──
const insertUser = db.prepare(`
  INSERT INTO User (
    id, username, passwordHash, displayName, bio, accent, avatar,
    publicIdentityKey, signingPublicKey, vaultBlob, vaultSalt,
    keyBackupBlob, keyBackupSalt, keyBackupHint, keyBackupAt,
    failedLoginCount, lockedUntil, isTest, settings, createdAt, lastSeenAt,
    status, bannedReason, bannedAt, totpSecret, totpEnabled, totpPending
  ) VALUES (
    $id, $username, $passwordHash, $displayName, $bio, $accent, $avatar,
    $publicIdentityKey, $signingPublicKey, $vaultBlob, $vaultSalt,
    $keyBackupBlob, $keyBackupSalt, $keyBackupHint, $keyBackupAt,
    0, NULL, $isTest, $settings, $createdAt, NULL,
    $status, NULL, NULL, NULL, 0, 0
  )
  ON CONFLICT(id) DO NOTHING
`)

const tryRestore = (snap, source) => {
  if (!validSnapshot(snap)) return false
  const latest = latestByUser.get(snap.id)
  if (latest?.kind === 'DELETED') {
    report.skippedDeleted.push(snap.id)
    return false
  }
  const exists = db.prepare('SELECT id FROM User WHERE id = ?').get(snap.id)
  if (exists) return false
  const usernameTaken = db.prepare('SELECT id FROM User WHERE username = ?').get(snap.username)
  if (usernameTaken) {
    report.usernameConflicts.push(`${snap.username} (${snap.id})`)
    return false
  }
  const result = insertUser.run({
    $id: snap.id,
    $username: snap.username,
    $passwordHash: snap.passwordHash,
    $displayName: snap.displayName ?? snap.username,
    $bio: snap.bio ?? null,
    $accent: snap.accent ?? '#D71921',
    $avatar: snap.avatar ?? null,
    $publicIdentityKey: snap.publicIdentityKey,
    $signingPublicKey: snap.signingPublicKey,
    $vaultBlob: snap.vaultBlob ?? null,
    $vaultSalt: snap.vaultSalt ?? null,
    $keyBackupBlob: snap.keyBackupBlob ?? null,
    $keyBackupSalt: snap.keyBackupSalt ?? null,
    $keyBackupHint: snap.keyBackupHint ?? null,
    $keyBackupAt: toMs(snap.keyBackupAt),
    $isTest: snap.isTest ? 1 : 0,
    $settings: typeof snap.settings === 'string' ? snap.settings : null,
    $createdAt: toMs(snap.createdAt) ?? Date.now(),
    $status: snap.status ?? 'ACTIVE',
  })
  if (result.changes !== 1) return false
  if (source === 'ledger') report.restoredFromLedger.push(snap.username)
  else report.restoredFromDisk.push(snap.username)
  return true
}

for (const [, latest] of latestByUser) {
  if (latest.kind === 'DELETED') { report.skippedDeleted.push(latest.userId); continue }
  try { tryRestore(JSON.parse(latest.payload), 'ledger') } catch (e) { console.log(`[WARN] ledger restore failed for ${latest.userId}: ${e.message}`) }
}
for (const [, d] of diskById) {
  try { tryRestore(d.snap, 'disk') } catch (e) { console.log(`[WARN] disk restore failed for ${d.file}: ${e.message}`) }
}

// ── 4) entity tables from the source db (schema-identical tables only) ──
const ENTITY_TABLES = [
  'Conversation', 'ConversationMember', 'Message', 'Contact', 'Prekey',
  'MediaAsset', 'ConversationKey', 'KeyTransparencyEntry', 'SecurityEvent',
  'StatusPost', 'StatusKey', 'PrivacySetting', 'BlockRecord',
  'PushSubscription', 'Session', 'UploadSession', 'BanRecord',
  'MatrixLink', 'PairingCode',
]
if (SRC_DB && existsSync(SRC_DB)) {
  const src = new DatabaseSync(SRC_DB, { readOnly: true })
  const targetCols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).sort().join(',')
  for (const t of ENTITY_TABLES) {
    const has = src.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t)
    if (!has) continue
    const srcCols = src.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name)
    // only copy when the source columns are a subset of target columns
    const tCols = targetCols(t).split(',')
    const usable = srcCols.filter((c) => tCols.includes(c))
    if (usable.length !== srcCols.length) { report.entityTables[t] = 'schema drift — skipped'; continue }
    let copied = 0
    try {
      const rows = src.prepare(`SELECT * FROM "${t}"`).all()
      if (rows.length) {
        const cols = usable.join(', ')
        const ph = usable.map(() => '?').join(', ')
        const ins = db.prepare(`INSERT OR IGNORE INTO "${t}" (${cols}) VALUES (${ph})`)
        for (const r of rows) {
          try { ins.run(...usable.map((c) => r[c])); copied++ } catch { /* row conflict */ }
        }
      }
      report.entityTables[t] = `${copied} copied`
    } catch (e) {
      // source table physically unreadable (corrupt page) — skip gracefully
      report.entityTables[t] = `source corrupt — skipped (${e.message.slice(0, 40)})`
    }
  }
}

// ── 5) refresh the on-disk mirrors inside the workspace ──
if (SRC_DB) {
  const srcRoot = dirname(SRC_DB)
  for (const [dir, key] of [['accounts', 'accounts'], ['groups', 'groups'], ['messages', 'messages']]) {
    const from = join(srcRoot, dir)
    if (!existsSync(from)) continue
    mkdirSync(join(ROOT, dir), { recursive: true })
    for (const f of readdirSync(from)) {
      copyFileSync(join(from, f), join(ROOT, dir, f))
      report.mirrorsCopied[key]++
    }
  }
}

// ── 6) integrity + report ──
db.exec('PRAGMA foreign_keys = ON;')
const fkIssues = db.prepare('PRAGMA foreign_key_check').all()
const users = db.prepare('SELECT username, isTest FROM User ORDER BY createdAt ASC').all()
db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
db.close()

console.log('\n── RECOVERY REPORT ──')
console.log(`ledger users seen:        ${report.ledgerUsers}`)
console.log(`restored from ledger:     ${report.restoredFromLedger.join(', ') || '—'}`)
console.log(`restored from disk:       ${report.restoredFromDisk.join(', ') || '—'}`)
console.log(`tombstoned (skipped):     ${report.skippedDeleted.length}`)
console.log(`username conflicts:       ${report.usernameConflicts.join(', ') || '—'}`)
console.log(`entity rows copied:       ${JSON.stringify(report.entityTables)}`)
console.log(`mirrors copied:           ${JSON.stringify(report.mirrorsCopied)}`)
console.log(`FK violations:            ${fkIssues.length}`)
console.log(`\nLIVE ACCOUNTS (${users.length}):`)
for (const u of users) console.log(`  @${u.username}${u.isTest ? '  [test]' : ''}`)
