// ─────────────────────────────────────────────────────────────
// LIVE ↔ WORKSPACE DB CONNECTOR — pull side.
//
// Pulls the complete state from the LIVE deployment (GET
// /api/sync/export) and merges it into this workspace's database +
// JSON tiers, so a redeploy can NEVER wipe a live account:
//
//   live signup ──► redeploy triggers build.sh ──► this script pulls
//   every live user/message/ledger row into the workspace ──► the
//   package ships with ALL users, not just the seeded ones.
//
// Merge rules (ALL users, not just nova/ghost):
//   • Local tombstones win: a user whose LATEST local ledger entry
//     is DELETED (deliberate owner deletion) is NOT re-imported —
//     deletion stays sticky across every future pull.
//   • For every exported user the live row replaces the local row
//     (live is where users actually act), hash-chains and key-
//     transparency chains are replaced wholesale per-user so they
//     stay verifiable.
//   • Local users absent from live are kept (workspace-only seeds).
//   • Sessions travel with the export — users stay logged in after
//     a redeploy instead of hitting "invalid credentials".
//
// Usage: bun scripts/sync-live-db.mjs [--url https://…] [--token …]
// Env:    UCXP_LIVE_URL (default https://ucxpmessenger.space-z.ai)
//         UCXP_SYNC_TOKEN (must match the server default)
// ─────────────────────────────────────────────────────────────
import { createHash } from 'node:crypto'
import { mkdir, writeFile, rm, readFile, rename } from 'node:fs/promises'
import { openSync, closeSync, unlinkSync, statSync, writeSync, readFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaClient } from '@prisma/client'

// DEFENSIVE PERMS (audit 6-c #9): platform file-sync has been observed
// reverting secret file modes — re-tighten on every merge run.
try {
  chmodSync(join(process.cwd(), 'db', 'sync'), 0o700)
  chmodSync(join(process.cwd(), 'db', 'sync', 'sync-token'), 0o600)
  chmodSync(join(process.cwd(), 'db', 'sync', 'vapid.json'), 0o600)
} catch {
  /* best-effort */
}

// ── CROSS-PROCESS SINGLETON LOCK (audit 6-c #4/#8) ──────────
// The merge mutates the workspace DB and tier files. Two concurrent merges
// (auto-sync daemon + deploy hook) collide on SQLite write locks and their
// errors are swallowed — silent partial merges. A held lock is broken when
// its recorded pid is dead OR alive but NOT a sync merge process (pid
// reuse must never veto forever).
const MERGE_LOCK = join(process.cwd(), 'db', 'sync', 'merge.lock')
let ownsLock = false
function holderIsAliveMerge(pid) {
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('sync-live-db.mjs')
  } catch {
    return false
  }
}
function acquireMergeLock() {
  try {
    const fd = openSync(MERGE_LOCK, 'wx')
    writeSync(fd, String(process.pid))
    closeSync(fd)
    ownsLock = true
    return true
  } catch {
    try {
      let pid = NaN
      try {
        pid = Number(readFileSync(MERGE_LOCK, 'utf8').trim())
      } catch {
        /* unreadable — treat as stale below */
      }
      if (Number.isInteger(pid) && pid > 0 && holderIsAliveMerge(pid)) {
        return false // holder alive — really busy
      }
      unlinkSync(MERGE_LOCK)
      return acquireMergeLock()
    } catch {
      return false
    }
  }
}
process.on('exit', () => {
  if (ownsLock) {
    try {
      unlinkSync(MERGE_LOCK)
    } catch {
      /* already gone */
    }
  }
})
if (!acquireMergeLock()) {
  console.error('[SYNC] another merge is already running (db/sync/merge.lock) — exiting')
  process.exit(0)
}

const args = process.argv.slice(2)
const argOf = (name) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : null
}
const BASE = argOf('--url') ?? process.env.UCXP_LIVE_URL ?? 'https://ucxpmessenger.space-z.ai'

// SECURITY (audit C-1): the sync token is a SECRET now — the old committed
// default is retired. Resolution order: --token flag → env → .env file in
// cwd. Fails closed with a clear error instead of falling back to a public
// value that would let anyone download the full database export.
async function resolveToken() {
  const flag = argOf('--token')
  if (flag) return flag
  if (process.env.UCXP_SYNC_TOKEN) return process.env.UCXP_SYNC_TOKEN
  try {
    const envFile = await readFile(join(process.cwd(), '.env'), 'utf8')
    const m = /^UCXP_SYNC_TOKEN=(.+)$/m.exec(envFile)
    if (m) return m[1].trim()
  } catch {
    /* no .env */
  }
  try {
    // Durable secret file inside the db snapshot — survives .env reverts.
    const t = (await readFile(join(process.cwd(), 'db', 'sync', 'sync-token'), 'utf8')).trim()
    if (t) return t
  } catch {
    /* no token file */
  }
  throw new Error('UCXP_SYNC_TOKEN missing — set it in .env, db/sync/sync-token or pass --token')
}
const TOKEN = await resolveToken()

// Hardened datasource: always the WORKSPACE db/custom.db regardless of
// ambient DATABASE_URL scope (build pipelines may run with other URLs).
// `let` — the file-level self-heal below re-creates the client after a
// corrupt image is swapped out.
let db = new PrismaClient({
  datasourceUrl: `file:${join(process.cwd(), 'db', 'custom.db')}`,
})
const ROOT = process.cwd()
const TIER_DIRS = { accounts: 'accounts', messages: 'messages', groups: 'groups' }
// Every successful pull is snapshotted here. If the LIVE site is
// unreachable during a future build, the newest snapshot is replayed
// instead — a redeploy can then NEVER ship a DB that lost accounts
// just because the old deployment happened to be down.
const SNAPSHOT_PATH = join(ROOT, 'db', 'sync', 'live-export-snapshot.json')

// ── DB HEALTH GATE (self-heal against SQLite disk-image corruption) ──
// Platform file-sync has corrupted db/custom.db before (freelist double-
// references after a mid-write revert). A corrupt image kills the merge
// mid-flight AND — because build.sh treats a sync failure as non-fatal —
// then ships the corrupt file itself to live. Before ANY other read:
//   1) PRAGMA quick_check fails → wipe all logical rows (the merge below
//      rebuilds everything from the live export / snapshot).
//   2) Even the wipe fails (unreadable pages) → swap the corrupt file
//      aside and recreate the schema with prisma db push.
// Both paths converge: a pristine DB + a full import every time.
async function dbHealthy() {
  try {
    const r = await db.$queryRawUnsafe('PRAGMA quick_check')
    return Array.isArray(r) && r.length > 0 && r.every((x) => x.quick_check === 'ok')
  } catch {
    return false
  }
}

// FK-safe wipe order: children before parents. Message's self-FK (replyTo)
// is deleted in two passes — children first (SQLite checks FKs per-row,
// and intra-statement order is unspecified).
const WIPE_ORDER = [
  'PushSubscription',
  'UploadSession',
  'SecurityEvent',
  '__MESSAGE_REPLIES__',
  'Message',
  'ConversationKey',
  'ConversationMember',
  'MediaAsset',
  'Contact',
  'KeyTransparencyEntry',
  'AccountLedger',
  'BanRecord',
  'MatrixLink',
  'Session',
  'Conversation',
  'User',
]

async function wipeAllTables() {
  for (const t of WIPE_ORDER) {
    if (t === '__MESSAGE_REPLIES__') {
      await db.$executeRawUnsafe('DELETE FROM "Message" WHERE "replyToId" IS NOT NULL')
      continue
    }
    await db.$executeRawUnsafe(`DELETE FROM "${t}"`)
  }
}

async function hardRebuildDbFile() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const bad = join(ROOT, 'db', 'custom.db')
  for (const suffix of ['', '-wal', '-shm']) {
    await rename(`${bad}${suffix}`, `${bad}.corrupt-${stamp}${suffix}`).catch(() => {})
  }
  const { execSync } = await import('node:child_process')
  execSync('bunx prisma db push --skip-generate', { cwd: ROOT, stdio: 'pipe', timeout: 120_000 })
  // Reconnect — the old pooled connections point at the deleted inode.
  await db.$disconnect().catch(() => {})
  db = new PrismaClient({ datasourceUrl: `file:${bad}` })
}

// Same chain rule as src/lib/account-durability.ts (chainHash).
const chainHash = (prev, kind, userId, payload) =>
  createHash('sha256').update(`${prev}|${kind}|${userId}|${payload}`).digest('hex')

/** ISO string → Date (Prisma accepts both; normalize anyway). */
const D = (v) => (v == null ? null : new Date(v))

const summary = {
  pulledAt: new Date().toISOString(),
  source: BASE,
  usersImported: 0,
  usersKeptLocalOnly: 0,
  usersSkippedTombstoned: 0,
  dbSelfHeal: null,
  sessionsImported: 0,
  conversationsImported: 0,
  messagesImported: 0,
  tierFilesWritten: 0,
  uploadBlobsWritten: 0,
  chainBroken: [],
}

async function fetchExport() {
  const url = `${BASE.replace(/\/$/, '')}/api/sync/export`
  // SECURITY (audit S-9): single-token pull, no legacy fallback. The
  // serving side fails closed and the legacy static token is long dead —
  // retrying a publicly-known value adds nothing but noise.
  const attempts = [{ label: 'env', token: TOKEN }]
  let lastErr = null
  for (const attempt of attempts) {
    try {
      const res = await fetch(url, {
        headers: { 'x-ucxp-sync-token': attempt.token },
        signal: AbortSignal.timeout(90_000),
      })
      if (!res.ok) throw new Error(`export failed: HTTP ${res.status} from ${url}`)
      const dump = await res.json()
      // Persist the raw export — the offline fallback for future builds.
      await mkdir(join(ROOT, 'db', 'sync'), { recursive: true })
      await writeFile(SNAPSHOT_PATH, JSON.stringify(dump), 'utf8').catch((e) =>
        console.error('[SYNC] snapshot write failed (non-fatal):', e.message),
      )
      summary.source = `${BASE} (live pull via ${attempt.label} token)`
      return dump
    } catch (err) {
      lastErr = err
    }
  }
  // LIVE UNREACHABLE → replay the newest snapshot so accounts are
  // still merged (better than shipping a stale workspace-only DB).
  const snap = await readFile(SNAPSHOT_PATH, 'utf8').catch(() => null)
  if (!snap) throw lastErr
  let dump
  try {
    dump = JSON.parse(snap)
  } catch {
    throw lastErr
  }
  if (dump?.version !== 2) throw lastErr
  console.error(`[SYNC] live pull failed (${lastErr.message}) — using SNAPSHOT from ${dump.generatedAt}`)
  summary.source = `${BASE} UNREACHABLE → snapshot ${dump.generatedAt}`
  return dump
}

async function main() {
  console.log(`[SYNC] pulling live state from ${BASE} …`)

  // ── 0-HEALTH) self-heal gate — MUST run before any data read ──
  if (!(await dbHealthy())) {
    console.error('[SYNC] ⚠️  workspace DB disk image is corrupt — self-healing')
    try {
      await wipeAllTables()
    } catch (e) {
      console.error(`[SYNC] logical wipe failed (${e.message.slice(0, 80)}) — rebuilding file`)
    }
    if (!(await dbHealthy())) {
      await hardRebuildDbFile()
      summary.dbSelfHeal = 'file-rebuild'
    } else {
      summary.dbSelfHeal = 'logical-wipe'
    }
    console.error(`[SYNC] self-heal complete (${summary.dbSelfHeal}) — rows rebuilt from export/snapshot below`)
  }

  const dump = await fetchExport()
  if (!dump || dump.version !== 2) throw new Error('unexpected export shape')
  const T = dump.tables ?? {}
  console.log(
    `[SYNC] source: ${summary.source}`,
  )
  console.log(
    `[SYNC] export: ${T.users?.length ?? 0} users · ${T.conversation?.length ?? 0} conversations · ${T.message?.length ?? 0} messages · ${T.session?.length ?? 0} sessions`,
  )

  // ── 0) local tombstones (deliberate deletions stay sticky) ──
  const localLedgerAll = await db.accountLedger.findMany({ orderBy: { createdAt: 'asc' } })
  const localLatestKind = new Map()
  for (const e of localLedgerAll) localLatestKind.set(e.userId, e.kind)
  const tombstoned = new Set(
    [...localLatestKind.entries()].filter(([, k]) => k === 'DELETED').map(([id]) => id),
  )
  if (tombstoned.size) console.log(`[SYNC] sticky local tombstones: ${tombstoned.size} user(s)`)

  const exportUsers = (T.users ?? []).filter((u) => !tombstoned.has(u.id))
  const skipped = (T.users ?? []).length - exportUsers.length
  if (skipped > 0) console.log(`[SYNC] skipped ${skipped} tombstoned user(s) from live export`)
  summary.usersSkippedTombstoned = skipped
  const exportIds = new Set(exportUsers.map((u) => u.id))
  summary.usersImported = exportUsers.length

  // ── 1) USERS (FK root — everything else depends on them) ──
  for (const u of exportUsers) {
    // Collision guards: a stale local row holding the same email/username
    // with a DIFFERENT id would break the unique constraints — remove it
    // (live is the source of truth for live accounts).
    for (const key of ['email', 'username']) {
      const val = u[key]
      if (val == null) continue
      const clash = await db.user.findUnique({ where: { [key]: val } })
      if (clash && clash.id !== u.id) {
        console.log(`[SYNC] removing stale local clash @${clash.username} (${clash.id})`)
        await db.session.deleteMany({ where: { userId: clash.id } }).catch(() => {})
        await db.securityEvent.deleteMany({ where: { userId: clash.id } }).catch(() => {})
        await db.contact.deleteMany({ where: { OR: [{ ownerId: clash.id }, { targetUserId: clash.id }] } }).catch(() => {})
        await db.mediaAsset.deleteMany({ where: { ownerId: clash.id } }).catch(() => {})
        await db.uploadSession.deleteMany({ where: { ownerId: clash.id } }).catch(() => {})
        await db.matrixLink.deleteMany({ where: { userId: clash.id } }).catch(() => {})
        await db.keyTransparencyEntry.deleteMany({ where: { userId: clash.id } }).catch(() => {})
        await db.message.deleteMany({ where: { senderId: clash.id } }).catch(() => {})
        await db.conversationMember.deleteMany({ where: { userId: clash.id } }).catch(() => {})
        await db.accountLedger.deleteMany({ where: { userId: clash.id } }).catch(() => {})
        await db.user.delete({ where: { id: clash.id } }).catch(() => {})
      }
    }
    const data = {
      email: u.email,
      username: u.username ?? null,
      passwordHash: u.passwordHash,
      displayName: u.displayName,
      bio: u.bio ?? null,
      accent: u.accent ?? '#D71921',
      avatar: u.avatar ?? null,
      publicIdentityKey: u.publicIdentityKey,
      signingPublicKey: u.signingPublicKey,
      vaultBlob: u.vaultBlob ?? null,
      vaultSalt: u.vaultSalt ?? null,
      keyBackupBlob: u.keyBackupBlob ?? null,
      keyBackupSalt: u.keyBackupSalt ?? null,
      keyBackupHint: u.keyBackupHint ?? null,
      keyBackupAt: D(u.keyBackupAt),
      failedLoginCount: u.failedLoginCount ?? 0,
      lockedUntil: D(u.lockedUntil),
      isTest: u.isTest ?? false,
      settings: u.settings ?? null,
      createdAt: D(u.createdAt) ?? new Date(),
      lastSeenAt: D(u.lastSeenAt),
      status: u.status ?? 'ACTIVE',
      bannedReason: u.bannedReason ?? null,
      bannedAt: D(u.bannedAt),
    }
    await db.user.upsert({ where: { id: u.id }, update: data, create: { id: u.id, ...data } })
  }
  const localOnly = (await db.user.findMany({ select: { id: true } })).filter(
    (u) => !exportIds.has(u.id) && !tombstoned.has(u.id),
  ).length
  summary.usersKeptLocalOnly = localOnly
  console.log(`[SYNC] users: imported=${exportUsers.length} kept-local-only=${localOnly}`)

  // ── 2) LEDGER (per-user wholesale replace — keeps chains valid) ──
  const exportLedger = (T.accountLedger ?? []).filter((e) => !tombstoned.has(e.userId))
  const ledgerUserIds = [...new Set(exportLedger.map((e) => e.userId))]
  for (const uid of ledgerUserIds) {
    await db.accountLedger.deleteMany({ where: { userId: uid } })
  }
  for (const e of exportLedger) {
    await db.accountLedger.create({
      data: {
        id: e.id,
        userId: e.userId,
        email: e.email,
        username: e.username ?? null,
        kind: e.kind,
        payload: e.payload,
        prevHash: e.prevHash,
        hash: e.hash,
        createdAt: D(e.createdAt) ?? new Date(),
      },
    })
  }
  // Backfill: exported users with no live ledger entry (edge) get a REGISTER
  // signal from their row so the local boot reconcile keeps them permanent.
  for (const u of exportUsers) {
    if (!ledgerUserIds.includes(u.id)) {
      const body = JSON.stringify({
        version: 1,
        id: u.id,
        email: u.email,
        username: u.username,
        passwordHash: u.passwordHash,
        displayName: u.displayName,
        bio: u.bio,
        accent: u.accent,
        avatar: u.avatar ?? null,
        publicIdentityKey: u.publicIdentityKey,
        signingPublicKey: u.signingPublicKey,
        vaultBlob: u.vaultBlob ?? null,
        vaultSalt: u.vaultSalt ?? null,
        keyBackupBlob: u.keyBackupBlob ?? null,
        keyBackupSalt: u.keyBackupSalt ?? null,
        keyBackupHint: u.keyBackupHint ?? null,
        keyBackupAt: u.keyBackupAt ?? null,
        settings: u.settings ?? null,
        isTest: u.isTest ?? false,
        createdAt: u.createdAt,
        digest: 'sync-backfill',
      })
      await db.accountLedger.create({
        data: {
          userId: u.id,
          email: u.email,
          username: u.username ?? null,
          kind: 'REGISTER',
          payload: body,
          prevHash: 'GENESIS',
          hash: chainHash('GENESIS', 'REGISTER', u.id, body),
          createdAt: D(u.createdAt) ?? new Date(),
        },
      })
    }
  }

  // ── 2b) POST-MERGE TOMBSTONE ENFORCEMENT ────────────────────
  // Deletion must converge from ANY direction: a user deleted on LIVE
  // (ledger latest = DELETED, row already gone there) may still exist in
  // the WORKSPACE copy from an earlier merge. The tombstone that just
  // arrived with the live ledger wins — purge the local row, tier files
  // and uploads so the account can never resurrect from a redeploy.
  const postMergeLedger = await db.accountLedger.findMany({
    orderBy: { createdAt: 'asc' },
    select: { userId: true, kind: true },
  })
  const postLatest = new Map()
  for (const e of postMergeLedger) postLatest.set(e.userId, e.kind)
  const enforceable = [...postLatest.entries()]
    .filter(([, kind]) => kind === 'DELETED')
    .map(([uid]) => uid)
  let enforced = 0
  for (const uid of enforceable) {
    const row = await db.user.findUnique({ where: { id: uid }, select: { id: true, username: true } })
    if (!row) continue
    console.log(`[SYNC] enforcing tombstone @${row.username ?? uid} — purging local row + tiers`)
    await db.session.deleteMany({ where: { userId: uid } }).catch(() => {})
    await db.securityEvent.deleteMany({ where: { userId: uid } }).catch(() => {})
    await db.contact.deleteMany({ where: { OR: [{ ownerId: uid }, { targetUserId: uid }] } }).catch(() => {})
    await db.mediaAsset.deleteMany({ where: { ownerId: uid } }).catch(() => {})
    await db.uploadSession.deleteMany({ where: { ownerId: uid } }).catch(() => {})
    await db.matrixLink.deleteMany({ where: { userId: uid } }).catch(() => {})
    await db.keyTransparencyEntry.deleteMany({ where: { userId: uid } }).catch(() => {})
    await db.message.deleteMany({ where: { senderId: uid } }).catch(() => {})
    await db.conversationMember.deleteMany({ where: { userId: uid } }).catch(() => {})
    await db.user.delete({ where: { id: uid } }).catch(() => {})
    enforced++
  }
  if (enforced) console.log(`[SYNC] tombstone enforcement: purged ${enforced} resurrectable user(s)`)

  // Conversations left with zero members by the purge → remove fully
  // (messages cascade with the conversation; group tier file dies too).
  const emptyConvs = await db.conversation.findMany({
    select: { id: true },
    where: { members: { none: {} } },
  })
  for (const c of emptyConvs) {
    await db.conversationKey.deleteMany({ where: { conversationId: c.id } }).catch(() => {})
    await db.message.deleteMany({ where: { conversationId: c.id } }).catch(() => {})
    await db.conversation.delete({ where: { id: c.id } }).catch(() => {})
    await rm(join(ROOT, 'db', 'groups', `${c.id}.json`), { force: true }).catch(() => {})
  }
  if (emptyConvs.length) console.log(`[SYNC] removed ${emptyConvs.length} member-less conversation(s)`)


  // ── 3) KEY TRANSPARENCY (per-user replace, seq-chained) ──
  const exportKT = (T.keyTransparencyEntry ?? []).filter((e) => !tombstoned.has(e.userId))
  for (const uid of [...new Set(exportKT.map((e) => e.userId))]) {
    await db.keyTransparencyEntry.deleteMany({ where: { userId: uid } })
  }
  for (const e of exportKT) {
    await db.keyTransparencyEntry.create({
      data: {
        id: e.id,
        userId: e.userId,
        seq: e.seq,
        identityKey: e.identityKey,
        signingKey: e.signingKey,
        prevHash: e.prevHash,
        hash: e.hash,
        createdAt: D(e.createdAt) ?? new Date(),
      },
    })
  }

  // ── 4) BAN RECORDS (no FKs; upsert by id) ──
  for (const b of T.banRecord ?? []) {
    await db.banRecord.upsert({
      where: { id: b.id },
      update: {},
      create: {
        id: b.id,
        userId: b.userId ?? null,
        username: b.username ?? null,
        email: b.email ?? null,
        deviceToken: b.deviceToken,
        reason: b.reason,
        category: b.category,
        confidence: b.confidence,
        evidenceMeta: b.evidenceMeta ?? null,
        createdAt: D(b.createdAt) ?? new Date(),
        active: b.active ?? true,
      },
    })
  }

  // ── 5) MATRIX LINKS (unique userId) ──
  for (const m of T.matrixLink ?? []) {
    if (tombstoned.has(m.userId)) continue
    await db.matrixLink.deleteMany({ where: { userId: m.userId } }).catch(() => {})
    await db.matrixLink.create({
      data: {
        id: m.id,
        userId: m.userId,
        homeserverUrl: m.homeserverUrl,
        matrixUserId: m.matrixUserId,
        accessToken: m.accessToken,
        deviceId: m.deviceId ?? null,
        bridgeToken: m.bridgeToken,
        syncState: m.syncState ?? null,
        createdAt: D(m.createdAt) ?? new Date(),
        lastSyncAt: D(m.lastSyncAt),
      },
    }).catch((e) => console.error('[SYNC] matrixLink', m.id, e.message))
  }

  // ── 6) CONTACTS (unique ownerId+targetUserId) ──
  for (const c of T.contact ?? []) {
    if (tombstoned.has(c.ownerId) || tombstoned.has(c.targetUserId)) continue
    const existing = await db.contact.findUnique({
      where: { ownerId_targetUserId: { ownerId: c.ownerId, targetUserId: c.targetUserId } },
    })
    if (existing && existing.id === c.id) continue
    if (existing) await db.contact.delete({ where: { id: existing.id } }).catch(() => {})
    await db.contact.upsert({
      where: { id: c.id },
      update: { nickname: c.nickname ?? null },
      create: {
        id: c.id,
        ownerId: c.ownerId,
        targetUserId: c.targetUserId,
        nickname: c.nickname ?? null,
        createdAt: D(c.createdAt) ?? new Date(),
      },
    }).catch((e) => console.error('[SYNC] contact', c.id, e.message))
  }

  // ── 7) CONVERSATIONS + MEMBERS + KEYS (replace per conversation) ──
  const tombSet = (ids) => ids.some((id) => tombstoned.has(id))
  const convs = T.conversation ?? []
  for (const c of convs) {
    const convMembers = (T.conversationMember ?? []).filter((m) => m.conversationId === c.id)
    if (tombSet(convMembers.map((m) => m.userId))) {
      // conversation still contains a locally-deleted user — drop it locally
      console.log(`[SYNC] dropping conversation ${c.id} (contains tombstoned user)`)
      await db.conversation.delete({ where: { id: c.id } }).catch(() => {})
      await rm(join(ROOT, 'db', 'groups', `${c.id}.json`), { force: true }).catch(() => {})
      continue
    }
    await db.conversation.upsert({
      where: { id: c.id },
      update: {
        type: c.type,
        name: c.name ?? null,
        isPublic: c.isPublic ?? false,
        topic: c.topic ?? null,
        joinCode: c.joinCode ?? null,
        avatar: c.avatar ?? null,
        keyEpoch: c.keyEpoch ?? 1,
        updatedAt: D(c.updatedAt) ?? new Date(),
      },
      create: {
        id: c.id,
        type: c.type,
        name: c.name ?? null,
        isPublic: c.isPublic ?? false,
        topic: c.topic ?? null,
        joinCode: c.joinCode ?? null,
        avatar: c.avatar ?? null,
        keyEpoch: c.keyEpoch ?? 1,
        createdAt: D(c.createdAt) ?? new Date(),
        updatedAt: D(c.updatedAt) ?? new Date(),
      },
    })
    await db.conversationMember.deleteMany({ where: { conversationId: c.id } })
    for (const m of convMembers) {
      await db.conversationMember.create({
        data: {
          id: m.id,
          conversationId: c.id,
          userId: m.userId,
          role: m.role ?? 'MEMBER',
          joinedAt: D(m.joinedAt) ?? new Date(),
          lastReadAt: D(m.lastReadAt) ?? new Date(),
        },
      }).catch((e) => console.error('[SYNC] member', m.id, e.message))
    }
    await db.conversationKey.deleteMany({ where: { conversationId: c.id } })
    summary.conversationsImported++
  }
  for (const k of T.conversationKey ?? []) {
    if (tombstoned.has(k.fromUserId) || tombstoned.has(k.forUserId)) continue
    await db.conversationKey.create({
      data: {
        id: k.id,
        conversationId: k.conversationId,
        fromUserId: k.fromUserId,
        forUserId: k.forUserId,
        wrappedKey: k.wrappedKey,
        iv: k.iv,
        keyVersion: k.keyVersion ?? 1,
        createdAt: D(k.createdAt) ?? new Date(),
      },
    }).catch((e) => console.error('[SYNC] convKey', k.id, e.message))
  }

  // ── 8) MEDIA ASSETS (before messages — FK target) ──
  for (const a of T.mediaAsset ?? []) {
    if (tombstoned.has(a.ownerId)) continue
    await db.mediaAsset.upsert({
      where: { id: a.id },
      update: {
        ciphertext: a.ciphertext ?? '',
        iv: a.iv,
        mimeType: a.mimeType ?? 'application/octet-stream',
        size: a.size ?? 0,
        storagePath: a.storagePath ?? null,
        chunkCount: a.chunkCount ?? null,
      },
      create: {
        id: a.id,
        ownerId: a.ownerId,
        ciphertext: a.ciphertext ?? '',
        iv: a.iv,
        mimeType: a.mimeType ?? 'application/octet-stream',
        size: a.size ?? 0,
        storagePath: a.storagePath ?? null,
        chunkCount: a.chunkCount ?? null,
        createdAt: D(a.createdAt) ?? new Date(),
      },
    }).catch((e) => console.error('[SYNC] mediaAsset', a.id, e.message))
  }

  // ── 9) MESSAGES (upsert by id — ciphertext only; sorted so replies
  // import after the messages they quote — FK order safety) ──
  const exportMessages = [...(T.message ?? [])].sort(
    (a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime(),
  )
  for (const m of exportMessages) {
    if (tombstoned.has(m.senderId)) continue
    const exists = await db.message.findUnique({ where: { id: m.id }, select: { id: true } })
    if (exists) {
      summary.messagesImported++
      continue
    }
    let ok = true
    await db.message.create({
      data: {
        id: m.id,
        conversationId: m.conversationId,
        senderId: m.senderId,
        kind: m.kind ?? 'TEXT',
        replyToId: m.replyToId ?? null,
        ciphertext: m.ciphertext,
        iv: m.iv,
        signature: m.signature ?? null,
        mediaId: m.mediaId ?? null,
        ttlSeconds: m.ttlSeconds ?? null,
        expiresAt: D(m.expiresAt),
        createdAt: D(m.createdAt) ?? new Date(),
      },
    }).catch((e) => {
      ok = false
      console.error('[SYNC] message', m.id, e.message)
    })
    if (ok) summary.messagesImported++
  }

  // ── 10) SESSIONS (users stay logged in across redeploys) ──
  for (const s of T.session ?? []) {
    if (tombstoned.has(s.userId)) continue
    await db.session.deleteMany({ where: { token: s.token } }).catch(() => {})
    await db.session.create({
      data: {
        id: s.id,
        token: s.token,
        userId: s.userId,
        userAgent: s.userAgent ?? null,
        deviceToken: s.deviceToken ?? null,
        createdAt: D(s.createdAt) ?? new Date(),
        lastUsedAt: D(s.lastUsedAt) ?? new Date(),
        expiresAt: D(s.expiresAt) ?? new Date(Date.now() + 86400000),
      },
    }).catch((e) => console.error('[SYNC] session', s.id, e.message))
    summary.sessionsImported++
  }

  // ── 11) JSON TIERS (verbatim — they ARE the durability source) ──
  // Also purge tier files of EVERY tombstoned user (pre-merge local AND
  // post-merge enforced) — a stale tier file alone would resurrect the
  // account via hydrateFromDisk on the deployed instance.
  const purgeTierFiles = new Set([...tombstoned, ...enforceable])
  for (const uid of purgeTierFiles) {
    await rm(join(ROOT, 'db', 'accounts', `${uid}.json`), { force: true }).catch(() => {})
    await rm(join(ROOT, 'db', 'messages', `${uid}.json`), { force: true }).catch(() => {})
    // Durability-layer snapshot (v1, .snap extension — separate writer from
    // the .json entity mirror) must die with the tombstone too.
    await rm(join(ROOT, 'db', 'accounts', `${uid}.snap`), { force: true }).catch(() => {})
  }
  const tiers = dump.tiers ?? {}
  // PATH TRAVERSAL GUARD (audit 6-c #6): tier names come from the live
  // export. A compromised/malicious endpoint (or leaked token) must never
  // steer writeFile outside the tier directory. Strict whitelist: starts
  // with an alphanumeric, no separators, no '..' anywhere.
  const SAFE_TIER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/
  for (const [tier, files] of Object.entries(tiers)) {
    const dir = join(ROOT, 'db', TIER_DIRS[tier] ?? tier)
    await mkdir(dir, { recursive: true })
    for (const [name, raw] of Object.entries(files ?? {})) {
      if (!SAFE_TIER_NAME.test(name) || name.includes('..')) {
        console.warn(`[SYNC] rejected unsafe tier file name: ${JSON.stringify(name.slice(0, 64))}`)
        continue
      }
      // Skip tier files of tombstoned users (keep the deletion sticky).
      const id = name.replace(/\.json$/, '').replace(/[^a-zA-Z0-9_-]/g, '_')
      if (purgeTierFiles.has(id)) continue
      await writeFile(join(dir, name), raw, 'utf8')
      summary.tierFilesWritten++
    }
  }

  // ── 12) UPLOAD BLOBS (base64 → db/uploads/<name>) ──
  // Same traversal guard as tiers: the legacy regex accepted '..' (it then
  // crashed the whole merge with EISDIR — or worse, with a crafted name it
  // could have written outside the directory).
  for (const [name, b64] of Object.entries(dump.uploads ?? {})) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.includes('..')) {
      console.warn(`[SYNC] rejected unsafe upload blob name: ${JSON.stringify(name.slice(0, 64))}`)
      continue
    }
    await mkdir(join(ROOT, 'db', 'uploads'), { recursive: true })
    await writeFile(join(ROOT, 'db', 'uploads', name), Buffer.from(b64, 'base64'))
    summary.uploadBlobsWritten++
  }

  // ── 12b) ORPHAN DIRECT CONVERSATIONS ─────────────────────────
  // Runs AFTER all imports: a deleted peer (tombstone skip) leaves a
  // DIRECT chat with one member behind — a dead artifact of a removed
  // account that would render as a ghost chat in the sidebar forever.
  // A DIRECT chat is by definition between exactly two people — purge
  // anything with fewer.
  const directConvs = await db.conversation.findMany({
    where: { type: 'DIRECT' },
    select: { id: true, members: { select: { userId: true } } },
  })
  const orphanDirects = directConvs.filter((c) => c.members.length < 2)
  for (const c of orphanDirects) {
    await db.conversationKey.deleteMany({ where: { conversationId: c.id } }).catch(() => {})
    await db.message.deleteMany({ where: { conversationId: c.id } }).catch(() => {})
    await db.conversation.delete({ where: { id: c.id } }).catch(() => {})
  }
  if (orphanDirects.length) console.log(`[SYNC] removed ${orphanDirects.length} orphan DIRECT conversation(s) (<2 members)`)

  // ── 13) CHAIN VERIFICATION (same algorithm as the server) ──
  const rows = await db.accountLedger.findMany({ orderBy: [{ userId: 'asc' }, { createdAt: 'asc' }] })
  const prevByUser = {}
  for (const r of rows) {
    const prev = prevByUser[r.userId] ?? 'GENESIS'
    const expect = chainHash(prev, r.kind, r.userId, r.payload)
    if (r.prevHash !== prev || r.hash !== expect) summary.chainBroken.push(r.userId)
    prevByUser[r.userId] = r.hash
  }

  const users = await db.user.findMany({ select: { id: true } })
  console.log('\n[SYNC] ── MERGE COMPLETE ──')
  console.log(JSON.stringify(summary, null, 2))
  // AUDIT C5-L9: print a COUNT, not the account roster — the old line echoed
  // every username + display name into the standing sync log.
  console.log(`[SYNC] accounts now in the workspace DB: ${users.length}`)
  console.log(
    `[SYNC] ledger chain: ${summary.chainBroken.length === 0 ? 'INTACT' : 'BROKEN for ' + [...new Set(summary.chainBroken)].join(',')}`,
  )
  console.log(
    `[SYNC] tombstones enforced: ${enforced} · deletions are permanent (no resurrection path left)`,
  )
  await db.$disconnect()
}

main()
  .then(() => process.exit(summary.chainBroken.length ? 2 : 0))
  .catch(async (e) => {
    console.error('[SYNC] FAILED:', e.message)
    await db.$disconnect().catch(() => {})
    process.exit(1)
  })
