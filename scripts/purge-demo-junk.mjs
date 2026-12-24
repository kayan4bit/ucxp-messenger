#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// UCXP — pre-demo purge of verification artifacts (24 Dec 2026).
//
// Keeps EVERY real account (including users who signed up on the
// live site today) and the demo personas; removes only the test
// junk left by prior verification rounds.
//
// KEEP users: avalaurent, benokafor, nora552, nova (VaultWorks
//   manager), memo, ucxpproject — plus anything not listed below.
// PURGE: probes, audit pairs, revoke tests, message-behaviour
//   triplets, persistence-verification accounts, the half-broken
//   investordemo (no identity.jsonc — cannot survive a restore).
// PURGE teams: acme*, audit*, globex* (test workspaces).
// PURGE groups: the three revoke-test group files.
// ─────────────────────────────────────────────────────────────
import { PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const db = new PrismaClient()
const ROOT = process.cwd()
const DATA = join(ROOT, 'data')

const DOOMED_USERS = [
  'regfixtest',
  // NOTE: investordemo was recreated as a REAL live demo account on
  // 2026-12-24 (register → Postgres → survived redeploy) — NEVER purge it.
  'liveuser78', // persistence-verification artifact
  'persistdemo', // persistence-verification artifact
  'timetest72', // verification artifact
  'finalcheck', // verification artifact
  'echo', // demo bot, superseded
  'nora683', // duplicate-signup test
  'probe29694',
  'probe95054',
  'aaqd190x',
  'bbqd190x',
  'rva1icrb',
  'rva1iqwj',
  'rva1lbck',
  'rvb1icrb',
  'rvb1iqwj',
  'rvb1lbck',
  'maoqdvq4',
  'mboqdvq4',
  'mcoqdvq4',
  'uitest1223',
  'userbmy01gtsn3',
  'usercmy01gtwn4',
  // security-suite artifacts (tests/api-security-e2e.mjs round)
  'mazfbl9j', 'mbzfbl9j', 'mczfbl9j', 'aa5g11lz', 'bb5g11lz',
]
const DOOMED_TEAMS = ['acme', 'acmemy01gq9y0', 'auditqd190x', 'audit2qd190x', 'globexmy01gtac1', 'audit5g11lz', 'audit25g11lz']
const DOOMED_GROUP_FILES = [
  'cmy01id0j004mqe0bfh3jgmgu.jsonc',
  'cmy01ir770056qe0bldddbgb5.jsonc',
  'cmy01lbna005qqe0byo1ydbij.jsonc',
]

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
    // Profile is 1:1 with User via Profile.id == User.id (no userId column).
    await db.profile.deleteMany({ where: { id } })
    await db.accountLedger.deleteMany({ where: { userId: id } }).catch(() => {})
    await db.pushSubscription.deleteMany({ where: { userId: id } })
    await db.pairingCode.deleteMany({ where: { userId: id } })
    await db.statusPost.deleteMany({ where: { userId: id } })
    await db.conversationKey.deleteMany({ where: { OR: [{ forUserId: id }, { fromUserId: id }] } })
    await db.user.delete({ where: { id } }).catch((e) => console.log(`user row delete: ${e.message}`))
    console.log(`user ${handle} (${id}): SQLite rows purged`)
  }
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
  for (const file of DOOMED_GROUP_FILES) {
    const p = join(DATA, 'groups', file)
    if (existsSync(p)) {
      rmSync(p, { force: true })
      console.log(`group file removed: ${file}`)
    }
  }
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
