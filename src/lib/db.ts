import { PrismaClient, Prisma } from '@prisma/client'
import { defaultDatabaseUrl, dbDir } from '@/lib/paths'
import { mkdirSync } from 'node:fs'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaReady: Promise<void> | undefined
}

// ─────────────────────────────────────────────────────────────
// FILE-FIRST DATABASE — local SQLite, zero external services.
//
// This deployment deliberately dropped Supabase/PostgreSQL. The database
// is a plain file under <root>/db/custom.db and the durable, redeploy-proof
// copy of every entity lives in the JSONC vault under <root>/data/
// (entity-store hydration rebuilds this DB from the vault on boot).
//
// Some hosts (sandbox scaffolds, CI images) export a placeholder
// DATABASE_URL into the environment before Next.js starts, and Next never
// overrides existing variables. If whatever is set is not a SQLite file
// URL, it is REPLACED with the local default — a postgres:// leftover must
// never wedge the boot again; the file vault is the source of truth.
// ─────────────────────────────────────────────────────────────

function ensureSqliteDatabaseUrl(): void {
  const raw = process.env.DATABASE_URL?.trim()
  if (raw && /^file:/.test(raw)) return
  if (raw) {
    // Loud, once: a non-SQLite URL (e.g. a stale postgres:// from an old
    // deployment) is deliberately ignored in favour of the local file.
    console.error(
      `[DATABASE] ignoring DATABASE_URL="${raw.slice(0, 8)}…" — this deployment runs on the local SQLite file store`,
    )
  }
  try {
    mkdirSync(dbDir(), { recursive: true })
  } catch {
    /* best-effort; the engine will surface a real error if the disk is gone */
  }
  process.env.DATABASE_URL = defaultDatabaseUrl()
}
ensureSqliteDatabaseUrl()

function createClient(): PrismaClient {
  const options: Prisma.PrismaClientOptions =
    process.env.DEBUG_DB_QUERIES === '1' ? { log: ['query'] } : {}
  // Never log queries by default (ciphertext payloads, auth parameters).
  return new PrismaClient(options)
}

function client(): PrismaClient {
  if (!globalForPrisma.prisma) globalForPrisma.prisma = createClient()
  return globalForPrisma.prisma
}

/** 503 for every data route when the file store cannot be used.
 *  Callers translate this through `errorResponse`, so the client gets a
 *  readable reason instead of a bare 500 INTERNAL ERROR. */
export class DatabaseUnavailable extends Error {
  readonly status = 503
  constructor() {
    super('DATABASE UNAVAILABLE — the local SQLite store is not readable/writable')
  }
}

export function assertDatabaseConfigured(): void {
  if (!isDatabaseConfigured()) throw new DatabaseUnavailable()
}

/** True once a SQLite file URL is configured for this process. */
export function isDatabaseConfigured(): boolean {
  return /^file:/.test(process.env.DATABASE_URL ?? '')
}

/** Reuse one Prisma client across Next.js route bundles and hot reloads. */
export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const target = client()
    const value = Reflect.get(target as object, prop, target)
    return typeof value === 'function' ? value.bind(target) : value
  },
})

/**
 * Connect and harden SQLite before boot hooks or API queries run.
 * WAL + NORMAL sync give crash-safe writes with real read/write
 * concurrency (dev server + realtime relay hit the same file), and a
 * busy_timeout stops a checkpoint collision from surfacing as an
 * SQLITE_BUSY 500. A failure degrades instead of killing the boot:
 * the reason goes to the log, /api/health reports 503, and data routes
 * fail closed per request. The cached promise is reset so a later
 * caller can retry instead of being poisoned forever.
 */
export function ensureDatabaseReady(): Promise<void> {
  if (!globalForPrisma.prismaReady) {
    globalForPrisma.prismaReady = (async () => {
      if (!isDatabaseConfigured()) {
        console.error('[DATABASE] no SQLite file URL — booting in degraded mode')
        return
      }
      try {
        await db.$connect()
        // journal_mode returns a row; the rest are pragma sets.
        await db.$queryRawUnsafe(`PRAGMA journal_mode=WAL;`)
        await db.$queryRawUnsafe(`PRAGMA synchronous=NORMAL;`)
        await db.$queryRawUnsafe(`PRAGMA foreign_keys=ON;`)
        await db.$queryRawUnsafe(`PRAGMA busy_timeout=5000;`)
        await db.$queryRawUnsafe(`SELECT 1;`)
        return
      } catch (err) {
        globalForPrisma.prismaReady = undefined
        console.error(
          '[DATABASE] SQLite open failed — booting in degraded mode:',
          err instanceof Error ? err.name : 'UnknownError',
        )
      }
    })()
  }
  return globalForPrisma.prismaReady
}
