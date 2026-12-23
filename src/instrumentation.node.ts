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
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import { projectRoot } from '@/lib/paths'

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
    existsSync(join(dirname(script), '.persistence.env')) ||
    existsSync(join(root, '.persistence.env'))
  if (!configured) return

  try {
    const child = spawn(process.execPath, [script], {
      cwd: root,
      detached: true,
      stdio: 'ignore',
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
