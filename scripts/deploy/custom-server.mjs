// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — single-port production entrypoint (ZCode Sites).
//
// One public port (3000) serves the app, the API and the realtime
// relay. The browser contract is socket.io at path '/' carrying the
// gateway marker `?XTransformPort=3005` (a Caddy gateway used to
// route that marker to the relay). This process reproduces that
// routing in-process:
//
//   · marker requests (socket.io polling)      → 127.0.0.1:3005 (relay)
//   · marker WebSocket upgrades                → raw TCP tunnel to the relay
//   · everything else (pages, API, assets)     → 127.0.0.1:3001 (Next)
//   · non-marker WebSocket upgrades            → raw TCP tunnel to Next
//
// Both backends run as children of this process (one lifecycle):
//   · relay.mjs  — the erkama-realtime service bundled for Node
//   · server.js  — the unmodified Next standalone server on 3001
// ─────────────────────────────────────────────────────────────
import { createServer, request as httpRequest } from 'node:http'
import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT || 3000)
const NEXT_PORT = Number(process.env.UCXP_NEXT_INTERNAL_PORT || 3001)
const RELAY_PORT = Number(process.env.UCXP_REALTIME_PORT || 3005)
const MARKER = 'XTransformPort=3005'

// ── child processes ──────────────────────────────────────────
function child(entry, env, label) {
  const c = spawn(process.execPath, [join(__dirname, entry)], {
    env: { ...process.env, ...env },
    stdio: 'inherit',
  })
  c.on('exit', (code) => {
    console.error(`[bridge] ${label} exited (${code}) — restart in 3s`)
    setTimeout(() => child(entry, env, label), 3000).unref?.()
  })
  return c
}
child('relay.mjs', { UCXP_REALTIME_PORT: String(RELAY_PORT), UCXP_SOCKET_AUTH_URL: `http://127.0.0.1:${NEXT_PORT}/api/socket-auth` }, 'relay')
child('server.js', { PORT: String(NEXT_PORT), HOSTNAME: '127.0.0.1' }, 'next')

// ── routing ──────────────────────────────────────────────────
const isMarker = (req) => typeof req.url === 'string' && req.url.includes(MARKER)
function cleanUrl(reqUrl) {
  const u = new URL(reqUrl, 'http://internal')
  u.searchParams.delete('XTransformPort')
  return u.pathname + (u.search || '')
}

const proxy = createServer((req, res) => {
  const toRelay = isMarker(req)
  const port = toRelay ? RELAY_PORT : NEXT_PORT
  const path = toRelay ? cleanUrl(req.url) : req.url
  const preq = httpRequest(
    {
      host: '127.0.0.1',
      port,
      path,
      method: req.method,
      headers: { ...req.headers, host: `127.0.0.1:${port}` },
    },
    (pres) => {
      res.writeHead(pres.statusCode ?? 502, pres.headers)
      pres.pipe(res)
    },
  )
  preq.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' })
    res.end('bad gateway')
  })
  req.pipe(preq)
})

proxy.on('upgrade', (req, socket, head) => {
  const toRelay = isMarker(req)
  const port = toRelay ? RELAY_PORT : NEXT_PORT
  const path = toRelay ? cleanUrl(req.url) : req.url
  const upstream = connect(port, '127.0.0.1', () => {
    let raw = `${req.method} ${path} HTTP/1.1\r\n`
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      if (req.rawHeaders[i].toLowerCase() === 'host') continue
      raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`
    }
    raw += `host: 127.0.0.1:${port}\r\n\r\n`
    upstream.write(raw)
    if (head?.length) upstream.write(head)
    upstream.pipe(socket)
    socket.pipe(upstream)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
})

proxy.listen(PORT, '0.0.0.0', () => {
  console.log(`[ucxp] single-port bridge on ${PORT} → next:${NEXT_PORT} + relay:${RELAY_PORT}`)
})
