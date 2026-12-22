// ─────────────────────────────────────────────────────────────
// GET /api/health — readiness probe for every host (Render,
// Railway, Fly, Koyeb, Coolify, Docker, uptime monitors).
//
// 200 { status: 'ok' }        app booted, SQLite file open,
//                             required tables present
// 503 { status: 'degraded' }  database unreachable or schema missing
//
// Deliberately unauthenticated and secret-free: no connection
// strings, no versions of internal services, no error messages.
// ─────────────────────────────────────────────────────────────
import { NextResponse } from 'next/server'
import { atRestKeySource } from '@/lib/at-rest'
import { db, isDatabaseConfigured } from '@/lib/db'
import { diskMirrorEnabled } from '@/lib/storage-mode'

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
    // embedded bootstrap DDL (not just connectivity) was applied.
    const rows = await db.$queryRaw<Array<{ count: number }>>`
      SELECT count(*) AS count
      FROM sqlite_master
      WHERE type = 'table' AND name IN ('User', 'Team', 'TeamMessage')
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
      engine: 'sqlite-file',
      // 'disk' = sealed values die with the container. Set UCXP_AT_REST_KEY.
      atRestKey: atRestKeySource() === 'env' ? 'configured' : 'ephemeral-disk',
    },
    storage: {
      // FILE-FIRST: the JSONC vault (data/) mirrors every entity to disk
      // and to git — disabled only by an explicit UCXP_DISK_MIRROR=0.
      vault: diskMirrorEnabled() ? 'enabled' : 'disabled',
      uploads: process.env.UCXP_UPLOAD_STORAGE === 'disk' ? 'disk' : 'inline',
    },
    time: new Date().toISOString(),
  }
  return NextResponse.json(body, {
    status: ready ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  })
}
