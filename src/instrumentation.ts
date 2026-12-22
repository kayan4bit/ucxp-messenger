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
}
