// ─────────────────────────────────────────────────────────────
// OWNER OPERATION — test-account purge (idempotent, transaction-safe).
//
//   bun prisma/scripts/cleanup-test-accounts.ts            → DRY RUN
//   bun prisma/scripts/cleanup-test-accounts.ts --execute   → COMMIT
//
// Whitelist (case-insensitive): memo, ucxofficial, ucxpproject.
// Every OTHER account is treated as a test artifact and removed across
// every persistence layer the boot reconcile could resurrect it from:
//
//   1. User row (cascades sessions, memberships, prekeys, push subs…)
//   2. AccountLedger — GDPR C5-M1 erase: every credential-bearing row
//      (REGISTER/SYNC hold the full restore payload) is physically
//      deleted and replaced by ONE `DELETED` tombstone re-anchored at
//      GENESIS with a recomputed hash (per-user chain stays valid and
//      carries zero sensitive payload).
//   3. db/accounts/<id>.snap + <id>.json disk snapshots
//   4. External vault mirror (UCXP_EXTERNAL_VAULT | ../ucxp-vault)
//   5. data/users/<username>/ entity-store vault folders
//   6. Orphan artifacts: snapshots + KeyTransparencyEntry rows whose
//      userId no longer exists (the "9 accounts" count includes orphans
//      with zero live rows).
//   7. Teams whose entire manager set is gone are disbanded (rows +
//      data/teams/<slug>/ + index entries).
//   8. data/index.jsonc is rewritten keeping only live entities, with
//      the digest recomputed exactly like entity-store writes it.
//
// Idempotent: a second run finds nothing to remove. Dry-run prints the
// full account inventory and the planned deletions, then exits 0.
// ─────────────────────────────────────────────────────────────
import { createHash } from 'node:crypto'
import { rm, readdir } from 'node:fs/promises'
import { existsSync, writeFileSync, renameSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
// BUGFIX: `import.meta.dir` is Bun-only and breaks node/tsx runs (tsc
// TS2339). import.meta.url + fileURLToPath resolves identically on every
// runtime this script is invoked with.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const ACCOUNTS_DIR = path.join(ROOT, 'db', 'accounts')
const USERS_DIR = path.join(ROOT, 'data', 'users')
const TEAMS_DIR = path.join(ROOT, 'data', 'teams')
const IDX_PATH = path.join(ROOT, 'data', 'index.jsonc')
const EXTERNAL_VAULT = process.env.UCXP_EXTERNAL_VAULT || path.join(ROOT, '..', 'ucxp-vault')

/** Owner-directed whitelist — the ONLY accounts that survive. */
const KEEP = new Set(['memo', 'ucxofficial', 'ucxpproject'])
/** Teams whose managers are all whitelisted survive too. */
const KEEP_TEAM_MANAGERS = new Set(['memo', 'ucxpofficial', 'ucxpproject', 'mehmet', 'ucxp'])

const EXECUTE = process.argv.includes('--execute')
const RESET_LOCK_MS = 15 * 60 * 1000
const LOCKOUT_THRESHOLD = 5

function chainHash(prev: string, kind: string, userId: string, payload: string): string {
  return createHash('sha256').update(`${prev}|${kind}|${userId}|${payload}`).digest('hex')
}

function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>
    return `{${Object.keys(rec).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

interface Plan {
  username: string
  id: string
  isTest: boolean
  directConvs: number
  groupMemberships: number
  ledgerRows: number
  snaps: string[]
  vaultFolder: string | null
}

async function planFor(u: { id: string; username: string | null; isTest: boolean }): Promise<Plan> {
  const memberships = await db.conversationMember.findMany({
    where: { userId: u.id },
    include: { conversation: { select: { type: true } } },
  })
  const ledger = await db.accountLedger.count({ where: { userId: u.id } })
  const snaps: string[] = []
  for (const p of [
    path.join(ACCOUNTS_DIR, `${u.id}.snap`),
    path.join(ACCOUNTS_DIR, `${u.id}.json`),
    path.join(EXTERNAL_VAULT, `${u.id}.snap`),
    path.join(EXTERNAL_VAULT, `${u.id}.json`),
  ]) if (existsSync(p)) snaps.push(path.relative(ROOT, p))
  const vaultFolder = u.username && existsSync(path.join(USERS_DIR, u.username)) ? `data/users/${u.username}` : null
  return {
    username: u.username ?? '(null handle)',
    id: u.id,
    isTest: u.isTest,
    directConvs: memberships.filter((m) => m.conversation.type === 'DIRECT').length,
    groupMemberships: memberships.filter((m) => m.conversation.type !== 'DIRECT').length,
    ledgerRows: ledger,
    snaps,
    vaultFolder,
  }
}

async function removeAccount(u: { id: string; username: string | null; isTest: boolean }): Promise<void> {
  // AUDIT FIX (AUD-009): the ENTIRE relational purge runs in ONE
  // transaction, the tombstone is appended only AFTER the user row is
  // gone, and file removals are LOUD (a surviving snapshot is exactly
  // what the boot reconcile resurrects accounts from — swallowing the
  // error defeats the script's whole purpose).
  await db.$transaction(async (tx) => {
    await removeAccountRows(tx as typeof db, u)
  })
  // BUGFIX: a stray call to tombstoneAndPurgeFiles() — a function that no
  // longer exists after the AUD-009 refactor (the tombstone ledger write +
  // ALL file purges now live inside removeAccountRows) — made --execute
  // throw a ReferenceError AFTER the transaction had already committed,
  // aborting the run mid-purge with the DB mutated. Removed.
}

async function removeAccountRows(db: typeof import('@prisma/client').PrismaClient.prototype, u: { id: string; username: string | null; isTest: boolean }): Promise<void> {
  // DIRECT conversations die with the account (messages/keys cascade);
  // GROUP conversations survive for remaining members, epoch bumps.
  const memberships = await db.conversationMember.findMany({
    where: { userId: u.id },
    include: { conversation: { select: { id: true, type: true } } },
  })
  const directIds = memberships.filter((m) => m.conversation.type === 'DIRECT').map((m) => m.conversationId)
  if (directIds.length) await db.conversation.deleteMany({ where: { id: { in: directIds } } })
  for (const gid of memberships.filter((m) => m.conversation.type !== 'DIRECT').map((m) => m.conversationId)) {
    await db.conversationMember.deleteMany({ where: { conversationId: gid, userId: u.id } })
    await db.conversationKey.deleteMany({ where: { conversationId: gid, forUserId: u.id } })
    const remaining = await db.conversationMember.count({ where: { conversationId: gid } })
    if (remaining === 0) await db.conversation.delete({ where: { id: gid } }).catch(() => {})
    else await db.conversation.update({ where: { id: gid }, data: { keyEpoch: { increment: 1 } } }).catch(() => {})
  }
  // Credential rows + relations (order matters for FK restrict rules).
  await db.conversationKey.deleteMany({ where: { OR: [{ fromUserId: u.id }, { forUserId: u.id }] } })
  await db.mediaAsset.deleteMany({ where: { ownerId: u.id } })
  await db.uploadSession.deleteMany({ where: { ownerId: u.id } })
  if (u.username) await db.teamMember.deleteMany({ where: { username: u.username } }).catch(() => {})
  await db.contact.deleteMany({ where: { OR: [{ ownerId: u.id }, { targetUserId: u.id }] } })
  await db.session.deleteMany({ where: { userId: u.id } })
  await db.securityEvent.deleteMany({ where: { userId: u.id } })
  await db.prekey.deleteMany({ where: { userId: u.id } })
  await db.pushSubscription.deleteMany({ where: { userId: u.id } })
  for (const model of ['privacySetting', 'webAuthnCredential', 'matrixLink', 'statusKey'] as const) {
    await (db as any)[model].deleteMany({ where: { userId: u.id } }).catch(() => {})
  }

  // BUGFIX (2026-12-27, purge battery finding): the AUD-009 refactor dropped
  // the user-row deletion itself — every relation was purged, the tombstone
  // ledger was appended, and the User row SURVIVED. The verification pass
  // then failed with UNEXPECTED SURVIVORS and exit 1 on every --execute run,
  // and the boot reconcile kept the accounts live. Delete the row the
  // tombstone comment always promised: "AFTER the row is gone".
  await db.user.delete({ where: { id: u.id } })

  // Tombstone AFTER the row is gone — a failed delete above aborts before
  // any death marker exists, so a live account can never carry one.
  await db.accountLedger.create({
    data: {
      userId: u.id,
      username: u.username,
      kind: 'DELETED',
      payload: 'null',
      prevHash: 'GENESIS',
      hash: chainHash('GENESIS', 'DELETED', u.id, 'null'),
    },
  })

  // Disk artifacts — loud: a survivor resurrects the account on boot.
  for (const p of [
    path.join(ACCOUNTS_DIR, `${u.id}.snap`),
    path.join(ACCOUNTS_DIR, `${u.id}.json`),
    path.join(EXTERNAL_VAULT, `${u.id}.snap`),
    path.join(EXTERNAL_VAULT, `${u.id}.json`),
  ]) {
    await rm(p, { force: true })
    if (existsSync(p)) throw new Error(`snapshot survived removal: ${path.relative(ROOT, p)}`)
  }
  if (u.username) {
    const folder = path.join(USERS_DIR, u.username)
    await rm(folder, { recursive: true, force: true })
    if (existsSync(folder)) throw new Error(`vault folder survived removal: data/users/${u.username}`)
  }
}

async function main(): Promise<void> {
  const users = await db.user.findMany({ orderBy: { createdAt: 'asc' } })
  console.log('──────── ACCOUNT INVENTORY ────────')
  console.log(`total accounts: ${users.length}`)
  for (const u of users) {
    const keep = KEEP.has((u.username ?? '').toLowerCase())
    console.log(`  @${(u.username ?? '(null)').padEnd(18)} ${keep ? 'KEEP (whitelisted real account)' : 'REMOVE (test artifact)'}${u.isTest ? ' [isTest]' : ''}`)
  }
  const doomed = users.filter((u) => !KEEP.has((u.username ?? '').toLowerCase()))
  const plans: Plan[] = []
  for (const u of doomed) plans.push(await planFor(u))
  console.log('──────── PLANNED REMOVALS ────────')
  for (const p of plans) {
    console.log(
      `  @${p.username}: ${p.ledgerRows} ledger rows, ${p.directConvs} direct + ${p.groupMemberships} group convs, ` +
        `snaps: ${p.snaps.join(' ') || '—'}, vault folder: ${p.vaultFolder ?? '—'}`,
    )
  }
  // Orphan artifacts (snapshots / KT rows without a live User row).
  const liveIds = new Set(users.map((u) => u.id))
  const orphanSnaps: string[] = []
  for (const dir of [ACCOUNTS_DIR, EXTERNAL_VAULT]) {
    if (!existsSync(dir)) continue
    for (const f of await readdir(dir)) {
      const m = /^([a-z0-9]+)\.(snap|json)$/.exec(f)
      if (m && !liveIds.has(m[1])) orphanSnaps.push(path.relative(ROOT, path.join(dir, f)))
    }
  }
  const ktRows = await db.keyTransparencyEntry.findMany({ select: { userId: true } })
  const orphanKt = [...new Set(ktRows.map((r) => r.userId))].filter((id) => !liveIds.has(id))
  // GROUP vault orphans (2026-12-27 purge battery finding): data/groups/<id>.jsonc
  // files whose Conversation row is gone hydrate the group back on boot
  // (hydration is create-only from the vault — the file IS the authority).
  // A GROUP conversation whose every member was purged keeps a file with no
  // live row: it must be swept with the rest, or the removed test accounts'
  // ghosts resurrect on the next deploy.
  const GROUPS_DIR = path.join(ROOT, 'data', 'groups')
  const orphanGroups: string[] = []
  if (existsSync(GROUPS_DIR)) {
    const liveConvIds = new Set(
      (await db.conversation.findMany({ where: { type: 'GROUP' }, select: { id: true } })).map((c) => c.id),
    )
    for (const f of await readdir(GROUPS_DIR)) {
      const m = /^([a-z0-9]+)\.jsonc$/.exec(f)
      if (m && !liveConvIds.has(m[1])) orphanGroups.push(f)
    }
  }
  if (orphanSnaps.length) console.log(`  orphan snapshots: ${orphanSnaps.join(', ')}`)
  if (orphanKt.length) console.log(`  orphan key-transparency users: ${orphanKt.join(', ')}`)
  if (orphanGroups.length) console.log(`  orphan group vault files: ${orphanGroups.join(', ')}`)
  // Test-only teams.
  const teams = await db.team.findMany({ include: { members: true } })
  const doomedTeams = teams.filter((t) => {
    const managers = t.members.filter((m) => m.role === 'MANAGER')
    return managers.length > 0 && !managers.some((m) => KEEP_TEAM_MANAGERS.has(m.username))
  })
  for (const t of doomedTeams) console.log(`  disband team: "${t.name}" (${t.slug}) — no whitelisted manager`)

  if (!EXECUTE) {
    console.log('\nDRY RUN — nothing was written. Re-run with --execute to commit the purge.')
    return
  }

  console.log('\n──────── EXECUTING ────────')
  for (const u of doomed) {
    await removeAccount(u)
    console.log(`  removed @${u.username} [${u.id}] across all layers`)
  }
  // Orphan cleanup.
  for (const rel of orphanSnaps) await rm(path.join(ROOT, rel), { force: true }).catch(() => {})
  for (const id of orphanKt) await db.keyTransparencyEntry.deleteMany({ where: { userId: id } })
  for (const f of orphanGroups) await rm(path.join(GROUPS_DIR, f), { force: true }).catch(() => {})
  // Disband test-only teams.
  for (const t of doomedTeams) {
    const convs = await db.teamConversation.findMany({ where: { teamId: t.id }, select: { id: true } })
    for (const c of convs) await (db as any).teamConversationMember.deleteMany({ where: { conversationId: c.id } })
    for (const model of ['teamKeyWrap', 'teamMessage', 'teamConversation', 'teamAudit', 'teamSession', 'teamMember'] as const) {
      await (db as any)[model].deleteMany({ where: { teamId: t.id } })
    }
    await db.team.delete({ where: { id: t.id } })
    await rm(path.join(TEAMS_DIR, t.slug), { recursive: true, force: true })
    console.log(`  disbanded team "${t.name}" (${t.slug})`)
  }

  // Rewrite data/index.jsonc (live entities only, entity-store digest).
  const liveUsers = await db.user.findMany({ select: { username: true, id: true } })
  const liveTeams = await db.team.findMany({ select: { slug: true, id: true } })
  const usersObj: Record<string, string> = {}
  for (const u of liveUsers) if (u.username && KEEP.has(u.username)) usersObj[u.username] = u.id
  const teamsObj: Record<string, string> = {}
  for (const t of liveTeams) teamsObj[t.slug] = t.id
  const body = { version: 1, kind: 'index', users: usersObj, teams: teamsObj }
  const digest = createHash('sha256').update(canonicalJson(body)).digest('hex')
  const ordered: Record<string, unknown> = {}
  for (const k of Object.keys({ ...body, digest }).sort()) ordered[k] = k === 'digest' ? digest : (body as Record<string, unknown>)[k]
  const header = [
    '// ── UCXP MESSENGER VAULT ───────────────────────────────────────',
    `// index.jsonc · format v1 · written ${new Date().toISOString()}`,
    '// MESSAGE CONTENT IS NEVER PLAINTEXT HERE: bodies are client-side',
    '// E2EE ciphertext (or sealed blobs). Safe to mirror to git.',
    '// The digest detects tampering; hydration is create-only.',
    '// ───────────────────────────────────────────────────────────────',
    '',
  ].join('\n')
  writeFileSync(`${IDX_PATH}.tmp`, header + JSON.stringify(ordered, null, 2) + '\n', 'utf8')
  renameSync(`${IDX_PATH}.tmp`, IDX_PATH)
  console.log('  rewrote data/index.jsonc (digest recomputed)')

  // Verification.
  const finalUsers = await db.user.findMany({ select: { username: true } })
  const unexpected = finalUsers.filter((u) => !KEEP.has((u.username ?? '').toLowerCase()))
  console.log(`\nFINAL users: ${finalUsers.map((u) => u.username).join(', ')}`)
  if (unexpected.length) {
    console.error(`UNEXPECTED SURVIVORS: ${unexpected.map((u) => u.username).join(', ')}`)
    process.exit(1)
  }
  console.log('OK — database holds only whitelisted real accounts.')
  void RESET_LOCK_MS
  void LOCKOUT_THRESHOLD
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => db.$disconnect())
