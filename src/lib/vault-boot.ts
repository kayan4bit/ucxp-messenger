import 'server-only'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir, projectRoot } from '@/lib/paths'

// ─────────────────────────────────────────────────────────────
// VAULT BOOT WIRING (deploy-proof accounts)
//
// Two things have to happen on a host that runs `next start` / the standalone
// `server.js` instead of `scripts/serve.mjs` — which is exactly what the z.ai
// Space does, so neither used to happen there:
//
//   1. RESTORE  — if the JSONC vault is empty but a sealed snapshot came down
//                 with the repository, unpack it before the entity store
//                 hydrates. Otherwise a fresh container starts with zero
//                 accounts and every login fails.
//   2. SYNC     — start the vault→git daemon so an account created on the live
//                 site reaches GitHub (and therefore the operator machine)
//                 within seconds, and a redeploy can never outlive it.
//
// Both are idempotent: the restore skips files that already exist, and the
// daemon takes a pid lock so a second instance just idles.
// ─────────────────────────────────────────────────────────────

const SCRIPT_DIRS = ['scripts', join('.next', 'standalone', 'scripts')]

function scriptPath(name: string): string | null {
  for (const dir of SCRIPT_DIRS) {
    const candidate = join(projectRoot(), dir, name)
    if (existsSync(candidate)) return candidate
  }
  return null
}

function vaultLooksEmpty(): boolean {
  const users = join(dataDir(), 'users')
  try {
    return !existsSync(users) || readdirSync(users).length === 0
  } catch {
    return true
  }
}

/** Unpack data/.sealed/latest.ucxp when the workspace came up blank. */
export function restoreSealedVaultIfEmpty(): void {
  if (!vaultLooksEmpty()) return
  const sealScript = scriptPath('vault-seal.mjs')
  const snapshot = join(dataDir(), '.sealed', 'latest.ucxp')
  if (!sealScript || !existsSync(snapshot)) return
  try {
    const res = spawnSync(process.execPath, [sealScript, 'restore'], {
      cwd: projectRoot(),
      encoding: 'utf8',
      timeout: 30_000,
    })
    const line = (res.stdout || res.stderr || '').trim().split('\n').pop()
    console.log(`[VAULT] sealed restore: ${line || `exit ${res.status}`}`)
  } catch (err) {
    console.error('[VAULT] sealed restore failed:', err instanceof Error ? err.message : err)
  }
}

let syncStarted = false

/** Start the vault↔git mirror once per process (production only). */
export function startVaultSync(): void {
  if (syncStarted) return
  if (process.env.NODE_ENV !== 'production') return
  if (process.env.UCXP_GIT_SYNC === '0') return
  if (!existsSync(join(projectRoot(), '.git'))) return
  const syncScript = scriptPath('git-autosync.mjs')
  if (!syncScript) return
  syncStarted = true
  try {
    const child = spawn(process.execPath, [syncScript], {
      cwd: projectRoot(),
      env: process.env,
      detached: true,
      stdio: 'ignore',
    })
    child.unref()
    console.log('[VAULT] git sync daemon started')
  } catch (err) {
    console.error('[VAULT] git sync failed to start:', err instanceof Error ? err.message : err)
  }
}
