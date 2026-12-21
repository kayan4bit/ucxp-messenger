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
    if (!rawUrl) {
      throw new Error('[DATABASE] DATABASE_URL must be set when the pg adapter is enabled')
    }
    const max = Number(process.env.DATABASE_CONNECTION_LIMIT ?? (process.env.VERCEL ? 1 : 10))
    return new PrismaClient({
      ...base,
      adapter: new PrismaPg({
        connectionString: runtimeDatabaseUrl(rawUrl),
        max,
        // Pool hardening. node-postgres defaults connectionTimeoutMillis to 0 —
        // wait FOREVER — so one silently-dead pooler socket (network blip, NAT
        // timeout, Supavisor recycle) wedges every DB route while the process
        // stays up: observed live as /api/health timing out at 30s while a
        // no-DB validation answered instantly and the app's pooler sockets sat
        // in SYN-SENT. Bounded waits turn that into a fast, visible failure the
        // platform health probe can act on, and keepAlive + idle recycle stop
        // the dead-socket state from accumulating in the first place.
        connectionTimeoutMillis: Number(process.env.DATABASE_CONNECT_TIMEOUT_MS ?? 15_000),
        idleTimeoutMillis: Number(process.env.DATABASE_IDLE_TIMEOUT_MS ?? 30_000),
        keepAlive: true,
      }),
    })
  }

  return new PrismaClient(
    rawUrl ? { ...base, datasources: { db: { url: runtimeDatabaseUrl(rawUrl) } } } : base,
  )
}

export const db = globalForPrisma.prisma ?? createClient()

// Reuse one Prisma client across Next.js route bundles and hot reloads.
globalForPrisma.prisma = db

/** Connect and verify PostgreSQL before boot hooks or API queries run.
 *  Bounded retries: PgBouncer/supavisor cold accepts and VM network warm-up
 *  can transiently refuse the very first connection — that must not abort a
 *  whole deployment boot (an instrumentation failure kills the process).
 *  The final error is rethrown so real misconfiguration still fails loudly. */
export function ensureDatabaseReady(): Promise<void> {
  if (!globalForPrisma.prismaReady) {
    globalForPrisma.prismaReady = (async () => {
      if (!process.env.DATABASE_URL) {
        throw new Error('[DATABASE] DATABASE_URL must point to the Supabase PostgreSQL database')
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
      throw lastErr
    })()
  }
  return globalForPrisma.prismaReady
}
