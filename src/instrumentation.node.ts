// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — node-only half of the boot instrumentation.
//
// This file is ONLY imported from src/instrumentation.ts inside
// `if (process.env.NEXT_RUNTIME === 'nodejs')`. Next replaces that
// env read with a literal per compilation target, so the edge
// variant of instrumentation never follows the import — which keeps
// node:fs / node:path / node:child_process out of the Edge
// compile pass (they used to fail it with "Ecmascript file had
// an error" on every dev rebuild).
// ─────────────────────────────────────────────────────────────
import { existsSync, mkdirSync, openSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import { dbDir, projectRoot } from '@/lib/paths'
import { databaseProvider } from '@/lib/db'

export async function startVaultDaemons(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') return
  if (process.env.UCXP_VAULT_DAEMONS === '0') return
  // POSTGRESQL-PRIMARY HOSTS: the bridge mirrors the encrypted vault to
  // Postgres so accounts survive hosts with ephemeral disks. When the
  // PRIMARY store already IS that remote PostgreSQL (see .persistence.conf
  // / src/lib/db.ts), every account, team and conversation is durable in
  // the database itself — the bridge's vault_objects table no longer
  // exists in that schema, and letting it spawn would just crash-loop.
  if (databaseProvider() === 'postgres') return
  const root = projectRoot()

  // ── PG VAULT BRIDGE (deployed hosts) ────────────────────────
  // The encrypted JSONC vault mirrors to Postgres so accounts,
  // teams and conversations survive hosts with ephemeral disks. The
  // platform start script performs the pre-boot --restore and hands
  // us the script location via UCXP_PG_BRIDGE (the stage package
  // directory may be read-only and distinct from UCXP_PROJECT_ROOT).
  // Spawns only when actually configured: an idle process on a
  // memory-capped host is pure waste.
  const script =
    process.env.UCXP_PG_BRIDGE || join(root, 'scripts', 'pg-vault-bridge.mjs')
  if (!existsSync(script)) return
  const configured =
    !!process.env.UCXP_PG_URL ||
    existsSync(join(dirname(script), '.persistence.conf')) ||
    existsSync(join(root, '.persistence.conf'))
  if (!configured) return

  // The daemon's stdout/stderr land in db/pg-bridge.log — without it
  // a crash on a packaged host is completely invisible (observed:
  // no lock, no status, no reason). The file is readable through
  // /api/internal/persistence-status (redacted).
  let logFd: number | 'ignore' = 'ignore'
  try {
    mkdirSync(dbDir(), { recursive: true })
    logFd = openSync(join(dbDir(), 'pg-bridge.log'), 'a')
  } catch {
    /* best-effort: fall back to silent stdio */
  }

  // ── SUPERVISED SPAWN (crash AND wedge detection) ────────────
  // Two failure modes were observed on the deployed host:
  //   crash  — the daemon dies silently (no log trace) and stays dead
  //            until the next container boot; new signups stop mirroring.
  //   wedge  — the daemon process stays alive but its event loop blocks
  //            forever (status file frozen mid-pass, pid looks healthy).
  // A fire-and-forget detached spawn handles NEITHER. This supervisor
  // keeps a live child handle, respawns after exit with backoff, and
  // kills+respawns when the bridge's status file goes stale — the daemon
  // touches it after EVERY successful pass, so a frozen mtime means a
  // wedged event loop no in-process timer could ever report.
  const statusPath = join(dbDir(), 'pg-bridge-status.json')
  const HEARTBEAT_CHECK_MS = 30_000
  const STALE_MS = 180_000 // daemon poll is 5s; passes take seconds

  let child: ReturnType<typeof spawn> | null = null
  let stopped = false
  let lastSpawnAt = 0

  const spawnBridge = () => {
    if (stopped) return
    lastSpawnAt = Date.now()
    try {
      child = spawn(process.execPath, [script], {
        cwd: root,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env, UCXP_VAULT_DAEMONS: '0' },
      })
      child.on('error', () => {
        /* spawn failure — the exit path schedules the retry */
      })
      child.on('exit', (code) => {
        child = null
        if (stopped) return
        const sinceSpawn = Date.now() - lastSpawnAt
        const delay = sinceSpawn < 5_000 ? 10_000 : 2_000 // backoff on crash loops
        console.warn(
          `[VAULT-DAEMONS] pg-vault-bridge exited (code ${code ?? '?'}) after ${sinceSpawn}ms — respawning in ${delay}ms`,
        )
        setTimeout(spawnBridge, delay).unref()
      })
      console.log(`[VAULT-DAEMONS] pg-vault-bridge supervised (pid ${child.pid ?? '?'})`)
    } catch {
      /* never crash the app over a daemon */
    }
  }

  spawnBridge()

  // Heartbeat check: fresh status mtime = passing; stale = wedged → kill -9.
  const heartbeat = setInterval(() => {
    try {
      if (!child || stopped) return
      const st = statSync(statusPath)
      if (Date.now() - st.mtimeMs > STALE_MS) {
        console.warn('[VAULT-DAEMONS] pg-vault-bridge status stale — killing wedged daemon')
        try {
          child.kill('SIGKILL')
        } catch {
          /* the exit handler respawns */
        }
      }
    } catch {
      /* status file missing right after spawn — give it a cycle */
    }
  }, HEARTBEAT_CHECK_MS)
  heartbeat.unref()
}
