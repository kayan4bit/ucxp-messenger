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
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dbDir, projectRoot } from '@/lib/paths'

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

  // Last ~1.5 KB of the daemon log — module/crash errors from a packaged
  // host are otherwise invisible (no shell, no stderr).
  let daemonLog: string | null = null
  try {
    const raw = readFileSync(join(dbDir(), 'pg-bridge.log'), 'utf8')
    daemonLog = redact(raw.slice(-1500)).trim() || null
  } catch {
    daemonLog = null
  }

  return NextResponse.json({
    connector: 'pg-vault-bridge',
    configured,
    secretFilePresent,
    scriptPresent,
    driverPresent,
    daemon,
    lastStatus: statusRedacted,
    daemonLog,
  })
}
