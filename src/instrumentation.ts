// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER server instrumentation — runs once per boot.
// ─────────────────────────────────────────────────────────────

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { db, ensureDatabaseReady } = await import('@/lib/db')
  await ensureDatabaseReady()

  // A seal key that lives on container disk is lost on the next redeploy, and
  // everything sealed with it (remote vault snapshots, TOTP secrets) becomes
  // unreadable. Say it once, loudly, at boot instead of failing later.
  try {
    const { atRestKeySource } = await import('@/lib/at-rest')
    if (atRestKeySource() === 'disk') {
      console.warn(
        '[AT-REST] UCXP_AT_REST_KEY is not set — the seal key is being generated into db/.machine-key. ' +
          'On a host without a persistent disk every sealed value becomes unreadable after a redeploy. ' +
          'Set UCXP_AT_REST_KEY to 64 hex characters (or any strong passphrase) and keep it stable.',
      )
    }
  } catch (err) {
    console.error('[AT-REST] key source check failed:', err)
  }

  // Deploys start with a fresh SQLite file on a new host. A missing table
  // is repaired IN-PROCESS from the embedded from-empty DDL (generated from
  // prisma/schema.prisma by scripts/gen-db-bootstrap.mjs) and then verified
  // again. If that fails, /api/health reports 503 (schema: error) rather
  // than killing the process: a dead container hides the reason behind a
  // platform 412.
  try {
    await db.$queryRaw`SELECT "id" FROM "User" LIMIT 0`
  } catch {
    try {
      const { BOOTSTRAP_STATEMENTS } = await import('@/lib/db-bootstrap')
      for (const stmt of BOOTSTRAP_STATEMENTS) {
        await db.$executeRawUnsafe(stmt)
      }
      console.log('[DATABASE] embedded bootstrap DDL applied to the empty SQLite file')
    } catch (bootErr) {
      console.error(
        '[DATABASE] schema bootstrap failed — data routes will 503 until the schema exists.',
        bootErr instanceof Error ? bootErr.name : '',
      )
    }
  }

  try {
    const { bootDurability } = await import('@/lib/account-durability')
    await bootDurability()
  } catch (err) {
    console.error('[DURABILITY] boot hook failed:', err)
  }
  // A host that runs the standalone server.js (the z.ai Space) never executes
  // scripts/serve.mjs, so the vault has to be restored and mirrored from here.
  try {
    const { restoreSealedVaultIfEmpty, startVaultSync } = await import('@/lib/vault-boot')
    restoreSealedVaultIfEmpty()
    startVaultSync()
  } catch (err) {
    console.error('[VAULT] boot wiring failed:', err)
  }
  try {
    const { hydrateFromDisk } = await import('@/lib/entity-store')
    await hydrateFromDisk()
  } catch (err) {
    console.error('[ENTITY-STORE] boot hook failed:', err)
  }
  try {
    const { bootUploadGc } = await import('@/lib/media-gc')
    bootUploadGc()
  } catch (err) {
    console.error('[MEDIA-GC] boot hook failed:', err)
  }

  // ── VAULT SYNC DAEMONS (deployed hosts) ─────────────────────
  // The platform's start script boots the standalone server directly
  // (scripts/serve.mjs is not the entrypoint there), so the vault-sync
  // daemons that keep live signups durable must be supervised from here —
  // the one hook that runs in EVERY boot (dev, serve.mjs and standalone).
  //  • git-autosync — mirrors data/ to git when the host has a checkout.
  //  • vault-bridge  — GitHub REST connector for packaged stages with no
  //                    .git; restores the vault on boot and mirrors writes.
  // Both daemons hold their own single-instance pid locks, so a double
  // spawn (e.g. alongside serve.mjs) is a no-op. Never spawns in dev —
  // the workspace watchdog supervises the daemons there.
  try {
    await startVaultDaemons()
  } catch (err) {
    console.error('[VAULT-DAEMONS] supervision hook failed:', err)
  }
}

async function startVaultDaemons(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') return
  if (process.env.UCXP_VAULT_DAEMONS === '0') return
  const { existsSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { spawn } = await import('node:child_process')
  const { projectRoot } = await import('@/lib/paths')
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
