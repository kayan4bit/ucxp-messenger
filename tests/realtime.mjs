#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// Realtime relay smoke test.
//
// Proves the socket.io transport is reachable through whatever fronts the
// app (the single-port gateway, Caddy, or a platform proxy) and that the
// relay refuses unauthenticated sockets. That is the same path WebRTC call
// signalling uses — a browser-to-browser media test is not possible here.
//
//   BASE_URL=http://127.0.0.1:7860 node tests/realtime.mjs
// ─────────────────────────────────────────────────────────────

import { io } from 'socket.io-client'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:7860'
const TIMEOUT = Number(process.env.REALTIME_TIMEOUT_MS || 12000)

let passed = 0
let failed = 0

function check(name, ok, detail = '') {
  if (ok) {
    passed++
    console.log(`  ✔ ${name}`)
  } else {
    failed++
    console.log(`  ✘ ${name}${detail ? ` — ${detail}` : ''}`)
  }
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

const RELAY_PORT = process.env.UCXP_REALTIME_PORT || '3005'

// websocket-first matches the production gateway contract; some dev fronts
// (plain `next dev`) never complete the HTTP upgrade, so fall back to
// polling-first before declaring the transport dead. Same logic as the
// browser client in src/lib/realtime.ts.
async function connectWithFallback() {
  for (const transports of [['websocket', 'polling'], ['polling']]) {
    const s = io(`${BASE}/?XTransformPort=${RELAY_PORT}`, {
      transports,
      forceNew: true,
      reconnection: false,
      timeout: Math.min(TIMEOUT, 8000),
    })
    const connected = await waitFor(s, 'connect', Math.min(TIMEOUT, 8000))
    if (connected) return s
    s.disconnect()
  }
  return null
}

const socket = await connectWithFallback()
const connected = socket ? true : false
check('socket connects through the gateway', connected, `no connect within ${TIMEOUT}ms`)

if (connected) {
  // The relay must demand authentication; a garbage token must be rejected.
  socket.emit('erk:auth', { token: 'not-a-real-session-token' })
  const result = await Promise.race([
    waitFor(socket, 'erk:auth:error').then((v) => (v ? { kind: 'error' } : null)),
    waitFor(socket, 'erk:auth:ok').then((v) => (v ? { kind: 'ok' } : null)),
  ])
  check('relay rejects an invalid session token', result?.kind === 'error', JSON.stringify(result))
}

try {
  socket?.close()
} catch {
  /* socket may be null when every transport failed */
}
console.log(`\nRealtime: ${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
