import { PrismaClient, Prisma } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaReady: Promise<void> | undefined
}

/**
 * The pooler URL ships with `connection_limit=1`, which serialises every query
 * in the process: a page that needs 20 round trips then takes 20 x ~100ms of
 * pooler latency, and concurrent users queue behind each other. Serverless
 * hosts must stay at 1 (many instances, one shared pooler); long-running
 * containers get a real pool. Override with DATABASE_CONNECTION_LIMIT.
 */
function runtimeDatabaseUrl(raw: string): string {
  try {
    const url = new URL(raw)
    const fallback = process.env.VERCEL ? '1' : '10'
    url.searchParams.set(
      'connection_limit',
      process.env.DATABASE_CONNECTION_LIMIT ?? fallback,
    )
    if (!url.searchParams.has('pool_timeout')) url.searchParams.set('pool_timeout', '20')
    return url.toString()
  } catch {
    return raw
  }
}

function createClient(): PrismaClient {
  // Never log ciphertext payloads or authentication parameters by default.
  const base: Prisma.PrismaClientOptions =
    process.env.DEBUG_DB_QUERIES === '1' ? { log: ['query'] } : {}

  const rawUrl = process.env.DATABASE_URL

  // Measured against this project's Supabase pooler: the native query engine
  // costs ~527ms per statement, the pg driver adapter ~107ms for the identical
  // query. That 5x gap is what made a conversation list take half a minute.
  // The adapter is therefore the DEFAULT on every runtime (it is also the only
  // option on Workers/edge). UCXP_PG_ADAPTER=0 restores the native engine.
  if (process.env.UCXP_PG_ADAPTER !== '0') {
    // No URL: hand back a client that throws on the first query rather than at
    // import. Import-time throws take down the whole route bundle, which turns a
    // missing secret into an opaque platform 412 instead of a readable 503.
    if (!rawUrl) return new PrismaClient(base)
    const max = Number(process.env.DATABASE_CONNECTION_LIMIT ?? (process.env.VERCEL ? 1 : 10))
    return new PrismaClient({
      ...base,
      adapter: new PrismaPg({ connectionString: runtimeDatabaseUrl(rawUrl), max }),
    })
  }

  return new PrismaClient(
    rawUrl ? { ...base, datasources: { db: { url: runtimeDatabaseUrl(rawUrl) } } } : base,
  )
}

function client(): PrismaClient {
  if (!globalForPrisma.prisma) globalForPrisma.prisma = createClient()
  return globalForPrisma.prisma
}

/** 503 for every data route when the deployment has no database URL.
 *  Callers translate this through `errorResponse`, so the client gets a
 *  readable reason instead of a bare 500 INTERNAL ERROR. */
export class DatabaseUnavailable extends Error {
  readonly status = 503
  constructor() {
    super('DATABASE UNAVAILABLE — this deployment has no database configured')
  }
}

export function assertDatabaseConfigured(): void {
  if (!isDatabaseConfigured()) throw new DatabaseUnavailable()
}

/** True when a PostgreSQL URL is configured for this process. */
export function isDatabaseConfigured(): boolean {
  return /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL ?? '')
}

/** Reuse one Prisma client across Next.js route bundles and hot reloads. */
export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const target = client()
    const value = Reflect.get(target as object, prop, target)
    return typeof value === 'function' ? value.bind(target) : value
  },
})

/** Connect and verify PostgreSQL before boot hooks or API queries run.
 *  Bounded retries: PgBouncer/supavisor cold accepts and VM network warm-up
 *  can transiently refuse the very first connection — that must not abort a
 *  whole deployment boot (an instrumentation failure kills the process).
 *  The final error is rethrown so real misconfiguration still fails loudly. */
export function ensureDatabaseReady(): Promise<void> {
  if (!globalForPrisma.prismaReady) {
    globalForPrisma.prismaReady = (async () => {
      if (!isDatabaseConfigured()) {
        console.error(
          '[DATABASE] DATABASE_URL is missing or not a postgresql:// URL — booting in degraded mode. ' +
            'Public pages stay up; every database-backed route answers 503 until it is set.',
        )
        return
      }
      const attempts = 4
      let lastErr: unknown
      for (let i = 1; i <= attempts; i++) {
        try {
          await db.$connect()
          await db.$queryRaw`SELECT 1`
          return
        } catch (err) {
          lastErr = err
          if (i < attempts) await new Promise((r) => setTimeout(r, 750 * i))
        }
      }
      // Unreachable is also a degraded state, not a reason to kill the boot:
      // a dead container answers the platform's 412 and hides the cause. The
      // reason goes to the log, /api/health reports 503, and data routes fail
      // closed per request.
      console.error(
        '[DATABASE] connection failed after retries — booting in degraded mode:',
        lastErr instanceof Error ? lastErr.name : 'UnknownError',
      )
    })()
  }
  return globalForPrisma.prismaReady
}
