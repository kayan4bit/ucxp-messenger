import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaReady: Promise<void> | undefined
}

function createClient(): PrismaClient {
  return new PrismaClient({
    // Never log ciphertext payloads or authentication parameters by default.
    ...(process.env.DEBUG_DB_QUERIES === '1' ? { log: ['query' as const] } : {}),
  })
}

export const db = globalForPrisma.prisma ?? createClient()

// Reuse one Prisma client across Next.js route bundles and hot reloads.
globalForPrisma.prisma = db

/** Connect and verify PostgreSQL before boot hooks or API queries run. */
export function ensureDatabaseReady(): Promise<void> {
  if (!globalForPrisma.prismaReady) {
    globalForPrisma.prismaReady = (async () => {
      if (!process.env.DATABASE_URL) {
        throw new Error('[DATABASE] DATABASE_URL must point to the Supabase PostgreSQL database')
      }
      await db.$connect()
      await db.$queryRaw`SELECT 1`
    })()
  }
  return globalForPrisma.prismaReady
}
