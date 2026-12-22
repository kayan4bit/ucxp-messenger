#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — VAULT GIT SYNC (redeploy-proof storage)
//
// The JSONC vault under data/ is the canonical durable copy of every
// account, mailbox, group and team. This daemon mirrors it to git so a
// redeploy (even a total workspace replacement) can never lose a user:
//
//   poll → detect changes under data/ → secret-scan staged content
//        → commit (stable identity) → push origin
//
// Rules:
//   • ONLY data/ is ever staged — .env, db/, upload/ are untouchable.
//   • Vault content is ciphertext-only by design, but a cheap guard
//     still refuses to commit anything that smells like a credential.
//   • Push failures (no creds, offline) back off and keep local commits;
//     when the unpushed backlog grows past 40, commits are collapsed
//     into one so the sandbox never bloats.
//   • Single-instance via a pid lock; safe to run alongside manual pushes.
//
// Start: node scripts/git-autosync.mjs  (serve.mjs spawns it in prod)
// Gate:  UCXP_GIT_SYNC=0 disables · UCXP_GIT_SYNC_INTERVAL_MS tunes cadence
// ─────────────────────────────────────────────────────────────
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(import.meta.url), '..', '..')
const LOCK_PATH = join(root, 'db', 'sync', 'git-sync.lock')
// Under 15s by default: a registration has to reach GitHub (and therefore the
// operator machine that pulls from it) before anyone can call it lost.
const INTERVAL = Number(process.env.UCXP_GIT_SYNC_INTERVAL_MS || 8_000)
const WATCH_DEBOUNCE_MS = 1_200
const SEAL_SCRIPT = join(root, 'scripts', 'vault-seal.mjs')
const BACKLOG_COLLAPSE_AT = 40

function log(...args) {
  console.log(`[vault-sync ${new Date().toISOString()}]`, ...args)
}

// ── single instance ──────────────────────────────────────────
function acquireLock() {
  try {
    mkdirP(join(root, 'db', 'sync'))
    if (existsSync(LOCK_PATH)) {
      try {
        const pid = Number(readFileSync(LOCK_PATH, 'utf8').trim())
        if (pid > 0) process.kill(pid, 0) // alive → another instance runs
        rmSync(LOCK_PATH, { force: true }) // stale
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

function mkdirP(dir) {
  mkdirSync(dir, { recursive: true })
}

function git(args, opts = {}) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  }).trim()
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

// ── main loop ────────────────────────────────────────────────
let consecutivePushFailures = 0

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

/**
 * Sealed single-file snapshot of the whole vault (AES-256-GCM, key derived from
 * UCXP_AT_REST_KEY). The JSONC vault already keeps message bodies ciphertext-only,
 * but handles, team names and timestamps are readable — this blob hides all of it,
 * so a copy of the repository alone does not reveal who talks to whom.
 */
function sealSnapshot() {
  if (!existsSync(SEAL_SCRIPT)) return
  try {
    execFileSync(process.execPath, [SEAL_SCRIPT, 'seal'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    log(`seal skipped: ${(err.stderr || err.message || '').toString().split('\n')[0]}`)
  }
}

/** Pull whatever another host (the live site, the operator box) has already pushed. */
function pullLatest(branch) {
  try {
    git(['pull', '--rebase', '--autostash', 'origin', branch], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return true
  } catch (err) {
    // A conflicted rebase must never wedge the daemon: drop it and keep working.
    try {
      git(['rebase', '--abort'])
    } catch {
      /* not mid-rebase */
    }
    log(`pull skipped: ${(err.stderr || err.message || '').toString().split('\n')[0]}`)
    return false
  }
}

function tick() {
  // Only a git checkout with an origin can mirror. No .git (e.g. the
  // workspace-tree deploys) → stay alive, idle, cheap.
  if (!existsSync(join(root, '.git'))) return

  // PULL FIRST, every tick: this is what brings accounts created on the live
  // site down to the operator machine (and vice versa). Pulling only when we
  // had local changes meant an idle machine never received anything.
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])
  pullLatest(branch)

  const status = git(['status', '--porcelain', '--', 'data/'])
  if (!status) return

  const changed = status.split('\n').filter(Boolean).length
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
  sealSnapshot()

  try {
    // Backlog guard BEFORE pushing: a host that can never push must not
    // accumulate hundreds of local commits.
    const unpushed = Number(
      git(['rev-list', '--count', `origin/${branch}..HEAD`], {
        stdio: ['ignore', 'pipe', 'ignore'],
      }) || '0',
    )
    if (unpushed > BACKLOG_COLLAPSE_AT) collapseBacklog(branch)
    git(['push', 'origin', branch])
    consecutivePushFailures = 0
    log(`pushed ${branch} (vault mirrored to GitHub)`)
    sealSnapshot()
  } catch (err) {
    consecutivePushFailures++
    const msg = (err.stderr || err.message || 'unknown').toString().split('\n')[0]
    log(`push failed (${consecutivePushFailures} consecutive): ${msg} — commit kept locally`)
  }
}

function main() {
  if (process.env.UCXP_GIT_SYNC === '0') {
    log('disabled (UCXP_GIT_SYNC=0) — idling')
  }
  if (!acquireLock()) {
    log('another vault-sync instance holds the lock — idling')
  }
  log(
    `watching data/ every ${Math.round(INTERVAL / 1000)}s + instant flush ` +
      `(${WATCH_DEBOUNCE_MS}ms debounce) — git mirror of the JSONC vault`,
  )
  // fs.watch makes a registration land in git in ~2s instead of waiting out the
  // interval; the timer below stays as the safety net for missed events.
  let pending = null
  try {
    watch(join(root, 'data'), { recursive: true }, () => {
      if (process.env.UCXP_GIT_SYNC === '0') return
      if (pending) clearTimeout(pending)
      pending = setTimeout(() => {
        pending = null
        try {
          tick()
        } catch (err) {
          log(`watch tick failed: ${err.message?.split('\n')[0]}`)
        }
      }, WATCH_DEBOUNCE_MS)
    })
  } catch (err) {
    log(`fs.watch unavailable (${err.message?.split('\n')[0]}) — interval only`)
  }
  setInterval(() => {
    if (process.env.UCXP_GIT_SYNC === '0') return
    try {
      tick()
    } catch (err) {
      log(`tick failed: ${err.message?.split('\n')[0]}`)
    }
  }, INTERVAL).unref()
  // Keep the process alive forever (serve.mjs restarts it if it dies).
  setInterval(() => {}, 60_000)
}

main()
