// ─────────────────────────────────────────────────────────────
// GET /api/build-info — PUBLIC, read-only build provenance.
//
// Lets anyone verify that a running deployment corresponds to a given
// source checkout (see docs/REPRODUCIBLE-BUILDS.md):
//   commit        git HEAD the server was started from (UCXP_GIT_SHA
//                 overrides, e.g. when the stage has no .git directory)
//   schemaHash    sha256 of prisma/schema.prisma
//   lockHash      sha256 of bun.lock
//   startedAt     server boot time
// No secrets, paths or configuration are exposed.
// ─────────────────────────────────────────────────────────────
import { NextResponse } from 'next/server'
import { createHash } from 'node:crypto'
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { projectRoot } from '@/lib/paths'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

let cached: Record<string, string> | null = null

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

function detectCommit(root: string): string {
  if (process.env.UCXP_GIT_SHA) return process.env.UCXP_GIT_SHA
  if (existsSync(join(root, '.git'))) {
    try {
      return execSync('git rev-parse HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim()
    } catch {
      /* fall through */
    }
  }
  return 'unknown'
}

export async function GET() {
  if (!cached) {
    const root = projectRoot()
    let schemaHash = 'unavailable'
    let lockHash = 'unavailable'
    try {
      schemaHash = sha256(readFileSync(join(root, 'prisma', 'schema.prisma')))
    } catch {
      /* ignore */
    }
    try {
      lockHash = sha256(readFileSync(join(root, 'bun.lock')))
    } catch {
      /* ignore */
    }
    cached = { commit: detectCommit(root), schemaHash, lockHash }
  }
  return NextResponse.json(
    { ...cached, startedAt: new Date(STARTED_AT).toISOString() },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

const STARTED_AT = Date.now()
