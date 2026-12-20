// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER server instrumentation — runs once per boot.
// Fires the ACCOUNT DURABILITY reconcile: replays the hash-chained
// AccountLedger + db/accounts/*.json disk snapshots so every account
// survives updates, migrations and removals (school deployment).
// Then hydrates the ENTITY-STORE tiers (accounts / mailboxes /
// groups) back into SQLite so messages, contacts and groups survive
// even a total DB wipe.
// ─────────────────────────────────────────────────────────────

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // ── SCHEMA BOOTSTRAP (deploy resilience) ────────────────────
  // A fresh deployment host may start with a missing/empty SQLite file:
  // Prisma creates the file but with NO tables — every API call 500s and
  // the durability reconcile below cannot even read its own tables. The
  // embedded DDL (exact from-empty output of the current schema) is
  // applied once when the User table is absent. Idempotent-ish: guarded
  // by the table check, CREATE TABLE IF NOT EXISTS semantics not needed.
  try {
    const { db } = await import('@/lib/db')
    const tables = (await db.$queryRawUnsafe<{ name: string }[]>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('User','AccountLedger')",
    )) as { name: string }[]
    if (tables.length < 2) {
      const { BOOTSTRAP_STATEMENTS } = await import('@/lib/db-bootstrap')
      for (const stmt of BOOTSTRAP_STATEMENTS) {
        await db.$executeRawUnsafe(stmt)
      }
      console.warn(
        `[SCHEMA-BOOTSTRAP] fresh/empty database — applied ${BOOTSTRAP_STATEMENTS.length} DDL statements`,
      )
    }
  } catch (err) {
    console.error('[SCHEMA-BOOTSTRAP] failed:', err)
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
