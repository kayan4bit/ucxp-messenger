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
import { existsSync, mkdirSync, openSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import { dbDir, projectRoot } from '@/lib/paths'

export async function startVaultDaemons(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') return
  if (process.env.UCXP_VAULT_DAEMONS === '0') return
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

  try {
    const child = spawn(process.execPath, [script], {
      cwd: root,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env, UCXP_VAULT_DAEMONS: '0' },
    })
    child.on('error', () => {
      /* never crash the app over a daemon */
    })
    child.unref()
    console.log(`[VAULT-DAEMONS] pg-vault-bridge supervised (pid ${child.pid ?? '?'})`)
  } catch {
    /* best-effort */
  }
}
