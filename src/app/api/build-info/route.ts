// ─────────────────────────────────────────────────────────────
// GET /api/build-info — PUBLIC, read-only build provenance.
//
// Lets anyone verify that a running deployment corresponds to a given
// source checkout (see docs/REPRODUCIBLE-BUILDS.md):
//   commit        git HEAD the server was started from (UCXP_GIT_SHA
//                 overrides; the deploy stage carries the value in
//                 .build-info.json because it has no .git directory)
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
  // DEPLOYED STAGE (2027-01-01): the shipped stage has no .git directory
  // and no UCXP_GIT_SHA env (the platform injects none), so provenance
  // fell back to "unknown" in production. prepare-stage.sh bakes the
  // values at stage time into .build-info.json — read it as a fallback.
  try {
    const staged = JSON.parse(readFileSync(join(root, '.build-info.json'), 'utf8'))
    if (typeof staged.commit === 'string' && /^[0-9a-f]{7,40}$/.test(staged.commit)) {
      return staged.commit
    }
  } catch {
    /* not staged or malformed — stay "unknown" */
  }
  return 'unknown'
}

function stagedInfo(root: string): { commit?: string; schemaHash?: string; lockHash?: string } {
  try {
    return JSON.parse(readFileSync(join(root, '.build-info.json'), 'utf8'))
  } catch {
    return {}
  }
}

export async function GET() {
  if (!cached) {
    const root = projectRoot()
    const staged = stagedInfo(root)
    let schemaHash = typeof staged.schemaHash === 'string' ? staged.schemaHash : 'unavailable'
    let lockHash = typeof staged.lockHash === 'string' ? staged.lockHash : 'unavailable'
    try {
      schemaHash = sha256(readFileSync(join(root, 'prisma', 'schema.prisma')))
    } catch {
      /* deployed stage has no schema.prisma — keep the staged value */
    }
    try {
      lockHash = sha256(readFileSync(join(root, 'bun.lock')))
    } catch {
      /* deployed stage has no bun.lock — keep the staged value */
    }
    cached = { commit: detectCommit(root), schemaHash, lockHash }
  }
  return NextResponse.json(
    { ...cached, startedAt: new Date(STARTED_AT).toISOString() },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

const STARTED_AT = Date.now()
