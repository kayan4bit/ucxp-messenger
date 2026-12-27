#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// Production realtime probe — verifies the deployed site's relay
// accepts BOTH transports through the gateway exactly like the
// browser does, and that the relay answers the auth handshake.
//
//   node tests/prod-realtime-probe.mjs
//   PROD_BASE=https://your-site.example node tests/prod-realtime-probe.mjs
// ─────────────────────────────────────────────────────────────
import { io } from 'socket.io-client'

const URL_BASE = process.env.PROD_BASE || 'https://ucxpmessenger-67kj.zai-ai.site'

function probe(transportOrder) {
  return new Promise((resolve) => {
    const socket = io(URL_BASE + '/', {
      path: '/socket.io/',
      transports: transportOrder,
      query: { XTransformPort: '3005' },
      reconnection: false,
      timeout: 15000,
    })
    const out = { transport: transportOrder[0], connected: false, authResponded: false, error: null, actualTransport: null }
    const timer = setTimeout(() => { socket.disconnect(); resolve(out) }, 12000)
    socket.on('connect', () => {
      out.connected = true
      out.actualTransport = socket.io.engine.transport.name
      socket.emit('erk:auth', { token: 'garbage-probe-token' })
      socket.on('erk:auth:error', () => { out.authResponded = true; clearTimeout(timer); socket.disconnect(); resolve(out) })
      socket.on('disconnect', () => { clearTimeout(timer); socket.disconnect(); resolve(out) })
    })
    socket.on('connect_error', (e) => { out.error = e.message; clearTimeout(timer); socket.disconnect(); resolve(out) })
  })
}

;(async () => {
  console.log('PROD realtime probe against', URL_BASE)
  const ws = await probe(['websocket'])
  console.log('  websocket-first :', JSON.stringify(ws))
  const poll = await probe(['polling'])
  console.log('  polling-first   :', JSON.stringify(poll))
  const ok = ws.connected && ws.authResponded && poll.connected && poll.authResponded
  console.log(ok ? 'PROBE PASSED — relay reachable on both transports' : 'PROBE FAILED')
  process.exit(ok ? 0 : 1)
})()
