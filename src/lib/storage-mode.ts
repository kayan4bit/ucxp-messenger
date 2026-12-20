import 'server-only'

// ─────────────────────────────────────────────────────────────
// STORAGE MODE — one place that decides whether this deployment may
// touch the local filesystem at all.
//
// Canonical records live in Supabase PostgreSQL. Every disk path in
// this codebase is a *recovery mirror* or a *large-upload buffer*,
// and both are lost on redeploys of any ephemeral-disk host (Vercel,
// Render free, Railway, Fly without a volume). They are therefore
// OFF unless an operator explicitly opts in on a host with a
// persistent volume.
//
//   UCXP_DISK_MIRROR=1        enable db/accounts, db/messages, db/groups
//                             mirrors + boot hydration
//   UCXP_UPLOAD_STORAGE=disk  enable disk-backed chunked uploads (up to 5 GB)
//
// Defaults are the portable, stateless behaviour: PostgreSQL only,
// inline (DB-stored) encrypted media, chunked uploads answered 503.
// ─────────────────────────────────────────────────────────────

export function diskMirrorEnabled(): boolean {
  return process.env.UCXP_DISK_MIRROR === '1'
}

export function uploadStorageMode(): 'inline' | 'disk' {
  return process.env.UCXP_UPLOAD_STORAGE === 'disk' ? 'disk' : 'inline'
}

/** Reason returned with the 503 so clients can explain it to the user. */
export const DISK_UPLOAD_DISABLED_MESSAGE =
  'LARGE UPLOADS ARE DISABLED ON THIS DEPLOYMENT (NO PERSISTENT DISK). ' +
  'SET UCXP_UPLOAD_STORAGE=disk ON A HOST WITH A VOLUME, OR USE INLINE MEDIA.'
