// ─────────────────────────────────────────────────────────────
// GET /api/database/archive
// Streams the compressed `databases/ucxp-databases-*.zip` snapshot.
// If the archive is missing or older than 10 minutes, a fresh one is
// generated first (bun scripts/export-databases.mjs) so the download
// always reflects the live database.
//
// SENSITIVE: contains the full database (password hashes + E2EE
// ciphertext). Owner/ops utility for this sandbox — disable before
// any public production deployment.
// ─────────────────────────────────────────────────────────────
import { readdirSync, statSync } from 'fs'
import { join } from 'path'
import { spawnSync } from 'child_process'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const OUT_DIR = join(process.cwd(), 'databases')
const MAX_AGE_MS = 10 * 60 * 1000

function latestZip(): { name: string; mtime: number } | null {
  try {
    const zips = readdirSync(OUT_DIR).filter((f) => f.endsWith('.zip'))
    let best: { name: string; mtime: number } | null = null
    for (const f of zips) {
      const m = statSync(join(OUT_DIR, f)).mtimeMs
      if (!best || m > best.mtime) best = { name: f, mtime: m }
    }
    return best
  } catch {
    return null
  }
}

function ensureFresh(): { name: string } | null {
  const cur = latestZip()
  if (cur && Date.now() - cur.mtime < MAX_AGE_MS) return cur
  // Regenerate via the export script (bun is available in this sandbox).
  const proc = spawnSync('bun', ['scripts/export-databases.mjs'], {
    cwd: process.cwd(),
    stdio: 'ignore',
    timeout: 120_000,
  })
  if (proc.status !== 0) {
    // Fall back to the existing archive if regeneration fails.
    return cur
  }
  return latestZip()
}

export async function GET() {
  const zip = ensureFresh()
  if (!zip) {
    return Response.json({ error: 'database archive not available' }, { status: 404 })
  }
  const filePath = join(OUT_DIR, zip.name)
  try {
    const { readFile } = await import('fs').then((m) => ({ readFile: m.promises.readFile }))
    const buf = await readFile(filePath)
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${zip.name}"`,
        'Content-Length': String(buf.byteLength),
        'Cache-Control': 'no-store',
      },
    })
  } catch {
    return Response.json({ error: 'archive read failed' }, { status: 500 })
  }
}
