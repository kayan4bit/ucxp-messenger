// ─────────────────────────────────────────────────────────────
// GET /api/internal/persistence-status — remote diagnostics for
// durability: the DIRECT PostgreSQL primary, or the legacy
// pg-vault-bridge daemon (SQLite-primary deployments).
//
// Answers exactly one question set from the outside: is the
// persistence layer configured, present, ALIVE, and what did
// its last pass do? Deliberately secret-free: booleans, counts and
// a redacted status block only — the connection string never
// leaves the host.
//
// POSTGRES-PRIMARY MODE: when DATABASE_URL points at PostgreSQL
// (the durable store since the 2026-12 switch), the app itself is
// the persistence layer — every account/team/conversation row is
// written transactionally by the API. The vault-bridge daemon is
// intentionally gated OFF in that mode, so the old "no-lock"
// daemon answer was a false failure for every monitor probe.
// In primary mode the liveness answer is a REAL connectivity
// check (SELECT 1, cached 60s so hammering the endpoint cannot
// burn the Postgres operation budget).
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import { dbDir, dataDir, projectRoot } from '@/lib/paths'
import { errorResponse, HttpError, checkRate, rateKeyFromRequest } from '@/lib/auth'
import { resolveSyncToken } from '@/lib/sync-token'
import { db, databaseProvider } from '@/lib/db'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const SYNC_TOKEN = resolveSyncToken()

/** Postgres-primary liveness cache — one SELECT 1 per 60s regardless
 *  of how many probes arrive (the rate limiter is per-IP; this cap is
 *  global, so even a distributed probe storm stays cheap for the
 *  hosted database's operation budget). */
const pgCache = globalThis as unknown as {
  ucxpPgProbeAt?: number
  ucxpPgProbeOk?: boolean
}

async function postgresAlive(): Promise<boolean> {
  const now = Date.now()
  if (pgCache.ucxpPgProbeAt && now - pgCache.ucxpPgProbeAt < 60_000) {
    return pgCache.ucxpPgProbeOk === true
  }
  try {
    await db.$queryRaw`SELECT 1`
    pgCache.ucxpPgProbeAt = now
    pgCache.ucxpPgProbeOk = true
    return true
  } catch {
    pgCache.ucxpPgProbeAt = now
    pgCache.ucxpPgProbeOk = false
    return false
  }
}

function tokenOk(supplied: string): boolean {
  if (!SYNC_TOKEN || !supplied) return false
  const a = Buffer.from(supplied, 'utf8')
  const b = Buffer.from(SYNC_TOKEN, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

const REDACTIONS = [
  /postgres(ql)?:\/\/[^:\s"']+:[^@\s"']{4,}@/g,
  /sk_[A-Za-z0-9]{6,}/g,
]

function redact(text: string): string {
  let out = text
  for (const re of REDACTIONS) out = out.replace(re, '[redacted]')
  return out
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

/** Vault folder count (NUMBER ONLY — no folder names cross this endpoint). */
function countVaultUserFolders(): number | null {
  try {
    return readdirSync(join(dataDir(), 'users'), { withFileTypes: true }).filter(
      (e) => e.isDirectory(),
    ).length
  } catch {
    return null
  }
}

export async function GET(req: NextRequest) {
  try {
    // BUGFIX (audit): this route was fully public — unauthenticated readdir/
    // readFile on every hit (I/O amplification) and it leaked deployment
    // diagnostics (secret presence, script paths, raw daemon log tail) to
    // anyone. Now: rate-limited for everyone, and the PUBLIC shape is a
    // minimal heartbeat (connector/daemon/connected — exactly what uptime
    // monitors need). The full diagnostic block (secretFilePresent, script/
    // driver presence, daemonLog, lastPurge, vaultUserFolders) is only
    // returned with the timing-safe x-ucxp-sync-token like its siblings.
    if (!checkRate(`persistence-status:${rateKeyFromRequest(req)}`, 12, 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    const full = await collectStatus()
    const token = req.headers.get('x-ucxp-sync-token') ?? ''
    if (!tokenOk(token)) {
      // POSTGRES-PRIMARY PUBLIC HEARTBEAT: the app IS the persistence
      // layer — report the live direct-connection state so uptime
      // monitors get a truthful alive/connected answer instead of the
      // legacy bridge's meaningless "no-lock".
      if (databaseProvider() === 'postgres') {
        const connected = await postgresAlive()
        return NextResponse.json({
          connector: 'postgres-primary',
          mode: 'postgres-primary',
          daemon: connected ? 'alive' : 'dead',
          connected,
          objects: null,
          lastPassAt: new Date(pgCache.ucxpPgProbeAt ?? Date.now()).toISOString(),
        })
      }
      const last = full.lastStatus as Record<string, unknown> | null
      return NextResponse.json({
        connector: full.connector,
        daemon: full.daemon,
        connected: last ? last.connected : null,
        objects: last ? last.objects : null,
        lastPassAt: last ? last.at ?? last.lastPassAt : null,
      })
    }
    return NextResponse.json(full)
  } catch (err) {
    // Controlled shape even on unexpected I/O failures — a broken probe must
    // never surface an opaque stack trace to the network.
    return errorResponse(err)
  }
}

async function collectStatus() {
  // POSTGRES-PRIMARY: report the direct connection as the connector state
  // (the bridge daemon fields stay present for SQLite-primary hosts).
  const postgresPrimary = databaseProvider() === 'postgres'
  const configured = postgresPrimary || !!process.env.UCXP_PG_URL?.trim()
  if (postgresPrimary) {
    const connected = await postgresAlive()
    const legacy = readJson(join(dbDir(), 'pg-bridge-status.json'))
    return {
      connector: 'postgres-primary',
      mode: 'postgres-primary' as const,
      configured,
      connected,
      daemon: connected ? ('alive' as const) : ('dead' as const),
      secretFilePresent: existsSync(join(projectRoot(), '.persistence.conf')),
      scriptPresent: false,
      driverPresent: existsSync(join(projectRoot(), 'node_modules', 'pg', 'package.json')),
      lastStatus: legacy
        ? (JSON.parse(redact(JSON.stringify(legacy))) as Record<string, unknown>)
        : null,
      daemonLog: null,
      lastPurge: null,
      vaultUserFolders: countVaultUserFolders(),
    }
  }
  const scriptPath =
    process.env.UCXP_PG_BRIDGE || join(projectRoot(), 'scripts', 'pg-vault-bridge.mjs')
  const scriptPresent = existsSync(scriptPath)
  const driverPresent = existsSync(join(projectRoot(), 'node_modules', 'pg', 'package.json'))
  // The connection secret ships as .persistence.conf beside the app root —
  // presence only, never content. (.env-shaped names are stripped by the
  // platform packer, hence the .conf suffix.)
  const secretFilePresent =
    existsSync(join(projectRoot(), '.persistence.conf')) ||
    existsSync(join(projectRoot(), '.persistence.env'))

  // Daemon liveness: the bridge holds a pid lock while running.
  let daemon: 'no-lock' | 'alive' | 'dead' | 'unknown' = 'no-lock'
  try {
    const lock = readFileSync(join(dbDir(), 'pg-bridge.lock'), 'utf8').trim()
    const pid = Number(lock)
    if (pid > 0) {
      try {
        process.kill(pid, 0)
        daemon = 'alive'
      } catch {
        daemon = 'dead'
      }
    } else {
      daemon = 'unknown'
    }
  } catch {
    daemon = 'no-lock'
  }

  const status = readJson(join(dbDir(), 'pg-bridge-status.json'))
  const statusRedacted = status ? JSON.parse(redact(JSON.stringify(status))) : null

  // Purge receipt (machine-local, secret-free): lets the outside verify
  // that account deletion actually removed the vault folder on this host —
  // the purge silently misbehaved on the deployed host before this existed.
  let lastPurge: { at?: string; removed?: boolean; had?: boolean; via?: string } | null = null
  try {
    lastPurge = readJson(join(dbDir(), 'purge-last.json')) as never
  } catch {
    lastPurge = null
  }

  // Vault folder count (NUMBER ONLY — no folder names cross this endpoint).
  let vaultUserFolders: number | null = null
  try {
    vaultUserFolders = readdirSync(join(dataDir(), 'users'), { withFileTypes: true }).filter(
      (e) => e.isDirectory(),
    ).length
  } catch {
    vaultUserFolders = null
  }

  // Last ~1.5 KB of the daemon log — module/crash errors from a packaged
  // host are otherwise invisible (no shell, no stderr).
  let daemonLog: string | null = null
  try {
    const raw = readFileSync(join(dbDir(), 'pg-bridge.log'), 'utf8')
    daemonLog = redact(raw.slice(-1500)).trim() || null
  } catch {
    daemonLog = null
  }

  return {
    connector: 'pg-vault-bridge',
    configured,
    secretFilePresent,
    scriptPresent,
    driverPresent,
    daemon,
    lastStatus: statusRedacted,
    daemonLog,
    lastPurge,
    vaultUserFolders,
  }
}
