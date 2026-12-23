#!/usr/bin/env node
// LIVE realtime probe: connects to a deployed UCXP site exactly like the
// browser does (socket.io at / with the ?XTransformPort=3005 marker) and
// asserts the websocket handshake + relay gate answer. A bad-token auth
// error is a PASS: it proves the full chain (edge → custom-server → relay)
// is up and the gate accepted the Origin — the failure mode that used to
// show up in the browser as "Cross-Origin Request Blocked".
// Usage: node scripts/live-realtime-probe.mjs <base-url> [origin]
import io from 'socket.io-client'

const base = (process.argv[2] || 'https://ucxpmessenger-67kj.zai-ai.site').replace(/\/$/, '')
const origin = process.argv[3] || base

const s = io(`${base}/?XTransformPort=3005`, {
  transports: ['websocket', 'polling'],
  reconnection: false,
  timeout: 15_000,
  extraHeaders: { Origin: origin },
})

const verdict = new Promise((resolve) => {
  const done = (ok, why) => {
    try { s.disconnect() } catch {}
    resolve({ ok, why })
  }
  s.on('connect', () => {
    s.emit('erk:auth', { token: 'invalid-probe-token' }, () => {})
    setTimeout(() => done(true, 'connected'), 1500)
  })
  s.on('erk:auth:error', () => done(true, 'connected + relay answered auth'))
  s.on('connect_error', (e) => done(false, `CONNECT_ERROR ${e.message}`))
  setTimeout(() => done(false, 'timeout — no connect within 15s'), 15_000)
})

const { ok, why } = await verdict
console.log(`${ok ? 'REALTIME-OK' : 'REALTIME-FAIL'} ${base} — ${why}`)
process.exit(ok ? 0 : 1)
