import { mkdirSync } from 'fs'
import path from 'path'
import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaHardened: boolean | undefined
}

// ── DEPLOY RESILIENCE (live-site fix) ────────────────────────
// A fresh deployment host may not provide DATABASE_URL (the sandbox .env is
// gitignored, and bare `next start`/standalone runs get nothing). Without a
// URL the Prisma engine cannot even open a file and EVERY request 500s —
// that was the "problem deploying the code" class of failure. Default to
// <cwd>/db/custom.db and make sure the directory exists so SQLite can
// create the file on first boot. An explicitly-set URL is always honoured.
if (!process.env.DATABASE_URL) {
  const dbDir = path.join(process.cwd(), 'db')
  try {
    mkdirSync(dbDir, { recursive: true })
  } catch {
    /* directory may already exist — non-fatal */
  }
  process.env.DATABASE_URL = `file:${dbDir}/custom.db`
}

function createClient(): PrismaClient {
  const client = new PrismaClient({
    // SECURITY/perf (audit L-13): query logging was on unconditionally —
    // every query (including ciphertext payloads and password-hash WHERE
    // params) went to stdout. Now opt-in via DEBUG_DB_QUERIES=1.
    ...(process.env.DEBUG_DB_QUERIES === '1' ? { log: ['query' as const] } : {}),
  })

  // ── SQLite hardening (runs once per process) ─────────────────
  // WAL journaling: readers never block the writer, and a crash
  // cannot corrupt the committed state (the -wal file replays).
  // FULL foreign_keys enforcement + synchronous=NORMAL (safe under
  // WAL, meaningfully faster than FULL with the same guarantees).
  if (!globalForPrisma.prismaHardened) {
    globalForPrisma.prismaHardened = true
    void (async () => {
      try {
        await client.$executeRawUnsafe('PRAGMA journal_mode=WAL;')
        await client.$executeRawUnsafe('PRAGMA foreign_keys=ON;')
        await client.$executeRawUnsafe('PRAGMA synchronous=NORMAL;')
        await client.$executeRawUnsafe('PRAGMA busy_timeout=5000;')
      } catch {
        /* pragma failures are non-fatal — SQLite defaults still safe */
      }
    })()
  }

  return client
}

export const db = globalForPrisma.prisma ?? createClient()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
