import 'server-only'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — realtime push hook.
// Fire-and-forget notify to the :3005 socket.io relay. The relay
// fans the event out to the target users' sockets; nothing here
// blocks or fails the API call when the relay is unreachable
// (clients catch up via the `since` cursor on next fetch).
//
// Secret resolution: platform boots rewrite .env to only
// DATABASE_URL, so the shared secret ALSO lives in the durable
// db/realtime.secret file (same volume as custom.db — survives
// redeploys). Order: env → db/realtime.secret → generate one.
// ─────────────────────────────────────────────────────────────

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

const RELAY_ORIGIN = process.env.REALTIME_ORIGIN || 'http://127.0.0.1:3006'

function resolveSecret(): string {
  const fromEnv = process.env.REALTIME_SECRET || process.env.NOTIFY_SECRET
  if (fromEnv) return fromEnv
  try {
    const secretPath = join(process.cwd(), 'db', 'realtime.secret')
    if (existsSync(secretPath)) {
      const file = readFileSync(secretPath, 'utf8').trim()
      if (file) return file
    }
    // Generate and persist — the db/ volume survives redeploys.
    mkdirSync(join(process.cwd(), 'db'), { recursive: true })
    const bytes = new Uint8Array(32)
    crypto.getRandomValues(bytes)
    const secret = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
    writeFileSync(secretPath, secret, { mode: 0o644 })
    return secret
  } catch {
    // Read-only FS or missing cwd — last-resort stable constant so
    // the two processes can still agree (localhost-only, internal).
    return 'ucxp-internal-relay-fallback'
  }
}

const SECRET = resolveSecret()

export interface NotifyPush {
  userIds: string[]
  type: 'conversation.new' | 'conversation.message' | 'conversation.read' | 'presence.update' | 'user.update'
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
