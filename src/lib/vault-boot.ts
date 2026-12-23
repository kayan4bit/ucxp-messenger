import 'server-only'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir, projectRoot } from '@/lib/paths'

// ─────────────────────────────────────────────────────────────
// VAULT BOOT WIRING (deploy-proof accounts)
//
// A host that runs `next start` / the standalone `server.js` instead of
// scripts/serve.mjs (which is exactly what the cloud deployment does)
// never executes the serve.mjs pre-boot steps. The Postgres vault bridge
// performs the live restore from the platform start script BEFORE the
// server boots, and instrumentation supervises the sync daemon. What
// remains here is the last-resort local restore: if the JSONC vault is
// empty but a sealed snapshot came down with the package, unpack it
// before the entity store hydrates. Idempotent — files that already
// exist are never overwritten.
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
