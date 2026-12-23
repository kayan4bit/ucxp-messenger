#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// UCXP — one-shot purge of fake/test accounts and teams.
//
// Usage: node scripts/purge-fake-accounts.mjs
//
// Purges (SQLite + JSONC vault + index registry):
//   users: echo (Echo Demo), nova (Nova Demo), nora683 (duplicate signup test)
//   teams: acme (placeholder test team)
// Keeps every other account/team untouched.
//
// The vault deletions are picked up by the pg-vault-bridge daemon and
// mirrored to Postgres automatically (append-only rows).
// ─────────────────────────────────────────────────────────────
import { PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const db = new PrismaClient()
const ROOT = process.cwd()
const DATA = join(ROOT, 'data')

const DOOMED_USERS = ['echo', 'nova', 'nora683']
const DOOMED_TEAMS = ['acme']

function canonicalJson(value) {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object') {
    const rec = value
    const keys = Object.keys(rec).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function stripJsonc(src) {
  return src
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('//'))
    .join('\n')
    .replace(/,(\s*[}\]])/g, '$1')
}

function updateIndex(scope, key) {
  const p = join(DATA, 'index.jsonc')
  if (!existsSync(p)) return
  const body = JSON.parse(stripJsonc(readFileSync(p, 'utf8')))
  if (!body[scope] || !(key in body[scope])) return
  delete body[scope][key]
  const { digest: _old, ...rest } = body
  const digest = createHash('sha256').update(canonicalJson(rest)).digest('hex')
  const out = {}
  for (const k of Object.keys(rest).sort()) out[k] = rest[k]
  out.digest = digest
  const header = readFileSync(p, 'utf8').split('\n').filter((l) => l.startsWith('//')).join('\n')
  const tmp = `${p}.tmp`
  writeFileSync(tmp, `${header}\n${JSON.stringify(out, null, 2)}\n`, 'utf8')
  renameSync(tmp, p)
}

async function purgeUser(handle) {
  const user = await db.user.findUnique({ where: { username: handle }, select: { id: true } })
  if (!user) {
    console.log(`user ${handle}: not in SQLite (vault-only) — purging files`)
  } else {
    const id = user.id
    const memberships = await db.conversationMember.findMany({ where: { userId: id }, select: { conversationId: true } })
    const convIds = memberships.map((m) => m.conversationId)
    const convs = convIds.length ? await db.conversation.findMany({ where: { id: { in: convIds } }, select: { id: true, type: true } }) : []
    for (const conv of convs) {
      if (conv.type === 'DIRECT') {
        await db.conversation.delete({ where: { id: conv.id } }).catch(() => {})
      } else {
        await db.conversationMember.deleteMany({ where: { conversationId: conv.id, userId: id } })
        await db.conversationKey.deleteMany({ where: { conversationId: conv.id, forUserId: id } })
        const remaining = await db.conversationMember.count({ where: { conversationId: conv.id } })
        if (remaining === 0) await db.conversation.delete({ where: { id: conv.id } }).catch(() => {})
      }
    }
    await db.contact.deleteMany({ where: { OR: [{ ownerId: id }, { targetUserId: id }] } })
    await db.mediaAsset.deleteMany({ where: { ownerId: id } }).catch(() => {})
    await db.uploadSession.deleteMany({ where: { ownerId: id } })
    await db.matrixLink.deleteMany({ where: { userId: id } })
    await db.session.deleteMany({ where: { userId: id } })
    await db.prekey.deleteMany({ where: { userId: id } }).catch(() => {})
    await db.securityEvent.deleteMany({ where: { userId: id } }).catch(() => {})
    await db.privacySetting.deleteMany({ where: { userId: id } }).catch(() => {})
    await db.blockRecord.deleteMany({ where: { OR: [{ blockerId: id }, { blockedId: id }] } }).catch(() => {})
    await db.webAuthnCredential.deleteMany({ where: { userId: id } }).catch(() => {})
    await db.profile.deleteMany({ where: { userId: id } }).catch(() => {})
    await db.accountLedger.deleteMany({ where: { userId: id } }).catch(() => {})
    await db.pushSubscription.deleteMany({ where: { userId: id } }).catch(() => {})
    await db.pairingCode.deleteMany({ where: { OR: [{ ownerId: id }, { approverId: id }] } }).catch(() => {})
    await db.statusPost.deleteMany({ where: { authorId: id } }).catch(() => {})
    await db.conversationKey.deleteMany({ where: { OR: [{ forUserId: id }, { fromUserId: id }] } })
    await db.user.delete({ where: { id } }).catch((e) => console.log(`user row delete: ${e.message}`))
    console.log(`user ${handle} (${id}): SQLite rows purged`)
  }
  // Vault folder + index entry (even when the row was vault-only).
  const dir = join(DATA, 'users', handle)
  if (existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true })
    console.log(`user ${handle}: vault folder removed`)
  }
  updateIndex('users', handle)
}

async function purgeTeam(slug) {
  const team = await db.team.findUnique({ where: { slug }, select: { id: true } })
  if (team) {
    await db.team.delete({ where: { id: team.id } }).catch((e) => console.log(`team row delete: ${e.message}`))
    console.log(`team ${slug} (${team.id}): SQLite rows purged (cascade)`)
  } else {
    console.log(`team ${slug}: not in SQLite — purging files only`)
  }
  const dir = join(DATA, 'teams', slug)
  if (existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true })
    console.log(`team ${slug}: vault folder removed`)
  }
  updateIndex('teams', slug)
}

async function main() {
  for (const handle of DOOMED_USERS) await purgeUser(handle)
  for (const slug of DOOMED_TEAMS) await purgeTeam(slug)
  const users = await db.user.findMany({ select: { username: true, displayName: true } })
  const teams = await db.team.findMany({ select: { slug: true, name: true } })
  console.log('\nREMAINING USERS:', users.map((u) => `${u.username} (${u.displayName})`).join(', ') || 'none')
  console.log('REMAINING TEAMS:', teams.map((t) => `${t.slug} (${t.name})`).join(', ') || 'none')
  console.log('VAULT FOLDERS:', readdirSync(join(DATA, 'users')).join(', '))
  await db.$disconnect()
}

main().catch((e) => {
  console.error('PURGE FAILED:', e)
  process.exit(1)
})
