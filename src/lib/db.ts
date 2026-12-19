import { PrismaClient } from '@prisma/client'

/**
 * UCXP MESSENGER — database connector.
 * The SQLite file lives on the server machine only; it is never
 * exported, never pushed to any public repository.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
