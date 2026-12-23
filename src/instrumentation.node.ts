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
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { projectRoot } from '@/lib/paths'

export async function startVaultDaemons(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') return
  if (process.env.UCXP_VAULT_DAEMONS === '0') return
  const root = projectRoot()

  const daemon = (entry: string, args: string[], label: string) => {
    const script = join(root, 'scripts', entry)
    if (!existsSync(script)) return // artifact without scripts/ — nothing to run
    try {
      const child = spawn(process.execPath, [script, ...args], {
        cwd: root,
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, UCXP_VAULT_DAEMONS: '0' },
      })
      child.on('error', () => {
        /* never crash the app over a daemon */
      })
      child.unref()
      console.log(`[VAULT-DAEMONS] ${label} supervised (pid ${child.pid ?? '?'})`)
    } catch {
      /* best-effort */
    }
  }

  // git checkout present → git mirror; packaged stage → GitHub REST bridge.
  const hasGit = existsSync(join(root, '.git'))
  if (hasGit) {
    daemon('git-autosync.mjs', [], 'git-autosync')
  }
  // The bridge no-ops without a remote config (token/repo), so spawning it
  // on every production host is safe: it only engages when configured.
  daemon('vault-bridge.mjs', [], 'vault-bridge')
}
