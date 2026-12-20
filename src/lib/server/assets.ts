// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — encrypted asset storage (bytes on local disk).
// Rows live in Prisma; the blobs live in db/assets/<id>, next to
// the SQLite file. Blobs are client-encrypted ciphertext: any
// authenticated member can fetch them, but without the AES key
// from the E2EE envelope they are unreadable bytes (Wire model).
// ─────────────────────────────────────────────────────────────
import path from 'node:path'

/** db/assets/<id> — server-local directory, never publicly served. */
export const ASSET_DIR = path.join(process.cwd(), 'db', 'assets')

export function assetPath(id: string): string {
  return path.join(ASSET_DIR, id)
}

/** Hard upload cap. */
export const MAX_ASSET_BYTES = 5 * 1024 * 1024

/** Whitelisted asset MIME types (default: application/octet-stream). */
export const ALLOWED_ASSET_MIME: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/octet-stream',
])
