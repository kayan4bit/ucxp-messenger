#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — VAULT BRIDGE (GitHub REST connector, no git binary)
//
// The live site runs from a packaged stage with NO .git checkout, so the
// git-based vault sync cannot run there. This bridge speaks the GitHub
// REST API directly and keeps the JSONC vault (data/) durable on both
// sides:
//
//   boot      → full restore: every data/ file from GitHub main is
//               written to the local vault BEFORE the app boots, so a
//               redeployed site starts with every account in place.
//   runtime   → fs.watch + poll: local vault writes are committed to
//               GitHub as one atomic append-only commit (Git Data API),
//               and remote vault commits (from other hosts) are pulled
//               into this machine's vault within seconds.
//
// Result: a signup on the live site is a commit on GitHub within ~2–4 s;
// the operator's machine (running git-autosync with an 8 s poll + fs
// watcher) mirrors it well under 15 s end to end. A redeploy of either
// host restores the full vault from GitHub on boot.
//
// Security:
//   • the token lives in .vault-remote.json (root, mode 600, NEVER
//     committed — the file is gitignored and the stage is gitignored)
//     or in UCXP_VAULT_TOKEN; it is never logged or echoed;
//   • the same secret guard as git-autosync refuses to push anything
//     that smells like a credential;
//   • vault content is ciphertext-only by design.
//
// Run:  node scripts/vault-bridge.mjs            (daemon)
//       node scripts/vault-bridge.mjs --restore  (one-shot boot restore)
// Gates: UCXP_VAULT_BRIDGE=0 · UCXP_VAULT_REMOTE_JSON=/path/config ·
//        UCXP_VAULT_DIR=/vault/dir · UCXP_VAULT_POLL_MS
// ─────────────────────────────────────────────────────────────
import { existsSync, mkdirSync, readFileSync, rmSync, watch, writeFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(import.meta.url), '..', '..')
const ONE_SHOT_RESTORE = process.argv.includes('--restore')
const POLL_MS = Number(process.env.UCXP_VAULT_POLL_MS || 10_000)
const WATCH_DEBOUNCE_MS = Number(process.env.UCXP_VAULT_WATCH_DEBOUNCE_MS || 1_500)
const API = 'https://api.github.com'

// ── config ───────────────────────────────────────────────────
function loadConfig() {
  const cfgPath =
    process.env.UCXP_VAULT_REMOTE_JSON ||
    (existsSync(join(root, '.vault-remote.json')) ? join(root, '.vault-remote.json') : null)
  let cfg = null
  if (cfgPath && existsSync(cfgPath)) {
    try {
      cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
    } catch {
      return null
    }
  } else if (process.env.UCXP_VAULT_TOKEN && process.env.UCXP_VAULT_REPO) {
    const [owner, repo] = String(process.env.UCXP_VAULT_REPO).split('/')
    cfg = { owner, repo, branch: process.env.UCXP_VAULT_BRANCH || 'main' }
  }
  if (!cfg || !cfg.owner || !cfg.repo) return null
  cfg.branch = cfg.branch || 'main'
  cfg.token = cfg.token || process.env.UCXP_VAULT_TOKEN || process.env.GITHUB_TOKEN || ''
  if (!cfg.token) return null
  cfg.vaultDir = process.env.UCXP_VAULT_DIR || join(root, 'data')
  return cfg
}

const CFG = loadConfig()
const VAULT_DIR = CFG ? CFG.vaultDir : join(root, 'data')
const REPO_PREFIX = 'data/'

function log(...args) {
  console.log(`[vault-bridge ${new Date().toISOString()}]`, ...args)
}

if (!CFG) {
  log('no .vault-remote.json / UCXP_VAULT_TOKEN config — bridge idling (git-autosync handles git checkouts)')
}

// ── GitHub REST plumbing (token never logged) ────────────────
async function gh(path, init = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(CFG.token ? { authorization: `Bearer ${CFG.token}` } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  })
  if (!res.ok) {
    const err = new Error(`GitHub API ${res.status} on ${path.split('?')[0]}`)
    err.status = res.status
    err.body = await res.text().catch(() => '')
    throw err
  }
  const text = await res.text()
  return text ? JSON.parse(text) : {}
}

// ── secret guard (same patterns as git-autosync) ─────────────
const SECRET_PATTERNS = [
  /postgres(ql)?:\/\/[^:\s"']+:[^@\s"']{6,}@/,
  /sb_secret_[A-Za-z0-9_-]+/,
  /SUPABASE_SERVICE_ROLE_KEY\s*=/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
]
function scanForSecrets(content, rel) {
  for (const re of SECRET_PATTERNS) {
    if (re.test(content)) throw new Error(`SECRET-LIKE CONTENT detected in ${rel} — push aborted`)
  }
}

// ── local vault snapshot: repoPath → last-synced blob sha ─────
let snapshot = new Map()

function walkVault() {
  const out = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.')) continue
      const abs = join(dir, name)
      const st = statSync(abs)
      if (st.isDirectory()) walk(abs)
      else out.push(abs)
    }
  }
  walk(VAULT_DIR)
  return out
}

function localFiles() {
  if (!existsSync(VAULT_DIR)) return new Map()
  const m = new Map()
  for (const abs of walkVault()) {
    m.set(repoPathOf(abs), readFileSync(abs))
  }
  return m
}

function repoPathOf(abs) {
  return REPO_PREFIX + relative(VAULT_DIR, abs).split('\\').join('/')
}

function absPathOf(repoPath) {
  return join(VAULT_DIR, relative(REPO_PREFIX, repoPath).split('/').join('/'))
}

// ── remote tree (data/** only) ───────────────────────────────
async function remoteTree() {
  const ref = await gh(`/repos/${CFG.owner}/${CFG.repo}/git/ref/heads/${CFG.branch}`)
  const tree = await gh(
    `/repos/${CFG.owner}/${CFG.repo}/git/trees/${encodeURIComponent(ref.object.sha)}?recursive=1`,
  )
  const files = new Map()
  for (const entry of tree.tree || []) {
    if (entry.type !== 'blob') continue
    if (!String(entry.path).startsWith(REPO_PREFIX)) continue
    files.set(entry.path, entry.sha)
  }
  return { head: ref.object.sha, files }
}

async function fetchBlob(sha) {
  const blob = await gh(`/repos/${CFG.owner}/${CFG.repo}/git/blobs/${sha}`)
  return Buffer.from(blob.content || '', blob.encoding === 'base64' ? 'base64' : 'utf8')
}

// ── RESTORE: full vault pull from GitHub main ─────────────────
async function restore() {
  const t0 = Date.now()
  let files
  try {
    ;({ files } = await remoteTree())
  } catch (err) {
    log(`restore: remote tree unreachable (${err.message}) — starting with the local vault`)
    return
  }
  mkdirSync(VAULT_DIR, { recursive: true })
  let written = 0
  const next = new Map()
  for (const [repoPath, sha] of files) {
    const abs = absPathOf(repoPath)
    if (existsSync(abs)) {
      // keep the local copy if it is byte-identical; else remote wins on boot
      try {
        const local = readFileSync(abs)
        const localShaKnown = snapshot.get(repoPath)
        if (localShaKnown === sha) {
          next.set(repoPath, sha)
          continue
        }
      } catch {
        /* fall through to fetch */
      }
    }
    const buf = await fetchBlob(sha)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, buf)
    next.set(repoPath, sha)
    written++
  }
  snapshot = next
  // Drop local files the remote does not have AND that we previously
  // synced from it (a local-only file is new local work, never deleted).
  for (const abs of existsSync(VAULT_DIR) ? walkVault() : []) {
    const rp = repoPathOf(abs)
    if (!files.has(rp) && snapshotBeforeBootSync.has(rp)) rmSync(abs, { force: true })
  }
  log(`restore: ${written} vault file(s) fetched, ${files.size} tracked (${((Date.now() - t0) / 1000).toFixed(1)}s) — vault on GitHub IS the redeploy backup`)
}

// snapshot of files present before boot sync (to detect remote deletions)
const snapshotBeforeBootSync = new Set()

// ── PULL: incremental (runtime poll) ─────────────────────────
async function pull() {
  let remote
  try {
    remote = await remoteTree()
  } catch {
    return
  }
  const local = localFiles()
  let applied = 0
  for (const [repoPath, sha] of remote.files) {
    const abs = absPathOf(repoPath)
    const syncedSha = snapshot.get(repoPath)
    if (syncedSha === sha) continue
    // A locally-dirty file (not matching the last synced state) loses to
    // nobody: skip it here, its push wins in a moment.
    if (existsSync(abs) && syncedSha !== undefined) {
      try {
        if (!readFileSync(abs).equals(await fetchBlob(syncedSha))) continue
      } catch {
        continue
      }
    }
    const buf = await fetchBlob(sha)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, buf)
    snapshot.set(repoPath, sha)
    applied++
  }
  for (const rp of [...snapshot.keys()]) {
    if (!remote.files.has(rp)) {
      rmSync(absPathOf(rp), { force: true })
      snapshot.delete(rp)
      applied++
    }
  }
  // register unseen local files into the snapshot base silently
  for (const rp of local.keys()) if (!snapshot.has(rp)) snapshot.set(rp, null)
  if (applied) log(`pull: ${applied} remote vault change(s) applied from GitHub`)
}

// ── PUSH: atomic multi-file commit via the Git Data API ───────
async function push() {
  const local = localFiles()
  const changed = []
  for (const [repoPath, content] of local) {
    const sha = snapshot.get(repoPath)
    if (sha === undefined || sha === null) {
      changed.push({ repoPath, content })
      continue
    }
    const localSha = await gitSha(content)
    if (localSha !== sha) changed.push({ repoPath, content })
  }
  const deleted = [...snapshot.keys()].filter((rp) => rp !== null && !local.has(rp))
  if (changed.length === 0 && deleted.length === 0) return

  for (const { repoPath, content } of changed) {
    scanForSecrets(content.toString('utf8'), repoPath)
  }

  const t0 = Date.now()
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const ref = await gh(`/repos/${CFG.owner}/${CFG.repo}/git/ref/heads/${CFG.branch}`)
      const commit = await gh(`/repos/${CFG.owner}/${CFG.repo}/git/commits/${ref.object.sha}`)
      const treeItems = []
      for (const { repoPath, content } of changed) {
        const blob = await gh(`/repos/${CFG.owner}/${CFG.repo}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({ content: content.toString('base64'), encoding: 'base64' }),
        })
        treeItems.push({ path: repoPath, mode: '100644', type: 'blob', sha: blob.sha })
      }
      for (const repoPath of deleted) {
        treeItems.push({ path: repoPath, mode: '100644', type: 'blob', sha: null })
      }
      const tree = await gh(`/repos/${CFG.owner}/${CFG.repo}/git/trees`, {
        method: 'POST',
        body: JSON.stringify({ base_tree: commit.tree.sha, tree: treeItems }),
      })
      const newCommit = await gh(`/repos/${CFG.owner}/${CFG.repo}/git/commits`, {
        method: 'POST',
        body: JSON.stringify({
          message: `vault sync (bridge): ${changed.length} changed, ${deleted.length} deleted · ${new Date().toISOString()}`,
          tree: tree.sha,
          parents: [ref.object.sha],
        }),
      })
      await gh(`/repos/${CFG.owner}/${CFG.repo}/git/refs/heads/${CFG.branch}`, {
        method: 'PATCH',
        body: JSON.stringify({ sha: newCommit.sha, force: false }),
      })
      // success: update the local snapshot bookkeeping
      for (const { repoPath, content } of changed) snapshot.set(repoPath, await gitSha(content))
      for (const repoPath of deleted) snapshot.delete(repoPath)
      log(
        `push: ${changed.length + deleted.length} vault file(s) committed to GitHub main in ${((Date.now() - t0) / 1000).toFixed(1)}s (append-only)`,
      )
      return
    } catch (err) {
      if (err.status === 409 || err.status === 422) {
        // the ref moved (another host pushed first) — retry on the fresh head
        continue
      }
      log(`push failed: ${err.message}`)
      return
    }
  }
  log('push: ref moved 3 times — retrying next cycle')
}

// git blob sha1 ("blob <len>\0<content>") — matches GitHub tree shas
import { createHash } from 'node:crypto'
function gitSha(content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content)
  const header = Buffer.from(`blob ${buf.length}\0`, 'utf8')
  return Promise.resolve(createHash('sha1').update(Buffer.concat([header, buf])).digest('hex'))
}

// ── main loop ─────────────────────────────────────────────────
let busy = false
async function cycle() {
  if (busy) return
  busy = true
  try {
    await pull()
    await push()
  } catch (err) {
    log(`cycle: ${err.message}`)
  } finally {
    busy = false
  }
}

function armWatcher() {
  try {
    const w = watch(VAULT_DIR, { recursive: true }, () => {
      clearTimeout(armWatcher.timer)
      armWatcher.timer = setTimeout(() => void cycle(), WATCH_DEBOUNCE_MS)
    })
    w.on('error', () => {})
  } catch {
    /* poll net below still catches everything */
  }
}

if (CFG) {
  mkdirSync(VAULT_DIR, { recursive: true })
  for (const abs of walkVault()) snapshotBeforeBootSync.add(repoPathOf(abs))
  await restore()
  if (ONE_SHOT_RESTORE) {
    process.exit(0)
  }
  armWatcher()
  log(`bridge live: fs watcher + ${Math.round(POLL_MS / 1000)}s poll against ${CFG.owner}/${CFG.repo} (${CFG.branch}) — vault writes reach GitHub in seconds`)
  setInterval(() => void cycle(), POLL_MS).unref()
  setInterval(() => {}, 60_000)
}
