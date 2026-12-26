'use client'

// ─────────────────────────────────────────────────────────────
// UCXP TAB SYNC — multi-tab coherence over BroadcastChannel.
//
// Two tabs of the same account used to fight over localStorage-backed
// state (conversation prefs and drafts are written per keystroke from
// whichever tab last touched them, so a pin made in tab A silently
// vanished when tab B re-saved its stale copy). Every writer now
// broadcasts its save; other tabs re-read the same key from storage.
// Nothing sensitive ever crosses the channel — the events carry only
// a user id and a topic name; the payload lives in localStorage
// (same-origin, same as before).
// ─────────────────────────────────────────────────────────────

export type TabEvent =
  | { type: 'prefs'; uid: string }
  | { type: 'drafts'; uid: string }

const CHANNEL = 'ucxp-tabs'

let channel: BroadcastChannel | null = null

function chan(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null
  try {
    return (channel ??= new BroadcastChannel(CHANNEL))
  } catch {
    return null
  }
}

/** Fire-and-forget: tell the other tabs of this account that a
 *  localStorage-backed slice changed on disk. */
export function broadcastTab(evt: TabEvent): void {
  try {
    chan()?.postMessage(evt)
  } catch {
    /* channel closed — nothing to sync */
  }
}

/** Subscribe to other tabs' saves. Returns an unsubscribe function. */
export function listenTabs(handler: (evt: TabEvent) => void): () => void {
  const c = chan()
  if (!c) return () => undefined
  const fn = (e: MessageEvent) => {
    try {
      handler(e.data as TabEvent)
    } catch {
      /* malformed event — ignore */
    }
  }
  c.addEventListener('message', fn)
  return () => {
    try {
      c.removeEventListener('message', fn)
    } catch {
      /* already gone */
    }
  }
}
