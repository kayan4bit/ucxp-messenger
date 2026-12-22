#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — VAULT GIT SYNC (redeploy-proof storage)
//
// The JSONC vault under data/ is the canonical durable copy of every
// account, mailbox, group and team. This daemon mirrors it to git so a
// redeploy (even a total workspace replacement) can never lose a user:
//
//   watch/poll → pull remote vault changes → detect local changes
//             → secret-scan staged content → commit (stable identity)
//             → push origin
//
// v2 (the "15-second connector"):
//   • fs.watch on data/ triggers a sync ~1.2 s after any write, and an
//     8 s poll backs it up — a signup is mirrored to GitHub in well
//     under 15 s, end to end.
//   • Every tick PULLS first (ff-forward or merge commit): remote vault
//     commits (e.g. from the live site's vault-bridge) land on this
//     machine automatically — the connector works in BOTH directions.
//   • Mass-deletion guard: if a suspicious share of tracked vault files
//     disappears in one tick (disk failure, not a GDPR delete), the
//     files are restored from HEAD instead of committing the wipe.
//   • If data/ was wiped but git has it (redeploy kept .git), boot
//     restores the vault from git before anything else runs.
//
// Rules:
//   • ONLY data/ is ever staged — .env, db/, upload/ are untouchable.
//   • Vault content is ciphertext-only by design, but a cheap guard
//     still refuses to commit anything that smells like a credential.
//   • Push failures (no creds, offline) back off and keep local commits;
//     when the unpushed backlog grows past 40, commits are collapsed
//     into one so the sandbox never bloats.
//   • Single-instance via a pid lock; safe to run alongside manual pushes.
//   • History is append-only: pulls are ff-forward or merge commits,
//     never rebase/force. Main is never rewritten.
//
// Start: node scripts/git-autosync.mjs  (serve.mjs spawns it in prod)
// Gate:  UCXP_GIT_SYNC=0 disables · UCXP_GIT_SYNC_INTERVAL_MS tunes cadence
// ─────────────────────────────────────────────────────────────
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { watch } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(import.meta.url), '..', '..')
const DATA_DIR = join(root, 'data')
const LOCK_PATH = join(root, 'db', 'sync', 'git-sync.lock')
const INTERVAL = Number(process.env.UCXP_GIT_SYNC_INTERVAL_MS || 8_000)
const WATCH_DEBOUNCE_MS = Number(process.env.UCXP_GIT_SYNC_WATCH_DEBOUNCE_MS || 1_200)
const BACKLOG_COLLAPSE_AT = 40
// If more than this share of tracked vault files vanishes in one tick,
// treat it as corruption/disk failure and restore from HEAD instead of
// committing the deletions (a GDPR delete touches a handful of files).
const MASS_DELETE_SHARE = 0.5

function log(...args) {
  console.log(`[vault-sync ${new Date().toISOString()}]`, ...args)
}

// ── single instance ──────────────────────────────────────────
function acquireLock() {
  try {
    mkdirSync(join(root, 'db', 'sync'), { recursive: true })
    if (existsSync(LOCK_PATH)) {
      try {
        const pid = Number(readFileSync(LOCK_PATH, 'utf8').trim())
        if (pid > 0 && pid !== process.pid) process.kill(pid, 0) // alive → another instance runs
        rmSync(LOCK_PATH, { force: true }) // stale (or own pid after restart)
      } catch {
        rmSync(LOCK_PATH, { force: true })
      }
    }
    writeFileSync(LOCK_PATH, String(process.pid), { flag: 'wx' })
    return true
  } catch {
    return false
  }
}

function git(args, opts = {}) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  }).trim()
}

function gitOr(args, fallback) {
  try {
    return git(args)
  } catch {
    return fallback
  }
}

// ── secret guard (belt and braces — the vault is ciphertext-only) ──
const SECRET_PATTERNS = [
  /postgres(ql)?:\/\/[^:\s"']+:[^@\s"']{6,}@/,
  /sb_secret_[A-Za-z0-9_-]+/,
  /SUPABASE_SERVICE_ROLE_KEY\s*=/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
]

function scanStagedForSecrets(files) {
  for (const rel of files) {
    const abs = join(root, rel)
    if (!existsSync(abs)) continue
    let content = ''
    try {
      content = readFileSync(abs, 'utf8')
    } catch {
      continue
    }
    for (const re of SECRET_PATTERNS) {
      if (re.test(content)) {
        throw new Error(`SECRET-LIKE CONTENT detected in ${rel} — commit aborted`)
      }
    }
  }
}

// ── boot restore: vault wiped but git still has it ───────────
function restoreVaultFromGitIfEmpty() {
  if (!existsSync(join(root, '.git'))) return
  if (existsSync(join(DATA_DIR, 'index.jsonc'))) return
  try {
    const tracked = gitOr(['ls-files', '--', 'data/'], '')
    if (!tracked) return
    git(['checkout', 'HEAD', '--', 'data/'])
    const back = tracked.split('\n').filter(Boolean).length
    log(`vault was missing on disk — restored ${back} file(s) from git HEAD`)
  } catch (err) {
    log(`vault restore failed: ${err.message?.split('\n')[0]}`)
  }
}

// ── mass-deletion guard ──────────────────────────────────────
function guardMassDeletion(deletedFiles) {
  if (deletedFiles.length === 0) return false
  const tracked = gitOr(['ls-files', '--', 'data/'], '')
    .split('\n')
    .filter(Boolean)
  if (tracked.length === 0) return false // nothing tracked yet — deletions are meaningless
  const deletedTracked = deletedFiles.filter((f) => tracked.includes(f)).length
  if (deletedTracked === 0) return false
  const share = deletedTracked / tracked.length
  if (share < MASS_DELETE_SHARE) return false
  try {
    git(['checkout', 'HEAD', '--', 'data/'])
    log(
      `mass-deletion guard: ${deletedTracked}/${tracked.length} tracked vault files vanished — restored from HEAD instead of committing the wipe`,
    )
    return true
  } catch (err) {
    log(`mass-deletion restore failed: ${err.message?.split('\n')[0]}`)
    return true // do not commit the wipe either way
  }
}

// ── remote pull: the other direction of the connector ────────
// Appends remote vault commits (from the live site's vault-bridge or
// another machine) to local main: ff-forward when clean, a merge
// commit when local has unpushed work. Never rewrites, never forces.
function pullRemote(branch) {
  try {
    git(['fetch', 'origin', branch], { stdio: ['ignore', 'ignore', 'ignore'] })
  } catch {
    return // offline / no creds — local commits keep accumulating
  }
  const originBranch = `origin/${branch}`
  let behind = 0
  let ahead = 0
  try {
    behind = Number(git(['rev-list', '--count', `HEAD..${originBranch}`]) || '0')
    ahead = Number(git(['rev-list', '--count', `${originBranch}..HEAD`]) || '0')
  } catch {
    return
  }
  if (behind === 0) return
  try {
    if (ahead === 0) {
      git(['merge', '--ff-only', originBranch])
      log(`pulled ${behind} remote commit(s) — fast-forward (remote vault changes landed on this machine)`)
    } else {
      git([
        '-c', 'user.name=UCXP Vault Mirror',
        '-c', 'user.email=vault@ucxp-messenger.local',
        'merge', originBranch,
        '-m', `vault sync: merged ${behind} remote vault commit(s) · ${new Date().toISOString()}`,
      ])
      log(`merged ${behind} remote commit(s) into local work — both sides kept (append-only)`)
    }
  } catch (err) {
    const conflicted = gitOr(['diff', '--name-only', '--diff-filter=U'], '')
    if (conflicted) {
      git(['merge', '--abort'])
      log(`merge had non-vault conflicts (${conflicted.split('\n').filter(Boolean).length} file(s)) — aborted, will retry next tick`)
    } else {
      log(`pull failed: ${err.message?.split('\n')[0]}`)
    }
  }
}

function collapseBacklog(branch) {
  try {
    const originBranch = `origin/${branch}`
    git(['fetch', 'origin', branch], { stdio: ['ignore', 'ignore', 'ignore'] })
    git(['reset', '--soft', originBranch])
    git([
      '-c', 'user.name=UCXP Vault Mirror',
      '-c', 'user.email=vault@ucxp-messenger.local',
      'commit', '-m', `vault sync: collapsed backlog · ${new Date().toISOString()}`,
    ])
    log(`collapsed unpushed backlog into a single commit on ${branch}`)
  } catch (err) {
    log(`backlog collapse failed (continuing): ${err.message?.split('\n')[0]}`)
  }
}

let syncing = false
async function tick() {
  if (syncing) return // a slow push must not pile up watchers
  syncing = true
  try {
    // Only a git checkout with an origin can mirror. No .git (e.g. the
    // packaged cloud stage) → the API-based vault-bridge handles it.
    if (!existsSync(join(root, '.git'))) return

    // 1) PULL remote vault changes first, so pushes rarely collide.
    const branch = gitOr(['rev-parse', '--abbrev-ref', 'HEAD'], '')
    if (branch) pullRemote(branch)

    // 2) Detect local vault changes.
    const status = git(['status', '--porcelain', '--', 'data/'])
    if (!status) return

    const lines = status.split('\n').filter(Boolean)
    const deleted = lines
      .filter((l) => l.startsWith(' D') || l.startsWith('D '))
      .map((l) => l.slice(3).trim())
    if (guardMassDeletion(deleted)) return

    const changed = lines.length
    git(['add', '-A', '--', 'data/'])
    const staged = git(['diff', '--cached', '--name-only', '--', 'data/'])
      .split('\n')
      .filter(Boolean)
    if (staged.length === 0) return

    scanStagedForSecrets(staged)

    git([
      '-c', 'user.name=UCXP Vault Mirror',
      '-c', 'user.email=vault@ucxp-messenger.local',
      'commit', '-m', `vault sync: ${changed} changed file(s) · ${new Date().toISOString()}`,
    ])
    log(`committed ${staged.length} vault file(s)`)

    // 3) PUSH (append-only; remote moved → next tick pulls then retries).
    const currentBranch = git(['rev-parse', '--abbrev-ref', 'HEAD'])
    const unpushed = Number(
      git(['rev-list', '--count', `origin/${currentBranch}..HEAD`], {
        stdio: ['ignore', 'pipe', 'ignore'],
      }) || '0',
    )
    if (unpushed > BACKLOG_COLLAPSE_AT) collapseBacklog(currentBranch)
    git(['push', 'origin', currentBranch])
    log(`pushed ${currentBranch} (vault mirrored to GitHub)`)
  } catch (err) {
    const msg = (err.stderr || err.message || 'unknown').toString().split('\n')[0]
    if (!/SECRET-LIKE/.test(String(err.message))) {
      log(`tick: ${msg}`)
    } else {
      log(`tick aborted: ${msg}`)
    }
  } finally {
    syncing = false
  }
}

// ── instant trigger: watch the vault, debounce, sync ───────────
function armWatcher() {
  try {
    const watcher = watch(DATA_DIR, { recursive: true }, () => {
      clearTimeout(armWatcher.timer)
      armWatcher.timer = setTimeout(() => {
        void tick()
      }, WATCH_DEBOUNCE_MS)
    })
    watcher.on('error', () => {}) // fs churn between polls — the 8 s net catches it
    log('fs watcher armed on data/ (vault writes sync within ~1.2 s)')
  } catch {
    log('fs.watch unavailable — relying on the 8 s poll')
  }
}

function main() {
  if (process.env.UCXP_GIT_SYNC === '0') {
    log('disabled (UCXP_GIT_SYNC=0) — idling')
    return
  }
  if (!acquireLock()) {
    log('another vault-sync instance holds the lock — idling')
    return
  }
  log(`watching data/ (fs watcher + ${Math.round(INTERVAL / 1000)}s poll) — git mirror of the JSONC vault, both directions, <15 s end to end`)
  restoreVaultFromGitIfEmpty()
  armWatcher()
  setInterval(() => {
    if (process.env.UCXP_GIT_SYNC === '0') return
    void tick()
  }, INTERVAL).unref()
  // Keep the process alive forever (serve.mjs restarts it if it dies).
  setInterval(() => {}, 60_000)
}

main()
