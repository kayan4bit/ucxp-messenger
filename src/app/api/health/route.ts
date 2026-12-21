// ─────────────────────────────────────────────────────────────
// GET /api/health — readiness probe for every host (Render,
// Railway, Fly, Koyeb, Coolify, Docker, uptime monitors).
//
// 200 { status: 'ok' }        app booted, PostgreSQL reachable,
//                             required tables present
// 503 { status: 'degraded' }  database unreachable or schema missing
//
// Deliberately unauthenticated and secret-free: no connection
// strings, no versions of internal services, no error messages.
// ─────────────────────────────────────────────────────────────
import { NextResponse } from 'next/server'
import { atRestKeySource } from '@/lib/at-rest'
import { db, isDatabaseConfigured } from '@/lib/db'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  const checks: Record<string, 'ok' | 'error'> = {
    app: 'ok',
    database: 'error',
    schema: 'error',
  }
  let ready = false
  const configured = isDatabaseConfigured()
  try {
    await db.$queryRaw`SELECT 1`
    checks.database = 'ok'
    // Both a consumer table and a teams table must exist: proves the
    // versioned migrations (not just connectivity) were applied.
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint AS count
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name IN ('User', 'Team', 'TeamMessage')
    `
    const count = Number(rows[0]?.count ?? 0)
    if (count >= 3) {
      checks.schema = 'ok'
      ready = true
    }
  } catch {
    // Never surface driver messages (they can contain host/credentials).
  }
  const body = {
    status: ready ? 'ok' : 'degraded',
    checks,
    // Names only, never values: this endpoint is public.
    config: {
      database: configured ? 'configured' : 'unconfigured',
      directUrl: process.env.DIRECT_URL ? 'configured' : 'unconfigured',
      // 'disk' = sealed values die with the container. Set UCXP_AT_REST_KEY.
      atRestKey: atRestKeySource() === 'env' ? 'configured' : 'ephemeral-disk',
    },
    storage: {
      // Tells operators whether this instance expects a persistent disk.
      diskMirror: process.env.UCXP_DISK_MIRROR === '1' ? 'enabled' : 'disabled',
      uploads: process.env.UCXP_UPLOAD_STORAGE === 'disk' ? 'disk' : 'inline',
    },
    time: new Date().toISOString(),
  }
  return NextResponse.json(body, {
    status: ready ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  })
}
