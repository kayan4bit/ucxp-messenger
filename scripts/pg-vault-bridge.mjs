#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — PG VAULT BRIDGE (Postgres durability connector)
//
// Hosts like the single-port cloud deployment lose the writable
// volume on every redeploy, and the platform injects no secrets —
// so an account created on the live site used to vanish with the
// container. This connector replaces the retired GitHub bridge with
// a hosted Postgres database as the durable mirror:
//
//   boot      → --restore pulls every vault object from Postgres
//               into the local vault BEFORE the app boots, so a
//               redeployed site starts with every account, team and
//               conversation in place (Postgres wins over the
//               packaged snapshot for differing files).
//   runtime   → every poll: local vault writes are upserted into
//               Postgres (a signup lands in the database within
//               seconds) and remote changes made by other hosts are
//               adopted when the local copy is untouched — a
//               plain two-way mirror for the encrypted JSONC vault.
//
// Storage model: the vault files are ciphertext-only by design
// (client-side E2EE blobs, password-sealed vaults, sealed team
// bodies) — Postgres stores the SAME encrypted blobs, one row per
// vault file. No plaintext user data ever leaves the host.
//
// Security:
//   • the connection string lives in .persistence.conf (root, mode
//     600, NEVER committed — gitignored, stage-only delivery) or in
//     UCXP_PG_URL; it is never logged or echoed;
//   • the same secret guard as the retired connectors refuses to
//     upload anything that smells like a credential;
//   • TLS is always on (sslmode from the URL; encrypted in transit).
//
// Run:  node scripts/pg-vault-bridge.mjs            (daemon)
//       node scripts/pg-vault-bridge.mjs --restore  (one-shot boot restore)
//       node scripts/pg-vault-bridge.mjs --sync-once (one upload pass)
//       node scripts/pg-vault-bridge.mjs --status   (print last status)
// Gates: UCXP_PG_BRIDGE=0 · UCXP_VAULT_DIR · UCXP_DB_DIR · UCXP_PG_POLL_MS
// ─────────────────────────────────────────────────────────────
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(SCRIPT_DIR, '..')
const RESTORE = process.argv.includes('--restore')
const SYNC_ONCE = process.argv.includes('--sync-once')
const SHOW_STATUS = process.argv.includes('--status')
const POLL_MS = Number(process.env.UCXP_PG_POLL_MS || 5_000)

// ── config ───────────────────────────────────────────────────
function loadPgUrl() {
  const fromEnv = process.env.UCXP_PG_URL?.trim()
  if (fromEnv) return fromEnv
  const candidates = [
    join(ROOT, '.persistence.conf'),
    join(process.env.UCXP_PROJECT_ROOT || ROOT, '.persistence.conf'),
  ]
  for (const file of candidates) {
    if (!existsSync(file)) continue
    const match = readFileSync(file, 'utf8').match(/^\s*UCXP_PG_URL\s*=\s*['"]([^'"]+)['"]/m)
    if (match) return match[1]
  }
  return null
}

const PG_URL = loadPgUrl()
const VAULT_DIR = process.env.UCXP_VAULT_DIR || join(process.env.UCXP_PROJECT_ROOT || ROOT, 'data')
const DB_DIR = process.env.UCXP_DB_DIR || join(process.env.UCXP_PROJECT_ROOT || ROOT, 'db')
const LOCK_PATH = join(DB_DIR, 'pg-bridge.lock')
const STATE_PATH = join(DB_DIR, 'pg-bridge-state.json')
const STATUS_PATH = join(DB_DIR, 'pg-bridge-status.json')

function log(...args) {
  console.log(`[pg-bridge ${new Date().toISOString()}]`, ...args)
}

if (SHOW_STATUS) {
  try {
    console.log(readFileSync(STATUS_PATH, 'utf8'))
  } catch {
    console.log('no status yet')
  }
  process.exit(0)
}

if (!PG_URL || process.env.UCXP_PG_BRIDGE === '0') {
  log('no UCXP_PG_URL / .persistence.conf config — bridge idling (nothing to sync)')
  process.exit(0)
}

// ── single instance (pid lock, like the retired daemons) ─────
try {
  mkdirSync(DB_DIR, { recursive: true })
  if (existsSync(LOCK_PATH)) {
    try {
      const pid = Number(readFileSync(LOCK_PATH, 'utf8').trim())
      if (pid > 0) process.kill(pid, 0) // alive → another instance runs
      rmSync(LOCK_PATH, { force: true })
    } catch {
      rmSync(LOCK_PATH, { force: true })
    }
  }
  writeFileSync(LOCK_PATH, String(process.pid), { flag: 'wx' })
} catch {
  log('another pg-bridge instance holds the lock — exiting')
  process.exit(0)
}
process.on('exit', () => {
  try {
    if (readFileSync(LOCK_PATH, 'utf8').trim() === String(process.pid)) rmSync(LOCK_PATH, { force: true })
  } catch {
    /* best-effort */
  }
})

// ── secret guard (vault content is ciphertext-only by design) ──
const SECRET_PATTERNS = [
  /postgres(ql)?:\/\/[^:\s"']+:[^@\s"']{6,}@/,
  /sb_secret_[A-Za-z0-9_-]+/,
  /SUPABASE_SERVICE_ROLE_KEY\s*=/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
]
function scanForSecrets(content, rel) {
  for (const re of SECRET_PATTERNS) {
    if (re.test(content)) throw new Error(`SECRET-LIKE CONTENT detected in ${rel} — upload aborted for this file`)
  }
}

// ── pool ──────────────────────────────────────────────────────
// Hardened on purpose: a cloud host silently drops long-lived TCP
// connections after a few minutes, and a query on such a half-dead
// socket NEVER returns — the daemon stayed 'alive' with a frozen
// status until this was observed live. keepAlive detects dead
// sockets, statement/query timeouts bound every call, and the pass
// watchdog below rebuilds the whole pool when a pass stalls.
function makePool() {
  return new pg.Pool({
    connectionString: PG_URL,
    ssl: { rejectUnauthorized: false }, // sslmode=require semantics: encrypted, no CA pinning
    max: 3,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 8_000,
    keepAlive: true,
    keepAliveInitialDelayMs: 5_000,
    statement_timeout: 15_000,
    query_timeout: 15_000,
  })
}
let pool = makePool()

async function ensureSchema() {
  await pool.query(`CREATE TABLE IF NOT EXISTS vault_objects (
    path TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    bytes INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`)
}

// ── local vault snapshot: relPath → {content, sha, bytes} ─────
function walkVault() {
  const out = new Map()
  function walk(dir) {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue // .sealed, .tmp, dotfiles
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) {
        const rel = relative(VAULT_DIR, full)
        try {
          const content = readFileSync(full, 'utf8')
          out.set(rel, {
            content,
            sha: createHash('sha256').update(content).digest('hex'),
            bytes: Buffer.byteLength(content),
          })
        } catch {
          /* unreadable file — skip */
        }
      }
    }
  }
  walk(VAULT_DIR)
  return out
}

function writeFileAtomic(rel, content) {
  const target = join(VAULT_DIR, rel)
  mkdirSync(dirname(target), { recursive: true })
  const tmp = `${target}.pgtmp`
  writeFileSync(tmp, content)
  renameSync(tmp, target)
}

// ── status / state (machine-local, never committed) ───────────
function writeStatus(status) {
  try {
    mkdirSync(DB_DIR, { recursive: true })
    writeFileSync(STATUS_PATH, JSON.stringify({ ...status, at: new Date().toISOString() }, null, 2))
  } catch {
    /* best-effort */
  }
}

function loadState() {
  try {
    return JSON.parse(readFileSync(STATE_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function saveState(state) {
  try {
    mkdirSync(DB_DIR, { recursive: true })
    writeFileSync(STATE_PATH, JSON.stringify(state))
  } catch {
    /* best-effort */
  }
}

// ── PUSH: local vault → Postgres ──────────────────────────────
// DELETION SAFETY: a remote row is deleted ONLY when its path was
// previously seen on THIS host (state.known) and has since vanished
// locally. A fresh container whose restored vault is a subset of
// Postgres (rows written by the previous host seconds before it was
// replaced) must NEVER treat the extra rows as local deletions —
// observed live: a redeploy ate a just-created signup's rows and
// the account stopped logging in. Extra remote rows are instead
// adopted by the pull pass (resurrect).
async function pushPass() {
  const local = walkVault()
  const { rows } = await pool.query('SELECT path, sha256 FROM vault_objects')
  const remoteSha = new Map(rows.map((r) => [r.path, r.sha256]))
  const state = loadState()
  const known = (state && state.known) || {}
  let pushed = 0
  let deletedRemote = 0
  let skippedUnknown = 0
  for (const [rel, entry] of local) {
    if (remoteSha.get(rel) === entry.sha) {
      known[rel] = entry.sha // remember the exact sha we just confirmed
      continue
    }
    scanForSecrets(entry.content, rel) // throws → this pass fails loudly
    await pool.query(
      `INSERT INTO vault_objects (path, content, sha256, bytes, updated_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (path) DO UPDATE
       SET content = EXCLUDED.content, sha256 = EXCLUDED.sha256,
           bytes = EXCLUDED.bytes, updated_at = now()`,
      [rel, entry.content, entry.sha, entry.bytes],
    )
    known[rel] = entry.sha
    pushed++
  }
  for (const path of remoteSha.keys()) {
    if (local.has(path)) continue
    if (!(path in known)) {
      // Never seen here — could be a newer row from another host; the
      // pull pass will resurrect it locally instead of destroying it.
      skippedUnknown++
      continue
    }
    await pool.query('DELETE FROM vault_objects WHERE path = $1', [path])
    delete known[path]
    deletedRemote++
  }
  saveState({ ...state, known })
  return { objects: local.size, pushed, deletedRemote, skippedUnknown }
}

// ── PULL: Postgres → local vault (two-way mirror) ─────────────
// Remote changes are adopted only when the local copy is unchanged
// since the last pass (known-sha guard) — a locally-dirty file is
// never clobbered; its own push wins instead.
async function pullPass(state) {
  const { rows } = await pool.query('SELECT path, content, sha256 FROM vault_objects')
  const remote = new Map(rows.map((r) => [r.path, r]))
  const local = walkVault()
  const nextKnown = {}
  let adopted = 0
  let resurrected = 0
  let deletedLocal = 0
  for (const [rel, entry] of local) {
    nextKnown[rel] = entry.sha
    const r = remote.get(rel)
    if (!r) continue
    if (r.sha256 === entry.sha) continue
    if (state.known && state.known[rel] === entry.sha) {
      writeFileAtomic(rel, r.content)
      nextKnown[rel] = r.sha256
      adopted++
    }
    // else: locally dirty — its push (previous pass) already wins
  }
  for (const [path, r] of remote) {
    if (local.has(path)) continue
    writeFileAtomic(path, r.content)
    nextKnown[path] = r.sha256
    resurrected++
  }
  for (const [rel, entry] of local) {
    if (remote.has(rel)) continue
    if (state.known && state.known[rel] === entry.sha) {
      try {
        rmSync(join(VAULT_DIR, rel))
        deletedLocal++
      } catch {
        /* best-effort */
      }
      delete nextKnown[rel]
    }
    // else: locally modified file whose remote row is gone — the next
    // push re-creates it; leave the local copy alone
  }
  state.known = nextKnown
  saveState(state)
  return { objects: local.size, adopted, resurrected, deletedLocal }
}

// ── RESTORE: pre-boot one-shot (Postgres wins over the snapshot) ─
async function restorePass() {
  // The dir skeleton the vault layout expects (files are rows; empty
  // group dirs would otherwise be lost because Postgres stores files).
  for (const sub of ['', 'users', 'groups', 'teams']) {
    try {
      mkdirSync(join(VAULT_DIR, sub), { recursive: true })
    } catch {
      /* best-effort */
    }
  }
  const { rows } = await pool.query('SELECT path, content, sha256 FROM vault_objects')
  if (rows.length === 0) {
    log('Postgres vault is empty — nothing to restore (first boot seeds it from this host)')
    writeStatus({ mode: 'restore', connected: true, restored: 0, objects: 0 })
    return
  }
  const local = walkVault()
  let restored = 0
  let unchanged = 0
  for (const r of rows) {
    const entry = local.get(r.path)
    if (entry && entry.sha === r.sha256) {
      unchanged++
      continue
    }
    writeFileAtomic(r.path, r.content)
    restored++
  }
  const state = loadState()
  state.known = state.known || {}
  for (const r of rows) state.known[r.path] = r.sha256
  saveState(state)
  log(`restore complete — ${restored} file(s) written, ${unchanged} already current`)
  writeStatus({ mode: 'restore', connected: true, restored, unchanged, objects: rows.length })
}

// ── run ───────────────────────────────────────────────────────
async function main() {
  if (RESTORE) {
    await ensureSchema()
    await restorePass()
    await pool.end()
    return
  }
  if (SYNC_ONCE) {
    await ensureSchema()
    const result = await pushPass()
    log(`sync-once — ${result.pushed} pushed, ${result.deletedRemote} deleted remotely`)
    writeStatus({ mode: 'sync-once', connected: true, ...result })
    await pool.end()
    return
  }
  log(`daemon started — vault: ${VAULT_DIR}, poll: ${POLL_MS}ms`)
  const state = loadState()
  // The schema step lives INSIDE the retry loop: a host that cannot reach
  // Postgres yet (cold network, transient DNS) must keep the daemon alive
  // and retrying — dying on the first error would leave the deployment
  // silently un-synced until the next container boot.
  let schemaReady = false
  // A pass may never complete when the TCP connection silently dies (the
  // failure observed live): bound every pass and REBUILD the pool when it
  // stalls, so a poisoned connection set can never wedge the daemon.
  const PASS_TIMEOUT_MS = Number(process.env.UCXP_PG_PASS_TIMEOUT_MS || 45_000)
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const passPromise = (async () => {
        if (!schemaReady) {
          await ensureSchema()
          schemaReady = true
        }
        // PULL FIRST: remote deletions must propagate (delete local)
        // before the push pass could resurrect the row for a file the
        // pull is about to remove. Push-then-pull left deleted files
        // flapping between hosts (each resurrecting what the other
        // deleted) instead of converging to "gone everywhere".
        const pulled = await pullPass(state)
        const pushed = await pushPass()
        return { pushed, pulled }
      })()
      const guarded = passPromise.then(
        (v) => ({ kind: 'done', v }),
        (e) => ({ kind: 'error', e }),
      )
      const timer = new Promise((resolve) => {
        const t = setTimeout(() => resolve({ kind: 'stalled' }), PASS_TIMEOUT_MS)
        if (typeof t.unref === 'function') t.unref()
      })
      const outcome = await Promise.race([guarded, timer])
      if (outcome.kind === 'stalled') {
        throw new Error(`pass stalled for ${PASS_TIMEOUT_MS}ms — rebuilding the pool`)
      }
      if (outcome.kind === 'error') throw outcome.e
      const { pushed, pulled } = outcome.v
      writeStatus({
        mode: 'daemon',
        connected: true,
        objects: pushed.objects,
        pushed: pushed.pushed,
        deletedRemote: pushed.deletedRemote,
        adopted: pulled.adopted,
        resurrected: pulled.resurrected,
        deletedLocal: pulled.deletedLocal,
        lastPassAt: new Date().toISOString(),
      })
      if (pushed.pushed || pushed.deletedRemote || pulled.adopted || pulled.resurrected || pulled.deletedLocal) {
        log(
          `pushed=${pushed.pushed} delRemote=${pushed.deletedRemote} ` +
            `adopted=${pulled.adopted} resurrected=${pulled.resurrected} delLocal=${pulled.deletedLocal}`,
        )
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      log(`pass failed — rebuilding pool, retrying in ${POLL_MS}ms: ${reason.slice(0, 160)}`)
      writeStatus({ mode: 'daemon', connected: false, error: reason.slice(0, 300) })
      try {
        await pool.end()
      } catch {
        /* best-effort */
      }
      pool = makePool()
      schemaReady = false
    }
    await new Promise((r) => setTimeout(r, POLL_MS))
  }
}

main().catch((err) => {
  log('fatal:', err instanceof Error ? err.message : err)
  writeStatus({ mode: RESTORE ? 'restore' : 'daemon', connected: false, fatal: String(err).slice(0, 300) })
  process.exit(1)
})
