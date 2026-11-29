// ─────────────────────────────────────────────────────────────
// GET /api/database/info
// Small JSON status for the database snapshot: row counts from the
// live SQLite DB + which compressed archive is currently available
// in databases/ (with size + freshness).
// ─────────────────────────────────────────────────────────────
import { readdirSync, statSync } from 'fs'
import { join } from 'path'
import { db } from '@/lib/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const OUT_DIR = join(process.cwd(), 'databases')

export async function GET() {
  const counts: Record<string, number> = {}
  try {
    counts.users = await db.user.count()
    counts.conversations = await db.conversation.count()
    counts.messages = await db.message.count()
    counts.contacts = await db.contact.count()
  } catch {
    /* live db unreadable — counts stay empty */
  }

  let archive: { name: string; sizeMb: number; generatedAt: string } | null = null
  try {
    const zips = readdirSync(OUT_DIR).filter((f) => f.endsWith('.zip'))
    let best: { name: string; mtime: number } | null = null
    for (const f of zips) {
      const m = statSync(join(OUT_DIR, f)).mtimeMs
      if (!best || m > best.mtime) best = { name: f, mtime: m }
    }
    if (best) {
      archive = {
        name: best.name,
        sizeMb: Math.round((statSync(join(OUT_DIR, best.name)).size / 1024 / 1024) * 10) / 10,
        generatedAt: new Date(best.mtime).toISOString(),
      }
    }
  } catch {
    /* no databases dir yet */
  }

  return Response.json({ counts, archive }, { headers: { 'Cache-Control': 'no-store' } })
}
