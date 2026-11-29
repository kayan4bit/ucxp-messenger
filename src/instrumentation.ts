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
