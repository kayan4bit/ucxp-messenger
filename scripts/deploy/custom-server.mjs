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
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { timingSafeEqual } from 'node:crypto'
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

// ── NEXT-CHILD READINESS ────────────────────────────────────
// The platform warmup prober wants a sub-500 answer on $PORT quickly;
// the Next child (node boot + instrumentation + Postgres handshake)
// can take longer than the prober's patience on a cold, slow host.
// Until the child has LISTENED (TCP probe below), every plain HTTP
// request gets an HTTP 200 warm-up page (meta-refresh) instead of a
// 502 — the deployment verifies, and real traffic sees a 1–2 s
// "starting" page exactly once, on the very first request after boot.
let nextReady = false
const WARM_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="2">
<title>UCXP Messenger — starting…</title>
<style>body{margin:0;height:100dvh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#0b0b10;color:#e8eef7}
.c{text-align:center}.d{width:34px;height:34px;margin:0 auto 14px;border-radius:50%;border:3px solid #2a3550;border-top-color:#4f7cff;animation:r 0.9s linear infinite}@keyframes r{to{transform:rotate(360deg)}}
p{font-size:14px;letter-spacing:.02em;color:#9fb0c8}</style></head>
<body><div class="c"><div class="d"></div><p>UCXP Messenger is starting…</p></div></body></html>`
function probeNext() {
  const sock = connect(NEXT_PORT, '127.0.0.1', () => {
    sock.destroy()
    if (!nextReady) {
      nextReady = true
      console.log('[ucxp] next child is listening — proxying live traffic')
    }
  })
  sock.on('error', () => { /* child still booting */ })
}
setInterval(probeNext, 500)
probeNext()

// ── Next-child stderr ring buffer (operator diagnostics) ────
const childLog = []
function noteChildLog(chunk) {
  const lines = String(chunk).split('\n').filter(Boolean)
  for (const l of lines) {
    childLog.push(l)
    console.log('[next]', l)
  }
  while (childLog.length > 80) childLog.shift()
}

// ── Next standalone child (auto-restart) ─────────────────────
function startNext() {
  const child = spawn(process.execPath, [join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(NEXT_PORT), HOSTNAME: '127.0.0.1' },
    stdio: ['inherit', 'inherit', 'pipe'],
  })
  child.stderr.on('data', noteChildLog)
  child.on('exit', (code) => {
    console.error(`[ucxp] next exited (${code}) — restart in 3s`)
    nextReady = false // re-arm the warm-up gate while it comes back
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

// ── /__diag gate (2026-12-30 audit HIGH-1) ────────────────────
// Same secret as /api/internal/*: process env first, then the stage
// / workspace token files the platform actually populated.
let diagTokenCache = null
function resolveDiagToken() {
  if (diagTokenCache !== null) return diagTokenCache
  let t = process.env.UCXP_SYNC_TOKEN || ''
  if (!t) {
    for (const p of [
      process.env.UCXP_STAGE_DIR ? join(process.env.UCXP_STAGE_DIR, '.sync-token') : null,
      join(__dirname, '..', '.sync-token'),
      join(process.cwd(), 'db', 'sync', 'sync-token'),
    ]) {
      if (!p) continue
      try {
        const v = readFileSync(p, 'utf8').trim()
        if (v) { t = v; break }
      } catch { /* next candidate */ }
    }
  }
  diagTokenCache = t
  return t
}
function diagTokenOk(reqUrl) {
  const supplied = new URL(reqUrl, 'http://internal').searchParams.get('token') || ''
  const expected = resolveDiagToken()
  if (!supplied || !expected) return false
  const a = Buffer.from(supplied, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

const server = createServer((req, res) => {
  // ── OPERATOR DIAGNOSTIC (no secrets, no DB writes) ────────────
  // /__diag answers from THIS bridge process so the environment the
  // platform actually gives us is observable: env presence, TCP
  // reachability of the Postgres host, and the Next child's state.
  // SECURITY (2026-12-30 audit, HIGH): the endpoint used to be fully
  // unauthenticated on the public listener — it leaked the Postgres
  // host, internal paths and the Next child's stderr tail. It is now
  // gated by the same UCXP_SYNC_TOKEN secret as /api/internal/*
  // (timing-safe, supplied as ?token=…) and the sensitive fields
  // (childLogTail, pgHost) are only included for token holders.
  if (typeof req.url === 'string' && req.url.split('?')[0] === '/__diag') {
    if (!diagTokenOk(req.url)) {
      res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
      res.end('not found')
      return
    }
    const probe = (fn) => { try { return fn() } catch (e) { return 'ERR ' + e.code } }
    const out = {
      pid: process.pid,
      node: process.version,
      uptimeSec: Math.round(process.uptime()),
      nextReady,
      projectRoot: process.env.UCXP_PROJECT_ROOT || null,
      stageDir: process.env.UCXP_STAGE_DIR || null,
      dataDir: process.env.DATA_DIR || null,
      fs: {
        'app/node_modules/@prisma': probe(() => readdirSync('/app/node_modules/@prisma').join(',')),
        'app/node_modules/@prisma/client/runtime/library.js': probe(() => statSync('/app/node_modules/@prisma/client/runtime/library.js').size + ' bytes'),
        'app/node_modules/.prisma/client': probe(() => readdirSync('/app/node_modules/.prisma/client').slice(0, 8).join(',')),
        'app/.next/node_modules/@prisma/client-2c3a283f134fdcb6/runtime': probe(() =>
          readdirSync('/app/.next/node_modules/@prisma/client-2c3a283f134fdcb6/runtime')
            .filter((f) => f.startsWith('lib') || f.startsWith('bin'))
            .join(',')),
      },
      resolve: (() => {
        try {
          const nodeRequire = createRequire(import.meta.url)
          return nodeRequire.resolve('@prisma/client/runtime/library.js', { paths: ['/app/node_modules/.prisma/client'] })
        } catch (e) {
          return 'RESOLVE-FAIL: ' + String(e.message).slice(0, 120)
        }
      })(),
      childLogTail: childLog.slice(-40),
    }
    const conf = (process.env.UCXP_PG_URL || '').match(/^postgres(?:ql)?:\/\/[^@]+@([^:/]+)(?::(\d+))?/)
    out.pgHost = conf ? `${conf[1]}:${conf[2] || '5432'}` : 'unset'
    const finish = () => {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(out))
    }
    if (out.pgHost !== 'unset') {
      const t0 = Date.now()
      const sock = connect(Number(out.pgHost.split(':')[1] || 5432), out.pgHost.split(':')[0])
      sock.setTimeout(4000)
      sock.on('connect', () => {
        out.pgTcp = `connected in ${Date.now() - t0}ms`
        sock.destroy()
        finish()
      })
      sock.on('timeout', () => {
        out.pgTcp = 'TIMEOUT after 4000ms (packets dropped?)'
        sock.destroy()
        finish()
      })
      sock.on('error', (e) => {
        out.pgTcp = `ERROR ${e.code}`
        finish()
      })
    } else finish()
    return
  }
  // Warm-up gate: the child has not listened yet — answer 200 (the
  // platform warmup contract) and let the browser refresh into the
  // real app the moment the child is up.
  if (!nextReady) {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'retry-after': '2',
    })
    res.end(WARM_PAGE)
    return
  }
  const toRelay = isMarker(req)
  const port = toRelay ? RELAY_PORT : NEXT_PORT
  const path = toRelay ? cleanUrl(req.url) : req.url
  try {
    const headers = { ...req.headers, host: `127.0.0.1:${port}` }
    // AUDIT HIGH: a client-supplied x-forwarded-for passed through untouched,
    // so every per-IP rate limit was bypassable by rotating a spoofed header
    // (confirmed on production). We are the edge hop: the socket peer is the
    // client unless an explicit trusted proxy sits before us
    // (UCXP_TRUST_PROXY=1).
    const peer = req.socket.remoteAddress || ''
    headers['x-forwarded-for'] =
      process.env.UCXP_TRUST_PROXY === '1'
        ? (typeof req.headers['x-forwarded-for'] === 'string' && req.headers['x-forwarded-for'].length > 0
            ? req.headers['x-forwarded-for']
            : peer)
        : peer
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
    if (!nextReady) {
      socket.destroy()
      return
    }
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
