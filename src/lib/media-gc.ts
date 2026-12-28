// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — MEDIA UPLOAD GARBAGE COLLECTOR (audit W-8)
// Stale chunked uploads used to be purged only when their owner
// happened to call /api/media/init again. A user who abandoned a
// 5 GB upload and never returned left the .bin blob on disk
// indefinitely. This sweeper runs at boot + hourly:
//   1. Delete UploadSession rows older than 6 h (+ their .bin files).
//   2. Delete orphan .bin files in db/uploads with no live session row.
// Encrypted blobs only — the server can never read them anyway.
// ─────────────────────────────────────────────────────────────
import 'server-only'
import { readdirSync, rmSync, statSync } from 'fs'
import { join } from 'path'
import { db } from '@/lib/db'
import { dbDir } from '@/lib/paths'

// BUGFIX (standalone cwd): resolve through the project root — the
// standalone server chdir's into .next/standalone, where every
// rebuild would wipe process.cwd()-relative uploads.
const UPLOAD_DIR = join(dbDir(), 'uploads')
const STALE_SESSION_MS = 6 * 60 * 60 * 1000

const g = globalThis as unknown as { ucxUploadGcBooted?: boolean; ucxUploadGcTimer?: NodeJS.Timeout }

export function sweepStaleUploads(): void {
  try {
    // 1) Sessions abandoned > 6 h ago → drop row + disk blob.
    const cutoff = new Date(Date.now() - STALE_SESSION_MS)
    void db.uploadSession
      .findMany({ where: { createdAt: { lt: cutoff } }, select: { id: true } })
      .then(async (stale) => {
        for (const s of stale) {
          try {
            rmSync(`${UPLOAD_DIR}/${s.id}.bin`, { force: true })
          } catch {
            /* file already gone */
          }
          await db.uploadSession.delete({ where: { id: s.id } }).catch(() => undefined)
        }
        if (stale.length > 0) console.log(`[MEDIA-GC] purged ${stale.length} stale upload session(s)`)
      })
      .catch(() => undefined)

    // 2) Orphan .bin files — no live session row references them.
    const liveIds = new Set<string>()
    void db.uploadSession
      .findMany({ select: { id: true } })
      .then(async (rows) => {
        for (const r of rows) liveIds.add(r.id)
        let files: string[] = []
        try {
          files = readdirSync(UPLOAD_DIR).filter((f) => f.endsWith('.bin'))
        } catch {
          return
        }
        let purged = 0
        for (const f of files) {
          const id = f.slice(0, -4)
          if (liveIds.has(id)) continue
          try {
            const st = statSync(`${UPLOAD_DIR}/${f}`)
            // Grace window: a file younger than 10 min may belong to a
            // session row being created right now — leave it alone.
            if (Date.now() - st.mtimeMs < 10 * 60 * 1000) continue
            rmSync(`${UPLOAD_DIR}/${f}`, { force: true })
            purged++
          } catch {
            /* vanished concurrently */
          }
        }
        if (purged > 0) console.log(`[MEDIA-GC] purged ${purged} orphan upload blob(s)`)
      })
      .catch(() => undefined)

    // 3) AUDIT C5-M4 — never-attached MediaAssets. An encrypted blob that was
    // uploaded but whose message never sent (composer cancelled, tab closed)
    // used to live FOREVER, bounded only by the owner quota. Assets with no
    // Message reference older than 24h are now deleted (row + disk blob).
    void db.mediaAsset
      .findMany({
        where: { createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) }, message: null },
        select: { id: true, storagePath: true },
      })
      .then(async (orphans) => {
        for (const a of orphans) {
          if (a.storagePath) {
            try {
              rmSync(a.storagePath, { force: true })
            } catch {
              /* file already gone */
            }
          }
          await db.mediaAsset.delete({ where: { id: a.id } }).catch(() => undefined)
        }
        if (orphans.length > 0) console.log(`[MEDIA-GC] purged ${orphans.length} never-attached media asset(s)`)
      })
      .catch(() => undefined)
  } catch {
    /* GC is best-effort */
  }
}

export function bootUploadGc(): void {
  if (g.ucxUploadGcBooted) return
  g.ucxUploadGcBooted = true
  sweepStaleUploads()
  g.ucxUploadGcTimer = setInterval(sweepStaleUploads, 60 * 60 * 1000)
  g.ucxUploadGcTimer.unref?.()
}
