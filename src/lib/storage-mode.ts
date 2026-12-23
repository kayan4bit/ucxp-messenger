import 'server-only'

// ─────────────────────────────────────────────────────────────
// STORAGE MODE — how this deployment persists data.
//
// FILE-FIRST (the current architecture): the JSONC vault under `data/`
// is the durable copy of every account, mailbox, group and team, and it
// is mirrored to Postgres — so it survives redeploys by construction. The
// disk mirror is therefore ON by default; only an operator who truly
// wants a stateless host (UCXP_DISK_MIRROR=0) can turn it off.
//
//   UCXP_DISK_MIRROR=0        disable data/ vault writes + boot hydration
//   UCXP_UPLOAD_STORAGE=disk  enable disk-backed chunked uploads (up to 5 GB)
//
// Chunked uploads still default to inline (DB-stored encrypted media)
// because they can grow unbounded; the vault mirrors ciphertext message
// rows only, never media blobs.
// ─────────────────────────────────────────────────────────────

export function diskMirrorEnabled(): boolean {
  return process.env.UCXP_DISK_MIRROR !== '0'
}

export function uploadStorageMode(): 'inline' | 'disk' {
  return process.env.UCXP_UPLOAD_STORAGE === 'disk' ? 'disk' : 'inline'
}

/** Reason returned with the 503 so clients can explain it to the user. */
export const DISK_UPLOAD_DISABLED_MESSAGE =
  'LARGE UPLOADS ARE DISABLED ON THIS DEPLOYMENT (NO PERSISTENT DISK). ' +
  'SET UCXP_UPLOAD_STORAGE=disk ON A HOST WITH A VOLUME, OR USE INLINE MEDIA.'
