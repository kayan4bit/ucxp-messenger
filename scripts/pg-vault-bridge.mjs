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
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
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
// Crash WITH a trace: a silent death left the deployment un-mirrored until
// the next container boot and nobody could tell why (observed live). The
// supervisor in instrumentation.node.ts respawns on any exit.
process.on('uncaughtException', (err) => {
  try { log(`uncaughtException — exiting: ${String(err?.stack || err).slice(0, 400)}`) } catch { /* best-effort */ }
  process.exit(1)
})
process.on('unhandledRejection', (err) => {
  try { log(`unhandledRejection — exiting: ${String(err?.stack || err).slice(0, 400)}`) } catch { /* best-effort */ }
  process.exit(1)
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

// Table override for test isolation (a shared live database means any
// sandbox test otherwise fights the deployed daemon). Strictly validated.
const TABLE = /^[a-z_][a-z0-9_]*$/.test(process.env.UCXP_PG_TABLE || '')
  ? process.env.UCXP_PG_TABLE
  : 'vault_objects'

async function ensureSchema() {
  await pool.query(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    path TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    bytes INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`)
  // TOMBSTONES — deletion must survive the two-way mirror. A plain row
  // delete cannot propagate: a peer that still holds the file re-pushes
  // it and the deleted account RESURRECTS (observed live with a probe
  // account). A tombstone row tells every peer "this vault path is gone
  // by authority of deletion" until a genuine local modification revives it.
  await pool.query(
    `ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS tombstoned BOOLEAN NOT NULL DEFAULT false`,
  )
  await pool.query(
    `ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS tombstoned_at TIMESTAMPTZ`,
  )
}

// Tombstone retention: rows marked deleted are kept 30 days so hosts that
// were offline for weeks still converge, then garbage-collected.
const TOMBSTONE_TTL_DAYS = 30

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

// ── remote-key hygiene ───────────────────────────────────────
// Remote rows are untrusted input: a misconfigured peer (e.g. a stage
// build that nested the vault one level down) can mirror keys prefixed
// with the vault's own directory name, and an attacker-controlled row
// could carry `..` or absolute paths. NOTHING from Postgres is ever
// written outside VAULT_DIR.
const VAULT_TOP_LEVEL = new Set(['users', 'teams', 'groups', 'index.jsonc', 'README.jsonc'])
function safeRelKey(path) {
  if (typeof path !== 'string' || path.length === 0 || path.length > 512) return null
  if (path.includes('\\0') || isAbsolute(path)) return null
  const norm = normalize(path)
  if (norm.startsWith('..') || norm === '..' || norm.startsWith('/') || norm.includes('\\')) return null
  const parts = norm.split('/')
  // Fixed vault schema: only the known top-level families may be written.
  // Anything else (a "data/…" self-mirror from a nested stage copy, an
  // unknown family, a stray probe) is rejected before touching the disk.
  if (parts.length === 1) {
    if (!VAULT_TOP_LEVEL.has(norm)) return null
  } else if (!VAULT_TOP_LEVEL.has(parts[0])) {
    return null
  }
  return norm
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
  const { rows } = await pool.query(
    `SELECT path, sha256, tombstoned FROM ${TABLE}`,
  )
  const remoteSha = new Map(
    rows.filter((r) => !r.tombstoned).map((r) => [r.path, r.sha256]),
  )
  const remoteTombstones = new Set(
    rows.filter((r) => r.tombstoned).map((r) => r.path),
  )
  const state = loadState()
  const known = (state && state.known) || {}
  let pushed = 0
  let deletedRemote = 0
  let skippedUnknown = 0
  let revivals = 0
  for (const [rel, entry] of local) {
    if (remoteTombstones.has(rel) && known[rel] === entry.sha) {
      // A tombstone stands: the file was deleted by authority of another
      // host and this copy is UNCHANGED since we last saw it — pushing it
      // would resurrect a deleted account. Do nothing.
      continue
    }
    if (remoteTombstones.has(rel)) {
      // Locally modified vs what we last saw → a genuine local change:
      // modification revives the path and clears the tombstone.
      scanForSecrets(entry.content, rel)
      await pool.query(
        `INSERT INTO ${TABLE} (path, content, sha256, bytes, updated_at, tombstoned, tombstoned_at)
         VALUES ($1, $2, $3, $4, now(), false, NULL)
         ON CONFLICT (path) DO UPDATE
         SET content = EXCLUDED.content, sha256 = EXCLUDED.sha256,
             bytes = EXCLUDED.bytes, updated_at = now(), tombstoned = false,
             tombstoned_at = NULL`,
        [rel, entry.content, entry.sha, entry.bytes],
      )
      known[rel] = entry.sha
      revivals++
      continue
    }
    if (remoteSha.get(rel) === entry.sha) {
      known[rel] = entry.sha // remember the exact sha we just confirmed
      continue
    }
    scanForSecrets(entry.content, rel) // throws → this pass fails loudly
    await pool.query(
      `INSERT INTO ${TABLE} (path, content, sha256, bytes, updated_at)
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
    // Deletion becomes a TOMBSTONE, not a row delete: peers that still
    // hold the file must converge to "gone", and a tombstone is the only
    // thing that stops their next push from resurrecting it.
    await pool.query(
      `UPDATE ${TABLE}
       SET content = '', sha256 = '', bytes = 0, updated_at = now(),
           tombstoned = true, tombstoned_at = now()
       WHERE path = $1`,
      [path],
    )
    delete known[path]
    deletedRemote++
  }
  // Garbage-collect expired tombstones so the table cannot grow forever.
  try {
    await pool.query(
      `DELETE FROM ${TABLE}
       WHERE tombstoned = true
         AND tombstoned_at < now() - interval '${TOMBSTONE_TTL_DAYS} days'`,
    )
  } catch {
    /* best-effort */
  }
  saveState({ ...state, known })
  return { objects: local.size, pushed, deletedRemote, skippedUnknown, revivals }
}

// ── PULL: Postgres → local vault (two-way mirror) ─────────────
// Remote changes are adopted only when the local copy is unchanged
// since the last pass (known-sha guard) — a locally-dirty file is
// never clobbered; its own push wins instead.
async function pullPass(state) {
  const { rows } = await pool.query(
    `SELECT path, content, sha256 FROM ${TABLE} WHERE tombstoned = false`,
  )
  const remote = new Map(rows.map((r) => [r.path, r]))
  // Tombstones: deletion instructions, NOT data. Every peer must delete its
  // local copy regardless of dirtiness — an account purge has to stick.
  const { rows: tombRows } = await pool.query(
    `SELECT path FROM ${TABLE} WHERE tombstoned = true`,
  )
  const local = walkVault()
  // Seed nextKnown from PRIOR knowledge: a file the app just purged is
  // missing from the disk walk but its deletion must survive into the
  // push pass — rebuilding nextKnown purely from the disk walk used to
  // erase that entry, so the push pass saw "never seen here" and never
  // tombstoned the remote row (the deleted account then resurrected).
  const nextKnown = { ...(state.known || {}) }
  let adopted = 0
  let resurrected = 0
  let deletedLocal = 0
  let tombstoneLocal = 0
  const tombstonedRels = new Set()
  for (const t of tombRows) {
    const rel = safeRelKey(t.path)
    if (!rel) continue
    tombstonedRels.add(rel)
    if (local.has(rel)) {
      try {
        rmSync(join(VAULT_DIR, rel))
        tombstoneLocal++
      } catch {
        /* best-effort */
      }
      local.delete(rel)
    }
    delete nextKnown[rel]
  }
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
    const rel = safeRelKey(path)
    if (!rel || local.has(rel)) continue
    // RESURRECTION CAUSAL GUARD: a row this host ALREADY knew but whose
    // local file is gone is a LOCAL DELETION in flight (the app purged a
    // user) — resurrecting it here would undo the deletion one pass before
    // the push pass tombstones it, and the deleted account would bounce
    // back forever (observed live). Only rows this host has NEVER seen are
    // genuine additions from other hosts.
    if (state.known && rel in state.known) continue
    writeFileAtomic(rel, r.content)
    nextKnown[rel] = r.sha256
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
  // Forget knowledge of paths that exist neither locally nor remotely —
  // nothing left to tombstone or resurrect. Entries for locally-purged
  // files whose remote row still exists are KEPT (deletion in flight).
  for (const rel of Object.keys(nextKnown)) {
    if (!local.has(rel) && !remote.has(rel)) delete nextKnown[rel]
  }
  state.known = nextKnown
  saveState(state)
  return {
    objects: local.size - tombstoneLocal,
    adopted,
    resurrected,
    deletedLocal: deletedLocal + tombstoneLocal,
  }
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
  const { rows } = await pool.query(
    `SELECT path, content, sha256 FROM ${TABLE} WHERE tombstoned = false`,
  )
  // A host with stale local files must converge to the tombstones too.
  const { rows: tombRows } = await pool.query(
    `SELECT path FROM ${TABLE} WHERE tombstoned = true`,
  )
  for (const t of tombRows) {
    const rel = safeRelKey(t.path)
    if (!rel) continue
    try {
      rmSync(join(VAULT_DIR, rel), { force: true })
    } catch {
      /* best-effort */
    }
  }
  const local = walkVault()
  let restored = 0
  let unchanged = 0
  let rejected = 0
  for (const r of rows) {
    const rel = safeRelKey(r.path)
    if (!rel) {
      rejected++
      continue
    }
    const entry = local.get(rel)
    if (entry && entry.sha === r.sha256) {
      unchanged++
      continue
    }
    writeFileAtomic(rel, r.content)
    restored++
  }
  const state = loadState()
  state.known = state.known || {}
  for (const r of rows) {
    const rel = safeRelKey(r.path)
    if (rel) state.known[rel] = r.sha256
  }
  for (const t of tombRows) {
    const rel = safeRelKey(t.path)
    if (rel) delete state.known[rel]
  }
  saveState(state)
  log(`restore complete — ${restored} file(s) written, ${unchanged} already current${rejected ? `, ${rejected} unsafe key(s) rejected` : ''}${tombRows.length ? `, ${tombRows.length} tombstone(s) enforced` : ''}`)
  writeStatus({ mode: 'restore', connected: true, restored, unchanged, rejected, objects: rows.length })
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
        revivals: pushed.revivals,
        adopted: pulled.adopted,
        resurrected: pulled.resurrected,
        deletedLocal: pulled.deletedLocal,
        lastPassAt: new Date().toISOString(),
      })
      if (pushed.pushed || pushed.deletedRemote || pushed.revivals || pulled.adopted || pulled.resurrected || pulled.deletedLocal) {
        log(
          `pushed=${pushed.pushed} delRemote=${pushed.deletedRemote} revivals=${pushed.revivals} ` +
            `adopted=${pulled.adopted} resurrected=${pulled.resurrected} delLocal=${pulled.deletedLocal}`,
        )
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      log(`pass failed — rebuilding pool, retrying in ${POLL_MS}ms: ${reason.slice(0, 160)}`)
      writeStatus({ mode: 'daemon', connected: false, error: reason.slice(0, 300) })
      // pool.end() waits for EVERY connection to be released — a query
      // wedged on a half-dead socket never releases, so an unbounded await
      // here froze the whole daemon while the pid looked perfectly alive
      // (observed on the deployed host). Bound the close; abandon whatever
      // doesn't close in time.
      await Promise.race([
        pool.end().catch(() => undefined),
        new Promise((r) => setTimeout(r, 5_000)),
      ])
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
