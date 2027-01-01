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

  // SQLite hosts start with a fresh file on a new boot: a missing table
  // is repaired IN-PROCESS from the embedded from-empty DDL (generated from
  // prisma/schema.prisma by scripts/gen-db-bootstrap.mjs) and then verified
  // again. The remote PostgreSQL store is schema-managed (prisma db push /
  // migrate deploy) and never needs embedded DDL — attempting it would just
  // throw Postgres syntax errors, so the bootstrap is SQLite-only now.
  const { databaseProvider } = await import('@/lib/db')
  if (databaseProvider() === 'postgres') {
    try {
      await db.$queryRaw`SELECT "id" FROM "User" LIMIT 0`
    } catch {
      console.error(
        '[DATABASE] PostgreSQL schema is missing — run `prisma db push` (or set UCXP_AUTO_MIGRATE=1) before serving data routes.',
      )
    }
    // TOTP replay guard (2026-12-30): back-fill the last-used-step column
    // on stores created before the migration (Postgres-only, idempotent).
    try {
      await db.$executeRawUnsafe(
        'ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "totpLastStep" INTEGER',
      )
    } catch {
      /* read-only replica / managed schema — prisma migrate deploy owns it */
    }
  } else {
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
    const { restoreSealedVaultIfEmpty } = await import('@/lib/vault-boot')
    restoreSealedVaultIfEmpty()
  } catch (err) {
    console.error('[VAULT] boot wiring failed:', err)
  }
  // FILE-FIRST HYDRATION (SQLite only): a fresh SQLite file rebuilds its rows
  // from the JSONC vault on boot. The hosted PostgreSQL store is DURABLE —
  // its rows already survive redeploys — so re-creating rows from the (older,
  // packaged) vault there would resurrect accounts and teams that were
  // deleted on the live site. Hydrate only when the local file is the store.
  if (databaseProvider() !== 'postgres') {
    // DATA-SAFETY GUARD (2027-01-01): a production host must never recreate
    // accounts from the packaged vault snapshot by accident — a fresh SQLite
    // file plus a stale snapshot is exactly how a deploy "loses" every newer
    // account. Only an explicit, deliberate seeded install may hydrate.
    if (process.env.NODE_ENV === 'production' && process.env.UCXP_ALLOW_VAULT_HYDRATION !== '1') {
      console.warn(
        '[ENTITY-STORE] packaged-vault hydration skipped in production (set UCXP_ALLOW_VAULT_HYDRATION=1 only for a deliberate seeded install)',
      )
    } else {
      try {
        const { hydrateFromDisk } = await import('@/lib/entity-store')
        await hydrateFromDisk()
      } catch (err) {
        console.error('[ENTITY-STORE] boot hook failed:', err)
      }
    }
  }
  // BOOT TEAM PURGE — slugs in BOOT_PURGE_TEAM_SLUGS (see team-purge.ts)
  // are deleted at every boot, AFTER hydration. Runs after hydration on
  // purpose: a team on the purge list must not survive a vault restore
  // (create-only hydration would otherwise resurrect it on every boot).
  // This is how an owner-requested removal ("remove the ucxp team")
  // reaches the live site with the deploy itself — the bridge then
  // tombstones the removed vault files to Postgres automatically.
  try {
    const { purgeBootListedTeams } = await import('@/lib/team-purge')
    const purged = await purgeBootListedTeams()
    if (purged.length > 0) console.log(`[TEAM-PURGE] boot purge removed: ${purged.join(', ')}`)
  } catch (err) {
    console.error('[TEAM-PURGE] boot hook failed:', err)
  }
  try {
    const { bootUploadGc } = await import('@/lib/media-gc')
    bootUploadGc()
  } catch (err) {
    console.error('[MEDIA-GC] boot hook failed:', err)
  }

  // ── VAULT SYNC DAEMON (deployed hosts) ─────────────────────
  // The platform's start script boots the standalone server directly
  // (scripts/serve.mjs is not the entrypoint there), so the vault-sync
  // daemon that keeps live signups durable must be supervised from here —
  // the one hook that runs in EVERY boot (dev, serve.mjs and standalone).
  //  • pg-vault-bridge — mirrors the encrypted vault to Postgres; a
  //                      signup on the live site lands in the database
  //                      within seconds and every redeploy restores it
  //                      before the app boots. Spawns only when the
  //                      Postgres connector is actually configured
  //                      (.persistence.env / UCXP_PG_URL).
  // Never spawns in dev — the workspace watchdog supervises the daemon
  // there, and the workspace disk is already persistent.
  // The node-only implementation lives in instrumentation.node.ts,
  // imported ONLY inside the nodejs branch below: Next eliminates the
  // edge variant of this import, keeping node builtins out of the Edge
  // compile pass (they used to fail it on every dev rebuild).
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      const { startVaultDaemons } = await import('./instrumentation.node')
      await startVaultDaemons()
    } catch (err) {
      console.error('[VAULT-DAEMONS] supervision hook failed:', err)
    }
  }
}
