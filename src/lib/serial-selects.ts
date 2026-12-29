// ─────────────────────────────────────────────────────────────
// AUD-PERF — shared row-shape selects for serialization.
//
// A full Prisma User row carries vaultBlob, keyBackupBlob,
// recoveryWrapBlob, duress blobs and the passwordHash — sealed-blob
// MEGABYTES that list endpoints pulled for EVERY member of EVERY
// conversation on EVERY poll, then immediately threw away when
// serializing. Same story for MediaAsset: the `media` include fetched
// the full E2EE ciphertext (up to ~7MB base64) just to read {id,
// mimeType, size} off the DTO.
//
// These selects are the ONE shared shape for hot list routes:
//   · SENDER_SELECT      — the 6 sender fields MessageDTO reads
//   · MEDIA_META_SELECT  — media metadata WITHOUT the ciphertext
// (USER_PUBLIC_SELECT lives in src/lib/auth.ts next to toPublicUser.)
// ─────────────────────────────────────────────────────────────

/** The exact sender fields MessageDTO consumes (route-side parseJwk). */
export const SENDER_SELECT = {
  id: true,
  displayName: true,
  accent: true,
  avatar: true,
  publicIdentityKey: true,
  signingPublicKey: true,
  pqSigningPubKey: true,
} satisfies Record<string, boolean>

/** Media metadata only — never the encrypted payload itself. */
export const MEDIA_META_SELECT = {
  id: true,
  mimeType: true,
  size: true,
} satisfies Record<string, boolean>

/** Message include shape shared by list + thread queries. */
export const MESSAGE_WITH_RELS_INCLUDE = {
  sender: { select: SENDER_SELECT },
  media: { select: MEDIA_META_SELECT },
} as const
