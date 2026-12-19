import 'server-only'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — realtime push hook.
// Fire-and-forget notify to the :3005 socket.io relay. The relay
// fans the event out to the target users' sockets; nothing here
// blocks or fails the API call when the relay is unreachable
// (clients catch up via the `since` cursor on next fetch).
// ─────────────────────────────────────────────────────────────

const RELAY_ORIGIN = process.env.REALTIME_ORIGIN || 'http://127.0.0.1:3006'
const SECRET = process.env.REALTIME_SECRET || ''

export interface NotifyPush {
  userIds: string[]
  type: 'conversation.new' | 'conversation.message' | 'conversation.read' | 'presence.update'
  conversationId?: string
  payload?: string
}

export function pushNotify(push: NotifyPush): void {
  if (!SECRET || push.userIds.length === 0) return
  void fetch(`${RELAY_ORIGIN}/notify`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SECRET}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(push),
  }).catch(() => {})
}
