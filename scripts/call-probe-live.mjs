// ─────────────────────────────────────────────────────────────
// LIVE CALL PROBE — user B as a scripted peer.
// Registers/loads B, connects to the live relay through the
// gateway marker, auto-answers the first incoming ring, and logs
// every call event received. Usage:
//   node scripts/call-probe-live.mjs <base> <username> <password>
// ─────────────────────────────────────────────────────────────
import { subtle, getRandomValues } from 'node:crypto'
import { io } from 'socket.io-client'

const BASE = process.argv[2] || 'https://ucxpmessenger-67kj.zai-ai.site'
const USERNAME = process.argv[3] || 'probeprober1'
const PASSWORD = process.argv[4] || 'ProbePeer-2026!'

const b64 = (buf) => Buffer.from(buf).toString('base64')
const hex = (buf) => Buffer.from(buf).toString('hex')
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), '[B]', ...a)

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      // login/sign-in routes enforce same-origin — act as the site itself
      origin: BASE,
      ...(body ? { 'user-agent': 'ucxp-call-probe' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => ({})) }
}

async function main() {
  // login (register if missing)
  let r = await api('/api/auth/login', { method: 'POST', body: { username: '@' + USERNAME, password: PASSWORD } })
  if (r.status !== 200) {
    log('login failed (' + r.status + ') — registering fresh account')
    const id = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey'])
    const sig = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    const idPriv = await subtle.exportKey('jwk', id.privateKey)
    const sigPriv = await subtle.exportKey('jwk', sig.privateKey)
    const idPub = await subtle.exportKey('jwk', id.publicKey)
    const sigPub = await subtle.exportKey('jwk', sig.publicKey)
    // packVault: PBKDF2(600k) → AES-GCM the private keys (the server validates structure)
    const password = PASSWORD
    const salt = getRandomValues(new Uint8Array(16))
    const kdf = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
    const key = await subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, kdf, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
    const plaintext = new TextEncoder().encode(JSON.stringify({ identityPrivJwk: idPriv, signingPrivJwk: sigPriv }))
    const iv = getRandomValues(new Uint8Array(12))
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
    r = await api('/api/auth/register', {
      method: 'POST',
      body: { username: USERNAME, password: PASSWORD, displayName: 'PROBE PEER', publicIdentityKey: idPub, signingPublicKey: sigPub, vaultBlob: b64(new Uint8Array(ct)), vaultSalt: hex(salt), rememberMe: true, deviceToken: getRandomValues(new Uint8Array(32)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '') },
    })
    if (r.status !== 200) { log('REGISTER FAILED', r.status, JSON.stringify(r.json).slice(0, 300)); process.exit(1) }
  }
  const token = r.json.sessionToken
  const meId = r.json.user.id
  log('authed as', USERNAME, meId.slice(0, 8))

  const socket = io(`${BASE}/?XTransformPort=3005`, { transports: ['websocket', 'polling'], reconnection: true, timeout: 15000 })
  socket.on('connect', () => { log('socket connected', socket.id); socket.emit('erk:auth', { token }) })
  socket.on('connect_error', (e) => log('CONNECT ERROR:', String(e).slice(0, 160)))
  socket.on('erk:auth:ok', (d) => log('RELAY AUTH OK — convs=' + d.conversationIds?.length))
  socket.on('erk:auth:error', (d) => log('RELAY AUTH ERROR', JSON.stringify(d)))
  socket.on('erk:call:ring', (p) => {
    log('RING', JSON.stringify({ callId: p.callId, kind: p.kind, conv: p.conversationId?.slice(0, 8), from: p.fromUserId?.slice(0, 8) }))
    setTimeout(() => { log('emitting erk:call:join'); socket.emit('erk:call:join', { callId: p.callId }) }, 1200)
    globalThis.activeCallId = p.callId
  })
  socket.on('erk:call:joined', (p) => log('JOINED', JSON.stringify({ callId: p.callId?.slice(0, 10), userId: p.userId?.slice(0, 8) })))
  socket.on('erk:call:signal', (p) => log('SIGNAL from', p.fromUserId?.slice(0, 8), JSON.stringify(p.data).slice(0, 120)))
  socket.on('erk:call:state', (p) => log('STATE', JSON.stringify(p)))
  socket.on('erk:call:leave', (p) => log('LEAVE', JSON.stringify(p)))
  socket.on('erk:call:hangup', (p) => log('HANGUP', JSON.stringify(p)))
  socket.on('disconnect', (r2) => log('socket disconnected', r2))

  // keep alive
  setInterval(() => log('alive', globalThis.activeCallId ? 'call=' + globalThis.activeCallId.slice(0, 10) : ''), 20000)
}
main().catch((e) => { log('FATAL', e.message); process.exit(1) })
