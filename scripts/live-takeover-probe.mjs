// LIVE incoming-call takeover test through the DEPLOYED site.
// Logs in as Bob via the real API, socket-connects through the domain
// gateway (same URL the browser uses), and emits a call invite into the
// Alice<->Bob DIRECT conversation. Alice's LIVE browser must show the
// fullscreen incoming-call takeover; clicking DECLINE must emit
// erk:call:hangup(DECLINED) back to this probe.
import { io } from 'socket.io-client'

const SITE = 'https://ucxpmessenger-67kj.zai-ai.site'
const BOB_USER = process.argv[2] || 'bobwave1168'
const ALICE_USER = process.argv[3] || 'alicewave1137'
const PASSWORD = process.argv[4] || 'Passw0rd!Long1'

async function login(username) {
  const res = await fetch(`${SITE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD, remember: false }),
  })
  if (!res.ok) throw new Error(`login ${username} -> ${res.status}`)
  return (await res.json())
}

const bobAuth = await login(BOB_USER)
const aliceAuth = await login(ALICE_USER)
console.log('logins OK')

// Find the DIRECT conversation (Alice's token).
const convRes = await fetch(`${SITE}/api/conversations`, {
  headers: { Authorization: `Bearer ${aliceAuth.sessionToken ?? aliceAuth.token}` },
})
const convs = await convRes.json()
const direct = convs.find((c) => c.type === 'DIRECT' && (c.members ?? []).some((m) => m.username === BOB_USER || m.displayName === 'Bob E2E'))
if (!direct) {
  console.log('DIRECT CONV NOT FOUND. convs:', convs.map((c) => c.type + ':' + c.id).join(' '))
  process.exit(1)
}
console.log('direct conv', direct.id)

// Socket through the domain gateway — exactly like the browser client.
const s = io(`${SITE}/?XTransformPort=3005`, {
  transports: ['websocket', 'polling'],
  reconnection: false,
  timeout: 15000,
})
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('socket connect timeout')), 15000)
  s.on('connect', () => { clearTimeout(t); resolve() })
  s.on('connect_error', (e) => { clearTimeout(t); reject(e) })
})
console.log('socket connected to deployed relay')
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('auth timeout')), 15000)
  s.on('erk:auth:ok', () => { clearTimeout(t); resolve() })
  s.on('erk:auth:error', (e) => { clearTimeout(t); reject(new Error('auth error ' + JSON.stringify(e))) })
  s.emit('erk:auth', { token: bobAuth.sessionToken ?? bobAuth.token })
})
console.log('socket AUTHENTICATED as Bob')

const callId = crypto.randomUUID()
const hangupPromise = new Promise((resolve) => {
  s.on('erk:call:hangup', (p) => resolve(p && p.reason))
})
s.emit('erk:call:invite', { conversationId: direct.id, callId, kind: 'audio', quality: '1080p' })
console.log('INVITE EMITTED callId=' + callId)
const reason = await Promise.race([hangupPromise, new Promise((r) => setTimeout(() => r('NO-HANGUP-IN-40S'), 40000))])
console.log('HANGUP RECEIVED reason=' + reason)
s.disconnect()
process.exit(0)
