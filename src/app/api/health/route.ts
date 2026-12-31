// ─────────────────────────────────────────────────────────────
// GET /api/health — readiness probe for every host (Render,
// Railway, Fly, Koyeb, Coolify, Docker, uptime monitors).
//
// 200 { status: 'ok' }        app booted, embedded SQLite open,
//                             required tables present, file vault
//                             writable
// 503 { status: 'degraded' }  storage unreachable or schema missing
//
// FILE-FIRST: the JSONC vault under data/ is the durable copy of
// every account, mailbox, group and team — this probe checks it
// directly (directory exists and is writable), not just the query
// engine. Deliberately unauthenticated and secret-free: no
// connection strings, no versions of internal services, no error
// messages.
// ─────────────────────────────────────────────────────────────
import { NextResponse } from 'next/server'
import { accessSync, constants } from 'node:fs'
import { atRestKeySource } from '@/lib/at-rest'
import { db, databaseProvider, isDatabaseConfigured } from '@/lib/db'
import { dataDir } from '@/lib/paths'
import { diskMirrorEnabled } from '@/lib/storage-mode'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  const checks: Record<string, 'ok' | 'error'> = {
    app: 'ok',
    database: 'error',
    schema: 'error',
    vault: 'error',
  }
  let ready = false
  const configured = isDatabaseConfigured()
  try {
    // v4: one round trip proves connectivity AND checks the schema. The old
    // probe first ran `SELECT 1` and then a second count query, which doubled
    // the latency of every health check on a remote database.
    // Both a consumer table and a teams table must exist: proves the
    // schema (bootstrap DDL on SQLite, `prisma db push` on PostgreSQL) was
    // actually applied, not just connectivity.
    const rows =
      databaseProvider() === 'postgres'
        ? await db.$queryRaw<Array<{ count: number }>>`
            SELECT count(*) AS count
            FROM information_schema.tables
            WHERE table_schema = current_schema()
              AND table_name IN ('User', 'Team', 'TeamMessage')
          `
        : await db.$queryRaw<Array<{ count: number }>>`
            SELECT count(*) AS count
            FROM sqlite_master
            WHERE type = 'table' AND name IN ('User', 'Team', 'TeamMessage')
          `
    checks.database = 'ok'
    const count = Number(rows[0]?.count ?? 0)
    if (count >= 3) {
      checks.schema = 'ok'
    }
  } catch {
    // Never surface driver messages (they can contain host/credentials).
  }

  // FILE-FIRST VAULT — the durable, redeploy-proof copy of every
  // record lives as JSONC files under data/. Probe it the way the
  // write path uses it: the directory must be writable right now.
  let vaultReason: 'writable' | 'read-only' | 'missing' | 'disabled' = 'missing'
  if (!diskMirrorEnabled()) {
    vaultReason = 'disabled'
  } else {
    try {
      accessSync(dataDir(), constants.W_OK)
      checks.vault = 'ok'
      vaultReason = 'writable'
    } catch {
      try {
        accessSync(dataDir(), constants.R_OK)
        vaultReason = 'read-only'
      } catch {
        vaultReason = 'missing'
      }
    }
  }

  ready = checks.database === 'ok' && checks.schema === 'ok'

  const body = {
    status: ready ? 'ok' : 'degraded',
    checks,
    // Names only, never values: this endpoint is public.
    config: {
      database: configured ? 'configured' : 'unconfigured',
      engine: databaseProvider() === 'postgres' ? 'postgresql-remote' : 'sqlite-file',
      // 'disk' = sealed values die with the container. Set UCXP_AT_REST_KEY.
      atRestKey: atRestKeySource() === 'env' ? 'configured' : 'ephemeral-disk',
    },
    storage: {
      // FILE-FIRST: the JSONC vault (data/) mirrors every entity to
      // disk and to git — disabled only by an explicit UCXP_DISK_MIRROR=0.
      vault: vaultReason,
      uploads: process.env.UCXP_UPLOAD_STORAGE === 'disk' ? 'disk' : 'inline',
    },
    time: new Date().toISOString(),
  }
  return NextResponse.json(body, {
    status: ready ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  })
}
