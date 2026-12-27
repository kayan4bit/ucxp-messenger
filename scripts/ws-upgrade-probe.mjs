// Probe: which transports actually work through the deployed domain?
import { io } from 'socket.io-client'

const ORIGIN = process.argv[2] || 'https://ucxpmessenger-67kj.zai-ai.site'
const url = `${ORIGIN}/?XTransformPort=3005`

function probe(transports) {
  return new Promise((resolve) => {
    const t0 = Date.now()
    const s = io(url, {
      transports,
      reconnection: false,
      timeout: 8000,
      forceNew: true,
    })
    const out = { transports: transports.join(','), connected: false, transport: null, ms: null }
    s.io.on('reconnect_attempt', () => {})
    s.on('connect', () => {
      out.connected = true
      out.transport = s.io.engine.transport?.name ?? null
      out.ms = Date.now() - t0
      s.disconnect()
      resolve(out)
    })
    s.on('connect_error', (err) => {
      out.error = String(err && err.message || err).slice(0, 120)
      if (!out.ms) out.ms = Date.now() - t0
      // let socket.io try next transport internally; resolve on final failure
      setTimeout(() => { if (!out.connected) { s.disconnect(); resolve(out) } }, 6500)
    })
    setTimeout(() => { if (!out.connected) { s.disconnect(); resolve(out) } }, 9000)
  })
}

console.log('probing', url)
const wsOnly = await probe(['websocket'])
console.log('WS-ONLY   :', JSON.stringify(wsOnly))
const pollOnly = await probe(['polling'])
console.log('POLL-ONLY :', JSON.stringify(pollOnly))
const both = await probe(['websocket', 'polling'])
console.log('APP ORDER :', JSON.stringify(both))
process.exit(0)
