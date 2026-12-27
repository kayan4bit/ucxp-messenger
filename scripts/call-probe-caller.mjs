// Probe CALLER — logs in via API, connects to the live relay, invites.
import { io } from 'socket.io-client'
const BASE = process.argv[2] || 'https://ucxpmessenger-67kj.zai-ai.site'
const USERNAME = process.argv[3] || 'probecaller1'
const PASSWORD = process.argv[4] || 'ProbeCaller-2026!'
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), '[A]', ...a)

const res = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ username: '@' + USERNAME, password: PASSWORD }),
})
const r = await res.json().catch(() => ({}))
if (!r.sessionToken) { log('LOGIN FAILED', res.status, JSON.stringify(r).slice(0, 200)); process.exit(1) }
log('authed as', USERNAME, 'userId=' + (r.user?.id ?? '').slice(0, 10))

const socket = io(`${BASE}/?XTransformPort=3005`, { transports: ['websocket', 'polling'], timeout: 15000 })
socket.on('connect', () => { log('socket connected'); socket.emit('erk:auth', { token: r.sessionToken }) })
socket.on('connect_error', (e) => log('CONNECT ERROR:', String(e).slice(0, 160)))
socket.on('erk:auth:ok', (d) => {
  log('RELAY AUTH OK — convs=' + d.conversationIds?.length, 'conv0=' + (d.conversationIds?.[0] ?? ''))
  // find the DIRECT conversation with the peer from the members map
  const convId = d.conversationIds?.[0]
  if (!convId) { log('NO CONVERSATIONS — cannot invite'); process.exit(1) }
  const callId = 'probe-' + Math.random().toString(36).slice(2, 10)
  log('INVITING conv=' + convId + ' call=' + callId)
  socket.emit('erk:call:invite', { conversationId: convId, callId, kind: 'audio', quality: '1080p' })
  setTimeout(() => { log('no-answer window done'); process.exit(0) }, 12000)
})
socket.on('erk:call:joined', (p) => log('PEER JOINED', JSON.stringify({ userId: p.userId?.slice(0, 10) })))
socket.on('erk:call:signal', (p) => log('SIGNAL from', p.fromUserId?.slice(0, 10), JSON.stringify(p.data).slice(0, 100)))
socket.on('erk:call:hangup', (p) => log('HANGUP', JSON.stringify(p)))
socket.on('erk:message:new', (p) => log('MESSAGE relayed conv=' + (p.conversationId ?? '').slice(0, 8)))
setInterval(() => {}, 1000)
