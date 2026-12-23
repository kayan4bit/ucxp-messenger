import postgres from '@prisma/orm-postgres/runtime'
import { contractFromJson } from '@prisma/orm-postgres/static'
import type { Contract, Models } from '../prisma/contract'
import contractJson from '../prisma/contract.json'
import service from '../../service.mjs'

// ─────────────────────────────────────────────────────────────
// PRISMA ORM 8 — PostgreSQL client.
//
// The app deploys on Prisma Compute, which provisions a managed
// PostgreSQL database for the service. The client therefore comes from
// the service declaration (service.mjs, wired in module.mjs) via
// service.load() — never from DATABASE_URL, which Compute does not set.
// service.load() caches its result, and it is only called from the lazy
// proxy and ensureDatabaseReady below (never at module scope, so
// `next build` can import every route module without the runtime).
//
// The typed client is constructed here once for its TYPE; at run time
// the client instance comes from the service declaration.
// ─────────────────────────────────────────────────────────────

const contract = contractFromJson<Contract>(contractJson)

function makeTypedClient(url: string) {
  return postgres({ contract, url })
}

/** The Prisma ORM 8 client, as the service declaration's `db` binding supplies it. */
export type DbClient = ReturnType<typeof makeTypedClient>

/** Row types for the contract's models (e.g. `Models.public_User`). */
export type ModelRows = Models

const globalForDb = globalThis as unknown as {
  dbClient: DbClient | undefined
  dbReady: Promise<void> | undefined
}

function client(): DbClient {
  if (!globalForDb.dbClient) {
    // The binding is { url, connection, client, clientWith } — the client is
    // the Prisma ORM 8 client built from the contract.
    const loaded = service.load() as { db: { client: DbClient } }
    globalForDb.dbClient = loaded.db.client
  }
  return globalForDb.dbClient
}

/** 503 for every data route when the database cannot be used.
 *  Callers translate this through `errorResponse`, so the client gets a
 *  readable reason instead of a bare 500 INTERNAL ERROR. Kept for the
 *  error-mapping paths; the Compute database is always provisioned. */
export class DatabaseUnavailable extends Error {
  readonly status = 503
  constructor() {
    super('DATABASE UNAVAILABLE — the database is not readable/writable')
  }
}

export function assertDatabaseConfigured(): void {
  if (!isDatabaseConfigured()) throw new DatabaseUnavailable()
}

/** True — the app's database is provisioned with the service on Compute. */
export function isDatabaseConfigured(): boolean {
  return true
}

/** Reuse one Prisma client across Next.js route bundles and hot reloads.
 *  The service declaration is loaded lazily, on the first request. */
export const db: DbClient = new Proxy({} as DbClient, {
  get(_target, prop) {
    const target = client()
    const value = Reflect.get(target as object, prop, target)
    return typeof value === 'function' ? value.bind(target) : value
  },
})

/**
 * Open and verify the database connection before boot hooks or API queries
 * run. A failure degrades instead of killing the boot: the reason goes to
 * the log, /api/health reports 503, and data routes fail closed per
 * request. The cached promise is reset so a later caller can retry instead
 * of being poisoned forever.
 */
export function ensureDatabaseReady(): Promise<void> {
  if (!globalForDb.dbReady) {
    globalForDb.dbReady = (async () => {
      try {
        await db.execute(db.raw.sql`SELECT 1`.affectedCount().build())
        return
      } catch (err) {
        globalForDb.dbReady = undefined
        console.error(
          '[DATABASE] open failed — booting in degraded mode:',
          err instanceof Error ? err.name : 'UnknownError',
        )
      }
    })()
  }
  return globalForDb.dbReady
}
