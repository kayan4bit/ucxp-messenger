'use client'

// ─────────────────────────────────────────────────────────────
// UCXP CONVERSATION PREFERENCES — pin / mute / archive / stars.
//
// These are PER-USER, PER-DEVICE, CLIENT-ONLY preferences. They
// are deliberately NOT sent to the server: the server stays
// zero-knowledge about what you pinned or muted (privacy-first
// design, same trust boundary as the view-once markers).
// Stored under a per-user localStorage key so switching accounts
// can never leak one account's prefs to another.
// ─────────────────────────────────────────────────────────────

export interface ConvPrefs {
  /** Conversation ids pinned to the top of the list. */
  pinned: string[]
  /** Conversation ids with notifications suppressed (banner/sound/push). */
  muted: string[]
  /** Conversation ids hidden from the main list (shown under "Archived"). */
  archived: string[]
  /** Starred/saved message ids (local marker — content stays E2EE). */
  stars: string[]
}

export const EMPTY_PREFS: ConvPrefs = { pinned: [], muted: [], archived: [], stars: [] }

function key(userId: string): string {
  return `ucxp.convprefs.${userId}`
}

export function loadConvPrefs(userId: string): ConvPrefs {
  if (typeof window === 'undefined') return { ...EMPTY_PREFS }
  try {
    const raw = window.localStorage.getItem(key(userId))
    if (!raw) return { ...EMPTY_PREFS }
    const parsed = JSON.parse(raw) as Partial<ConvPrefs>
    return {
      pinned: Array.isArray(parsed.pinned) ? parsed.pinned.filter((x) => typeof x === 'string') : [],
      muted: Array.isArray(parsed.muted) ? parsed.muted.filter((x) => typeof x === 'string') : [],
      archived: Array.isArray(parsed.archived) ? parsed.archived.filter((x) => typeof x === 'string') : [],
      stars: Array.isArray(parsed.stars) ? parsed.stars.filter((x) => typeof x === 'string') : [],
    }
  } catch {
    return { ...EMPTY_PREFS }
  }
}

export function saveConvPrefs(userId: string, prefs: ConvPrefs): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(key(userId), JSON.stringify(prefs))
  } catch {
    /* private mode / quota — prefs stay in-memory for this session */
  }
}

export function clearConvPrefs(userId: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(key(userId))
  } catch {
    /* ignore */
  }
}

function toggle(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
}

export function togglePinned(prefs: ConvPrefs, convId: string): ConvPrefs {
  return { ...prefs, pinned: toggle(prefs.pinned, convId) }
}

export function toggleMuted(prefs: ConvPrefs, convId: string): ConvPrefs {
  return { ...prefs, muted: toggle(prefs.muted, convId) }
}

export function toggleArchived(prefs: ConvPrefs, convId: string): ConvPrefs {
  return { ...prefs, archived: toggle(prefs.archived, convId) }
}

export function toggleStar(prefs: ConvPrefs, messageId: string): ConvPrefs {
  return { ...prefs, stars: toggle(prefs.stars, messageId) }
}
