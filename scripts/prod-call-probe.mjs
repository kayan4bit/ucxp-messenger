#!/usr/bin/env node
// One-shot PROD probe: verifies the deployed UCXP site's call signaling
// chain end-to-end at the relay level (register → direct channel →
// invite → ring → join → SDP signal relayed). No WebRTC media (impossible
// headless) — everything the real call screen depends on besides media.
// Usage: node /tmp/prod-call-probe.mjs https://ucxpmessenger-67kj.zai-ai.site
import crypto from 'node:crypto'

const BASE = (process.argv[2] || 'https://ucxpmessenger-67kj.zai-ai.site').replace(/\/$/, '')
const RELAY_URL = BASE + '/?XTransformPort=3005'
const TIMEOUT = 15_000
let pass = 0, fail = 0
const check = (name, ok, detail = '') => {
  if (ok) pass++
  else fail++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
}

const jar = () => ({ cookie: '', token: null })
async function call(j, method, path, body, bearer) {
  const headers = { 'content-type': 'application/json' }
  if (j.cookie) headers.cookie = j.cookie
  if (bearer) headers.authorization = `Bearer ${bearer}`
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' })
  const raw = res.headers.getSetCookie?.() ?? []
  if (raw.length) j.cookie = raw.map((c) => c.split(';')[0]).join('; ')
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* non-json */ }
  return { status: res.status, json }
}
const keypair = () => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' })

async function register(tag) {
  const j = jar()
  const username = `probe${tag}${Math.random().toString(36).slice(2, 8)}`
  const res = await call(j, 'POST', '/api/auth/register', {
    username,
    password: 'ProbePass2026!',
    displayName: 'PROBE — safe to delete',
    deviceToken: `probe-${tag}`,
    publicIdentityKey: keypair(),
    signingPublicKey: keypair(),
    vaultBlob: 'probe-blob',
    vaultSalt: 'probe-salt',
  })
  return { j, res, sessionToken: res.json?.sessionToken ?? null }
}

function waitFor(socket, event, ms = TIMEOUT) {
  return new Promise((resolve) => {
    const t = setTimeout(() => { socket.off(event); resolve(null) }, ms)
    socket.once(event, (p) => { clearTimeout(t); resolve(p ?? true) })
  })
}
async function authSocket(token, label) {
  const { io } = await import('socket.io-client')
  const socket = io(RELAY_URL, { transports: ['websocket', 'polling'], forceNew: true, reconnection: false, timeout: TIMEOUT })
  const connected = await waitFor(socket, 'connect')
  if (!connected) { socket.close(); throw new Error(`${label}: relay unreachable`) }
  socket.emit('erk:auth', { token })
  const ok = await Promise.race([waitFor(socket, 'erk:auth:ok'), waitFor(socket, 'erk:auth:error').then(() => null)])
  if (!ok) { socket.close(); throw new Error(`${label}: auth rejected`) }
  return socket
}

const RUN = Math.random().toString(36).slice(2, 8)
const A = await register('a' + RUN)
const B = await register('b' + RUN)
check('register A', A.res.status === 200 || A.res.status === 201, `status ${A.res.status}`)
check('register B', B.res.status === 200 || B.res.status === 201, `status ${B.res.status}`)

const bId = (await call(B.j, 'GET', '/api/auth/me')).json?.user?.id
const conv = await call(A.j, 'POST', '/api/conversations', { type: 'DIRECT', userIds: [bId] })
const convId = conv.json?.conversation?.id
check('direct channel', conv.status === 200 && !!convId, `status ${conv.status}`)

let sockA, sockB
try {
  sockA = await authSocket(A.sessionToken, 'caller')
  sockB = await authSocket(B.sessionToken, 'callee')
  check('relay auth both', true)

  const callId = crypto.randomUUID()
  const ringP = waitFor(sockB, 'erk:call:ring', 8000)
  sockA.emit('erk:call:invite', { conversationId: convId, callId, kind: 'video', quality: '1080p' })
  const ring = await ringP
  check('ring delivered', !!ring && (ring.callId ?? ring === true) === callId, ring ? `callId=${ring.callId}` : 'no ring in 8s')

  const joinedP = waitFor(sockA, 'erk:call:joined', 8000)
  sockB.emit('erk:call:join', { callId })
  const joined = await joinedP
  check('join fanned out to caller', !!joined && (joined.userId ?? joined === true) === bId, joined ? `userId=${joined.userId}` : 'no join in 8s')

  // SDP offer A→B and B's answer back (the relay must route both ways).
  const offerP = waitFor(sockB, 'erk:call:signal', 8000)
  sockA.emit('erk:call:signal', { callId, toUserId: bId, data: { description: { type: 'offer', sdp: 'v=0-probe-offer' } } })
  const offer = await offerP
  check('offer relayed A→B', !!offer && offer.data?.description?.sdp === 'v=0-probe-offer', offer ? 'got description' : 'no signal in 8s')

  const answerP = waitFor(sockA, 'erk:call:signal', 8000)
  sockB.emit('erk:call:signal', { callId, toUserId: (await call(A.j, 'GET', '/api/auth/me')).json?.user?.id, data: { description: { type: 'answer', sdp: 'v=0-probe-answer' } } })
  const answer = await answerP
  check('answer relayed B→A', !!answer && answer.data?.description?.sdp === 'v=0-probe-answer', answer ? 'got description' : 'no signal in 8s')

  sockA.emit('erk:call:hangup', { callId, reason: 'PROBE END' })
  const hangP = waitFor(sockB, 'erk:call:hangup', 8000)
  const hang = await hangP
  check('hangup delivered', !!hang && (hang.reason ?? '') === 'PROBE END', hang ? `reason=${hang.reason}` : 'none')
} catch (err) {
  fail++
  console.log(`  FAIL harness — ${err.message}`)
} finally {
  try { sockA?.close() } catch {}
  try { sockB?.close() } catch {}
}
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
