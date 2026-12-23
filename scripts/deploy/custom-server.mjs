// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — production entrypoint (ZCode Sites, one port).
//
// Two processes, both built from proven parts:
//   1. THIS process — the public listener on $PORT:
//        · hosts the realtime relay IN-PROCESS (relay.mjs is a
//          self-starting bundle: importing it binds 127.0.0.1:3005)
//        · routes socket.io traffic recognized by the gateway marker
//          `?XTransformPort=3005` to the in-process relay (HTTP
//          polling proxied, WebSocket upgrades tunneled over TCP)
//        · routes everything else to the Next standalone child.
//   2. server.js — the UNMODIFIED Next standalone server on
//      127.0.0.1:3001 (this exact server already served the live
//      site on this platform).
//
// Memory: ~90 MB (proxy+relay) + ~200 MB (Next) — half of the
// 3-process layout that was OOM-killed after going live.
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

// ── realtime relay, in this process ──────────────────────────
// The bundle self-starts: it creates its own http server on
// UCXP_REALTIME_PORT and authenticates sockets against
// UCXP_SOCKET_AUTH_URL (the Next child's /api/socket-auth).
process.env.UCXP_REALTIME_PORT = String(RELAY_PORT)
process.env.UCXP_SOCKET_AUTH_URL = `http://127.0.0.1:${NEXT_PORT}/api/socket-auth`
await import('./relay.mjs').catch((err) => {
  console.error('[ucxp] relay failed to start:', err)
})

// ── Next standalone child (auto-restart) ─────────────────────
function startNext() {
  const child = spawn(process.execPath, [join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(NEXT_PORT), HOSTNAME: '127.0.0.1' },
    stdio: 'inherit',
  })
  child.on('exit', (code) => {
    console.error(`[ucxp] next exited (${code}) — restart in 3s`)
    setTimeout(startNext, 3000).unref?.()
  })
}
startNext()

// ── public listener + routing ────────────────────────────────
const isMarker = (req) => typeof req.url === 'string' && req.url.includes(MARKER)
function cleanUrl(reqUrl) {
  const u = new URL(reqUrl, 'http://internal')
  u.searchParams.delete('XTransformPort')
  return u.pathname + (u.search || '')
}

const server = createServer((req, res) => {
  const toRelay = isMarker(req)
  const port = toRelay ? RELAY_PORT : NEXT_PORT
  const path = toRelay ? cleanUrl(req.url) : req.url
  try {
    const headers = { ...req.headers, host: `127.0.0.1:${port}` }
    // PRESERVE THE ORIGINAL HOST for the relay: its same-origin gate
    // compares the browser's Origin against the Host it is served.
    // Rewriting Host to the internal address (as Caddy never did — it
    // forwarded `Host {host}`) made every BROWSER socket fail the check
    // with 403, which the app surfaces as "REALTIME OFFLINE".
    if (toRelay) {
      const fwd = req.headers['x-forwarded-host']
      headers.host = (typeof fwd === 'string' && fwd.length > 0 ? fwd.split(',')[0].trim() : req.headers.host) ?? headers.host
    }
    const preq = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: req.method,
        headers,
      },
      (pres) => {
        if (!res.headersSent) res.writeHead(pres.statusCode ?? 502, pres.headers)
        pres.pipe(res)
      },
    )
    preq.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' })
      try { res.end('bad gateway') } catch { /* socket gone */ }
    })
    req.pipe(preq)
  } catch (err) {
    if (!res.headersSent) res.writeHead(502)
    try { res.end('bad gateway') } catch { /* ignore */ }
  }
})

server.on('upgrade', (req, socket, head) => {
  try {
    const toRelay = isMarker(req)
    const port = toRelay ? RELAY_PORT : NEXT_PORT
    const path = toRelay ? cleanUrl(req.url) : req.url
    const upstream = connect(port, '127.0.0.1', () => {
      // Same-origin gate: the relay compares Origin against Host, so relay
      // upgrades must carry the ORIGINAL Host (Caddy parity — `header_up
      // Host {host}`). Next upgrades keep the internal host.
      const fwdHost = req.headers['x-forwarded-host']
      const originalHost = typeof fwdHost === 'string' && fwdHost.length > 0 ? fwdHost.split(',')[0].trim() : req.headers.host
      const hostValue = toRelay ? (originalHost ?? `127.0.0.1:${port}`) : `127.0.0.1:${port}`
      let raw = `${req.method} ${path} HTTP/1.1\r\n`
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (req.rawHeaders[i].toLowerCase() === 'host') continue
        raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`
      }
      raw += `host: ${hostValue}\r\n\r\n`
      upstream.write(raw)
      if (head?.length) upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    upstream.on('error', () => socket.destroy())
    socket.on('error', () => upstream.destroy())
  } catch {
    socket.destroy()
  }
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[ucxp] bridge on ${PORT} → next:${NEXT_PORT} + relay:${RELAY_PORT} (in-process)`)
})

// Never die silently: the platform reports a dead container as a
// failed deploy with no runtime logs.
process.on('uncaughtException', (err) => console.error('[ucxp] uncaught:', err))
process.on('unhandledRejection', (err) => console.error('[ucxp] rejection:', err))
