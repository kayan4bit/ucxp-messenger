#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// Call-ring delivery test (relay level).
//
// A browser-to-browser WebRTC media test is not possible here, but the
// chain the "real call screen" depends on IS testable end-to-end:
//
//   1. LIVE RING      caller emits erk:call:invite → the callee's
//                     authenticated socket receives erk:call:ring with the
//                     same callId (room routing through the relay).
//   2. CLOSED-TAB RING  callee has NO socket when the invite fires → the
//                     relay holds a pending ring → the moment the callee's
//                     NEXT socket authenticates, the ring is replayed.
//   3. BUSY           a second invite while the callee is already in a
//                     call is rejected by the client, not the relay — out
//                     of scope here.
//
//   BASE_URL=http://127.0.0.1:3000 node tests/call-ring-relay.mjs
//
// Spawns its own relay (UCXP_REALTIME_PORT=3107) pointed at BASE_URL for
// socket auth, so it works against `next dev` (which runs no relay).
// Creates throwaway accounts tagged with a run id; safe to re-run.
// ─────────────────────────────────────────────────────────────
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import crypto from 'node:crypto'
import { io } from 'socket.io-client'
import { assertTestDatabase } from './_guard.mjs'

assertTestDatabase('call-ring-relay.mjs')

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const RELAY_PORT = Number(process.env.TEST_RELAY_PORT || 3107)
const RELAY_URL = process.env.RELAY_URL ?? `http://127.0.0.1:${RELAY_PORT}`
const TIMEOUT = 12_000

let pass = 0
let fail = 0
function check(name, ok, detail = '') {
  if (ok) {
    pass++
    console.log(`  ok   ${name}`)
  } else {
    fail++
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function jar() {
  return { cookie: '' }
}

async function call(j, method, path, body) {
  const headers = { 'content-type': 'application/json' }
  if (j.cookie) headers.cookie = j.cookie
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  })
  const raw = res.headers.getSetCookie?.() ?? []
  if (raw.length) j.cookie = raw.map((c) => c.split(';')[0]).join('; ')
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}

function keypair() {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return publicKey.export({ format: 'jwk' })
}

async function register(tag) {
  const j = jar()
  const username = `ring${tag}${Math.random().toString(36).slice(2, 8)}`
  const res = await call(j, 'POST', '/api/auth/register', {
    username,
    password: 'RingPass2026!',
    displayName: `Ring ${tag}`,
    deviceToken: `ring-${tag}`,
    publicIdentityKey: keypair(),
    signingPublicKey: keypair(),
    vaultBlob: 'vault-blob',
    vaultSalt: 'vault-salt',
  })
  return { j, username, res, sessionToken: res.json?.sessionToken ?? null }
}

function waitFor(socket, event, ms = TIMEOUT) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.off(event)
      resolve(null)
    }, ms)
    socket.once(event, (payload) => {
      clearTimeout(timer)
      resolve(payload ?? true)
    })
  })
}

async function authSocket(token, label, registerBeforeAuth) {
  const socket = io(RELAY_URL, {
    transports: ['websocket', 'polling'],
    forceNew: true,
    reconnection: false,
    timeout: TIMEOUT,
  })
  // The relay delivers HELD pending rings BEFORE 'erk:auth:ok'. Callers that
  // care about those rings must register their listener NOW — registering
  // after auth resolves misses the delivery by one tick (the test previously
  // failed spuriously because of exactly that race).
  if (registerBeforeAuth) registerBeforeAuth(socket)
  const connected = await waitFor(socket, 'connect')
  if (!connected) {
    socket.close()
    throw new Error(`${label}: relay unreachable`)
  }
  socket.emit('erk:auth', { token })
  const ok = await Promise.race([
    waitFor(socket, 'erk:auth:ok'),
    waitFor(socket, 'erk:auth:error').then(() => null),
  ])
  if (!ok) {
    socket.close()
    throw new Error(`${label}: auth rejected`)
  }
  return socket
}

// ── spawn a private relay ─────────────────────────────────────
const tmpDir = '/tmp/ucxp-ring-test-relay'
mkdirSync(tmpDir, { recursive: true })
const relay = spawn(
  'bun',
  ['mini-services/erkama-realtime/index.ts'],
  {
    cwd: join(import.meta.dirname, '..'),
    env: {
      ...process.env,
      UCXP_REALTIME_PORT: String(RELAY_PORT),
      UCXP_APP_ORIGIN: BASE.replace(/\/$/, ''),
      UCXP_REVOKE_TOKEN: 'ring-test-token',
      HOME: tmpDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
)
let relayLog = ''
relay.stdout.on('data', (d) => (relayLog += d))
relay.stderr.on('data', (d) => (relayLog += d))
const relayUp = await new Promise((resolve) => {
  const t0 = Date.now()
  const tick = setInterval(() => {
    if (relayLog.includes('listening on')) {
      clearInterval(tick)
      resolve(true)
    } else if (Date.now() - t0 > 15_000 || relay.exitCode !== null) {
      clearInterval(tick)
      resolve(false)
    }
  }, 150)
})
if (!relayUp) {
  console.error('relay failed to start:\n' + relayLog.slice(-800))
  process.exit(2)
}

try {
  const RUN = Math.random().toString(36).slice(2, 8)

  const A = await register('a' + RUN)
  const B = await register('b' + RUN)
  check('register caller A', A.res.status === 200 || A.res.status === 201, `status ${A.res.status}`)
  check('register callee B', B.res.status === 200 || B.res.status === 201, `status ${B.res.status}`)
  check('register returns a socket session token', !!A.sessionToken && !!B.sessionToken)

  const bId = (await call(B.j, 'GET', '/api/auth/me')).json?.user?.id
  const conv = await call(A.j, 'POST', '/api/conversations', { type: 'DIRECT', userIds: [bId] })
  const convId = conv.json?.conversation?.id
  check('caller opens a direct channel', conv.status === 200 && !!convId, `status ${conv.status}`)

  // ── 1. live ring ────────────────────────────────────────────
  const sockA = await authSocket(A.sessionToken, 'caller')
  const sockB = await authSocket(B.sessionToken, 'callee')
  const callId1 = crypto.randomUUID()

  const ringP = waitFor(sockB, 'erk:call:ring', 8000)
  sockA.emit('erk:call:invite', { conversationId: convId, callId: callId1, kind: 'audio', quality: '1080p' })
  const ring = await ringP
  check(
    'live ring reaches the callee with the right callId',
    !!ring && (ring.callId ?? ring === true) === callId1,
    ring ? `got callId=${ring.callId}` : 'no ring within 8s',
  )

  // cleanup call 1 so the pending state is fresh
  sockA.emit('erk:call:hangup', { callId: callId1, conversationId: convId, reason: 'HANGUP' })

  // ── 2. closed-tab pending ring replay ───────────────────────
  sockB.disconnect()
  // Wait for the relay to reap the socket: presence cleanup runs in the
  // disconnect handler, which can land a few hundred ms after the client
  // sees the close (websocket close handshake). 1.5s is comfortably above
  // the observed worst case while staying far below the 120s ring TTL.
  await new Promise((r) => setTimeout(r, 1500)) // let the relay reap B

  const callId2 = crypto.randomUUID()
  sockA.emit('erk:call:invite', { conversationId: convId, callId: callId2, kind: 'video', quality: '720p' })
  await new Promise((r) => setTimeout(r, 1500)) // invite processed while B is offline

  // Register the ring listener BEFORE auth so the replayed ring (delivered
  // in the same tick as auth, just before 'erk:auth:ok') cannot be missed.
  let replayResolve
  const replayP = new Promise((r) => (replayResolve = r))
  const sockB2 = await authSocket(B.sessionToken, 'callee-reconnect', (socket) => {
    socket.once('erk:call:ring', (payload) => replayResolve(payload ?? true))
  })
  const replay = await Promise.race([replayP, waitFor(sockB2, 'erk:call:ring', 8000)])
  check(
    'pending ring replays when the callee next authenticates',
    !!replay && (replay.callId ?? replay === true) === callId2,
    replay ? `got callId=${replay.callId}` : 'no replayed ring within 8s',
  )
  sockA.emit('erk:call:hangup', { callId: callId2, conversationId: convId, reason: 'MISSED' })

  sockA.close()
  sockB2.close()
} catch (err) {
  fail++
  console.log(`  FAIL harness — ${err.message}`)
} finally {
  relay.kill('SIGTERM')
  try {
    rmSync(tmpDir, { recursive: true, force: true })
  } catch {
    /* windows-style lock — irrelevant here */
  }
}

console.log(`\n${pass} passed, ${fail} failed\n`)
if (fail > 0) {
  console.log('── relay log tail ──')
  console.log(relayLog.split('\n').slice(-30).join('\n'))
}
process.exit(fail > 0 ? 1 : 0)
