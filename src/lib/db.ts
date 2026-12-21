import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PrismaClient, Prisma } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { SUPABASE_CA } from '@/lib/supabase-ca'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaReady: Promise<void> | undefined
}

/**
 * Some hosts (sandbox scaffolds, CI images) export a placeholder DATABASE_URL
 * such as `file:/...` into the process environment before Next.js starts.
 * Next loads `.env` AFTER process.env and never overrides existing variables,
 * so the placeholder silently wins and the app then tries to open a TCP
 * connection to `localhost:5432` (or dies in the boot guard) instead of using
 * the real credentials that sit right there in `.env`. The boot guard then
 * kills the container — observed live as a z.ai Space answering 412.
 *
 * This runs once at module init: when DATABASE_URL is absent or not a
 * PostgreSQL URL, the project-root `.env` supplies DATABASE_URL and any
 * server variable that is not already set. Real values in the process
 * environment always win, so platform secret stores stay authoritative.
 */
function ensurePostgresDatabaseUrl(): void {
  if (process.env.DATABASE_URL && /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL)) return
  try {
    const envFile = readFileSync(path.join(process.cwd(), '.env'), 'utf8')
    const vars = ['DATABASE_URL', 'DIRECT_URL', 'UCXP_AT_REST_KEY', 'UCXP_SYNC_TOKEN', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']
    for (const name of vars) {
      const match = envFile.match(new RegExp(`^${name}=(.*)$`, 'm'))
      if (!match) continue
      const value = match[1].trim()
      if (!value) continue
      if (name === 'DATABASE_URL' || !process.env[name]) process.env[name] = value
    }
  } catch {
    // No readable .env — leave the environment untouched; the guards below
    // fail loudly with the original value.
  }
}
ensurePostgresDatabaseUrl()


/**
 * The Supabase poolers (Supavisor, ports 5432/6543) present a certificate
 * chain rooted at the private "Supabase Root 2021 CA", which Node's bundled
 * trust store does not contain. pg >= 8.11 additionally treats
 * `sslmode=require` in a connection string as strict verify-full, so the
 * first pool connection fails with SELF_SIGNED_CERT_IN_CHAIN unless the CA
 * is supplied. NODE_EXTRA_CA_CERTS only helps when set before the process
 * boots, which hosts cannot always guarantee — so we pass the public CA
 * bundle explicitly. Returns undefined for non-Supabase hosts.
 */
function supabaseSsl(rawUrl: string): { ca: string; rejectUnauthorized: true } | undefined {
  try {
    const host = new URL(rawUrl).hostname
    const isSupabase =
      host.endsWith('.pooler.supabase.com') ||
      host.endsWith('.supabase.co') ||
      host.endsWith('.supabase.com')
    return isSupabase ? { ca: SUPABASE_CA, rejectUnauthorized: true } : undefined
  } catch {
    return undefined
  }
}

/**
 * pg-connection-string discards an explicitly-passed `ssl` object whenever a
 * `connectionString` is present (a sslmode in the string also wins over it),
 * so the adapter path parses the URL itself and passes explicit pool params.
 * The native-engine fallback keeps the full URL untouched and follows libpq
 * semantics (require = encrypt, no CA check).
 */
function runtimePoolConfig(raw: string): {
  host: string
  port: number
  user: string
  password: string
  database: string
  ssl?: { ca: string; rejectUnauthorized: true }
} {
  const url = new URL(raw)
  return {
    host: url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, '') || 'postgres'),
    ssl: supabaseSsl(raw),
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
      adapter: new PrismaPg({
        ...runtimePoolConfig(rawUrl),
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
    rawUrl ? { ...base, datasources: { db: { url: rawUrl } } } : base,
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
 *  Free-tier Supabase projects also PAUSE when idle and take 30–90s to resume,
 *  which is longer than a fixed small attempt budget, so the loop is
 *  deadline-based (default 90s, DATABASE_BOOT_DEADLINE_MS overrides) instead
 *  of attempt-based. It still fails loudly afterwards so real
 *  misconfiguration is visible, and the cached promise is reset so a
 *  long-running process can retry later instead of being poisoned forever. */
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
      const deadlineMs = Number(process.env.DATABASE_BOOT_DEADLINE_MS ?? 90_000)
      const started = Date.now()
      let lastErr: unknown
      let attempt = 0
      while (Date.now() - started < deadlineMs) {
        attempt++
        try {
          await db.$connect()
          await db.$queryRaw`SELECT 1`
          return
        } catch (err) {
          lastErr = err
          const elapsed = Date.now() - started
          const backoff = Math.min(750 * attempt, 8_000)
          // A hanging connect must not eat the whole deadline in one wait.
          if (elapsed + backoff >= deadlineMs) break
          await new Promise((r) => setTimeout(r, backoff))
        }
      }
      // Unreachable is also a degraded state, not a reason to kill the boot:
      // a dead container answers the platform's 412 and hides the cause. The
      // reason goes to the log, /api/health reports 503, and data routes fail
      // closed per request. Clearing the marker lets a later caller retry.
      globalForPrisma.prismaReady = undefined
      console.error(
        '[DATABASE] connection failed after retries — booting in degraded mode:',
        lastErr instanceof Error ? lastErr.name : 'UnknownError',
      )
    })()
  }
  return globalForPrisma.prismaReady
}
