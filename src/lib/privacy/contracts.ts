// ─────────────────────────────────────────────────────────────
// PRIVACY CONTRACTS — shared types for settings, blocks, and
// client privacy preferences. Server-enforced fields live in the
// PrivacySetting table; client-only behavior prefs ride in
// `clientPrefs` (honored on-device).
// ─────────────────────────────────────────────────────────────

export type Audience = 'EVERYONE' | 'CONTACTS' | 'NOBODY'

export interface ServerPrivacy {
  searchVisible: boolean
  showOnline: boolean
  showLastSeen: boolean
  showAvatar: boolean
  whoCanMessage: Audience
  whoCanCall: Audience
  whoCanInvite: Audience
}

export interface ClientPrivacyPrefs {
  // ── face privacy (pictures) ──
  /** Auto-open the face editor when attaching an image that contains faces. */
  imageFaceGuard: boolean
  /** Auto-anonymize every detected face by default in the editor. */
  autoBlurAll: boolean
  faceMode: 'blur' | 'pixelate' | 'solid'
  faceStrength: number // 1..10
  faceSensitivity: number // 0..1 detection threshold (lower = more faces)
  /** Strip EXIF/GPS before ANY image upload (chat, status, avatar). */
  stripMetadata: boolean
  /** Show the metadata preview panel before sending. */
  metaPreview: boolean
  // ── video privacy ──
  /** Route video attachments through the anonymization pipeline before upload. */
  videoFaceGuard: boolean
  // ── live call privacy ──
  /** Blur outgoing faces in calls by default. */
  callFaceBlur: boolean
  callFailClosed: boolean
  // ── text privacy ──
  /** Warn before sending detected personal data / risky links. */
  piiGuard: boolean
  /** Warn + confirm before sharing location-bearing (GPS EXIF) media. */
  gpsWarn: boolean
}

export const DEFAULT_CLIENT_PREFS: ClientPrivacyPrefs = {
  imageFaceGuard: true,
  autoBlurAll: true,
  faceMode: 'blur',
  faceStrength: 6,
  faceSensitivity: 0.4,
  stripMetadata: true,
  metaPreview: true,
  videoFaceGuard: true,
  callFaceBlur: false,
  callFailClosed: true,
  piiGuard: true,
  gpsWarn: true,
}

export const DEFAULT_SERVER_PRIVACY: ServerPrivacy = {
  searchVisible: true,
  showOnline: true,
  showLastSeen: true,
  showAvatar: true,
  whoCanMessage: 'EVERYONE',
  whoCanCall: 'EVERYONE',
  whoCanInvite: 'EVERYONE',
}

export interface PrivacyStateDto {
  server: ServerPrivacy
  client: ClientPrivacyPrefs
}

export interface BlockedUserDto {
  id: string
  userId: string
  username: string | null
  displayName: string
  createdAt: string
}

export function parseClientPrefs(raw: string | null | undefined): ClientPrivacyPrefs {
  if (!raw) return { ...DEFAULT_CLIENT_PREFS }
  try {
    const parsed = JSON.parse(raw) as Partial<ClientPrivacyPrefs>
    return { ...DEFAULT_CLIENT_PREFS, ...parsed }
  } catch {
    return { ...DEFAULT_CLIENT_PREFS }
  }
}
