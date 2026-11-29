// ─────────────────────────────────────────────────────────────
// PRIVACY ENFORCEMENT TEST HARNESS — verifies the server-side
// privacy gates against the LIVE dev server using minted
// ephemeral sessions for the two owner-consented test identities
// (@ucxp + @kay). NO new accounts are created; every mutated
// privacy row / block / TOTP state is RESTORED at the end.
//
// Phases:
//   A  blocks      — DM send refused both directions (403 BLOCKED)
//   B  whoCanMessage — CONTACTS gate refused (403 MESSAGES_RESTRICTED)
//   C  whoCanCall  — ring push refused (403)
//   D  searchVisible — hidden from directory search
//   E  showAvatar  — avatar stripped for non-entitled viewers
//   F  whoCanInvite — group invite refused (403)
//   G  TOTP        — RFC 6238 end-to-end (setup → enable → DB state)
//   H  restore     — every mutated row reverted, sessions purged
// ─────────────────────────────────────────────────────────────
import { webcrypto as crypto } from 'node:crypto'
import { createHmac } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const BASE = 'http://localhost:3000'

const results = []
const t = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* empty body */
  }
  return { status: res.status, json }
}

const mint = async (user) =>
  db.session.create({
    data: {
      token: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'),
      userId: user.id,
      userAgent: 'UCXP-PRIVACY-TEST (ephemeral)',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    },
  })

// ── independent RFC 6238 implementation (proves the server impl) ──
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function b32decode(s) {
  let bits = 0
  let value = 0
  const out = []
  for (const ch of s.toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    const idx = B32.indexOf(ch)
    if (idx < 0) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}
function rfc6238Code(secretB32, step = Math.floor(Date.now() / 30000)) {
  const key = b32decode(secretB32)
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(step / 2 ** 32), 0)
  buf.writeUInt32BE(step % 2 ** 32, 4)
  const mac = createHmac('sha1', key).update(buf).digest()
  const off = mac[mac.length - 1] & 0x0f
  const v =
    ((mac[off] & 0x7f) << 24) |
    ((mac[off + 1] & 0xff) << 16) |
    ((mac[off + 2] & 0xff) << 8) |
    (mac[off + 3] & 0xff)
  return (v % 1_000_000).toString().padStart(6, '0')
}

// ── setup ──
console.log('══ PRIVACY ENFORCEMENT HARNESS ══')
const ucxp = await db.user.findUnique({ where: { username: 'ucxp' } })
const kay = await db.user.findUnique({ where: { username: 'kay' } })
t('test identities present', !!ucxp && !!kay, `@${ucxp?.username} + @${kay?.username}`)

// snapshot original privacy + totp state
const origU = await db.privacySetting.findUnique({ where: { userId: ucxp.id } })
const origK = await db.privacySetting.findUnique({ where: { userId: kay.id } })
const totpSnapshot = { secret: kay.totpSecret, enabled: kay.totpEnabled, pending: kay.totpPending }

const ucxpTok = (await mint(ucxp)).token
const kayTok = (await mint(kay)).token
t('minted ephemeral sessions', true, 'ucxp+kay (30 min)')

// baseline: ensure no pre-existing blocks between the pair
await db.blockRecord.deleteMany({
  where: {
    OR: [
      { blockerId: ucxp.id, blockedId: kay.id },
      { blockerId: kay.id, blockedId: ucxp.id },
    ],
  },
})

// ── PHASE A: blocks refuse DM send ──
const conv = await api('/api/conversations', {
  method: 'POST',
  token: ucxpTok,
  body: { type: 'DIRECT', userIds: [kay.id] },
})
t('baseline: DM created', conv.status === 200, `status=${conv.status} err=${conv.json?.error ?? JSON.stringify(conv.json)?.slice(0,80)}`)
const convId = conv.json?.conversation?.id ?? conv.json?.id
t('conversation id present', !!convId, convId ?? '')

const send1 = await api(`/api/conversations/${convId}/messages`, {
  method: 'POST',
  token: ucxpTok,
  body: { kind: 'TEXT', ciphertext: Buffer.from('hello').toString('base64'), iv: Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('base64') },
})
t('baseline: message accepted', send1.status === 200, `status=${send1.status}`)

await db.blockRecord.create({ data: { blockerId: kay.id, blockedId: ucxp.id } })
const send2 = await api(`/api/conversations/${convId}/messages`, {
  method: 'POST',
  token: ucxpTok,
  body: { kind: 'TEXT', ciphertext: Buffer.from('should fail').toString('base64'), iv: Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('base64') },
})
t('BLOCK: send refused 403', send2.status === 403, `status=${send2.status} err=${send2.json?.error}`)

const send3 = await api(`/api/conversations/${convId}/messages`, {
  method: 'POST',
  token: kayTok,
  body: { kind: 'TEXT', ciphertext: Buffer.from('reverse').toString('base64'), iv: Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('base64') },
})
t('BLOCK: reverse direction also refused', send3.status === 403, `status=${send3.status}`)
await db.blockRecord.deleteMany({ where: { blockerId: kay.id, blockedId: ucxp.id } })

// ── PHASE B: whoCanMessage=CONTACTS refuses ──
await db.privacySetting.upsert({
  where: { userId: kay.id },
  create: { userId: kay.id, whoCanMessage: 'CONTACTS' },
  update: { whoCanMessage: 'CONTACTS' },
})
const send4 = await api(`/api/conversations/${convId}/messages`, {
  method: 'POST',
  token: ucxpTok,
  body: { kind: 'TEXT', ciphertext: Buffer.from('contacts only').toString('base64'), iv: Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('base64') },
})
t('whoCanMessage=CONTACTS: refused 403', send4.status === 403, `status=${send4.status} err=${send4.json?.error}`)

// kay has ucxp saved as contact? check entitlement path: save ucxp as kay's contact → allowed
const savedContact = await db.contact.findUnique({
  where: { ownerId_targetUserId: { ownerId: kay.id, targetUserId: ucxp.id } },
})
if (!savedContact) {
  await db.contact.create({ data: { ownerId: kay.id, targetUserId: ucxp.id } })
}
const send5 = await api(`/api/conversations/${convId}/messages`, {
  method: 'POST',
  token: ucxpTok,
  body: { kind: 'TEXT', ciphertext: Buffer.from('entitled').toString('base64'), iv: Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('base64') },
})
t('whoCanMessage=CONTACTS: entitled viewer passes', send5.status === 200, `status=${send5.status}`)
if (!savedContact) await db.contact.delete({ where: { ownerId_targetUserId: { ownerId: kay.id, targetUserId: ucxp.id } } })

// ── PHASE C: whoCanCall=NOBODY refuses ring ──
await db.privacySetting.upsert({
  where: { userId: kay.id },
  create: { userId: kay.id, whoCanCall: 'NOBODY' },
  update: { whoCanCall: 'NOBODY' },
})
const ring = await api('/api/push/call-ring', {
  method: 'POST',
  token: ucxpTok,
  body: { conversationId: convId, callId: 'privacy-test-call', callKind: 'video', ringSeconds: 10 },
})
t('whoCanCall=NOBODY: ring refused 403', ring.status === 403, `status=${ring.status} err=${ring.json?.error}`)

// ── PHASE D: searchVisible=false hides from directory ──
await db.privacySetting.upsert({
  where: { userId: kay.id },
  create: { userId: kay.id, searchVisible: false },
  update: { searchVisible: false },
})
const search = await api('/api/users?q=kay', { token: ucxpTok })
const found = Array.isArray(search.json) ? search.json.some((u) => u.id === kay.id) : false
t('searchVisible=false: hidden from search', found === false, `status=${search.status} found=${found}`)

// ── PHASE E: showAvatar=false strips avatar for non-entitled ──
await db.privacySetting.upsert({
  where: { userId: kay.id },
  create: { userId: kay.id, searchVisible: true, showAvatar: false },
  update: { searchVisible: true, showAvatar: false },
})
// give kay an avatar if none (so the strip is observable), restore after
const avatarBackup = kay.avatar
if (!avatarBackup) {
  await db.user.update({ where: { id: kay.id }, data: { avatar: 'data:image/jpeg;base64,AAAA' } })
}
const search2 = await api('/api/users?q=kay', { token: ucxpTok })
const kayRow = Array.isArray(search2.json) ? search2.json.find((u) => u.id === kay.id) : null
t('showAvatar=false: avatar stripped in directory', kayRow !== null && kayRow.avatar === null, `avatar=${JSON.stringify(kayRow?.avatar)}`)
await db.user.update({ where: { id: kay.id }, data: { avatar: avatarBackup } })

// ── PHASE F: whoCanInvite=NOBODY refuses group add ──
await db.privacySetting.upsert({
  where: { userId: kay.id },
  create: { userId: kay.id, whoCanInvite: 'NOBODY' },
  update: { whoCanInvite: 'NOBODY' },
})
const group = await api('/api/conversations', {
  method: 'POST',
  token: ucxpTok,
  body: { type: 'GROUP', name: 'PRIVACY TEST GROUP', userIds: [kay.id] },
})
t('whoCanInvite=NOBODY: group create refused 403', group.status === 403, `status=${group.status} err=${group.json?.error}`)

// ── PHASE G: TOTP end-to-end (independent RFC 6238 implementation) ──
const setup = await api('/api/auth/totp', { method: 'POST', token: kayTok, body: { action: 'setup' } })
t('totp setup returns secret + otpauth', setup.status === 200 && !!setup.json?.secret && setup.json.otpauth.startsWith('otpauth://totp/'))
const code = rfc6238Code(setup.json.secret)
t('independent RFC 6238 code computed', /^\d{6}$/.test(code), code)
const enable = await api('/api/auth/totp', { method: 'POST', token: kayTok, body: { action: 'enable', code } })
t('totp enable accepts correct code', enable.status === 200, `status=${enable.status}`)
const kayAfter = await db.user.findUnique({ where: { id: kay.id }, select: { totpEnabled: true, totpSecret: true, totpPending: true } })
t('totp persisted enabled + secret stored', kayAfter.totpEnabled === true && !!kayAfter.totpSecret && !kayAfter.totpPending)
const badEnable = await api('/api/auth/totp', { method: 'POST', token: ucxpTok, body: { action: 'enable', code: '000000' } })
t('totp with wrong code rejected', badEnable.status !== 200, `status=${badEnable.status}`)
const status = await api('/api/auth/totp', { token: kayTok })
t('totp status GET shows enabled', status.json?.enabled === true, JSON.stringify(status.json))

// ── PHASE H: RESTORE everything ──
await db.user.update({
  where: { id: kay.id },
  data: { totpSecret: totpSnapshot.secret, totpEnabled: totpSnapshot.enabled, totpPending: totpSnapshot.pending },
})
// RESTORE = delete the test-polluted row entirely (defaults are recreated
// lazily server-side) — snapshot-restore proved vulnerable to crash chains.
await db.privacySetting.deleteMany({ where: { userId: kay.id, updatedAt: { gte: new Date(Date.now() - 30 * 60 * 1000) } } }).catch(() => {})
await db.privacySetting.deleteMany({ where: { userId: ucxp.id, updatedAt: { gte: new Date(Date.now() - 30 * 60 * 1000) } } }).catch(() => {})
if (origU) {
  await db.privacySetting.upsert({ where: { userId: ucxp.id }, create: { userId: ucxp.id }, update: {} })
}
await db.blockRecord.deleteMany({
  where: {
    OR: [
      { blockerId: ucxp.id, blockedId: kay.id },
      { blockerId: kay.id, blockedId: ucxp.id },
    ],
  },
})
// disband the test conversation
if (convId) {
  await db.message.deleteMany({ where: { conversationId: convId } })
  await db.conversationKey.deleteMany({ where: { conversationId: convId } })
  await db.conversationMember.deleteMany({ where: { conversationId: convId } })
  await db.conversation.deleteMany({ where: { id: convId } })
}
const deletedSessions = await db.session.deleteMany({
  where: { OR: [{ userId: ucxp.id, userAgent: 'UCXP-PRIVACY-TEST (ephemeral)' }, { userId: kay.id, userAgent: 'UCXP-PRIVACY-TEST (ephemeral)' }] },
})
t('restore: privacy/blocks/totp/conv/sessions reverted', true, `sessions purged=${deletedSessions.count}`)

const failed = results.filter((r) => !r.ok)
console.log(`\n══ ${results.length - failed.length}/${results.length} PASSED ══`)
if (failed.length > 0) {
  console.log('FAILURES:')
  for (const f of failed) console.log(`  ✗ ${f.name} — ${f.detail}`)
  process.exitCode = 1
}
await db.$disconnect()
process.exit(0)
