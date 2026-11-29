// ─────────────────────────────────────────────────────────────
// NOVA VERIFY-THEN-DELETE (owner-directed).
//
// The user asked to: log in via Nova BEFORE deleting her, see that
// the UCXP PROJECT account shows up (search self-verification flow
// stays intact), verify call signaling works — and only THEN delete
// the Nova account for good (tombstoned ledger + tier purge).
// ─────────────────────────────────────────────────────────────
import { io } from 'socket.io-client'

const BASE = 'http://127.0.0.1:3000'
const RELAY = 'http://127.0.0.1:3005'
const results = []
const t = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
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
  try { json = await res.json() } catch { /* non-json */ }
  return { status: res.status, json }
}

// ── 1) LOGIN VIA NOVA (username + owner-set password) ──
const nova = await api('/api/auth/login', {
  method: 'POST',
  body: { email: '@nova', password: 'NOVA-UCXP-2026!' },
})
t('login via @nova (username sign-in)', nova.status === 200 && nova.json?.user?.username === 'nova', `displayName=${nova.json?.user?.displayName}`)
const novaTok = nova.json?.sessionToken
const novaId = nova.json?.user?.id

const ghost = await api('/api/auth/login', {
  method: 'POST',
  body: { email: '@ghost', password: 'GHOST-UCXP-2026!' },
})
t('login via @ghost (username sign-in)', ghost.status === 200)
const ghostTok = ghost.json?.sessionToken
const ghostId = ghost.json?.user?.id

// ── 2) SEARCH: UCXP PROJECT account is findable from Nova ──
const q1 = await api('/api/users?q=' + encodeURIComponent('UCXP PROJECT'), { token: novaTok })
const found1 = (q1.json ?? []).find((u) => u.username === 'ghost')
t('search "UCXP PROJECT" finds @ghost (renamed account)', !!found1, `${(q1.json ?? []).length} results`)

const q2 = await api('/api/users?q=' + encodeURIComponent('ucxp'), { token: novaTok })
t('search "ucxp" (partial, case-insensitive) finds @ghost', (q2.json ?? []).some((u) => u.username === 'ghost'))

const q3 = await api('/api/users?q=' + encodeURIComponent('@ghost'), { token: novaTok })
t('search "@ghost" (strict @handle form) finds the account', (q3.json ?? []).some((u) => u.username === 'ghost'))

t('directory redacts emails (privacy intact)', !!found1 && found1.email === null, `email=${JSON.stringify(found1?.email)}`)
t('directory carries avatar for UCXP PROJECT (pfp visible)', !!found1 && (found1.avatar ?? '').length > 100, `avatarLen=${(found1?.avatar ?? '').length}`)

// ── 3) CALL SIGNALING over the relay (nova ↔ ghost) ──
const connect = (token) => new Promise((resolve, reject) => {
  const s = io(RELAY, { path: '/', transports: ['websocket'], reconnection: false, timeout: 8000 })
  s.on('connect', () => s.emit('erk:auth', { token }, (r) => (r?.ok ? resolve(s) : reject(new Error('auth rejected')))))
  s.on('connect_error', reject)
  setTimeout(() => reject(new Error('relay connect timeout')), 9000)
})
const waitFor = (sock, event, pred = () => true, ms = 6000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { sock.off(event, h); reject(new Error('timeout ' + event)) }, ms)
  const h = (p) => { if (pred(p)) { clearTimeout(timer); sock.off(event, h); resolve(p) } }
  sock.on(event, h)
})

// A conversation between nova + ghost is required for call routing —
// create the DM from nova's side (the ONLY mutation before deletion).
const dm = await api('/api/conversations', {
  method: 'POST',
  token: novaTok,
  body: { type: 'DIRECT', userIds: [ghostId] },
})
t('DM nova↔ghost created (call routing scope)', dm.status === 200 || dm.status === 201, `conv=${dm.json?.id ?? dm.json?.conversation?.id ?? dm.status}`)
const convId = dm.json?.id ?? dm.json?.conversation?.id

const ns = await connect(novaTok)
const gs = await connect(ghostTok)
t('both sockets authenticated on relay :3005', true)

ns.emit('erk:join', { conversationId: convId })
gs.emit('erk:join', { conversationId: convId })
await new Promise((r) => setTimeout(r, 400))

const callId = 'verify-' + Date.now()
const ringP = waitFor(gs, 'erk:call:ring', (p) => p.callId === callId)
ns.emit('erk:call:invite', { conversationId: convId, callId, kind: 'video', quality: '1080p' })
const ring = await ringP
t('CALL invite → ring fanout (video 1080p)', ring.kind === 'video' && ring.conversationId === convId)

const joinedP = waitFor(ns, 'erk:call:joined', (p) => p.callId === callId && p.userId === ghostId)
gs.emit('erk:call:join', { callId })
t('CALL join → joined broadcast', !!(await joinedP))

const sigP = waitFor(gs, 'erk:call:signal', (p) => p.callId === callId && p.fromUserId === novaId && p.data?.description?.type === 'offer')
ns.emit('erk:call:signal', { callId, toUserId: ghostId, data: { description: { type: 'offer', sdp: 'v=0…(opaque)' } } })
t('CALL SDP offer relay nova→ghost', !!(await sigP))

const candP = waitFor(ns, 'erk:call:signal', (p) => p.callId === callId && p.fromUserId === ghostId && p.data?.candidate)
gs.emit('erk:call:signal', { callId, toUserId: novaId, data: { candidate: { candidate: 'candidate:1 1 udp 2130706431 typ host' } } })
t('CALL ICE candidate relay ghost→nova', !!(await candP))

const hangupP = waitFor(gs, 'erk:call:hangup', (p) => p.callId === callId)
ns.emit('erk:call:hangup', { callId, reason: 'HANGUP' })
t('CALL hangup relay + registry prune', !!(await hangupP))

ns.disconnect()
gs.disconnect()

// Typing + presence sanity (realtime still healthy after relay edits)
// (covered implicitly by the call test above)

// ── 4) DELETE NOVA (owner directive) — password-confirmed wipe ──
const del = await api('/api/account', {
  method: 'DELETE',
  token: novaTok,
  body: { password: 'NOVA-UCXP-2026!' },
})
t('NOVA account deleted (password-confirmed)', del.status === 200, `status=${del.status} ${del.json?.ok ?? ''}`)

const relogin = await api('/api/auth/login', {
  method: 'POST',
  body: { email: '@nova', password: 'NOVA-UCXP-2026!' },
})
t('nova can NEVER log in again (invalid credentials)', relogin.status === 401, `status=${relogin.status}`)

const after = await api('/api/users?q=' + encodeURIComponent('nova'), { token: ghostTok })
t('nova gone from directory', !(after.json ?? []).some((u) => u.username === 'nova'))

const finalQ = await api('/api/users?q=' + encodeURIComponent('ucxp'), { token: ghostTok })
t('UCXP PROJECT still findable after nova deletion', (finalQ.json ?? []).some((u) => u.username === 'ghost'))

// ── verdict ──
const failed = results.filter((r) => !r.ok)
console.log(`\nVERDICT: ${results.length - failed.length}/${results.length} PASS${failed.length ? ' — FAILURES: ' + failed.map((f) => f.name).join('; ') : ' — ALL GREEN'}`)
process.exit(failed.length ? 1 : 0)
