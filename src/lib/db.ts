import { PrismaClient, Prisma } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaReady: Promise<void> | undefined
}

function createClient(): PrismaClient {
  // Never log ciphertext payloads or authentication parameters by default.
  const base: Prisma.PrismaClientOptions =
    process.env.DEBUG_DB_QUERIES === '1' ? { log: ['query'] } : {}

  // Cloudflare Workers (and any runtime without the native query engine) route
  // Prisma through the pg driver adapter. Node, Docker and the Node serverless
  // hosts keep the default engine — same client, same queries, no behavioural
  // difference in the application layer.
  if (process.env.UCXP_PG_ADAPTER === '1') {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) {
      throw new Error('[DATABASE] DATABASE_URL must be set when UCXP_PG_ADAPTER=1')
    }
    return new PrismaClient({
      ...base,
      adapter: new PrismaPg({ connectionString, max: 5 }),
    })
  }

  return new PrismaClient(base)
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
