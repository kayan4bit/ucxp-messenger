// ─────────────────────────────────────────────────────────────
// ONE-TIME OWNER DIRECTIVE (2026-12-27): "there are 9 accounts while the
// only real are memo and ucxpproject — remove the rest from the db".
//
// Removes every account EXCEPT the keep-list, across ALL persistence
// layers (this is the only path that truly deletes — every other layer
// would resurrect them):
//   1. User row (cascades sessions/members/contacts/messages/prekeys)
//   2. AccountLedger — GDPR C5-M1 erase: REGISTER rows physically deleted,
//      one DELETED tombstone re-anchored at GENESIS (zero credential payload)
//   3. db/accounts/<id>.snap disk snapshots
//   4. External vault mirror (../ucxp-vault/<id>.snap)
//   5. data/users/<username>/ entity-store folders + index entries
//   6. Orphan artifacts: snap files + KeyTransparency rows for users that
//      no longer exist (the "9 accounts" the owner counted = 7 live + 2 orphans)
// Teams owned solely by removed accounts are disbanded (the real team
// "Ucxp project" with ucxpofficial/mehmet survives untouched).
// ─────────────────────────────────────────────────────────────
import { createHash } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const ROOT = process.cwd()
const ACCOUNTS_DIR = path.join(ROOT, 'db', 'accounts')
const USERS_DIR = path.join(ROOT, 'data', 'users')
const EXTERNAL_VAULT = process.env.UCXP_EXTERNAL_VAULT || path.join(ROOT, '..', 'ucxp-vault')
const KEEP = new Set(['memo', 'ucxpproject'])

function chainHash(prev, kind, userId, payload) {
  return createHash('sha256').update(`${prev}|${kind}|${userId}|${payload}`).digest('hex')
}

async function removeAccount(u) {
  console.log(`\n── removing @${u.username} [${u.id}] isTest=${u.isTest}`)
  // DIRECT conversations die with the account (both sides were test
  // accounts); GROUP conversations survive for remaining members.
  const memberships = await db.conversationMember.findMany({
    where: { userId: u.id },
    include: { conversation: { select: { id: true, type: true } } },
  })
  const directIds = memberships.filter((m) => m.conversation.type === 'DIRECT').map((m) => m.conversationId)
  if (directIds.length) {
    const r = await db.conversation.deleteMany({ where: { id: { in: directIds } } })
    console.log(`   deleted ${r.count} DIRECT conversation(s)`)
  }
  const groupIds = memberships.filter((m) => m.conversation.type !== 'DIRECT').map((m) => m.conversationId)
  for (const gid of groupIds) {
    await db.conversationMember.deleteMany({ where: { conversationId: gid, userId: u.id } })
    await db.conversationKey.deleteMany({ where: { conversationId: gid, forUserId: u.id } })
    const remaining = await db.conversationMember.count({ where: { conversationId: gid } })
    if (remaining === 0) await db.conversation.delete({ where: { id: gid } }).catch(() => {})
    else await db.conversation.update({ where: { id: gid }, data: { keyEpoch: { increment: 1 } } }).catch(() => {})
  }
  // Wrapped keys, media, uploads, teams-owned rows
  await db.conversationKey.deleteMany({ where: { OR: [{ fromUserId: u.id }, { forUserId: u.id }] } })
  await db.mediaAsset.deleteMany({ where: { ownerId: u.id } })
  await db.uploadSession.deleteMany({ where: { ownerId: u.id } })
  // Team workspace membership (username-keyed, no FK)
  if (u.username) await db.teamMember.deleteMany({ where: { username: u.username } }).catch(() => {})
  // Contacts + status + privacy + push + webauthn + matrix
  await db.contact.deleteMany({ where: { OR: [{ ownerId: u.id }, { targetUserId: u.id }] } })
  await db.session.deleteMany({ where: { userId: u.id } })
  await db.securityEvent.deleteMany({ where: { userId: u.id } })
  await db.prekey.deleteMany({ where: { userId: u.id } })
  await db.pushSubscription.deleteMany({ where: { userId: u.id } })
  await db.privacySetting.deleteMany({ where: { userId: u.id } }).catch(() => {})
  await db.webAuthnCredential.deleteMany({ where: { userId: u.id } }).catch(() => {})
  await db.matrixLink.deleteMany({ where: { userId: u.id } }).catch(() => {})
  await db.statusKey.deleteMany({ where: { userId: u.id } }).catch(() => {})
  // ── GDPR erase: prior credential rows gone, tombstone re-anchored
  await db.accountLedger.deleteMany({ where: { userId: u.id } })
  await db.accountLedger.create({
    data: { userId: u.id, username: u.username, kind: 'DELETED', payload: 'null', prevHash: 'GENESIS', hash: chainHash('GENESIS', 'DELETED', u.id, 'null') },
  })
  console.log(`   ledger: REGISTER erased, DELETED tombstone at GENESIS`)
  // Disk snapshots: local + external mirror
  for (const p of [
    path.join(ACCOUNTS_DIR, `${u.id}.snap`),
    path.join(ACCOUNTS_DIR, `${u.id}.json`),
    path.join(EXTERNAL_VAULT, `${u.id}.snap`),
    path.join(EXTERNAL_VAULT, `${u.id}.json`),
  ]) {
    if (existsSync(p)) { await rm(p, { force: true }); console.log(`   removed ${path.relative(ROOT, p)}`) }
  }
  // Entity-store vault folder
  if (u.username) {
    const folder = path.join(USERS_DIR, u.username)
    if (existsSync(folder)) { await rm(folder, { recursive: true, force: true }); console.log(`   removed data/users/${u.username}`) }
    try { await db.entityIndexDelete?.(u.username) } catch {}
  }
  // The row itself (cascades the rest)
  await db.user.delete({ where: { id: u.id } })
  console.log(`   user row deleted`)
}

async function main() {
  const users = await db.user.findMany()
  console.log(`accounts found: ${users.map((u) => u.username).join(', ')}`)
  const doomed = users.filter((u) => !KEEP.has(u.username ?? ''))
  for (const u of doomed) await removeAccount(u)

  // ── Orphan artifacts (the 2 extra "accounts"): snap files whose id has
  // no User row — plus their KeyTransparencyEntry rows.
  const liveIds = new Set((await db.user.findMany({ select: { id: true } })).map((u) => u.id))
  for (const dir of [ACCOUNTS_DIR, EXTERNAL_VAULT]) {
    for (const f of existsSync(dir) ? (await import('node:fs/promises')).readdir(dir) : []) {
      const m = /^([a-z0-9]+)\.(snap|json)$/.exec(f)
      if (!m) continue
      if (!liveIds.has(m[1])) {
        await rm(path.join(dir, f), { force: true })
        console.log(`orphan artifact removed: ${path.relative(ROOT, path.join(dir, f))}`)
      }
    }
  }
  const kt = await db.keyTransparencyEntry.findMany({ select: { userId: true } })
  for (const k of [...new Set(kt.map((r) => r.userId))]) {
    if (!liveIds.has(k)) await db.keyTransparencyEntry.deleteMany({ where: { userId: k } })
  }

  // ── Disband teams whose ENTIRE manager set is gone (test workspaces).
  const teams = await db.team.findMany({ include: { members: true } })
  for (const t of teams) {
    const managers = t.members.filter((m) => m.role === 'MANAGER')
    const liveManagers = managers.filter((m) => {
      // team members are username-keyed; a manager is "real" if a live
      // personal account holds that handle OR it belongs to the kept team.
      return KEEP.has(m.username) || m.username === 'ucxpofficial' || m.username === 'mehmet'
    })
    if (managers.length > 0 && liveManagers.length === 0) {
      console.log(`disbanding team "${t.name}" (${t.slug}) — no surviving manager`)
      await db.teamKeyWrap.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await db.teamMessage.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await db.teamConversationMember.deleteMany({ where: { conversation: { teamId: t.id } } }).catch(() => {})
      await db.teamConversation.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await db.teamAudit.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await db.teamSession.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await db.teamMember.deleteMany({ where: { teamId: t.id } }).catch(() => {})
      await db.team.delete({ where: { id: t.id } }).catch((e) => console.log(`   team delete: ${e.message}`))
    }
  }

  // ── Final verification
  const finalUsers = await db.user.findMany({ select: { username: true } })
  console.log(`\nFINAL users: ${finalUsers.map((u) => u.username).join(', ')}`)
  const fails = finalUsers.filter((u) => !KEEP.has(u.username ?? ''))
  if (fails.length > 0) { console.error('UNEXPECTED REMAINING', fails); process.exit(1) }
  console.log('OK — only real accounts remain.')
}
main().catch((e) => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
