// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — realtime notification relay (mini-service).
//
// Wire's webapp talks to a WebSocket notification stream; UCXP
// mirrors that architecture: this socket.io relay fans out
// notification events ("you have new envelopes — come fetch")
// to the right user rooms. It NEVER sees plaintext and never
// stores anything: authentication and room membership come from
// the Next.js API (GET /api/socket-auth with the caller's Bearer
// token), and message payloads remain opaque Proteus ciphertext
// in the database — clients fetch them over REST.
//
// Ports (engine.io owns :3005 with path '/', exactly like the
// gateway contract; the internal notify hook lives on a
// localhost-only control port :3006 and is never exposed):
//   :3005 — socket.io (browser clients via Caddy XTransformPort)
//   :3006 — control (POST /notify from the Next.js API, 127.0.0.1)
// ─────────────────────────────────────────────────────────────

import { createServer, type IncomingMessage, type ServerResponse } from 'http'
import { Server, type Socket } from 'socket.io'

// Bun auto-loads .env from the CWD only; this service's cwd is its own
// folder, so load the project-root .env explicitly (REALTIME_SECRET).
try {
  const envText = await Bun.file(new URL('../../.env', import.meta.url)).text()
  for (const line of envText.split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
} catch {
  // No root .env — run with ambient environment only.
}

/** Durable shared secret: platform boots rewrite .env to only
 *  DATABASE_URL, so the secret also lives beside the database in
 *  db/realtime.secret (survives redeploys). Both sides resolve in
 *  the same order: env → .env → db/realtime.secret → generate. */
async function resolveNotifySecret(): Promise<string> {
  const fromEnv = process.env.REALTIME_SECRET || process.env.NOTIFY_SECRET
  if (fromEnv) return fromEnv
  const secretUrl = new URL('../../db/realtime.secret', import.meta.url)
  try {
    const file = await Bun.file(secretUrl).text()
    const trimmed = file.trim()
    if (trimmed) return trimmed
  } catch {
    // Not present — generate and persist for the Next.js side to read.
  }
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('')
  try {
    await Bun.write(secretUrl, secret)
  } catch {
    // Read-only FS — both sides fall back to the same constant.
    return 'ucxp-internal-relay-fallback'
  }
  return secret
}

const SOCKET_PORT = 3005
const CONTROL_PORT = 3006
const NEXT_ORIGIN = 'http://127.0.0.1:3000'
/** Shared secret guarding the internal /notify push hook. */
const NOTIFY_SECRET = await resolveNotifySecret()

interface SocketAuthResponse {
  userId: string
  conversationIds: string[]
  members: Record<string, string[]>
}

interface NotifyPush {
  userIds: string[]
  type: 'conversation.new' | 'conversation.message' | 'conversation.read' | 'presence.update' | 'user.update'
  conversationId?: string
  payload?: string
}

// ── Socket relay (:3005, engine.io path '/') ─────────────────
const io = new Server(createServer(), {
  // DO NOT change the path — the Caddy gateway forwards
  // /?XTransformPort=3005 by matching the query, path '/'.
  path: '/',
  cors: { origin: true, credentials: false },
  transports: ['websocket', 'polling'],
})

/** userId -> set of sockets (one user may hold several browser tabs). */
const online = new Map<string, Set<string>>()
/** socket.id -> member roster snapshot { conversationId: userId[] } */
const rosters = new Map<string, Record<string, string[]>>()
/** socket.id -> userId */
const sockUser = new Map<string, string>()

function onlineIds(): string[] {
  return [...online.keys()]
}

let presenceTimer: ReturnType<typeof setTimeout> | null = null
function broadcastPresence(): void {
  if (presenceTimer) return
  presenceTimer = setTimeout(() => {
    presenceTimer = null
    for (const [sid] of rosters) {
      io.to(sid).emit('ucxp:presence', { online: onlineIds() })
    }
  }, 400)
}

io.on('connection', (socket: Socket) => {
  socket.on('ucxp:auth', async (data: { token?: string }) => {
    try {
      const token = data?.token
      if (!token) {
        socket.emit('ucxp:auth-error', { error: 'TOKEN MISSING' })
        return
      }
      const res = await fetch(`${NEXT_ORIGIN}/api/socket-auth`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) {
        socket.emit('ucxp:auth-error', { error: `AUTH ${res.status}` })
        return
      }
      const auth = (await res.json()) as SocketAuthResponse
      const userId = auth.userId
      sockUser.set(socket.id, userId)
      rosters.set(socket.id, auth.members ?? {})
      if (!online.has(userId)) online.set(userId, new Set())
      online.get(userId)!.add(socket.id)
      for (const conversationId of auth.conversationIds ?? []) {
        socket.join(`conv:${conversationId}`)
      }
      socket.join(`user:${userId}`)
      socket.emit('ucxp:auth-ok', { userId })
      broadcastPresence()
    } catch {
      socket.emit('ucxp:auth-error', { error: 'AUTH FAILED' })
    }
  })

  // Typing indicators: relayed to the OTHER members of the conversation.
  socket.on('ucxp:typing', (data: { conversationId?: string }) => {
    const userId = sockUser.get(socket.id)
    const conversationId = data?.conversationId
    if (!userId || !conversationId) return
    const roster = rosters.get(socket.id)?.[conversationId] ?? []
    const targets = roster.filter(u => u !== userId)
    for (const t of targets) {
      io.to(`user:${t}`).emit('ucxp:typing', { conversationId, userId })
    }
  })

  // Read receipts: relayed to the other members.
  socket.on('ucxp:read', (data: { conversationId?: string }) => {
    const userId = sockUser.get(socket.id)
    const conversationId = data?.conversationId
    if (!userId || !conversationId) return
    const roster = rosters.get(socket.id)?.[conversationId] ?? []
    const targets = roster.filter(u => u !== userId)
    for (const t of targets) {
      io.to(`user:${t}`).emit('ucxp:read', { conversationId })
    }
  })

  // Call signaling (WebRTC SDP/ICE relay — Wire's calling model:
  // signaling metadata through the relay, media peer-to-peer, so
  // the relay never touches call media at all).
  socket.on(
    'ucxp:call',
    (data: { type?: string; conversationId?: string; to?: string; video?: boolean; sdp?: string; candidate?: unknown }) => {
      const userId = sockUser.get(socket.id)
      const to = data?.to
      if (!userId || !to || !data?.type) return
      // Only relay to peers who actually share a conversation with us.
      const roster = rosters.get(socket.id) ?? {}
      const shared = Object.values(roster).some(members => members.includes(to))
      if (!shared) return
      io.to(`user:${to}`).emit('ucxp:call', {
        type: data.type,
        conversationId: data.conversationId,
        from: userId,
        video: data.video ?? false,
        sdp: data.sdp,
        candidate: data.candidate,
      })
    },
  )

  socket.on('disconnect', () => {
    const userId = sockUser.get(socket.id)
    sockUser.delete(socket.id)
    rosters.delete(socket.id)
    if (userId) {
      const set = online.get(userId)
      if (set) {
        set.delete(socket.id)
        if (set.size === 0) online.delete(userId)
      }
      broadcastPresence()
    }
  })
})

io.listen(SOCKET_PORT)

// ── Control server (:3006, 127.0.0.1 only) ──────────────────
const control = createServer((req: IncomingMessage, res: ServerResponse) => {
  if (req.method === 'POST' && (req.url === '/notify' || req.url === '/notify/')) {
    // Internal hook from the Next.js API — guarded by shared secret.
    const auth = req.headers.authorization ?? ''
    if (!NOTIFY_SECRET || auth !== `Bearer ${NOTIFY_SECRET}`) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'FORBIDDEN' }))
      return
    }
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      try {
        const push = JSON.parse(Buffer.concat(chunks).toString('utf8')) as NotifyPush
        console.log('[relay] notify', push.type, (push.userIds ?? []).length, 'users')
        for (const userId of push.userIds ?? []) {
          io.to(`user:${userId}`).emit('ucxp:notify', {
            type: push.type,
            conversationId: push.conversationId,
            payload: push.payload,
          })
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'BAD REQUEST' }))
      }
    })
    return
  }
  if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, app: 'ucxp-realtime', online: onlineIds().length }))
    return
  }
  res.writeHead(404, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ error: 'NOT FOUND' }))
})

control.listen(CONTROL_PORT, '127.0.0.1', () => {
  console.log(`[ucxp-realtime] relay on :${SOCKET_PORT} (engine.io path "/"), control on 127.0.0.1:${CONTROL_PORT}`)
})

// Debug: log control-hook pushes (removed before ship).
