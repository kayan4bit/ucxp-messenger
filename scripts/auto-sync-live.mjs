// ─────────────────────────────────────────────────────────────
// LIVE → WORKSPACE AUTO-SYNC DAEMON.
//
// Runs the proven sync-live-db merge on a fixed interval so any
// account created on the LIVE deployment appears in this workspace
// database within a minute — no deploy required, fully automatic:
//
//   live signup ──► ≤ SYNC_INTERVAL later ──► row + tier files + keys
//   arrive here via the same merge rules as the deploy-time hook.
//
// Safety properties (identical to sync-live-db.mjs because it reuses
// that exact merge):
//   • idempotent (upserts, wholesale per-user replaces)
//   • local-only users are KEPT, tombstoned users are never resurrected
//   • live pull failure falls back to the newest snapshot
//   • single-flight: a merge never overlaps itself
//
// Usage:  bun scripts/auto-sync-live.mjs
// Env:    UCXP_SYNC_INTERVAL_MS (default 60000)
//         UCXP_LIVE_URL / UCXP_SYNC_TOKEN (passed through)
// ─────────────────────────────────────────────────────────────
import { spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { openSync, closeSync, unlinkSync, statSync, writeSync, readFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()

// DEFENSIVE PERMS (audit 6-c #9): the platform file-sync has been observed
// reverting secret file modes — re-tighten on every daemon (re)start.
try {
  chmodSync(join(ROOT, 'db', 'sync'), 0o700)
  chmodSync(join(ROOT, 'db', 'sync', 'sync-token'), 0o600)
  chmodSync(join(ROOT, 'db', 'sync', 'vapid.json'), 0o600)
} catch {
  /* best-effort */
}

// ── DAEMON SINGLETON (audit 6-c #8) ─────────────────────────
// Two daemons = two concurrent merges (the per-process "single-flight"
// guard cannot see across processes). The lock is a LIFETIME lock — age
// alone proves nothing. A held lock is broken only when its recorded pid
// is dead OR is alive but is NOT an auto-sync daemon (pid reuse after a
// SIGKILL crash made the old liveness check veto forever).
const DAEMON_LOCK = join(ROOT, 'db', 'sync', 'autosync.lock')
const SELF_MARKER = 'auto-sync-live.mjs'
function holderIsAliveDaemon(pid) {
  try {
    process.kill(pid, 0)
  } catch {
    return false // dead — definitely stale
  }
  try {
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    return cmdline.includes(SELF_MARKER)
  } catch {
    return false // can't verify (or vanished) — treat as stale
  }
}
function acquireDaemonLock() {
  try {
    const fd = openSync(DAEMON_LOCK, 'wx')
    writeSync(fd, String(process.pid))
    closeSync(fd)
    return true
  } catch {
    try {
      let pid = NaN
      try {
        pid = Number(readFileSync(DAEMON_LOCK, 'utf8').trim())
      } catch {
        /* unreadable */
      }
      if (Number.isInteger(pid) && pid > 0 && holderIsAliveDaemon(pid)) {
        return false // a REAL daemon owns the post
      }
      unlinkSync(DAEMON_LOCK)
      return acquireDaemonLock()
    } catch {
      return false
    }
  }
}
if (!acquireDaemonLock()) {
  console.log('[AUTO-SYNC] another daemon already holds db/sync/autosync.lock — exiting')
  process.exit(0)
}
process.on('exit', () => {
  try {
    unlinkSync(DAEMON_LOCK)
  } catch {
    /* not ours */
  }
})

const INTERVAL = Math.max(20_000, Number(process.env.UCXP_SYNC_INTERVAL_MS ?? 60_000))
const STATUS = join(ROOT, 'db', 'sync', 'auto-sync-status.json')
const CHILD = join(ROOT, 'scripts', 'sync-live-db.mjs')

let running = false
let last = { startedAt: null, finishedAt: null, ok: null, code: null, outputTail: '' }

async function runOnce() {
  if (running) return
  running = true
  last.startedAt = new Date().toISOString()
  await new Promise((resolve) => {
    const child = spawn('bun', [CHILD], { cwd: ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d.toString()))
    child.stderr.on('data', (d) => (out += d.toString()))
    child.on('close', (code) => {
      last.finishedAt = new Date().toISOString()
      last.code = code
      last.ok = code === 0
      last.outputTail = out.split('\n').slice(-6).join('\n').trim()
      resolve()
    })
    child.on('error', (err) => {
      last.finishedAt = new Date().toISOString()
      last.code = -1
      last.ok = false
      last.outputTail = err.message
      resolve()
    })
  })
  await writeFile(STATUS, JSON.stringify(last, null, 2), 'utf8').catch(() => {})
  console.log(
    `[AUTO-SYNC] ${last.finishedAt} ok=${last.ok} code=${last.code}\n${last.outputTail}`,
  )
  running = false
}

console.log(`[AUTO-SYNC] daemon up — pulling live → workspace every ${Math.round(INTERVAL / 1000)}s`)
// Boot pull immediately, then steady cadence.
await runOnce()
setInterval(() => void runOnce(), INTERVAL).unref?.()
// Keep the daemon alive forever without busy-waiting.
setInterval(() => {}, 60_000)
