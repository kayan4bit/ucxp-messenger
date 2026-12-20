// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER server instrumentation — runs once per boot.
// ─────────────────────────────────────────────────────────────

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { db, ensureDatabaseReady } = await import('@/lib/db')
  await ensureDatabaseReady()

  // Deploys apply versioned Prisma migrations before starting the web process.
  try {
    await db.$queryRaw`SELECT "id" FROM "User" LIMIT 0`
  } catch {
    throw new Error(
      '[DATABASE] PostgreSQL is reachable but the schema is missing. Run `npx prisma migrate deploy` before starting the app.',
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
