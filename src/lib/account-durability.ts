import 'server-only'
import { createHash, randomBytes } from 'crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'fs/promises'
import path from 'path'
import { db } from '@/lib/db'
import { dbDir, projectRoot } from '@/lib/paths'
import { sealAtRest, openAtRest } from '@/lib/at-rest'
import { hashPassword, serializedAppend } from '@/lib/auth'
import { diskMirrorEnabled } from '@/lib/storage-mode'
import { relayAccountSignal } from '@/lib/remote-vault'
import type { User } from '@prisma/client'

// ─────────────────────────────────────────────────────────────
// ACCOUNT DURABILITY — the registration "database signal".
//
// When a user creates an account we write an append-only, hash-chained
// REGISTER signal into AccountLedger containing the FULL restore payload
// (username, scrypt passwordHash, public keys, sealed vault, settings —
// never the plaintext password, the server never sees it; accounts are
// USERNAME-ONLY, no email addresses exist anywhere in the system).
// The same snapshot is mirrored to a disk file db/accounts/<id>.json.
//
// Even if an app update, migration or removal wipes the User table (or
// the entire SQLite file), the boot reconcile pass replays the ledger
// and/or the disk snapshots and recreates every account EXACTLY:
// username, password, keys, vault and settings all keep working —
// required because whole schools run on this deployment.
//
// POLICY (permanent directive): real accounts are never deleted.
// Only test artifacts (isTest=true) may be deleted, immediately.
// ─────────────────────────────────────────────────────────────

export type LedgerKind = 'REGISTER' | 'SYNC' | 'RESTORED' | 'DELETED'

/** Full account restore payload — everything needed to recreate the login. */
export interface AccountSnapshot {
  version: 1
  id: string
  username: string | null
  passwordHash: string
  displayName: string
  bio: string | null
  accent: string
  /** Profile picture data-URL (optional field — pre-avatar snapshots
   *  simply lack the key and restore as null). */
  avatar?: string | null
  publicIdentityKey: string
  signingPublicKey: string
  vaultBlob: string | null
  vaultSalt: string | null
  keyBackupBlob: string | null
  keyBackupSalt: string | null
  keyBackupHint: string | null
  keyBackupAt: string | null
  settings: string | null
  /** Post-quantum public key (ML-KEM-1024 JSON) — optional: pre-PQ
   *  snapshots lack the field and restore as null. */
  pqPubKey?: string | null
  /** Zero-knowledge recovery kit wrap + verifier (optional, same rule). */
  recoveryWrapBlob?: string | null
  recoveryWrapSalt?: string | null
  recoveryVerifier?: string | null
  recoveryVerifierSalt?: string | null
  isTest: boolean
  createdAt: string
  /** SHA-256 of the canonical snapshot body — tamper-evidence for disk files. */
  digest: string
}

export interface DurabilityReport {
  checkedUsers: number
  restoredFromLedger: string[]
  restoredFromDisk: string[]
  /** Accounts rebuilt from the outside-of-workspace vault mirror (layer 3). */
  restoredFromExternal?: number
  backfilled: string[]
  skippedDeleted: string[]
  /** Live rows purged because their ledger ends in DELETED (convergence). */
  tombstoneEnforced: string[]
  snapshotsFresh: number
  snapshotsRefreshed: number
  ok: boolean
  error?: string
}

export interface DurabilityStatus {
  hasLedger: boolean
  kind: LedgerKind | null
  entries: number
  firstSignalAt: string | null
  lastSignalAt: string | null
  chainOk: boolean
  diskSnapshot: boolean
  diskSnapshotAt: string | null
  diskDigestOk: boolean
  permanent: boolean
  isTest: boolean
}

// BUGFIX (standalone cwd): the standalone production server chdir's
// into .next/standalone, so process.cwd()-relative paths silently
// relocated the account mirror + external vault into the build
// output — where every rebuild wiped them. Resolve through the
// project root instead.
const ACCOUNTS_DIR = path.join(dbDir(), 'accounts')
// ── EXTERNAL VAULT MIRROR (live-site redeploy durability) ────
// The user demanded: "when a new user registers on the live site the user
// gets its own encrypted JSON on the machine, STILL THERE AFTER REDEPLOY".
// db/ lives INSIDE the workspace — a redeploy/reprovision of the workspace
// can replace it wholesale, and only the ledger INSIDE the same SQLite file
// would remember the accounts (which dies with the workspace too).
// The mirror lives OUTSIDE the project directory (sibling of the root, or
// the UCXP_EXTERNAL_VAULT env override) and holds the SAME sealed snapshots.
// Boot reconcile treats it as layer 3: even after a total workspace wipe
// (DB + db/accounts/ gone), every account is rebuilt from the external
// mirror exactly — username, password, keys, vault, settings.
const EXTERNAL_VAULT_DIR =
  process.env.UCXP_EXTERNAL_VAULT || path.join(projectRoot(), '..', 'ucxp-vault')
const SYNC_THROTTLE_MS = 6 * 60 * 60 * 1000 // one SYNC per 6h per account (signals beyond that are no-ops)

function chainHash(prevHash: string, kind: string, userId: string, payload: string): string {
  return createHash('sha256').update(`${prevHash}|${kind}|${userId}|${payload}`).digest('hex')
}

/** Canonical JSON of everything except the digest field itself. */
function snapshotBody(u: User): Omit<AccountSnapshot, 'digest'> {
  return {
    version: 1,
    id: u.id,
    username: u.username,
    passwordHash: u.passwordHash,
    displayName: u.displayName,
    bio: u.bio,
    accent: u.accent,
    avatar: u.avatar,
    publicIdentityKey: u.publicIdentityKey,
    signingPublicKey: u.signingPublicKey,
    vaultBlob: u.vaultBlob,
    vaultSalt: u.vaultSalt,
    keyBackupBlob: u.keyBackupBlob,
    keyBackupSalt: u.keyBackupSalt,
    keyBackupHint: u.keyBackupHint,
    keyBackupAt: u.keyBackupAt ? u.keyBackupAt.toISOString() : null,
    settings: u.settings,
    pqPubKey: u.pqPubKey ?? null,
    recoveryWrapBlob: u.recoveryWrapBlob ?? null,
    recoveryWrapSalt: u.recoveryWrapSalt ?? null,
    recoveryVerifier: u.recoveryVerifier ?? null,
    recoveryVerifierSalt: u.recoveryVerifierSalt ?? null,
    isTest: u.isTest,
    createdAt: u.createdAt.toISOString(),
  }
}

function digestSnapshot(body: Omit<AccountSnapshot, 'digest'>): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex')
}

/** Build the tamper-evident restore snapshot of a live user row. */
export function buildSnapshot(u: User): AccountSnapshot {
  const body = snapshotBody(u)
  return { ...body, digest: digestSnapshot(body) }
}

// ── Disk snapshots (db/accounts/<id>.snap) ───────────────
// NOTE (writer-conflict fix): the durability layer and the entity-store
// used to write DIFFERENT formats (v1 snapshot vs v3 mirror) to the SAME
// db/accounts/<id>.json path — every boot reconcile "refreshed" a v1
// snapshot over the fresh v3 mirror and the next profile patch flipped it
// back (permanent churn, and the disk layer never actually owned its file).
// The durability layer now owns the distinct flat name <id>.snap: invisible
// to every .json reader (hydrateFromDisk, sync export, entity purge) and
// still flat, so scripts/sync-live-db.mjs and boot hydration are untouched.

async function ensureAccountsDir(): Promise<void> {
  await mkdir(ACCOUNTS_DIR, { recursive: true })
}

function accountFilePath(userId: string): string {
  // userId is a cuid — safe as a filename; defense-in-depth anyway.
  // .snap (NOT .json): excludes this file from every *.json consumer.
  return path.join(ACCOUNTS_DIR, `${userId.replace(/[^a-zA-Z0-9_-]/g, '_')}.snap`)
}

/** Legacy v1 snapshots were once written to <id>.json — migrate any that
 *  still exist (they would otherwise race the v3 entity mirror forever). */
async function migrateLegacyJsonSnapshots(): Promise<void> {
  try {
    const files = (await readdir(ACCOUNTS_DIR)).filter((f) => f.endsWith('.json'))
    for (const f of files) {
      try {
        const raw = await readFile(path.join(ACCOUNTS_DIR, f), 'utf8')
        const snap = JSON.parse(raw) as AccountSnapshot
        if (!validSnapshot(snap)) continue // v3 entity mirror — leave it alone
        await writeFile(path.join(ACCOUNTS_DIR, f.replace(/\.json$/, '.snap')), JSON.stringify(snap, null, 2), 'utf8')
        await rm(path.join(ACCOUNTS_DIR, f), { force: true })
        console.warn(`[DURABILITY] migrated legacy v1 snapshot ${f} → .snap`)
      } catch {
        /* unreadable — skip */
      }
    }
  } catch {
    /* no dir yet */
  }
}

async function writeDiskSnapshot(snap: AccountSnapshot): Promise<void> {
  if (!diskMirrorEnabled()) return
  await ensureAccountsDir()
  // AT-REST: snapshots hold scrypt hashes + sealed vaults — still credential
  // material, so the file body is sealed with the machine-local key
  // (db/.machine-key). Legacy plaintext files keep reading via openAtRest
  // passthrough and are re-sealed on their next SYNC.
  const body = sealAtRest(JSON.stringify(snap, null, 2))
  await writeFile(accountFilePath(snap.id), body, 'utf8')
  // EXTERNAL MIRROR — same sealed bytes, outside the workspace. Best-effort:
  // mirror failure never breaks the request that triggered the signal.
  try {
    await mkdir(EXTERNAL_VAULT_DIR, { recursive: true })
    await writeFile(path.join(EXTERNAL_VAULT_DIR, accountFilePath(snap.id).split('/').pop() ?? ''), body, 'utf8')
  } catch (err) {
    console.error('[DURABILITY] external mirror write failed:', err)
  }
}

async function readDiskSnapshot(userId: string): Promise<AccountSnapshot | null> {
  try {
    const raw = await readFile(accountFilePath(userId), 'utf8')
    const plain = openAtRest(raw)
    if (!plain) return null
    const snap = JSON.parse(plain) as AccountSnapshot
    if (!snap || snap.version !== 1 || typeof snap.passwordHash !== 'string') return null
    return snap
  } catch {
    return null
  }
}

async function removeDiskSnapshot(userId: string): Promise<void> {
  if (!diskMirrorEnabled()) return
  try {
    await rm(accountFilePath(userId), { force: true })
  } catch {
    /* best-effort */
  }
  // Tombstones must reach the external mirror too — a DELETED account must
  // not be resurrectable from the outside-of-workspace copy.
  try {
    await rm(
      path.join(EXTERNAL_VAULT_DIR, accountFilePath(userId).split('/').pop() ?? ''),
      { force: true },
    )
  } catch {
    /* best-effort */
  }
}

async function diskSnapshotMeta(userId: string): Promise<{ exists: boolean; at: string | null; digestOk: boolean }> {
  try {
    const raw = await readFile(accountFilePath(userId), 'utf8')
    const snap = JSON.parse(raw) as AccountSnapshot
    const body: Omit<AccountSnapshot, 'digest'> = { ...snap }
    delete (body as Record<string, unknown>).digest
    return {
      exists: true,
      at: snap.createdAt ?? null,
      digestOk: digestSnapshot(body) === snap.digest,
    }
  } catch {
    return { exists: false, at: null, digestOk: false }
  }
}

// ── THE SIGNAL — append ledger entry + mirror to disk ────────

async function appendLedger(
  userId: string,
  username: string | null,
  kind: LedgerKind,
  payload: string,
): Promise<void> {
  // Hash-chain appends are serialized per user (audit L-6): concurrent
  // signals would both read the same prevHash and fork the chain.
  await serializedAppend(`ledger:${userId}`, async () => {
    const last = await db.accountLedger.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    })
    const prevHash = last?.hash ?? 'GENESIS'
    const hash = chainHash(prevHash, kind, userId, payload)
    await db.accountLedger.create({
      data: { userId, username, kind, payload, prevHash, hash },
    })
  })
}

/**
 * The durability signal. Writes the account snapshot into the append-only
 * ledger and mirrors it to disk. `force` bypasses the SYNC throttle
 * (REGISTER / RESTORED / DELETED always fire).
 */
export async function signalAccount(
  user: User,
  kind: LedgerKind,
  opts?: { force?: boolean },
): Promise<void> {
  try {
    if (kind === 'SYNC' && !opts?.force) {
      const last = await db.accountLedger.findFirst({
        where: { userId: user.id, kind: 'SYNC' },
        orderBy: { createdAt: 'desc' },
      })
      if (last && Date.now() - last.createdAt.getTime() < SYNC_THROTTLE_MS) return
    }
    if (kind === 'DELETED') {
      await tombstoneAccount(user.id, user.username)
      // REMOTE VAULT RELAY — tombstones must reach the operator machine too:
      // a deleted account must not be resurrectable from the remote copy
      // (same GDPR policy as removeDiskSnapshot's external-mirror purge).
      relayAccountSignal('DELETED', null, user.id, user.username)
      return
    }
    const snap = buildSnapshot(user)
    const payload = JSON.stringify(snap)
    await appendLedger(user.id, user.username, kind, payload)
    await writeDiskSnapshot(snap)
    // REMOTE VAULT RELAY — push the sealed snapshot to the operator machine
    // (UCXP_REMOTE_VAULT_URL). Fire-and-forget: relay outages never slow
    // registration or break durability here.
    relayAccountSignal(kind, snap, user.id, user.username)
  } catch (err) {
    // Durability must never break the request that triggered it.
    console.error('[DURABILITY] signal failed:', err)
  }
}

// ── RESTORE — replay a snapshot into a live User row ─────────

/**
 * ISA-011: durable tombstone. Appends the credential-free DELETED ledger
 * row, physically erases earlier credential-bearing ledger rows and the
 * disk snapshot, and re-anchors the surviving tombstone at GENESIS. Works
 * even when the User row no longer exists (vault-sync DELETED replay).
 */
export async function tombstoneAccount(userId: string, username: string | null): Promise<void> {
  await appendLedger(userId, username, 'DELETED', 'null')
  await removeDiskSnapshot(userId)
  // AUDIT C5-M1 (GDPR/FADP Art. 17 — right to erasure): the account's
  // EARLIER ledger rows (REGISTER + SYNC) each carry the FULL restore
  // payload — username, scrypt passwordHash, sealed vault, key
  // backup + hint — and used to remain at rest forever even after
  // deletion, on both the live DB and every synced copy. Now the
  // tombstone REPLACES the history: every credential-bearing row of
  // this user is physically erased and the surviving DELETED row is
  // re-anchored at GENESIS with a recomputed hash.
  const rows = await db.accountLedger.findMany({ where: { userId } })
  const keep = rows
    .filter((r) => r.kind === 'DELETED')
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
  const stale = rows.filter((r) => r.id !== keep?.id)
  if (stale.length > 0) {
    await db.accountLedger.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } })
  }
  if (keep) {
    const hash = chainHash('GENESIS', 'DELETED', userId, 'null')
    await db.accountLedger.update({ where: { id: keep.id }, data: { prevHash: 'GENESIS', hash } })
  }
}

/**
 * Recreates the User row from a snapshot. The exact code path used by the
 * boot reconcile for both ledger payloads and disk snapshots. Returns the
 * restored user. With `createOnly` an existing live row is NEVER
 * overwritten (ISA-002: relay replay must not replace newer account data);
 * the existing row is returned unchanged.
 */
export async function restoreFromSnapshot(
  snap: AccountSnapshot,
  opts?: { createOnly?: boolean },
): Promise<User> {
  if (opts?.createOnly) {
    const existing = await db.user.findUnique({ where: { id: snap.id } })
    if (existing) return existing
  }
  const data = {
    id: snap.id,
    username: snap.username,
    passwordHash: snap.passwordHash,
    displayName: snap.displayName,
    bio: snap.bio,
    accent: snap.accent,
    avatar: snap.avatar ?? null,
    publicIdentityKey: snap.publicIdentityKey,
    signingPublicKey: snap.signingPublicKey,
    vaultBlob: snap.vaultBlob,
    vaultSalt: snap.vaultSalt,
    keyBackupBlob: snap.keyBackupBlob,
    keyBackupSalt: snap.keyBackupSalt,
    keyBackupHint: snap.keyBackupHint,
    keyBackupAt: snap.keyBackupAt ? new Date(snap.keyBackupAt) : null,
    settings: snap.settings,
    pqPubKey: snap.pqPubKey ?? null,
    recoveryWrapBlob: snap.recoveryWrapBlob ?? null,
    recoveryWrapSalt: snap.recoveryWrapSalt ?? null,
    recoveryVerifier: snap.recoveryVerifier ?? null,
    recoveryVerifierSalt: snap.recoveryVerifierSalt ?? null,
    isTest: snap.isTest,
    createdAt: new Date(snap.createdAt),
  }
  const user = await db.user.upsert({
    where: { id: snap.id },
    update: opts?.createOnly ? {} : data,
    create: data,
  })
  await appendLedger(user.id, user.username, 'RESTORED', JSON.stringify(buildSnapshot(user)))
  return user
}

export function validSnapshot(snap: AccountSnapshot | null): snap is AccountSnapshot {
  // Accept BOTH password-hash formats: legacy 'scrypt$salt$hash' and the
  // parameter-encoded 'scrypt2$N$r$p$salt$hash' issued since the S-1
  // hardening. Filtering on the legacy prefix alone silently skipped
  // every modern account during reconcile — the "accounts survive a
  // total wipe" guarantee would not have held for them.
  return (
    !!snap &&
    snap.version === 1 &&
    typeof snap.id === 'string' &&
    typeof snap.passwordHash === 'string' &&
    /^scrypt2?\$/.test(snap.passwordHash) &&
    typeof snap.publicIdentityKey === 'string' &&
    typeof snap.signingPublicKey === 'string'
  )
}

// ── RECONCILE — the self-healing boot pass ───────────────────

/**
 * Guarantees "accounts stay": for every REGISTER signal (and every disk
 * snapshot) whose User row is missing, the account is recreated exactly.
 * Also backfills REGISTER signals for legacy accounts that predate the
 * ledger, and refreshes stale disk mirrors. Safe to run repeatedly.
 */
export async function reconcileAccounts(): Promise<DurabilityReport> {
  const report: DurabilityReport = {
    checkedUsers: 0,
    restoredFromLedger: [],
    restoredFromDisk: [],
    backfilled: [],
    skippedDeleted: [],
    tombstoneEnforced: [],
    snapshotsFresh: 0,
    snapshotsRefreshed: 0,
    ok: true,
  }
  try {
    // 1) Ledger replay — one entry per userId (latest REGISTER/RESTORED/SYNC wins).
    // AUD-PERF HIGH: boot used to load the ENTIRE ledger (every row incl.
    // its snapshot payload blob) and the ENTIRE User table (full rows incl.
    // vault/avatar blobs) BEFORE the server could serve its first request.
    // Only (userId, kind) of the latest entry per user is needed to decide
    // who is missing, and only the MISSING users' payloads are ever parsed.
    // The slim scan moves a few bytes per ledger row; payloads load lazily.
    const ledgerUsers = await db.accountLedger.findMany({
      orderBy: { createdAt: 'asc' },
      select: { userId: true, kind: true },
    })
    const latestByUser = new Map<string, (typeof ledgerUsers)[number]>()
    for (const e of ledgerUsers) latestByUser.set(e.userId, e)

    const liveUsers = await db.user.findMany({ select: { id: true } })
    const liveIds = new Set(liveUsers.map((u) => u.id))
    report.checkedUsers = liveIds.size

    for (const [userId, latest] of latestByUser) {
      if (latest.kind === 'DELETED') {
        report.skippedDeleted.push(userId)
        continue // test artifact tombstoned — never resurrect
      }
      if (!liveIds.has(userId)) {
        const fullRow = await db.accountLedger.findFirst({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          select: { payload: true },
        })
        if (!fullRow) continue
        const snap = JSON.parse(fullRow.payload) as AccountSnapshot
        if (!validSnapshot(snap)) continue
        await restoreFromSnapshot(snap)
        report.restoredFromLedger.push(userId)
        liveIds.add(userId)
      }
    }

    // 2) Disk snapshots — second layer (survives even a total DB wipe).
    // Reads ONLY .snap files — db/accounts/*.json belongs to the v3
    // entity-store mirror (separate writer, separate restore path).
    // Both disk tiers are opt-in: this pass can be triggered by an operator
    // endpoint on a stateless host, so the gate has to live here and not only
    // in the boot caller.
    const mirror = diskMirrorEnabled()
    if (mirror) await migrateLegacyJsonSnapshots()
    let diskFiles: string[] = []
    if (mirror) {
      try {
        diskFiles = (await readdir(ACCOUNTS_DIR)).filter((f) => f.endsWith('.snap'))
      } catch {
        /* no snapshot dir yet */
      }
    }
    for (const f of diskFiles) {
      try {
        const raw = await readFile(path.join(ACCOUNTS_DIR, f), 'utf8')
        const snap = JSON.parse(raw) as AccountSnapshot
        if (!validSnapshot(snap) || liveIds.has(snap.id)) continue
        const latest = latestByUser.get(snap.id)
        if (latest?.kind === 'DELETED') continue
        await restoreFromSnapshot(snap)
        report.restoredFromDisk.push(snap.id)
        liveIds.add(snap.id)
      } catch {
        /* unreadable file — skip */
      }
    }

    // 2.5) EXTERNAL VAULT MIRROR — layer 3 (survives a TOTAL workspace wipe:
    // DB file AND db/accounts/ both gone). Same tombstone rules as layer 2.
    let externalFiles: string[] = []
    if (mirror) {
      try {
        externalFiles = (await readdir(EXTERNAL_VAULT_DIR)).filter((f) => f.endsWith('.snap'))
      } catch {
        /* no external mirror yet */
      }
    }
    for (const f of externalFiles) {
      try {
        const raw = await readFile(path.join(EXTERNAL_VAULT_DIR, f), 'utf8')
        const plain = openAtRest(raw)
        if (!plain) continue
        const snap = JSON.parse(plain) as AccountSnapshot
        if (!validSnapshot(snap) || liveIds.has(snap.id)) continue
        const latest = latestByUser.get(snap.id)
        if (latest?.kind === 'DELETED') continue
        await restoreFromSnapshot(snap)
        report.restoredFromExternal = (report.restoredFromExternal ?? 0) + 1
        report.restoredFromDisk.push(snap.id)
        liveIds.add(snap.id)
        console.warn(`[DURABILITY] restored ${snap.username ?? snap.id} from EXTERNAL vault mirror`)
        // Heal the local layers that were wiped with the workspace.
        await writeDiskSnapshot(snap)
      } catch {
        /* unreadable file — skip */
      }
    }

    // 3) Coverage for every live account.
    const allUsers = await db.user.findMany()
    for (const u of allUsers) {
      const latest = latestByUser.get(u.id)
      if (latest?.kind === 'DELETED') {
        // TOMBSTONE ENFORCEMENT: a live row whose ledger ends in DELETED
        // must not exist (deletion is permanent and converges from any
        // state — partial deletion, sync merge, shipped snapshot). The
        // tombstone wins: purge the row. Sessions, contacts, memberships
        // and sent messages cascade with it.
        try {
          await db.session.deleteMany({ where: { userId: u.id } })
          await db.securityEvent.deleteMany({ where: { userId: u.id } })
          await db.contact.deleteMany({ where: { OR: [{ ownerId: u.id }, { targetUserId: u.id }] } })
          await db.mediaAsset.deleteMany({ where: { ownerId: u.id } })
          await db.uploadSession.deleteMany({ where: { ownerId: u.id } })
          await db.matrixLink.deleteMany({ where: { userId: u.id } })
          // KeyTransparencyEntry rows are KEPT here, matching the DELETE
          // route contract ("KEPT: KeyTransparencyEntry rows — hash-chain
          // integrity, no plaintext PII"). Purging them would fork the
          // chain the tombstone itself relies on for auditability.
          await db.message.deleteMany({ where: { senderId: u.id } })
          await db.conversationMember.deleteMany({ where: { userId: u.id } })
          // BUG SWEEP R2-F4: wrapped group keys reference the user via
          // fromUserId/forUserId RESTRICT relations (no cascade) — without
          // purging them first, db.user.delete throws and the tombstone
          // purge retried every hour and never converged. Mirrors the
          // DELETE /api/account route's FK-safety step exactly.
          await db.conversationKey.deleteMany({
            where: { OR: [{ fromUserId: u.id }, { forUserId: u.id }] },
          })
          await db.user.delete({ where: { id: u.id } })
          await removeDiskSnapshot(u.id)
          report.tombstoneEnforced.push(u.id)
          console.warn(`[DURABILITY] tombstone enforced for ${u.id} — row purged`)
        } catch (err) {
          console.error('[DURABILITY] tombstone enforcement failed:', u.id, err)
        }
        continue
      }
      if (!latest) {
        // Legacy account predating the ledger — open its permanent ledger
        // now with the current state.
        const snap = buildSnapshot(u)
        await appendLedger(u.id, u.username, 'REGISTER', JSON.stringify(snap))
        await writeDiskSnapshot(snap)
        report.backfilled.push(u.id)
        continue
      }
      const meta = await diskSnapshotMeta(u.id)
      if (!meta.exists || !meta.digestOk) {
        await writeDiskSnapshot(buildSnapshot(u))
        report.snapshotsRefreshed++
      } else {
        report.snapshotsFresh++
      }
      // Coverage for the external mirror as well: every live account must
      // have an outside-of-workspace copy (redeploy resilience). Only
      // meaningful where the mirror is actually written.
      if (!mirror) continue
      try {
        const extName = accountFilePath(u.id).split('/').pop() ?? ''
        await readFile(path.join(EXTERNAL_VAULT_DIR, extName), 'utf8')
      } catch {
        await writeDiskSnapshot(buildSnapshot(u))
      }
    }
  } catch (err) {
    report.ok = false
    report.error = err instanceof Error ? err.message : String(err)
    console.error('[DURABILITY] reconcile failed:', err)
  }
  return report
}

// ── CHAIN VERIFICATION ───────────────────────────────────────

/** Recompute the hash chain for one account (or every account). */
export async function verifyChain(userId?: string): Promise<{ ok: boolean; entries: number; brokenAt: string | null }> {
  const rows = await db.accountLedger.findMany({
    where: userId ? { userId } : undefined,
    orderBy: [{ userId: 'asc' }, { createdAt: 'asc' }],
  })
  let prevByUser: Record<string, string> = {}
  for (const r of rows) {
    const prev = prevByUser[r.userId] ?? 'GENESIS'
    const expect = chainHash(prev, r.kind, r.userId, r.payload)
    if (r.prevHash !== prev || r.hash !== expect) {
      return { ok: false, entries: rows.length, brokenAt: r.id }
    }
    prevByUser[r.userId] = r.hash
  }
  return { ok: true, entries: rows.length, brokenAt: null }
}

// ── STATUS ───────────────────────────────────────────────────

export async function durabilityStatus(user: User): Promise<DurabilityStatus> {
  const [entries, last, chain, disk] = await Promise.all([
    db.accountLedger.count({ where: { userId: user.id } }),
    db.accountLedger.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } }),
    verifyChain(user.id),
    diskSnapshotMeta(user.id),
  ])
  const first = entries > 0
    ? await db.accountLedger.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } })
    : null
  return {
    hasLedger: entries > 0,
    kind: (last?.kind as LedgerKind) ?? null,
    entries,
    firstSignalAt: first?.createdAt.toISOString() ?? null,
    lastSignalAt: last?.createdAt.toISOString() ?? null,
    chainOk: chain.ok,
    diskSnapshot: disk.exists,
    diskSnapshotAt: disk.at,
    diskDigestOk: disk.digestOk,
    permanent: !user.isTest,
    isTest: user.isTest,
  }
}

// ── SELF-TEST — prove the real restore path, zero live impact ─

export interface SelfTestResult {
  ok: boolean
  steps: Array<{ step: string; pass: boolean; detail?: string }>
  error?: string
}

/**
 * End-to-end proof of the durability pipeline against the LIVE code:
 * snapshot → ledger signal → disk mirror → simulated wipe (row deleted)
 * → restore → field-by-field equality → immediate purge of the test
 * artifact. Creates ONE isTest account and deletes it in the same call
 * (policy: test artifacts are deleted immediately after use).
 */
export async function durabilitySelfTest(): Promise<SelfTestResult> {
  const steps: SelfTestResult['steps'] = []
  const mark = (step: string, pass: boolean, detail?: string) => steps.push({ step, pass, detail })
  const probeId = `selftest${randomBytes(8).toString('hex')}`
  try {
    // 1) A synthetic test-account with realistic credential/secret fields.
    const probe = await db.user.create({
      data: {
        id: probeId,
        username: probeId.slice(0, 24),
        // Use the LIVE hashPassword() so the probe exercises the real
        // current format (scrypt2$N$r$p$salt$hash). The old hand-written
        // legacy-format probe made the self-test report ok:true while real
        // modern accounts would have been skipped by validSnapshot().
        passwordHash: hashPassword(`probe-pass-${randomBytes(12).toString('hex')}`),
        displayName: 'DURABILITY PROBE',
        accent: '#22C55E',
        publicIdentityKey: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'AA', y: 'BB' }),
        signingPublicKey: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'CC', y: 'DD' }),
        vaultBlob: `probe-vault-${randomBytes(12).toString('hex')}`,
        vaultSalt: `probe-salt-${randomBytes(8).toString('hex')}`,
        settings: JSON.stringify({ theme: 'dark' }),
        isTest: true,
      },
    })
    mark('test-artifact-created', true, probe.id)

    // 2) THE SIGNAL — register signal + disk mirror (live code path).
    const live = await db.user.findUnique({ where: { id: probeId } })
    if (!live) throw new Error('probe vanished before signal')
    await signalAccount(live, 'REGISTER', { force: true })
    const ledgerRow = await db.accountLedger.findFirst({ where: { userId: probeId }, orderBy: { createdAt: 'desc' } })
    mark('register-signal-written', !!ledgerRow && ledgerRow.kind === 'REGISTER')
    const disk = await readDiskSnapshot(probeId)
    mark('disk-snapshot-mirrored', validSnapshot(disk))

    // 3) SIMULATED WIPE — the User row is destroyed (update/removal scenario).
    await db.user.delete({ where: { id: probeId } })
    const gone = await db.user.findUnique({ where: { id: probeId } })
    mark('wipe-simulated', gone === null)

    // 4) RECONCILE — replay the ledger and resurrect the account.
    const before = await reconcileAccounts()
    const resurrected = await db.user.findUnique({ where: { id: probeId } })
    mark('reconcile-restored-account', !!resurrected && before.restoredFromLedger.includes(probeId))

    // 5) FIELD-LEVEL EQUALITY — username + password + keys + vault intact.
    const eq =
      !!resurrected &&
      resurrected.username === probe.username &&
      resurrected.passwordHash === probe.passwordHash &&
      resurrected.publicIdentityKey === probe.publicIdentityKey &&
      resurrected.signingPublicKey === probe.signingPublicKey &&
      resurrected.vaultBlob === probe.vaultBlob &&
      resurrected.vaultSalt === probe.vaultSalt &&
      resurrected.displayName === probe.displayName &&
      resurrected.settings === probe.settings
    mark('credentials-and-keys-identical', eq)

    // 6) CHAIN VERIFICATION over the probe's ledger.
    const chain = await verifyChain(probeId)
    mark('ledger-chain-intact', chain.ok)

    // 7) LOGIN-CREDENTIAL SHAPE — the parameter-encoded scrypt2 format
    //    (scrypt2$N$r$p$salt$hash) survives the roundtrip
    //    (verifyPassword-compatible format preserved verbatim).
    mark(
      'password-hash-format-preserved',
      !!resurrected &&
        /^scrypt2\$\d+\$\d+\$\d+\$[a-f0-9]+\$[a-f0-9]+$/.test(resurrected.passwordHash),
    )

    // 8) PURGE — test artifact deleted IMMEDIATELY (policy) with tombstone.
    if (resurrected) {
      await signalAccount(resurrected, 'DELETED', { force: true })
      await db.user.delete({ where: { id: probeId } })
    }
    const purged = await db.user.findUnique({ where: { id: probeId } })
    const diskGone = await readDiskSnapshot(probeId)
    const tombstone = await db.accountLedger.findFirst({ where: { userId: probeId, kind: 'DELETED' } })
    mark('test-artifact-purged', purged === null && diskGone === null && !!tombstone)

    const ok = steps.every((s) => s.pass)
    return { ok, steps }
  } catch (err) {
    // Never leave the probe behind — best-effort cleanup.
    try {
      await db.user.deleteMany({ where: { id: probeId } })
      await removeDiskSnapshot(probeId)
    } catch {
      /* already gone */
    }
    return { ok: false, steps, error: err instanceof Error ? err.message : String(err) }
  }
}

// ── BOOT HOOK ────────────────────────────────────────────────

const g = globalThis as unknown as { ucxDurabilityBooted?: boolean }

/**
 * Called once from src/instrumentation.ts on every server start.
 * Runs the self-healing reconcile immediately, then hourly — so an
 * update/removal can never outlive the accounts.
 */
export async function bootDurability(): Promise<void> {
  // The early-return used to be `if (!diskMirrorEnabled()) return`, which
  // skipped the LEDGER replay too — even though the ledger lives in the
  // database, not on disk, and `/api/account/durability` happily calls the
  // same reconcile with the mirror off. On a link-rotated or partially
  // restored database that meant boot never healed accounts unless the
  // operator had also enabled disk snapshots. Reconcile is always safe to
  // run: the disk tiers gate themselves inside reconcileAccounts().
  if (g.ucxDurabilityBooted) return
  g.ucxDurabilityBooted = true
  const report = await reconcileAccounts()
  console.log(
    `[DURABILITY] boot reconcile: checked=${report.checkedUsers} restored=${report.restoredFromLedger.length + report.restoredFromDisk.length} backfilled=${report.backfilled.length} fresh=${report.snapshotsFresh} ok=${report.ok}`,
  )
  // Hourly refreshes only matter when snapshots are being written; without a
  // mirror the boot pass above is enough and a recurring full scan of the
  // ledger would be wasted I/O on a big deployment.
  if (!diskMirrorEnabled()) return
  setInterval(
    () => {
      void reconcileAccounts().catch((e) => console.error('[DURABILITY] periodic reconcile failed:', e))
    },
    60 * 60 * 1000,
  ).unref?.()
}
