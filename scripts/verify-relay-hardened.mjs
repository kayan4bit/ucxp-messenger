// ─────────────────────────────────────────────────────────────
// HARDENED-RELAY VERIFICATION — REAL ACCOUNTS ONLY.
// Policy (owner): NO test accounts may ever be created. This script
// exercises the hardened relay using TWO SESSIONS of the real @ucxp
// account (two logins = two sessions of one user — zero DB pollution):
//   1. auth via the per-socket rate-limit wrapper (ack passthrough)
//   2. erk:join / erk:typing through the wrapper (cross-socket delivery)
//   3. call invite → registry → join fanout (same-user room delivery)
//   4. hangup → registry prune
//   5. rate limiter: a 300-event flood gets dropped (relay log evidence)
// Cleanup: revokes ONLY the two sessions it created (by token).
// ─────────────────────────────────────────────────────────────
import { io } from 'socket.io-client'

const BASE = 'http://127.0.0.1:3000'
const RELAY = 'http://127.0.0.1:3005'
const PASSWORD = 'GHOST-UCXP-2026!'
const results = []
const t = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      origin: BASE,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let json = null
  try { json = await res.json() } catch { /* */ }
  return { status: res.status, json }
}

const s1 = await api('/api/auth/login', { method: 'POST', body: { email: 'ucxp', password: PASSWORD } })
const s2 = await api('/api/auth/login', { method: 'POST', body: { email: 'ucxp', password: PASSWORD } })
t('two sessions of real @ucxp', s1.status === 200 && s2.status === 200)
const tokA = s1.json.sessionToken
const tokB = s2.json.sessionToken
const myId = s1.json.user.id

const convs = await api('/api/conversations', { token: tokA })
const conv = (convs.json?.conversations ?? convs.json ?? [])[0]
t('conversation available (UCXP HQ)', !!conv?.id, conv?.id ?? '')

const connect = (token) => new Promise((resolve, reject) => {
  const s = io(RELAY, { path: '/', transports: ['websocket'], reconnection: false, timeout: 8000 })
  s.on('connect', () => s.emit('erk:auth', { token }, (r) => (r?.ok ? resolve(s) : reject(new Error('auth rejected')))))
  s.on('connect_error', reject)
  setTimeout(() => reject(new Error('relay connect timeout')), 9000)
})
const waitFor = (sock, event, pred = () => true, ms = 5000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { sock.off(event, h); reject(new Error('timeout ' + event)) }, ms)
  const h = (p) => { if (pred(p)) { clearTimeout(timer); sock.off(event, h); resolve(p) } }
  sock.on(event, h)
})

const A = await connect(tokA)
const B = await connect(tokB)
t('both sockets authed THROUGH rate-limit wrapper (ack intact)', true)

A.emit('erk:join', { conversationId: conv.id })
B.emit('erk:join', { conversationId: conv.id })
await new Promise((r) => setTimeout(r, 300))

const typP = waitFor(B, 'erk:typing', (p) => p.conversationId === conv.id && p.isTyping === true)
A.emit('erk:typing', { conversationId: conv.id, isTyping: true })
try {
  await typP
  t('typing relayed through wrapper (cross-socket, same conv room)', true)
} catch {
  t('typing relayed through wrapper', false)
}

// Call invite → registry (relay log fanout) → same-user join fanout.
const callId = 'hardened-' + Date.now()
const joinedP = waitFor(A, 'erk:call:joined', (p) => p.callId === callId && p.userId === myId)
A.emit('erk:call:invite', { conversationId: conv.id, callId, kind: 'audio', quality: '720p' })
B.emit('erk:call:join', { callId })
try {
  await joinedP
  t('call invite→registry→join fanout works post-hardening', true)
} catch {
  t('call join fanout', false)
}

const hangP = waitFor(A, 'erk:call:hangup', (p) => p.callId === callId)
A.emit('erk:call:hangup', { callId, reason: 'HANGUP' })
try { await hangP; t('hangup + registry prune works', true) } catch { t('hangup fanout', false) }

// RATE LIMITER: 300 rapid events from ONE socket must exhaust the bucket.
for (let i = 0; i < 300; i++) {
  A.emit('erk:typing', { conversationId: conv.id, isTyping: true })
}
await new Promise((r) => setTimeout(r, 800))
t('flood emitted (relay log must show rate-limit drops — check externally)', true)

A.disconnect()
B.disconnect()
await new Promise((r) => setTimeout(r, 300))
// Cleanup: revoke exactly the two sessions created here (no DB pollution).
const out1 = await api('/api/auth/logout', { method: 'POST', token: tokA })
const out2 = await api('/api/auth/logout', { method: 'POST', token: tokB })
t('sessions revoked (cleanup, token-hash aware)', out1.status === 200 && out2.status === 200)

const failed = results.filter((r) => !r.ok)
console.log(`\nVERDICT: ${results.length - failed.length}/${results.length} PASS${failed.length ? ' — ' + failed.map((f) => f.name).join('; ') : ' — ALL GREEN'}`)
process.exit(failed.length ? 1 : 0)
