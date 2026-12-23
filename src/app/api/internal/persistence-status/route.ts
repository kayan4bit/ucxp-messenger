// ─────────────────────────────────────────────────────────────
// GET /api/internal/persistence-status — remote diagnostics for
// the Postgres vault bridge (pg-vault-bridge.mjs).
//
// Answers exactly one question set from the outside: is the
// durability connector configured, present, ALIVE, and what did
// its last pass do? Deliberately secret-free: booleans, counts and
// a redacted status block only — the connection string never
// leaves the host.
// ─────────────────────────────────────────────────────────────
import { NextResponse } from 'next/server'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { dbDir, dataDir, projectRoot } from '@/lib/paths'
import { errorResponse } from '@/lib/auth'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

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

export async function GET() {
  try {
    return NextResponse.json(await collectStatus())
  } catch (err) {
    // Controlled shape even on unexpected I/O failures — a broken probe must
    // never surface an opaque stack trace to the network.
    return errorResponse(err)
  }
}

async function collectStatus() {
  const configured = !!process.env.UCXP_PG_URL?.trim()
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
