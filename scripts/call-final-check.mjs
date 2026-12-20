// Final call-signaling verification (post-legal + post-durability changes):
// temp test account ↔ ghost, full state machine, then the artifact is
// deleted (isTest + tombstone — never ships to a deploy).
import { io } from 'socket.io-client'

const BASE = 'http://127.0.0.1:3000'
const RELAY = 'http://127.0.0.1:3005'
const JWK = { kty: 'EC', crv: 'P-256', x: 'AA', y: 'BB' }
const SJWK = { kty: 'EC', crv: 'P-256', x: 'CC', y: 'DD' }
const PASSWORD = 'CallProbe-2026!'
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
  try { json = await res.json() } catch { /* */ }
  return { status: res.status, json }
}

const ghost = await api('/api/auth/login', { method: 'POST', body: { email: 'ucxp', password: 'GHOST-UCXP-2026!' } })
t('ghost login', ghost.status === 200)
const ghostTok = ghost.json.sessionToken
const ghostId = ghost.json.user.id

const reg = await api('/api/auth/register', {
  method: 'POST',
  body: {
    displayName: 'Call Probe', username: 'callprobe',
    password: PASSWORD, publicIdentityKey: JWK, signingPublicKey: SJWK,
    vaultBlob: 'vb', vaultSalt: 'vs',
  },
})
t('probe registered', reg.status === 200)
const probeTok = reg.json.sessionToken
const probeId = reg.json.user.id

const dm = await api('/api/conversations', { method: 'POST', token: probeTok, body: { type: 'DIRECT', userIds: [ghostId] } })
t('DM created', dm.status === 200 || dm.status === 201)
const convId = dm.json?.id ?? dm.json?.conversation?.id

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

const ps = await connect(probeTok)
const gs = await connect(ghostTok)
t('both sockets authenticated on relay', true)
ps.emit('erk:join', { conversationId: convId })
gs.emit('erk:join', { conversationId: convId })
await new Promise((r) => setTimeout(r, 300))

const callId = 'final-' + Date.now()
const ringP = waitFor(gs, 'erk:call:ring', (p) => p.callId === callId)
ps.emit('erk:call:invite', { conversationId: convId, callId, kind: 'video', quality: '2160p' })
const ring = await ringP
t('invite → ring (video 2160p)', ring.kind === 'video' && ring.quality === '2160p')

const joinedP = waitFor(ps, 'erk:call:joined', (p) => p.callId === callId && p.userId === ghostId)
gs.emit('erk:call:join', { callId })
t('join → joined', !!(await joinedP))

const offP = waitFor(gs, 'erk:call:signal', (p) => p.callId === callId && p.fromUserId === probeId && p.data?.description?.type === 'offer')
ps.emit('erk:call:signal', { callId, toUserId: ghostId, data: { description: { type: 'offer', sdp: 'v=0 opaque' } } })
t('SDP offer relay', !!(await offP))

const candP = waitFor(ps, 'erk:call:signal', (p) => p.callId === callId && p.fromUserId === ghostId && p.data?.candidate)
gs.emit('erk:call:signal', { callId, toUserId: probeId, data: { candidate: { candidate: 'candidate:1 udp typ host' } } })
t('ICE candidate relay', !!(await candP))

const hangP = waitFor(gs, 'erk:call:hangup', (p) => p.callId === callId)
ps.emit('erk:call:hangup', { callId, reason: 'HANGUP' })
t('hangup relay', !!(await hangP))

ps.disconnect()
gs.disconnect()

// typing + presence sanity
const ps2 = await connect(probeTok)
const gs2 = await connect(ghostTok)
const typP = waitFor(gs2, 'erk:typing', (p) => p.userId === probeId && p.isTyping === true)
ps2.emit('erk:typing', { conversationId: convId, isTyping: true })
t('typing relay', !!(await typP))
ps2.disconnect()
gs2.disconnect()

// cleanup: probe account deleted (test artifact, tombstoned)
const del = await api('/api/account', { method: 'DELETE', token: probeTok, body: { password: PASSWORD } })
t('probe deleted (cleanup)', del.status === 200)

const failed = results.filter((r) => !r.ok)
console.log(`\nVERDICT: ${results.length - failed.length}/${results.length} PASS${failed.length ? ' — ' + failed.map((f) => f.name).join('; ') : ' — ALL GREEN'}`)
process.exit(failed.length ? 1 : 0)
