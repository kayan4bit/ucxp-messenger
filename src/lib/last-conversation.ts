// ─────────────────────────────────────────────────────────────
// Last-opened conversation, remembered per account.
//
// Reloading the app used to drop the user on the empty "Choose a quiet
// moment" pane even though the thread was right there in the list. Only the
// conversation id is stored (metadata, never content) and it is scoped to the
// account so a second user on a shared device cannot be bounced into someone
// else's thread.
// ─────────────────────────────────────────────────────────────

const KEY_BASE = 'ucxp.lastConv'

function keyFor(meId: string | null | undefined): string | null {
  return meId ? `${KEY_BASE}.${meId}` : null
}

export function saveLastConversation(meId: string | null | undefined, convId: string | null): void {
  const key = keyFor(meId)
  if (!key) return
  try {
    if (convId) window.localStorage.setItem(key, convId)
    else window.localStorage.removeItem(key)
  } catch {
    /* private mode / storage disabled */
  }
}

export function loadLastConversation(meId: string | null | undefined): string | null {
  const key = keyFor(meId)
  if (!key) return null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}
