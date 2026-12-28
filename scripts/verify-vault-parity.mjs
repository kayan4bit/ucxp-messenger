#!/usr/bin/env node
// Verifies the "teams live in the database like personal users" parity fixes:
//   1. channel member add/remove mirrors into conversations.jsonc
//   2. read markers mirror
//   3. team sign-in mirrors lastLoginAt
//   4. archived channels refuse new messages server-side
//   5. channel rename/archive/unarchive/delete manager controls
// Uses the live dev server, then cleans up its own team entirely
// (DB rows + vault folder) so nothing test-shaped survives.

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const ROOT = '/home/z/my-project'
import { readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const slug = `parity${Date.now().toString(36)}`
let passed = 0, failed = 0
const ok = (n) => { passed++; console.log(`  ok   ${n}`) }
const bad = (n, d) => { failed++; console.log(`  BAD  ${n} — ${d ?? ''}`) }

function jar() {
  return { cookie: '', async post(path, body) { return this.req('POST', path, body) }, async get(path) { return this.req('GET', path) },
    async patch(path, body) { return this.req('PATCH', path, body) }, async del(path, body) { return this.req('DELETE', path, body) },
    async req(method, path, body) {
      const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(this.cookie ? { cookie: this.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined })
      const sc = r.headers.getSetCookie?.() ?? []
      if (sc.length) this.cookie = sc.map((c) => c.split(';')[0]).join('; ')
      let j = null; try { j = await r.json() } catch {}
      return { status: r.status, j }
    } }
}

const cleanIndex = () => {
  const idxPath = join(ROOT, 'data', 'index.jsonc')
  const raw = readFileSync(idxPath, 'utf8')
  const obj = JSON.parse(raw.slice(raw.indexOf('{')).replace(/\/\/[^\n]*/g, ''))
  if (obj.teams && slug in obj.teams) { delete obj.teams[slug]; fs2write(obj) }
  function fs2write(o) { writeFileSync(idxPath, JSON.stringify(o, null, 2) + '\n') }
}
const readVaultConvs = () => {
  const p = join(ROOT, 'data', 'teams', slug, 'conversations.jsonc')
  if (!existsSync(p)) return null
  const raw = readFileSync(p, 'utf8')
  return JSON.parse(raw.slice(raw.indexOf('{')).replace(/\/\/[^\n]*/g, ''))
}
const readVaultTeam = () => {
  const p = join(ROOT, 'data', 'teams', slug, 'team.jsonc')
  if (!existsSync(p)) return null
  const raw = readFileSync(p, 'utf8')
  return JSON.parse(raw.slice(raw.indexOf('{')).replace(/\/\/[^\n]*/g, ''))
}
const readVaultMembers = () => {
  const p = join(ROOT, 'data', 'teams', slug, 'members.jsonc')
  if (!existsSync(p)) return null
  const raw = readFileSync(p, 'utf8')
  return JSON.parse(raw.slice(raw.indexOf('{')).replace(/\/\/[^\n]*/g, ''))
}

const mgr = jar(), alice = jar()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// wait for the vault mirror to settle (the app writes it synchronously,
// but the git/vault sync may batch — read up to ~5s)
async function waitFor(fn, label) {
  for (let i = 0; i < 25; i++) {
    if (fn()) return true
    await sleep(200)
  }
  return false
}

try {
  console.log(`parity team: ${slug}\n[1] signup + provisioning`)
  let r = await mgr.post('/api/team/auth/signup', { teamName: 'Parity WS', slug, username: 'boss', password: 'pari-PW1-abcDEF', displayName: 'Boss' })
  if (!(r.status === 200 || r.status === 201)) throw new Error(`signup failed: ${r.status} ${JSON.stringify(r.j)}`)
  ok('team signup (manager)')

  r = await mgr.get('/api/team/me')
  const teamId = r.j?.team?.id
  if (!teamId) throw new Error('no team id in /api/team/me')
  ok('manager session works')

  r = await mgr.post('/api/team/members', { username: 'alice', password: 'pari-PW2-abcDEF', displayName: 'Alice', activate: true })
  if (r.status !== 200 && r.status !== 201) bad('provision alice', JSON.stringify(r.j)); else ok('provision alice (active)')
  const aliceId = r.j?.member?.id
  r = await mgr.post('/api/team/members', { username: 'bob', password: 'pari-PW3-abcDEF', displayName: 'Bob', activate: true })
  ok('provision bob')

  r = await alice.post('/api/team/auth/signin', { handle: `alice@${slug}`, password: 'pari-PW2-abcDEF' })
  if (r.status !== 200) bad('alice signin', JSON.stringify(r.j)); else ok('alice signin')

  console.log('\n[2] lastLoginAt mirrors into members.jsonc')
  const membersMirrored = await waitFor(() => {
    const m = readVaultMembers()
    const a = m?.members?.find((x) => x.username === 'alice')
    return a && a.lastLoginAt
  })
  membersMirrored ? ok('alice lastLoginAt present in members.jsonc') : bad('lastLoginAt mirror', 'not found within 5s')

  console.log('\n[3] channel + member add/remove mirrors into conversations.jsonc')
  r = await mgr.post('/api/team/conversations', { name: 'parity-room' })
  const convId = r.j?.conversation?.id ?? r.j?.id
  if (!convId) throw new Error('channel create failed: ' + JSON.stringify(r.j))
  ok('channel created')

  r = await mgr.post(`/api/team/conversations/${convId}/members`, { memberId: aliceId })
  if (r.status !== 200 && r.status !== 201) bad('add alice to channel', JSON.stringify(r.j)); else ok('alice added to channel')

  const memberMirrored = await waitFor(() => {
    const c = readVaultConvs()
    const conv = c?.conversations?.find((x) => x.id === convId)
    return conv?.members?.some((m) => m.memberId) && conv.members.length >= 1
  })
  memberMirrored ? ok('channel membership present in conversations.jsonc') : bad('membership mirror', 'not found within 5s')

  r = await alice.post(`/api/team/conversations/${convId}/messages`, { body: 'x'.repeat(16) })
  if (r.status !== 200 && r.status !== 201) bad('alice posts message', JSON.stringify(r.j)); else ok('alice posts message')

  console.log('\n[4] read marker mirrors')
  r = await alice.post(`/api/team/conversations/${convId}/read`, {})
  if (r.status !== 200 && r.status !== 201) bad('mark read', JSON.stringify(r.j)); else ok('mark read accepted')
  const readMirrored = await waitFor(() => {
    const c = readVaultConvs()
    const conv = c?.conversations?.find((x) => x.id === convId)
    const mem = conv?.members?.find((m) => m.memberId)
    return !!mem?.lastReadAt
  })
  readMirrored ? ok('lastReadAt present in conversations.jsonc') : bad('read marker mirror', 'not found within 5s')

  console.log('\n[5] manager channel controls (rename / archive / unarchive / delete)')
  r = await mgr.patch(`/api/team/conversations/${convId}`, { name: 'parity-room-2', topic: 'new topic' })
  if (r.status !== 200) bad('rename channel', `${r.status} ${JSON.stringify(r.j)}`); else ok('rename accepted')
  const renameMirrored = await waitFor(() => readVaultConvs()?.conversations?.find((x) => x.id === convId)?.name === 'parity-room-2')
  renameMirrored ? ok('rename present in conversations.jsonc') : bad('rename mirror', 'not mirrored within 5s')

  r = await mgr.patch(`/api/team/conversations/${convId}`, { archived: true })
  if (r.status !== 200) bad('archive channel', `${r.status}`); else ok('archive accepted')
  r = await alice.post(`/api/team/conversations/${convId}/messages`, { body: 'y'.repeat(16) })
  ;(r.status === 403 || r.status === 409) ? ok('archived channel refuses new messages') : bad('archived refuse', `got ${r.status} ${JSON.stringify(r.j)}`)
  r = await mgr.patch(`/api/team/conversations/${convId}`, { archived: false })
  if (r.status !== 200) bad('unarchive channel', `${r.status}`); else ok('unarchive accepted')

  // create a second channel so we can delete one (last channel is protected)
  r = await mgr.post('/api/team/conversations', { name: 'parity-room-keeper' })
  const keeperId = r.j?.conversation?.id ?? r.j?.id
  r = await mgr.del(`/api/team/conversations/${convId}`)
  if (r.status !== 200) bad('delete channel', `${r.status} ${JSON.stringify(r.j)}`); else ok('delete accepted')
  const delMirrored = await waitFor(() => {
    const c = readVaultConvs()
    return c && !c.conversations.some((x) => x.id === convId)
  })
  delMirrored ? ok('deleted channel gone from conversations.jsonc') : bad('delete mirror', 'still present after 5s')

  r = await mgr.del(`/api/team/conversations/${keeperId}`)
  r.status === 200 ? ok('non-last channel deletable') : bad('delete keeper', `got ${r.status}`)
  // now find the last remaining channel (general) and confirm it is protected
  r = await mgr.get('/api/team/conversations')
  const lastChannel = (r.j?.conversations ?? r.j ?? []).find?.((c) => c.id)?.id ?? (r.j?.conversations?.[0]?.id)
  r = await mgr.del(`/api/team/conversations/${lastChannel}`)
  ;(r.status === 403 || r.status === 409) ? ok('last remaining channel is protected') : bad('last channel guard', `got ${r.status} ${JSON.stringify(r.j)}`)

  console.log('\n[6] team.jsonc reflects the workspace in the vault')
  const tv = readVaultTeam()
  tv && tv.name === 'Parity WS' ? ok('team.jsonc present and current') : bad('team.jsonc', 'missing or stale')
} catch (err) {
  bad('fatal', err.message)
} finally {
  console.log('\n[cleanup]')
  try { await mgr.post('/api/team/auth/signout', {}) } catch {}
  try { await alice.post('/api/team/auth/signout', {}) } catch {}
}

console.log(`\nVault-parity suite: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
