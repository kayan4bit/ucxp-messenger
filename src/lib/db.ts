import { PrismaClient, Prisma } from '@prisma/client'
import { normalizeDatabaseUrl } from '@/lib/db-url'
import { defaultDatabaseUrl, dbDir, projectRoot } from '@/lib/paths'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaReady: Promise<void> | undefined
}

// ─────────────────────────────────────────────────────────────
// DATABASE — remote PostgreSQL (primary) or local SQLite (fallback).
//
// This deployment runs on a hosted PostgreSQL database (Prisma
// Postgres) configured through DATABASE_URL: every account, team
// and conversation lives in the remote database and survives any
// host loss or redeploy — no volume, no bridge, no snapshot restore.
// The JSONC vault under data/ remains the boot-time seed source:
// entity-store hydration rebuilds any missing rows from it.
//
// If DATABASE_URL is missing (or holds a placeholder left over from
// a scaffold/CI image), the local SQLite file store is used instead
// so the app still boots somewhere writable.
// ─────────────────────────────────────────────────────────────

/** Which database engine DATABASE_URL points at. */
export function databaseProvider(): 'sqlite' | 'postgres' {
  const raw = process.env.DATABASE_URL?.trim() ?? ''
  if (/^postgres(?:ql)?:\/\//.test(raw)) return 'postgres'
  return 'sqlite'
}

function isSupportedUrl(raw: string | undefined): boolean {
  return !!raw && (/^file:/.test(raw) || /^postgres(?:ql)?:\/\//.test(raw))
}

/**
 * The operator's explicit database choice, written by hand into
 * <root>/.persistence.conf (gitignored; the deploy stage ships it).
 * A DATABASE_URL (or legacy UCXP_PG_URL) found there takes priority over
 * anything the host exported into the environment — scaffold images inject
 * placeholder values (a bare `postgres`, or a local file path) and Next.js
 * never overrides an existing process.env entry, so without this read the
 * real remote store would be unreachable on exactly the hosts that need
 * it. Returns null when the file is absent or holds no usable URL.
 */
function readPersistenceConf(): string | null {
  // Test-harness escape hatch: UCXP_LOCAL_DB=1 skips the remote store so
  // suites can run against a disposable local SQLite (tests/_guard.mjs
  // refuses to create data in a remote database — this is the switch that
  // makes such a local run possible on a machine whose .persistence.conf
  // points at production).
  if (process.env.UCXP_LOCAL_DB === '1') return null
  const candidates = [
    join(projectRoot(), '.persistence.conf'),
    join(process.env.UCXP_PROJECT_ROOT || projectRoot(), '.persistence.conf'),
    // Read-only-package hosts (ZCode Sites function runners) flip
    // UCXP_PROJECT_ROOT to the writable $DATA_DIR — the conf still rides
    // in the package dir, which start.sh exports as UCXP_STAGE_DIR.
    join(process.env.UCXP_STAGE_DIR || '', '.persistence.conf'),
  ]
  for (const file of candidates) {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*(?:DATABASE_URL|UCXP_PG_URL)\s*=\s*['"]?([^'"\s]+)['"]?\s*$/)
      if (match && isSupportedUrl(match[1])) return match[1]
    }
  }
  return null
}

function ensureDatabaseUrl(): void {
  // A pooled URL (PgBouncer / Supabase :6543) needs pgbouncer=true or Prisma's
  // prepared statements collide across clients (42P05) and the instance boots
  // degraded. Normalised here so every host works without hand-edited secrets.
  const fromConf = readPersistenceConf()
  if (fromConf) {
    // Explicit operator config wins over scaffold-exported placeholders.
    process.env.DATABASE_URL = normalizeDatabaseUrl(fromConf)
    return
  }
  // DEPLOYMENT FALLBACK (read-only package root): start.sh sources
  // .persistence.conf with `set -a`, so its UCXP_PG_URL reaches us through
  // the ENVIRONMENT even when the conf FILE is unreachable (project root
  // flipped to $DATA_DIR). A real postgres URL in the env beats the local
  // SQLite placeholder that start.sh also exports — without this, a
  // read-only package dir boots the app on SQLite against a postgres
  // schema (Prisma validation error, degraded mode, dead API).
  const fromEnv = process.env.UCXP_PG_URL?.trim()
  if (isSupportedUrl(fromEnv)) {
    process.env.DATABASE_URL = normalizeDatabaseUrl(fromEnv!)
    return
  }
  const raw = process.env.DATABASE_URL?.trim()
  if (isSupportedUrl(raw)) {
    process.env.DATABASE_URL = normalizeDatabaseUrl(raw!)
    return
  }
  if (raw) {
    // Loud, once: a placeholder URL (scaffold leftovers, e.g. a bare
    // `postgres` host without credentials) is deliberately ignored in
    // favour of the local file store.
    console.error(
      `[DATABASE] ignoring unsupported DATABASE_URL="${raw.slice(0, 8)}…" — falling back to the local SQLite file store`,
    )
  }
  try {
    mkdirSync(dbDir(), { recursive: true })
  } catch {
    /* best-effort; the engine will surface a real error if the disk is gone */
  }
  process.env.DATABASE_URL = defaultDatabaseUrl()
}
ensureDatabaseUrl()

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

/** 503 for every data route when no usable store is configured.
 *  Callers translate this through `errorResponse`, so the client gets a
 *  readable reason instead of a bare 500 INTERNAL ERROR. */
export class DatabaseUnavailable extends Error {
  readonly status = 503
  constructor() {
    super(
      databaseProvider() === 'postgres'
        ? 'DATABASE UNAVAILABLE — the remote PostgreSQL store is not reachable'
        : 'DATABASE UNAVAILABLE — the local SQLite store is not readable/writable',
    )
  }
}

export function assertDatabaseConfigured(): void {
  if (!isDatabaseConfigured()) throw new DatabaseUnavailable()
}

/** True once a supported database URL (SQLite file or PostgreSQL) is configured. */
export function isDatabaseConfigured(): boolean {
  return isSupportedUrl(process.env.DATABASE_URL?.trim())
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
 * Connect and harden the store before boot hooks or API queries run.
 *
 * SQLite: WAL + NORMAL sync give crash-safe writes with real read/write
 * concurrency (dev server + realtime relay hit the same file), and a
 * busy_timeout stops a checkpoint collision from surfacing as an
 * SQLITE_BUSY 500.
 *
 * PostgreSQL: connectivity is verified with SELECT 1 (TLS comes from the
 * URL's sslmode; the remote pool manages everything else).
 *
 * A failure degrades instead of killing the boot: the reason goes to
 * the log, /api/health reports 503, and data routes fail closed per
 * request. The cached promise is reset so a later caller can retry
 * instead of being poisoned forever.
 */
export function ensureDatabaseReady(): Promise<void> {
  if (!globalForPrisma.prismaReady) {
    globalForPrisma.prismaReady = (async () => {
      if (!isDatabaseConfigured()) {
        console.error('[DATABASE] no database URL — booting in degraded mode')
        return
      }
      try {
        await db.$connect()
        if (databaseProvider() === 'sqlite') {
          // journal_mode returns a row; the rest are pragma sets.
          await db.$queryRawUnsafe(`PRAGMA journal_mode=WAL;`)
          await db.$queryRawUnsafe(`PRAGMA synchronous=NORMAL;`)
          await db.$queryRawUnsafe(`PRAGMA foreign_keys=ON;`)
          await db.$queryRawUnsafe(`PRAGMA busy_timeout=5000;`)
        }
        await db.$queryRawUnsafe(`SELECT 1;`)
        return
      } catch (err) {
        globalForPrisma.prismaReady = undefined
        console.error(
          databaseProvider() === 'postgres'
            ? '[DATABASE] PostgreSQL connect failed — booting in degraded mode:'
            : '[DATABASE] SQLite open failed — booting in degraded mode:',
          err instanceof Error ? err.name : 'UnknownError',
        )
      }
    })()
  }
  return globalForPrisma.prismaReady
}
