// Team probe — signs in as a team member via cookie session, mints the
// HMAC relay token, connects to the live relay, logs all call events.
import { io } from 'socket.io-client'
const BASE = process.argv[2] || 'https://ucxpmessenger-67kj.zai-ai.site'
const HANDLE = process.argv[3] || 'alice@probeteam77'
const PASSWORD = process.argv[4] || 'AliceTeam-2026!'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), '[T]', ...a)

const signin = await fetch(`${BASE}/api/team/auth/signin`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ handle: HANDLE, password: PASSWORD }),
})
const body = await signin.json().catch(() => ({}))
// The signin response may carry multiple Set-Cookie headers — pick the
// team session cookie specifically (ucxp_team_session).
const rawCookies =
  typeof signin.headers.getSetCookie === 'function'
    ? signin.headers.getSetCookie()
    : [signin.headers.get('set-cookie') ?? '']
const teamCookie = rawCookies.find((c) => c.startsWith('ucxp_team_session='))
if (!teamCookie) log('WARN no ucxp_team_session in set-cookie:', JSON.stringify(rawCookies).slice(0, 200))
const cookie = teamCookie ? teamCookie.split(';')[0] : ''
if (!signin.ok || !cookie) { log('SIGNIN FAILED', signin.status, JSON.stringify(body).slice(0, 160), 'cookie?', !!cookie); process.exit(1) }
log('signed in as', HANDLE)

const rt = await fetch(`${BASE}/api/team/relay-token`, { headers: { cookie }, origin: BASE })
const rtBody = await rt.json().catch(() => ({}))
if (!rtBody.token) { log('RELAY TOKEN FAILED', rt.status, JSON.stringify(rtBody).slice(0, 160)); process.exit(1) }
log('relay token minted, len=' + rtBody.token.length)

const socket = io(`${BASE}/?XTransformPort=3005`, { transports: ['websocket', 'polling'], timeout: 15000 })
socket.on('connect', () => { log('socket connected'); socket.emit('erk:auth', { token: rtBody.token }) })
socket.on('connect_error', (e) => log('CONNECT ERROR:', String(e).slice(0, 160)))
socket.on('erk:auth:ok', (d) => log('RELAY AUTH OK (team) — convs=' + d.conversationIds?.length))
socket.on('erk:auth:error', (d) => log('RELAY AUTH ERROR', JSON.stringify(d)))
socket.on('erk:auth:revoked', (d) => log('REVOKED', JSON.stringify(d)))
socket.on('erk:call:ring', (p) => {
  log('RING', JSON.stringify({ callId: p.callId?.slice(0, 12), kind: p.kind, conv: p.conversationId?.slice(0, 8), from: p.fromUserId?.slice(0, 8) }))
  setTimeout(() => { log('emitting erk:call:join'); socket.emit('erk:call:join', { callId: p.callId }) }, 1000)
})
socket.on('erk:call:joined', (p) => log('JOINED', JSON.stringify({ userId: p.userId?.slice(0, 8) })))
socket.on('erk:call:signal', (p) => log('SIGNAL from', p.fromUserId?.slice(0, 8), JSON.stringify(p.data).slice(0, 90)))
socket.on('erk:call:state', (p) => log('STATE', JSON.stringify(p).slice(0, 120)))
socket.on('erk:call:leave', (p) => log('LEAVE', JSON.stringify(p).slice(0, 120)))
socket.on('erk:call:hangup', (p) => log('HANGUP', JSON.stringify(p)))
socket.on('disconnect', (r2) => log('socket disconnected', r2))
setInterval(() => {}, 1000)
