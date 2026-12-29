#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// SINGLE-CONTAINER ENTRYPOINT
//
// Hosts that expose exactly one HTTP port (z.ai Spaces, Hugging Face
// Spaces, Fly, Koyeb, Coolify, plain Docker) still need two processes:
//
//   :3000  Next.js standalone server  (pages + API)
//   :3005  erkama-realtime            (socket.io: presence, calls, typing)
//
// This gateway listens on $PORT and forwards every request to the app,
// except requests carrying the realtime marker the browser already sends
// (`?XTransformPort=3005`, or an `x-transform-port: 3005` header), which
// go to the socket server. WebSocket upgrades are piped byte-for-byte.
//
// The browser contract is unchanged: src/lib/realtime.ts connects to
// `/?XTransformPort=3005`, exactly as it did behind the Caddy gateway.
// ─────────────────────────────────────────────────────────────

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, mkdirSync, readFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'

const PORT = Number(process.env.PORT || 7860)
const HOST = process.env.HOST || '0.0.0.0'
const APP_PORT = Number(process.env.UCXP_APP_PORT || 3000)
// The realtime *marker* is the value browsers and tests put in the URL
// (?XTransformPort=3005) — it is part of the client contract and stays 3005.
// The realtime *bind port* is where the relay actually listens; both default
// to 3005 and only diverge on hosts where 3005 is already taken.
const REALTIME_MARKER = Number(process.env.UCXP_REALTIME_MARKER || 3005)
const REALTIME_PORT = Number(process.env.UCXP_REALTIME_PORT || 3005)
const APP_HOST = '127.0.0.1'

const root = process.cwd()
// Docker copies the standalone output to the image root, so server.js sits
// beside scripts/. A plain `npm run build` keeps it under .next/standalone/.
const standalone = [
  path.join(root, '.next', 'standalone', 'server.js'),
  path.join(root, 'server.js'),
].find((candidate) => existsSync(candidate))
const realtimeEntry = path.join(root, 'mini-services', 'erkama-realtime', 'index.ts')
const tsxBin = path.join(root, 'node_modules', '.bin', 'tsx')

// Zero-touch migrations (UCXP_AUTO_MIGRATE=1) run here, in the entrypoint,
// because the standalone server cannot see the Prisma CLI: only the repo root
// that launched this script has node_modules. Runs before the app binds.
if (process.env.UCXP_AUTO_MIGRATE === '1') {
  const migrate = path.join(root, 'scripts', 'migrate-if-enabled.mjs')
  if (existsSync(migrate)) {
    const res = spawnSync(process.execPath, [migrate], { stdio: 'inherit', env: process.env })
    if (res.status !== 0) log('migration step exited non-zero — continuing; /api/health reports the schema state')
  }
}

// ── FILE-FIRST STORAGE boot prep ────────────────────────────
// The JSONC vault (data/) and the SQLite file (db/custom.db) live in the
// REAL project root — not inside .next/standalone, where a redeploy would
// wipe them. Guarantee the folders exist and pin DATABASE_URL to the root
// file before the app process is launched.
//
// On hosts whose package dir is read-only or ephemeral (ZCode cloud),
// UCXP_PROJECT_ROOT points the app at a writable $DATA_DIR subtree; the
// durable copy of the vault still survives because the pg-vault-bridge
// mirrors it to Postgres (and restores it on boot, below).
const storageRoot = process.env.UCXP_PROJECT_ROOT?.trim() || root
const vaultDirs = [
  path.join(storageRoot, 'db'),
  path.join(storageRoot, 'data'),
  path.join(storageRoot, 'data', 'users'),
  path.join(storageRoot, 'data', 'groups'),
  path.join(storageRoot, 'data', 'teams'),
]
for (const dir of vaultDirs) {
  try {
    mkdirSync(dir, { recursive: true })
  } catch (err) {
    log(`could not create ${dir}: ${err.message}`)
  }
}
// Pin the local SQLite file only as the DEFAULT: an operator-run local
// stack may export an explicit DATABASE_URL (e.g. a disposable local
// postgres for test suites) — overriding it here would silently redirect
// Prisma to a file URL the postgresql-provider schema cannot open.
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'file:' + path.join(storageRoot, 'db', 'custom.db')
  log(`DATABASE_URL pinned to the local SQLite file`)
} else if (!/^file:/.test(process.env.DATABASE_URL)) {
  log(`DATABASE_URL honored from the environment (${new URL(process.env.DATABASE_URL).host})`)
}

// ── PRE-BOOT RESTORE — accounts must exist before the app binds ───
// 1. A blank workspace (fresh container, wiped volume) restores from the
//    sealed snapshot that ships with the repository.
try {
  const usersDir = path.join(root, 'data', 'users')
  const empty = readdirSync(usersDir).length === 0
  const sealScript = path.join(root, 'scripts', 'vault-seal.mjs')
  if (empty && existsSync(sealScript)) {
    const res = spawnSync(process.execPath, [sealScript, 'restore'], { stdio: 'inherit', env: process.env })
    if (res.status !== 0) log('sealed restore failed — starting with an empty vault')
  }
} catch (err) {
  log('sealed restore skipped:', err instanceof Error ? err.message : err)
}

// ── PG VAULT BRIDGE — Postgres durability connector ──────────
// When .persistence.conf carries a UCXP_PG_URL entry (or UCXP_PG_URL is
// exported), the bridge restores the whole vault FROM Postgres before the
// app boots (a redeploy starts with every account in place), then runs as a
// child that mirrors vault writes back to Postgres in seconds.
// NOTE: .persistence.conf may also carry DATABASE_URL for the PostgreSQL-
// PRIMARY deployment (see src/lib/db.ts) — that is NOT a bridge config;
// running the bridge for it would just idle-exit and restart-loop.
const pgBridgeEntry = path.join(root, 'scripts', 'pg-vault-bridge.mjs')
function pgBridgeConfiguredFn() {
  if (process.env.UCXP_PG_URL) return true
  try {
    const text = readFileSync(path.join(root, '.persistence.conf'), 'utf8')
    return /^\s*UCXP_PG_URL\s*=/m.test(text)
  } catch {
    return false
  }
}
const pgBridgeConfigured = pgBridgeConfiguredFn()
const pgBridgeEnv = {
  ...process.env,
  UCXP_VAULT_DIR: process.env.UCXP_VAULT_DIR || path.join(storageRoot, 'data'),
  UCXP_DB_DIR: process.env.UCXP_DB_DIR || path.join(storageRoot, 'db'),
}
if (process.env.UCXP_PG_BRIDGE !== '0' && existsSync(pgBridgeEntry) && pgBridgeConfigured) {
  log(`pg vault bridge configured — restoring the vault from Postgres before boot`)
  const res = spawnSync(process.execPath, [pgBridgeEntry, '--restore'], {
    stdio: 'inherit',
    env: pgBridgeEnv,
    timeout: 90_000,
  })
  if (res.status !== 0) log('pg vault bridge restore exited non-zero — continuing with the local vault')
}

const children = []

function log(...args) {
  console.log('[serve]', ...args)
}

function launch(name, command, args, env, { fatal = false } = {}) {
  const child = spawn(command, args, {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, ...env },
  })
  child.on('exit', (code, signal) => {
    log(`${name} exited (code=${code ?? 'null'} signal=${signal ?? 'none'})`)
    // A dead web app is fatal. A dead relay is not: messaging keeps working,
    // only live delivery / calls degrade, so keep serving — and bring the
    // relay back, otherwise a single crash silences every client until the
    // whole container is recycled.
    if (fatal && signal === null) shutdown(code ?? 1)
    if (!fatal && !stopping) restart(name, command, args, env, { fatal })
  })
  child.on('error', (err) => log(`${name} failed to start: ${err.message}`))
  children.push({ name, child })
  return child
}

const restarts = new Map()

function restart(name, command, args, env, opts) {
  const attempt = (restarts.get(name) ?? 0) + 1
  restarts.set(name, attempt)
  if (attempt > 8) {
    log(`${name} keeps exiting — giving up after 8 restarts`)
    return
  }
  const delay = Math.min(1000 * 2 ** (attempt - 1), 30_000)
  log(`${name} restarting in ${Math.round(delay / 1000)}s (attempt ${attempt})`)
  setTimeout(() => {
    if (!stopping) launch(name, command, args, env, opts)
  }, delay).unref()
}

let stopping = false

function shutdown(code = 0) {
  stopping = true
  for (const { child } of children) {
    if (!child.killed) child.kill('SIGTERM')
  }
  setTimeout(() => process.exit(code), 1500).unref()
}

process.on('SIGTERM', () => shutdown(0))
process.on('SIGINT', () => shutdown(0))

// ── children ─────────────────────────────────────────────────
if (!standalone) {
  console.error('[serve] missing server.js — run `npm run build` first')
  process.exit(1)
}
launch('app', process.execPath, [standalone], {
  PORT: String(APP_PORT),
  HOSTNAME: APP_HOST,
  NODE_ENV: 'production',
}, { fatal: true })

if (existsSync(realtimeEntry)) {
  if (existsSync(tsxBin)) {
    // The relay authenticates sockets and pushes presence to the app over
    // loopback, so it must be told where THIS process actually put the app.
    // Inheriting nothing meant a hardcoded :3000 — true only when nothing
    // overrides UCXP_APP_PORT (Render/Fly/z.ai all do).
    launch('realtime', tsxBin, [realtimeEntry], {
      NODE_ENV: 'production',
      UCXP_REALTIME_PORT: String(REALTIME_PORT),
      UCXP_APP_ORIGIN: `http://127.0.0.1:${APP_PORT}`,
    })
  } else {
    log('tsx not installed — realtime relay disabled (calls/presence unavailable)')
  }
} else {
  log('mini-services/erkama-realtime not present — realtime relay disabled')
}

// ── pg vault bridge (Postgres connector — packaged/cloud stages) ──
// Runs wherever the host carries .persistence.conf / UCXP_PG_URL: it
// mirrors vault writes into Postgres and adopts remote changes, keeping
// the live site and every other host in lockstep.
if (process.env.UCXP_PG_BRIDGE !== '0' && existsSync(pgBridgeEntry) && pgBridgeConfigured) {
  launch('pg-vault-bridge', process.execPath, [pgBridgeEntry], pgBridgeEnv)
}

// ── proxy ────────────────────────────────────────────────────
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

function targetPortFor(req) {
  const raw = req.url || '/'
  const queryAt = raw.indexOf('?')
  if (queryAt !== -1) {
    const params = new URLSearchParams(raw.slice(queryAt + 1))
    if (params.get('XTransformPort') === String(REALTIME_MARKER)) return REALTIME_PORT
  }
  if (String(req.headers['x-transform-port'] || '') === String(REALTIME_MARKER)) return REALTIME_PORT
  return APP_PORT
}

function forwardedHeaders(req, { keepUpgrade = false } = {}) {
  const headers = { ...req.headers }
  for (const key of HOP_BY_HOP) {
    // A WebSocket handshake is *defined* by Connection/Upgrade; stripping them
    // makes the relay answer "Bad request" and the socket never connects.
    if (keepUpgrade && (key === 'connection' || key === 'upgrade')) continue
    delete headers[key]
  }
  const remote = req.socket.remoteAddress
  // AUDIT HIGH: the gateway used to PRESERVE a client-supplied
  // x-forwarded-for, so every per-IP rate limit was bypassable by rotating
  // a spoofed header (confirmed on production). We are the edge hop: the
  // socket peer is the client unless an explicit trusted proxy sits before
  // us (UCXP_TRUST_PROXY=1).
  headers['x-forwarded-for'] =
    process.env.UCXP_TRUST_PROXY === '1'
      ? headers['x-forwarded-for'] || remote || ''
      : remote || ''
  headers['x-forwarded-proto'] = headers['x-forwarded-proto'] || 'https'
  headers['x-forwarded-host'] = headers['x-forwarded-host'] || headers.host || ''
  return headers
}

const server = http.createServer((req, res) => {
  const port = targetPortFor(req)
  const proxy = http.request(
    {
      host: APP_HOST,
      port,
      method: req.method,
      path: req.url,
      headers: forwardedHeaders(req),
    },
    (upstream) => {
      res.writeHead(upstream.statusCode || 502, upstream.headers)
      upstream.pipe(res)
    },
  )
  proxy.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
    }
    res.end(`upstream :${port} unavailable (${err.code || 'error'})`)
  })
  req.pipe(proxy)
})

server.on('upgrade', (req, socket, head) => {
  const port = targetPortFor(req)
  const upstream = net.connect(port, APP_HOST, () => {
    const headers = forwardedHeaders(req, { keepUpgrade: true })
    const lines = [`${req.method} ${req.url} HTTP/1.1`]
    for (const [key, value] of Object.entries(headers)) {
      if (Array.isArray(value)) {
        for (const item of value) lines.push(`${key}: ${item}`)
      } else if (value !== undefined) {
        lines.push(`${key}: ${value}`)
      }
    }
    upstream.write(lines.join('\r\n') + '\r\n\r\n')
    if (head?.length) upstream.write(head)
    socket.pipe(upstream).pipe(socket)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
})

server.listen(PORT, HOST, () => {
  log(`listening on http://${HOST}:${PORT} → app :${APP_PORT}, realtime :${REALTIME_PORT}`)
})
