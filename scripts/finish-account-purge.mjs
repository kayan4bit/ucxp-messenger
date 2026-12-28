// ─────────────────────────────────────────────────────────────
// Finish the owner-directed purge: orphan snaps + KT rows, disband the
// test-only team workspace (VaultWorks), and rewrite data/index.jsonc so
// only real entities are registered (digest recomputed the same way
// entity-store writes it, so hydration still validates).
// ─────────────────────────────────────────────────────────────
import { createHash } from 'node:crypto'
import { rm, readdir } from 'node:fs/promises'
import { existsSync, writeFileSync, renameSync } from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const ROOT = process.cwd()
const ACCOUNTS_DIR = path.join(ROOT, 'db', 'accounts')
const EXTERNAL_VAULT = process.env.UCXP_EXTERNAL_VAULT || path.join(ROOT, '..', 'ucxp-vault')
const KEEP_USERS = new Set(['memo', 'ucxpproject'])
// The hardcoded "Ucxp project" workspace (slug `ucxp`) was removed at the
// owner's direction — teams now live in the DB exactly like personal
// users, created only through /api/team/auth/signup.
const KEEP_TEAM_SLUGS = new Set<string>([])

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

async function main() {
  const liveIds = new Set((await db.user.findMany({ select: { id: true } })).map((u) => u.id))

  // 1) orphan snaps (no live User row) — both local + external mirror
  for (const dir of [ACCOUNTS_DIR, EXTERNAL_VAULT]) {
    if (!existsSync(dir)) continue
    for (const f of await readdir(dir)) {
      const m = /^([a-z0-9]+)\.(snap|json)$/.exec(f)
      if (!m || liveIds.has(m[1])) continue
      await rm(path.join(dir, f), { force: true })
      console.log(`orphan artifact removed: ${path.relative(ROOT, path.join(dir, f))}`)
    }
  }

  // 2) orphan KeyTransparency rows
  const kt = await db.keyTransparencyEntry.findMany({ select: { userId: true } })
  for (const uid of [...new Set(kt.map((r) => r.userId))]) {
    if (!liveIds.has(uid)) {
      await db.keyTransparencyEntry.deleteMany({ where: { userId: uid } })
      console.log(`orphan KT rows removed for ${uid}`)
    }
  }

  // 3) disband test-only teams (DB + folder + index)
  const teams = await db.team.findMany({ include: { members: true } })
  for (const t of teams) {
    if (KEEP_TEAM_SLUGS.has(t.slug)) continue
    console.log(`disbanding team "${t.name}" (${t.slug})`)
    await db.teamKeyWrap.deleteMany({ where: { teamId: t.id } }).catch(() => {})
    await db.teamMessage.deleteMany({ where: { teamId: t.id } }).catch(() => {})
    const convs = await db.teamConversation.findMany({ where: { teamId: t.id }, select: { id: true } })
    for (const c of convs) {
      await db.teamConversationMember.deleteMany({ where: { conversationId: c.id } }).catch(() => {})
    }
    await db.teamConversation.deleteMany({ where: { teamId: t.id } }).catch(() => {})
    await db.teamAudit.deleteMany({ where: { teamId: t.id } }).catch(() => {})
    await db.teamSession.deleteMany({ where: { teamId: t.id } }).catch(() => {})
    await db.teamMember.deleteMany({ where: { teamId: t.id } }).catch(() => {})
    await db.team.delete({ where: { id: t.id } }).catch((e) => console.log(`   team row: ${e.message}`))
    const folder = path.join(ROOT, 'data', 'teams', t.slug)
    if (existsSync(folder)) { await rm(folder, { recursive: true, force: true }); console.log(`   removed data/teams/${t.slug}`) }
  }

  // 4) rewrite data/index.jsonc keeping only live entities + real teams
  const idxPath = path.join(ROOT, 'data', 'index.jsonc')
  const liveTeams = await db.team.findMany({ select: { slug: true, id: true } })
  const usersObj = {}
  for (const u of await db.user.findMany({ select: { username: true, id: true } })) {
    if (u.username && KEEP_USERS.has(u.username)) usersObj[u.username] = u.id
  }
  const teamsObj = {}
  for (const t of liveTeams) if (KEEP_TEAM_SLUGS.has(t.slug)) teamsObj[t.slug] = t.id
  const body = { version: 1, kind: 'index', users: usersObj, teams: teamsObj }
  const digest = createHash('sha256').update(canonicalJson(body)).digest('hex')
  const ordered = {}
  for (const k of Object.keys({ ...body, digest }).sort()) ordered[k] = k === 'digest' ? digest : body[k]
  const header = [
    '// ── UCXP MESSENGER VAULT ───────────────────────────────────────',
    `// index.jsonc · format v1 · written ${new Date().toISOString()}`,
    '// MESSAGE CONTENT IS NEVER PLAINTEXT HERE: bodies are client-side',
    '// E2EE ciphertext (or sealed blobs). Safe to mirror to git.',
    '// The digest detects tampering; hydration is create-only.',
    '// ───────────────────────────────────────────────────────────────',
    '',
  ].join('\n')
  const contents = header + JSON.stringify(ordered, null, 2) + '\n'
  writeFileSync(`${idxPath}.tmp`, contents, 'utf8')
  renameSync(`${idxPath}.tmp`, idxPath)
  console.log('index.jsonc rewritten (stale QA/test handles pruned, digest recomputed)')

  // 5) verify
  const finalUsers = await db.user.findMany({ select: { username: true } })
  console.log('\nFINAL users:', finalUsers.map((u) => u.username).join(', '))
  console.log('FINAL accounts snaps:', (await readdir(ACCOUNTS_DIR)).join(', '))
  console.log('FINAL vault snaps:', (await readdir(EXTERNAL_VAULT)).join(', '))
  console.log('FINAL teams:', (await db.team.findMany({ select: { slug: true } })).map((t) => t.slug).join(', '))
}
main().catch((e) => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
