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

  // Deploys apply versioned Prisma migrations before starting the web process.
  // A missing schema is reported by /api/health (503, schema: error) rather than
  // killing the process: a dead container hides the reason behind a platform 412.
  try {
    await db.$queryRaw`SELECT "id" FROM "User" LIMIT 0`
  } catch {
    console.error(
      '[DATABASE] schema check failed — run `npx prisma migrate deploy`. Public pages stay up; data routes will 503.',
    )
  }

  try {
    const { bootDurability } = await import('@/lib/account-durability')
    await bootDurability()
  } catch (err) {
    console.error('[DURABILITY] boot hook failed:', err)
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
