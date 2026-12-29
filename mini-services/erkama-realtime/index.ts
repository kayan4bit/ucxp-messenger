// ─────────────────────────────────────────────────────────────
// ERKAMA Messenger — realtime relay mini-service (standalone bun)
//
// The relay NEVER sees plaintext. Every message payload is an
// opaque, end-to-end-encrypted envelope (MessageDTO) that is
// forwarded verbatim between conversation members. The only
// intelligence here is: authenticate, map users → rooms, relay.
//
// Standalone bun project — the few shared contract types needed
// are copied locally from src/lib/contracts.ts (never imported).
// ─────────────────────────────────────────────────────────────
import { createServer } from 'http'
import { readFileSync } from 'node:fs'
import { Server, type Socket } from 'socket.io'

// ── Local contract copies (from src/lib/contracts.ts) ───────

/** JSON Web Key (SPKI-derived JWK for public, PKCS8-derived for private). */
interface ErJWK {
  kty: string
  crv: string
  x?: string
  y?: string
  d?: string
  ext?: boolean
  key_ops?: string[]
}

type MessageKind = 'TEXT' | 'IMAGE' | 'SYSTEM'

/** Publicly visible user record (public keys included, secrets never). */
interface PublicUser {
  id: string
  email: string
  displayName: string
  bio: string | null
  accent: string
  publicIdentityKey: ErJWK
  signingPublicKey: ErJWK
  createdAt: string
  lastSeenAt: string | null
}

/**
 * What travels through the wire. The relay can only store/forward
 * these opaque fields — `ciphertext` is never decrypted here.
 */
interface MessageDTO {
  id: string
  conversationId: string
  senderId: string
  kind: MessageKind
  ciphertext: string
  iv: string
  signature: string | null
  mediaId: string | null
  media: { id: string; mimeType: string; size: number } | null
  ttlSeconds: number | null
  expiresAt: string | null
  createdAt: string
  sender: Pick<
    PublicUser,
    'id' | 'displayName' | 'accent' | 'publicIdentityKey' | 'signingPublicKey'
  >
}

/** GET /api/socket-auth (Bearer token) — response shape from the Next.js API. */
interface SocketAuthResponse {
  userId: string
  conversationIds: string[]
  /** conversationId → member userIds. */
  members: Record<string, string[]>
  /** GHOST MODE — account opted out of all presence broadcasting. */
  ghostMode?: boolean
}

/** Ack payload for a successful 'erk:auth' handshake. */
interface SocketAuthResult {
  ok: boolean
  userId: string
  conversationIds: string[]
  onlineUserIds: string[]
}

type GlyphPattern = 'pulse' | 'cylon' | 'heartbeat' | 'confirm'

type CallKind = 'audio' | 'video'
type CallQualityProfile = '720p' | '1080p' | '2160p'

/** Per-socket identity stored in socket.data after auth. */
interface SocketUserData {
  userId: string
  conversationIds: string[]
  members: Record<string, string[]>
  token: string
  /** GHOST MODE — this identity is never announced online. */
  ghost: boolean
}

// ── Server setup ────────────────────────────────────────────

// The client contract pins the URL marker at 3005 (?XTransformPort=3005), but
// where the relay BINDS is configurable: on hosts where 3005 is already taken
// the gateway forwards marker 3005 to a different local port. Default is and
// stays 3005, so every standard deployment is unchanged.
const PORT = Number(process.env.UCXP_REALTIME_PORT || 3005)
// Where the Next.js app answers locally. Every host sets PORT (Render 10000,
// Fly 8080, Railway/z.ai whatever the platform picked), so a relay that
// insisted on 127.0.0.1:3000 could never authenticate a single socket: the
// handshake failed with "fetch failed" and every client showed REALTIME
// OFFLINE while messages still posted.
const APP_ORIGIN = (process.env.UCXP_APP_ORIGIN || 'http://127.0.0.1:3000').replace(/\/$/, '')
// Overridable so the relay can be pointed at the web app on another host/port
// (multi-host deploys, and the auth-timeout regression test).
const AUTH_API_URL = process.env.UCXP_SOCKET_AUTH_URL ?? `${APP_ORIGIN}/api/socket-auth`
// Generous on purpose: a managed Postgres (Supabase pooler) can take several
// seconds to answer the FIRST /api/socket-auth after the app boots, and a
// tighter window dropped otherwise-valid sockets.
const AUTH_TIMEOUT_MS = 25_000 // complete 'erk:auth' within 25s or get dropped
// How long a socket's room membership may be trusted without re-asking the
// API. The room fast-path in isMember() is what made revocation invisible: a
// kicked member still held conv:<id> in socket.rooms, so the check returned
// early and refreshMembership() — the only thing that LEAVES revoked rooms —
// never ran. Re-verification is now time-bounded, so a removal the app failed
// to announce still lands within this window.
const MEMBERSHIP_TTL_MS = Number(process.env.UCXP_MEMBERSHIP_TTL_MS || 20_000)
// AUD-PERF MEDIUM: the per-socket SWEEP used to rerun at TTL+2s (≈22s), so
// 1,000 sockets hammered /api/socket-auth ~45×/sec continuously. The sweep
// only has to pick up NEW conversations and evict revoked ones — both
// tolerate a couple of minutes of latency (the fast-path TTL above still
// gates the SEND-side membership checks, which is where the 20s matters).
const SWEEP_INTERVAL_MS = Number(process.env.UCXP_SWEEP_INTERVAL_MS || 120_000)

// AUD-PERF MEDIUM — per-user roster of conversation rooms the relay has
// actually JOINED their sockets to (auth-time roster + sweep diff). The
// message fan-out used to emit to BOTH `conv:<id>` AND `user:<id>` for every
// member — every online member received each envelope TWICE and the client
// deduped it on the wire. When the recipient's roster already contains the
// conversation (the steady state), the user-room emission is skipped; the
// `user:<id>` room is only used for conversations created AFTER the
// recipient's last membership refresh (roster miss). Kicked members keep
// their stale roster entry — which correctly stops their fan-out too.
const onlineConvRoster = new Map<string, Set<string>>()
function rosterOf(userId: string): Set<string> {
  let s = onlineConvRoster.get(userId)
  if (!s) {
    s = new Set()
    onlineConvRoster.set(userId, s)
  }
  return s
}

// ── LIVE USER COUNTER push (relay → app) ─────────────────
// engine.io owns this port with path '/' (plain HTTP cannot be served
// here), so the online-user COUNT is pushed to the Next.js app instead.
// Only the count travels — never user ids.
const PRESENCE_PUSH_URL =
  process.env.UCXP_PRESENCE_URL ?? `${APP_ORIGIN}/api/internal/presence`
// Token resolution (audit C-1 + S-9): env → project-root .env → durable
// secret file db/sync/sync-token. NO legacy static fallback — without a
// configured token the presence push is DISABLED (fail closed, loud log)
// instead of silently sending a publicly-known value.
function resolveSyncToken(): string | null {
  if (process.env.UCXP_SYNC_TOKEN) return process.env.UCXP_SYNC_TOKEN
  try {
    // index.ts lives in <root>/mini-services/erkama-realtime/ → root .env is two up.
    const envFile = readFileSync(new URL('../../.env', import.meta.url), 'utf8')
    const m = /^UCXP_SYNC_TOKEN=(.+)$/m.exec(envFile)
    if (m) return m[1].trim()
  } catch {
    /* no root .env */
  }
  try {
    // Durable secret file — ships inside the db snapshot, survives platform
    // .env reverts and stack restarts (same trust boundary as the database).
    const t = readFileSync(new URL('../../db/sync/sync-token', import.meta.url), 'utf8').trim()
    if (t) return t
  } catch {
    /* no token file */
  }
  return null
}
const PRESENCE_PUSH_TOKEN = resolveSyncToken()
if (!PRESENCE_PUSH_TOKEN) {
  console.error('[ERKAMA REALTIME] NO SYNC TOKEN RESOLVED — presence pushes disabled (fail closed)')
}

let presencePushQueued = false
/** GHOST MODE — user ids opted out of presence. They are tracked internally
 * (sockets still relay messages) but NEVER counted or announced as online. */
const ghostUsers = new Set<string>()
function visibleOnlineCount(): number {
  let n = 0
  for (const id of presence.keys()) if (!ghostUsers.has(id)) n++
  return n
}
function pushOnlineCount(): void {
  if (!PRESENCE_PUSH_TOKEN) return // fail closed — no token, no push
  if (presencePushQueued) return
  presencePushQueued = true
  const snapshot = visibleOnlineCount()
  setTimeout(() => {
    presencePushQueued = false
    console.log(`[ERKAMA REALTIME] presence push → online=${snapshot}`)
    fetch(PRESENCE_PUSH_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-ucxp-sync-token': PRESENCE_PUSH_TOKEN,
      },
      body: JSON.stringify({ online: snapshot }),
      signal: AbortSignal.timeout(4000),
    })
      .then((res) => {
        if (!res.ok) {
          console.warn(`[ERKAMA REALTIME] presence push HTTP ${res.status}`)
        }
      })
      .catch((e) => {
        console.warn(`[ERKAMA REALTIME] presence push failed: ${e instanceof Error ? e.message : String(e)}`)
      })
  }, 250)
}

// Heartbeat: even without presence changes the app must know the relay
// is alive and how many users are online (2-min freshness window there).
setInterval(() => pushOnlineCount(), 30_000).unref?.()

const httpServer = createServer()
// Socket 'error' handler for every connection: closes CVE-2026-160211-class
// crashes where an async allowRequest error on a reset connection (client
// aborts mid-handshake) surfaces as an unhandled 'error' event on the socket.
httpServer.on('connection', (socket) => {
  socket.on('error', () => {
    /* reset/aborted connections are expected — never crash the relay */
  })
})

const io = new Server(httpServer, {
  // DO NOT change the path, it is used by Caddy to forward the request to the correct port
  path: '/',
  // CORS (fix: "Cross-Origin Request Blocked"): reflect the caller's origin
  // for genuinely same-origin traffic instead of a static allowlist — the
  // app must work from the production domain, preview panels and demo
  // hosts alike. allowRequest below is the actual security gate.
  cors: {
    origin: true,
    methods: ['GET', 'POST'],
  },
  // Same-origin reflective gate: allowed when the Origin host equals the
  // Host actually served (true same-origin through any gateway or preview
  // domain) or when there is no Origin (non-browser client). Third-party
  // pages are rejected; per-socket auth is enforced regardless.
  allowRequest: (req, callback) => {
    const origin = req.headers.origin
    if (!origin) return callback(null, true)
    try {
      const host = new URL(origin).hostname
      const servedHost = (req.headers.host || '').split(':')[0]
      const ok =
        (servedHost && host === servedHost) ||
        host.endsWith('.space-z.ai') ||
        host.endsWith('.zai-ai.site') ||
        host === 'localhost' ||
        host === '127.0.0.1'
      return callback(null, ok)
    } catch {
      return callback(null, false)
    }
  },
  // SECURITY (audit L-3): cap single-event payload size (was 1 MB default —
  // floodable). Envelopes are kilobyte-scale; 256 KB is generous headroom.
  maxHttpBufferSize: 262_144,
  pingTimeout: 60000,
  pingInterval: 25000,
})

// ── Presence registry ───────────────────────────────────────

/** userId → live authenticated socket ids. Online while ≥1 socket exists. */
const presence = new Map<string, Set<string>>()

const onlineUserIds = (): string[] =>
  Array.from(presence.keys()).filter((id) => !ghostUsers.has(id)) // GHOST MODE: excluded

// ── Active call registry (LOOSE routing map) ───────────────

/** callId → conversationId — populated on 'erk:call:invite', pruned on hangup.
 *  LOOSE by design (per the gateway contract): the service auto-reloads with
 *  `bun --hot` on save, which clears this map. Unknown-call events then take
 *  documented best-effort paths (signals forward, joins are dropped). */
const activeCalls = new Map<string, string>()
/** callId → first-seen timestamp — drives the stale-registry sweep below. */
const activeCallSeenAt = new Map<string, number>()

// SECURITY (audit R-1): a crashed/closed caller page without a hangup (power
// loss, browser kill) used to leak its registry entry forever. Calls are
// bounded by the 90s no-answer + live-call duration; anything older than 2h
// is by definition dead. Sweep every 5 minutes.
const CALL_REGISTRY_TTL_MS = 2 * 60 * 60 * 1000
setInterval(() => {
  const now = Date.now()
  for (const [callId, seenAt] of activeCallSeenAt) {
    if (now - seenAt > CALL_REGISTRY_TTL_MS) {
      activeCalls.delete(callId)
      activeCallSeenAt.delete(callId)
      console.log(`[ERKAMA REALTIME] stale call registry entry pruned call=${callId}`)
    }
  }
}, 5 * 60 * 1000).unref?.()

// ── PENDING RINGS (closed-tab call delivery) ─────────────────
// A call invite fanned out while the recipient had NO live socket used to
// vanish silently — the tapped lock-screen push popup then reopened an app
// that never rang. Offline invites are now held here per user and delivered
// the moment their NEXT socket authenticates (first device wins). TTL 120s
// outlives the caller's 90s no-answer window; hangup/join prune early.
interface PendingRing {
  conversationId: string
  callId: string
  kind: CallKind
  quality: CallQualityProfile
  fromUserId: string
  ts: number
}
const PENDING_RING_TTL_MS = 120_000
const MAX_PENDING_RINGS_PER_USER = 4
const pendingRings = new Map<string, PendingRing[]>()

function storePendingRing(userId: string, ring: PendingRing): void {
  const now = Date.now()
  const list = (pendingRings.get(userId) ?? []).filter(
    (r) => r.callId !== ring.callId && now - r.ts <= PENDING_RING_TTL_MS,
  )
  list.push(ring)
  while (list.length > MAX_PENDING_RINGS_PER_USER) list.shift()
  pendingRings.set(userId, list)
}

function dropPendingRingByCall(callId: string): void {
  for (const [uid, list] of pendingRings) {
    const next = list.filter((r) => r.callId !== callId)
    if (next.length === 0) pendingRings.delete(uid)
    else if (next.length !== list.length) pendingRings.set(uid, next)
  }
}

setInterval(() => {
  const now = Date.now()
  for (const [uid, list] of pendingRings) {
    const next = list.filter((r) => now - r.ts <= PENDING_RING_TTL_MS)
    if (next.length === 0) pendingRings.delete(uid)
    else if (next.length !== list.length) pendingRings.set(uid, next)
  }
}, 30_000).unref?.()

// ── Per-socket event rate limiter (audit R-2) ────────────────
// A token bucket PER SOCKET over ALL realtime events. Authenticated or not,
// a socket may emit at most RATE_SOCKET_BURST events immediately, refilling
// RATE_SOCKET_RATE tokens per second. Floods are dropped silently (socket.io
// event handlers just return) — the connection stays usable for the legit
// traffic and abusive sockets exhaust their bucket instead of the CPU.
const RATE_SOCKET_RATE = 60 // tokens per second (messages+signals+typing is bursty)
const RATE_SOCKET_BURST = 120
function makeRateLimiter() {
  let tokens = RATE_SOCKET_BURST
  let last = Date.now()
  return () => {
    const now = Date.now()
    tokens = Math.min(RATE_SOCKET_BURST, tokens + ((now - last) / 1000) * RATE_SOCKET_RATE)
    last = now
    if (tokens < 1) return false
    tokens -= 1
    return true
  }
}

// ── Authentication against the Next.js API ──────────────────

// SECURITY FIX (audit H-1): the dedupe used to be a single GLOBAL promise —
// two sockets authenticating with different tokens concurrently could both
// receive the SAME identity (identity confusion → full session takeover on
// the relay). The dedupe is now keyed by token so a promise can never be
// shared across different identities.
const pendingAuthByToken = new Map<string, Promise<SocketAuthResponse>>()

/** Validate a session token via the Next.js API (deduped per token). */
function authenticate(token: string): Promise<SocketAuthResponse> {
  let p = pendingAuthByToken.get(token)
  if (!p) {
    p = (async () => {
      const res = await fetch(AUTH_API_URL, {
        headers: { Authorization: `Bearer ${token}` },
        // Don't let a hung Next.js API hold sockets hostage forever. Kept
        // under AUTH_TIMEOUT_MS so a slow cold start surfaces as a clean
        // per-socket rejection instead of the relay being torn down.
        signal: AbortSignal.timeout(20_000),
      })
      if (!res.ok) throw new Error(`auth rejected (${res.status})`)
      const data = (await res.json()) as SocketAuthResponse
      if (
        !data ||
        typeof data.userId !== 'string' ||
        !Array.isArray(data.conversationIds)
      ) {
        throw new Error('auth response malformed')
      }
      return data
    })()
    pendingAuthByToken.set(token, p)
    // `.finally` returns a NEW promise. Discarding it left the rejection
    // unhandled, and Node exits on unhandled rejections — one slow
    // /api/socket-auth call (or a timeout) killed the relay for every
    // connected client. The catch keeps the dedupe bookkeeping alive.
    void p
      .finally(() => {
        // Small grace period so near-simultaneous handshakes still share
        // the SAME token's fetch; different tokens never share promises.
        setTimeout(() => pendingAuthByToken.delete(token), 250)
      })
      .catch(() => {})
  }
  return p
}

// ── Connection lifecycle ────────────────────────────────────

io.on('connection', (socket: Socket) => {
  console.log(`[ERKAMA REALTIME] connect ${socket.id} (unauthenticated)`)

  let authed = false
  let authResult: SocketAuthResult | null = null
  let pendingAuthForSocket: Promise<SocketAuthResponse> | null = null
  // SECURITY (audit R-2): per-socket token bucket — every C2S handler
  // checks this first; exhausted sockets have events dropped.
  const allowEvent = makeRateLimiter()

  // Blanket per-socket rate limiting: EVERY C2S event handler (auth,
  // messages, receipts, typing, glyphs, all call signaling) draws one
  // token before its logic runs. Floods are dropped BEFORE any DB fetch
  // or fan-out — a abusive socket exhausts its own bucket, not the CPU.
  // Lifecycle events (disconnect/error) stay unwrapped.
  let droppedEvents = 0
  const rawOn = socket.on.bind(socket) as (ev: string, ...rest: unknown[]) => Socket
  ;(socket as unknown as { on: (ev: string, ...rest: unknown[]) => Socket }).on = (
    ev: string,
    ...rest: unknown[]
  ) => {
    if (ev === 'disconnect' || ev === 'error') return rawOn(ev, ...rest)
    const handler = rest[0]
    if (typeof handler !== 'function') return rawOn(ev, ...rest)
    const wrapped = (...cbArgs: unknown[]) => {
      if (!allowEvent()) {
        droppedEvents++
        if (droppedEvents === 1 || droppedEvents % 50 === 0) {
          console.warn(
            `[ERKAMA REALTIME] rate-limit drop socket=${socket.id} user=${authResult?.userId ?? 'unauth'} event=${ev} dropped=${droppedEvents}`,
          )
        }
        return
      }
      ;(handler as (...a: unknown[]) => void)(...cbArgs)
    }
    return rawOn(ev, wrapped, ...rest.slice(1))
  }

  // Unauthenticated sockets get 10s to complete the 'erk:auth' handshake.
  const authTimer = setTimeout(() => {
    if (!authed) {
      console.log(`[ERKAMA REALTIME] auth timeout, dropping ${socket.id}`)
      socket.emit('erk:auth:error', { error: 'authentication timeout' })
      socket.disconnect(true)
    }
  }, AUTH_TIMEOUT_MS)

  const userData = (): SocketUserData | null =>
    authed ? (socket.data as SocketUserData) : null

  /** When this socket last re-verified membership against the API. */
  let lastMembershipAt = Date.now()

  /** Re-fetch membership from the API (picks up brand-new conversations). */
  const refreshMembership = async (): Promise<SocketUserData | null> => {
    const user = userData()
    if (!user) return null
    try {
      const data = await authenticate(user.token)
      // AUDIT FIX (kicked-member revocation): the old code only JOINED the
      // fresh rooms and never LEFT removed ones — a kicked member whose
      // socket stayed connected kept sitting in conv:<id> and kept receiving
      // every message/typing/receipt relay until the connection died, and
      // the auth-time fast-path in isMember kept letting them SEND. Diff the
      // room set: join the new, LEAVE the revoked. A refresh failure is
      // treated as "deny unknown conversations" instead of trusting the
      // stale snapshot.
      const fresh = new Set(data.conversationIds)
      for (const conversationId of fresh) {
        if (!user.conversationIds.includes(conversationId)) socket.join(`conv:${conversationId}`)
        // AUD-PERF: keep the per-user roster in sync with joined rooms.
        rosterOf(user.userId).add(conversationId)
      }
      for (const conversationId of user.conversationIds) {
        if (!fresh.has(conversationId)) socket.leave(`conv:${conversationId}`)
      }
      user.conversationIds = data.conversationIds
      user.members = data.members ?? {}
      return user
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      // BUGFIX (audit): a REVOKED token (logout / ban / session delete) used
      // to keep its rooms and keep RECEIVING fan-out until the tab closed —
      // the refresh only gated SENDING. A definitive rejection (4xx from the
      // auth API) now evicts the socket outright; only transient network/5xx
      // failures keep the current rooms (a down API must not mass-drop every
      // connected user).
      if (/auth rejected \((401|403)\)/.test(msg)) {
        console.log(
          `[ERKAMA REALTIME] token revoked — evicting socket ${socket.id} user=${user.userId}`,
        )
        socket.emit('erk:auth:revoked', { reason: 'session-revoked' })
        socket.disconnect(true)
        return null
      }
      // API unavailable — do NOT hand back the stale membership as truth for
      // new sends; the caller's fast-path only consults this result for NEW
      // conversations, existing sends keep their auth-time grant.
      return null
    }
  }

  // BUGFIX (audit): revoked/logged-out sockets that never send again had no
  // membership refresh at all — they kept receiving conv:<id> fan-out on the
  // stale room set until the tab closed. A per-socket sweep re-verifies every
  // MEMBERSHIP_TTL_MS and diff-joins/leaves rooms (refreshMembership also
  // evicts sockets whose token has been revoked — logout, ban, revoke-all).
  // Cleared on disconnect (see below) so it never outlives the socket.
  let sweepTimer: ReturnType<typeof setInterval> | null = null
  const startSweep = () => {
    if (sweepTimer) return
    sweepTimer = setInterval(() => {
      void refreshMembership().then((u) => {
        if (u) lastMembershipAt = Date.now()
      })
    }, SWEEP_INTERVAL_MS)
  }

  /** Authenticated AND a member of the conversation (auto-refreshes stale membership). */
  const isMember = async (conversationId: unknown): Promise<string | null> => {
    if (typeof conversationId !== 'string' || !authed) return null
    // Fast-path on the ACTUAL socket rooms, but only while the answer is fresh.
    // Without the TTL this returned early forever after a removal, because a
    // kicked socket keeps its room until refreshMembership() leaves it — and
    // that only ran when the socket was NOT in the room. Time-bounding the
    // trust makes every send re-check membership at least once per window.
    const fresh = Date.now() - lastMembershipAt < MEMBERSHIP_TTL_MS
    if (fresh && socket.rooms.has(`conv:${conversationId}`)) return conversationId
    const refreshed = await refreshMembership()
    lastMembershipAt = Date.now()
    return refreshed?.conversationIds.includes(conversationId) ? conversationId : null
  }

  // ── Auth handshake: client emits 'erk:auth' { token } ─────

  socket.on(
    'erk:auth',
    async (
      payload: unknown,
      ack?: (result: SocketAuthResult) => void,
    ) => {
      // Already authenticated → re-ack with current identity.
      // NOTE: the ack goes BOTH to the callback (if the client passed one)
      // AND as an 'erk:auth:ok' event — the web client listens for the EVENT
      // (it re-emits erk:auth without a callback on reconnect), so the event
      // is the source of truth for reconnect call re-join + online state.
      if (authed && authResult) {
        const again = { ...authResult, onlineUserIds: onlineUserIds() }
        ack?.(again)
        socket.emit('erk:auth:ok', again)
        return
      }

      const token =
        (payload as { token?: unknown } | null | undefined)?.token
      if (typeof token !== 'string' || token.length === 0) {
        console.log(`[ERKAMA REALTIME] auth rejected ${socket.id}: missing token`)
        socket.emit('erk:auth:error', { error: 'missing token' })
        socket.disconnect(true)
        return
      }

      try {
        // Dedupe concurrent auth attempts on the same socket.
        if (!pendingAuthForSocket) {
          // `.finally` returns a NEW promise; discarding it left the rejection
          // unhandled and Node kills the whole relay on the first slow or
          // failed /api/socket-auth call (seen as "REALTIME OFFLINE" for every
          // user until the supervisor restarted us). The rejection is still
          // surfaced by the `await` below, so swallowing it here is safe.
          const pending = authenticate(token)
          pendingAuthForSocket = pending
          void pending
            .catch(() => {})
            .finally(() => {
              if (pendingAuthForSocket === pending) pendingAuthForSocket = null
            })
        }
        const data = await pendingAuthForSocket

        authed = true
        clearTimeout(authTimer)

        socket.data = {
          userId: data.userId,
          conversationIds: data.conversationIds,
          members: data.members ?? {},
          token,
          ghost: data.ghostMode === true,
        } satisfies SocketUserData
        if (socket.data.ghost) ghostUsers.add(data.userId)
        else ghostUsers.delete(data.userId)
        socket.join(`user:${data.userId}`)
        socket.join('authed') // SECURITY: presence events only reach authenticated sockets
        for (const conversationId of data.conversationIds) {
          socket.join(`conv:${conversationId}`)
        }
        // AUD-PERF: remember which conv rooms this user's sockets sit in so
        // the message fan-out can skip redundant user-room emissions.
        for (const conversationId of data.conversationIds) rosterOf(data.userId).add(conversationId)

        const firstSocketForUser = !presence.has(data.userId)
        const sockets = presence.get(data.userId) ?? new Set<string>()
        sockets.add(socket.id)
        presence.set(data.userId, sockets)
        pushOnlineCount()

        authResult = {
          ok: true,
          userId: data.userId,
          conversationIds: data.conversationIds,
          onlineUserIds: onlineUserIds(),
        }
        ack?.(authResult)
        socket.emit('erk:auth:ok', authResult)

        // ── PENDING RING DELIVERY — invites held while fully offline fire
        // now, the moment this user's first device authenticates.
        const held = pendingRings.get(data.userId)
        if (held && held.length > 0) {
          pendingRings.delete(data.userId)
          const now = Date.now()
          let delivered = 0
          for (const ring of held) {
            if (now - ring.ts > PENDING_RING_TTL_MS) continue
            delivered++
            socket.emit('erk:call:ring', {
              conversationId: ring.conversationId,
              callId: ring.callId,
              kind: ring.kind,
              quality: ring.quality,
              fromUserId: ring.fromUserId,
              fromDisplayName: 'MEMBER',
              ts: ring.ts,
            })
          }
          if (delivered > 0) {
            console.log(
              `[ERKAMA REALTIME] delivered ${delivered} pending ring(s) to user=${data.userId}`,
            )
          }
        }

        if (firstSocketForUser && !socket.data.ghost) {
          // GHOST MODE: ghost users are never announced online (not even once).
          // Presence reaches ONLY authenticated sockets (audit M-5) — an
          // unauthenticated socket within its 10s grace window cannot harvest
          // the online-id list.
          io.to('authed').emit('erk:presence', {
            userId: data.userId,
            online: true,
            onlineUserIds: onlineUserIds(),
          })
        }

        console.log(
          `[ERKAMA REALTIME] auth ok user=${data.userId} socket=${socket.id} convs=${data.conversationIds.length} online=${presence.size}`,
        )
        // Start the periodic membership/revocation sweep (BUGFIX audit —
        // see refreshMembership): every ~22s the room set is re-verified
        // against the API and revoked tokens are evicted.
        startSweep()
      } catch (err) {
        const error = err instanceof Error ? err.message : 'authentication failed'
        console.log(`[ERKAMA REALTIME] auth rejected ${socket.id}: ${error}`)
        socket.emit('erk:auth:error', { error })
        socket.disconnect(true)
      }
    },
  )

  // ── Conversation-scoped relays (auth + membership enforced) ─

  socket.on('erk:join', (payload?: { conversationId?: string }) => {
    void (async () => {
      const conversationId = await isMember(payload?.conversationId)
      if (!conversationId) return
      socket.join(`conv:${conversationId}`)
      console.log(
        `[ERKAMA REALTIME] join conv=${conversationId} user=${userData()?.userId}`,
      )
    })()
  })

  socket.on(
    'erk:typing',
    async (payload?: { conversationId?: string; isTyping?: boolean }) => {
      const user = userData()
      if (!user) return
      const conversationId = payload?.conversationId
      const isTyping = payload?.isTyping
      if (typeof conversationId !== 'string' || typeof isTyping !== 'boolean') return
      // SECURITY (audit W-4): live membership check — the auth-time snapshot
      // goes stale when members are added/removed mid-session. Fast path is
      // the snapshot; only a miss triggers a refresh.
      if (!(await isMember(conversationId))) return
      socket.to(`conv:${conversationId}`).emit('erk:typing', {
        conversationId,
        userId: user.userId,
        isTyping,
      })
    },
  )

  socket.on(
    'erk:message',
    (payload?: { conversationId?: string; message?: MessageDTO }) => {
      void (async () => {
        const user = userData()
        if (!user) return
        const conversationId = payload?.conversationId
        const message = payload?.message
        const okConv = await isMember(conversationId)
        if (!okConv || !message || typeof message !== 'object') return

        // SECURITY (audit H-2): sender-identity enforcement. The relay
        // stamps the authenticated userId onto the envelope — a socket can
        // never attribute its message to another member, even with a
        // modified client. If an attacker built the AAD around a spoofed
        // senderId, the receiver's decrypt fails (tamper-evident) instead
        // of rendering an impersonated message. The signature travels
        // inside the DTO untouched.
        message.senderId = user.userId

        // Opaque relay: MessageDTO is forwarded verbatim, never parsed.
        socket.to(`conv:${okConv}`).emit('erk:message:new', {
          conversationId: okConv,
          message,
        })

        // Fan out to member user rooms ONLY for members whose sockets have
        // NOT already joined the conv room (AUD-PERF: the old unconditional
        // fan-out delivered every message twice to every online member).
        // Roster miss = conversation created after the recipient's last
        // membership refresh (or the recipient is offline — emission to an
        // absent room is a no-op). Kicked members keep a stale roster entry,
        // which correctly stops their delivery here as well.
        const memberIds = user.members[okConv] ?? []
        for (const memberId of memberIds) {
          if (memberId === user.userId) continue
          if (rosterOf(memberId).has(okConv)) continue
          io.to(`user:${memberId}`).emit('erk:message:new', {
            conversationId: okConv,
            message,
          })
        }
        console.log(
          `[ERKAMA REALTIME] relay message conv=${okConv} from=${user.userId} fanout=${memberIds.length}`,
        )
      })()
    },
  )

  socket.on(
    'erk:receipt',
    async (payload?: { conversationId?: string; lastReadAt?: string }) => {
      const user = userData()
      if (!user) return
      const conversationId = payload?.conversationId
      const lastReadAt = payload?.lastReadAt
      if (typeof conversationId !== 'string' || typeof lastReadAt !== 'string') return
      // SECURITY (audit W-4): live membership check (see erk:typing).
      if (!(await isMember(conversationId))) return
      socket.to(`conv:${conversationId}`).emit('erk:receipt', {
        conversationId,
        userId: user.userId,
        lastReadAt,
      })
    },
  )

  // ── Direct-to-user relays (auth enforced + relationship enforced) ──

  /** True when the two identities share at least one conversation. */
  const knows = (user: SocketUserData, otherId: string): boolean =>
    Object.values(user.members).some((list) => Array.isArray(list) && list.includes(otherId))

  socket.on(
    'erk:verified',
    (payload?: { toUserId?: string; byDisplayName?: string }) => {
      const user = userData()
      if (!user) return
      const toUserId = payload?.toUserId
      const byDisplayName = payload?.byDisplayName
      if (typeof toUserId !== 'string' || toUserId === user.userId) return
      // SECURITY (audit M-5): only contacts that share a conversation can
      // fire toasts at each other, and the display name is length-capped —
      // no more forged verification spam to arbitrary users.
      if (!knows(user, toUserId)) return
      io.to(`user:${toUserId}`).emit('erk:verified', {
        byUserId: user.userId,
        byDisplayName: typeof byDisplayName === 'string' ? byDisplayName.slice(0, 48) : 'MEMBER',
      })
      console.log(`[ERKAMA REALTIME] relay verified from=${user.userId} to=${toUserId}`)
    },
  )

  socket.on(
    'erk:glyph',
    (payload?: { toUserId?: string; pattern?: GlyphPattern }) => {
      const user = userData()
      if (!user) return
      const toUserId = payload?.toUserId
      const pattern = payload?.pattern
      if (typeof toUserId !== 'string' || toUserId === user.userId) return
      // Same relationship guard as erk:verified (audit M-5).
      if (!knows(user, toUserId)) return
      const PATTERNS: GlyphPattern[] = ['pulse', 'cylon', 'heartbeat', 'confirm']
      if (!PATTERNS.includes(pattern as GlyphPattern)) return
      io.to(`user:${toUserId}`).emit('erk:glyph', {
        fromUserId: user.userId,
        pattern,
      })
      console.log(
        `[ERKAMA REALTIME] relay glyph=${pattern} from=${user.userId} to=${toUserId}`,
      )
    },
  )

  // ── WebRTC call signaling relay (C2S) ──────────────────────
  // Media never touches this service — only opaque SDP blobs and ICE
  // candidates hop through, routed per the contracts in the call registry.
  // NOTE on display names: this relay has no user-directory source (the
  // socket-auth response carries userIds only), so it sends the placeholder
  // 'MEMBER' — clients resolve the real name from their local users map.

  socket.on(
    'erk:call:invite',
    (payload?: {
      conversationId?: string
      callId?: string
      kind?: CallKind
      quality?: CallQualityProfile
    }) => {
      void (async () => {
        const user = userData()
        if (!user) return
        const conversationId = await isMember(payload?.conversationId)
        if (!conversationId) return
        const callId = payload?.callId
        const kind = payload?.kind
        const quality = payload?.quality
        if (
          typeof callId !== 'string' ||
          (kind !== 'audio' && kind !== 'video') ||
          (quality !== '720p' && quality !== '1080p' && quality !== '2160p')
        ) {
          return
        }
        activeCalls.set(callId, conversationId)
        activeCallSeenAt.set(callId, Date.now())

        // Ring EVERY member of the conversation except the sender, via their
        // user room so members who haven't joined the conv room still get it.
        // Members with NO live socket get the invite HELD (pending ring) so
        // it re-fires the instant their next device authenticates — that is
        // what makes a tapped lock-screen popup actually ring the app.
        const memberIds = user.members[conversationId] ?? []
        for (const memberId of memberIds) {
          if (memberId === user.userId) continue
          if (!presence.has(memberId)) {
            storePendingRing(memberId, {
              conversationId,
              callId,
              kind,
              quality,
              fromUserId: user.userId,
              ts: Date.now(),
            })
          }
          io.to(`user:${memberId}`).emit('erk:call:ring', {
            conversationId,
            callId,
            kind,
            quality,
            fromUserId: user.userId,
            fromDisplayName: 'MEMBER',
            ts: Date.now(),
          })
        }
        console.log(
          `[ERKAMA REALTIME] call invite conv=${conversationId} call=${callId} kind=${kind} q=${quality} from=${user.userId} fanout=${memberIds.length}`,
        )
      })()
    },
  )

  socket.on('erk:call:join', (payload?: { callId?: string }) => {
    void (async () => {
      const user = userData()
      if (!user) return
      const callId = payload?.callId
      if (typeof callId !== 'string') return
      const conversationId = activeCalls.get(callId)
      if (!conversationId) {
        // Unknown call — the map was likely lost to a hot reload. Dropping
        // (honest limitation): without the conversationId we cannot verify
        // membership or find the fan-out rooms.
        console.log(`[ERKAMA REALTIME] call join for unknown call=${callId} — dropped`)
        return
      }
      const okConv = await isMember(conversationId)
      if (!okConv) return

      // An answer means the pending ring (if any) is consumed everywhere.
      dropPendingRingByCall(callId)

      // Everyone in the conversation (joiner's own room too) learns that
      // this user is in the call → existing participants mesh a peer to them.
      const memberIds = user.members[okConv] ?? []
      for (const memberId of memberIds) {
        io.to(`user:${memberId}`).emit('erk:call:joined', {
          callId,
          userId: user.userId,
          displayName: 'MEMBER',
        })
      }
      console.log(
        `[ERKAMA REALTIME] call join call=${callId} user=${user.userId} fanout=${memberIds.length}`,
      )
    })()
  })

  socket.on('erk:call:leave', (payload?: { callId?: string }) => {
    void (async () => {
      const user = userData()
      if (!user) return
      const callId = payload?.callId
      if (typeof callId !== 'string') return
      const conversationId = activeCalls.get(callId)
      if (!conversationId) return
      const okConv = await isMember(conversationId)
      if (!okConv) return
      const memberIds = user.members[okConv] ?? []
      for (const memberId of memberIds) {
        io.to(`user:${memberId}`).emit('erk:call:leave', {
          callId,
          userId: user.userId,
        })
      }
      console.log(`[ERKAMA REALTIME] call leave call=${callId} user=${user.userId}`)
    })()
  })

  socket.on('erk:call:hangup', (payload?: { callId?: string; reason?: string }) => {
    void (async () => {
      const user = userData()
      if (!user) return
      const callId = payload?.callId
      if (typeof callId !== 'string') return
      const conversationId = activeCalls.get(callId)
      if (!conversationId) return
      const okConv = await isMember(conversationId)
      if (!okConv) return
      // `reason` is an optional client-side extension of the declared
      // C2S payload (contracts only promise { callId }).
      const reason = typeof payload?.reason === 'string' ? payload.reason : 'HANGUP'
      // A hung-up call (cancel / no-answer / ended) kills every pending
      // ring for it — a device opening later must not resurrect it.
      dropPendingRingByCall(callId)
      const memberIds = user.members[okConv] ?? []
      for (const memberId of memberIds) {
        io.to(`user:${memberId}`).emit('erk:call:hangup', {
          callId,
          reason,
        })
      }
      // The callId is dead once hung up — prune the registry entry.
      activeCalls.delete(callId)
      console.log(
        `[ERKAMA REALTIME] call hangup call=${callId} reason=${reason} from=${user.userId}`,
      )
    })()
  })

  socket.on(
    'erk:call:signal',
    (payload?: { callId?: string; toUserId?: string; data?: unknown }) => {
      const user = userData()
      if (!user) return
      const callId = payload?.callId
      const toUserId = payload?.toUserId
      const data = payload?.data
      if (typeof callId !== 'string' || typeof toUserId !== 'string' || data === undefined) {
        return
      }
      if (toUserId === user.userId) return // no self-signaling
      // SECURITY (audit R-3): SDP offers/answers are 1–8 KB, ICE candidates
      // <1 KB. Anything beyond 64 KB is abuse (maxHttpBufferSize allows 256 KB
      // for messages, but signaling never needs it).
      if (JSON.stringify(data ?? null).length > 65_536) return
      const conversationId = activeCalls.get(callId)
      if (conversationId) {
        // Verify the SENDER is a member of the call's conversation before
        // relaying their SDP/ICE, AND that the TARGET is a member too —
        // otherwise an authenticated user could probe arbitrary user rooms
        // with crafted signaling payloads.
        if (!user.conversationIds.includes(conversationId)) return
        const memberIds = user.members[conversationId] ?? []
        if (!memberIds.includes(toUserId)) return
      } else {
        // Unknown call — most likely the registry was lost to a hot reload
        // while a call was live. SECURITY (audit M-4): best-effort forward
        // only between identities that actually share a conversation — an
        // unknown callId must never become a channel to arbitrary user
        // rooms (the receiving client drops unmatched callIds, but the
        // forward itself was unauthenticated cross-user delivery).
        if (!knows(user, toUserId)) {
          console.log(
            `[ERKAMA REALTIME] call signal for unknown call=${callId} — no shared conversation, dropped`,
          )
          return
        }
        console.log(
          `[ERKAMA REALTIME] call signal for unknown call=${callId} — best-effort forward`,
        )
      }
      io.to(`user:${toUserId}`).emit('erk:call:signal', {
        callId,
        fromUserId: user.userId,
        data,
      })
    },
  )

  socket.on(
    'erk:call:state',
    (payload?: {
      callId?: string
      mic?: boolean
      cam?: boolean
      screen?: boolean
    }) => {
      void (async () => {
        const user = userData()
        if (!user) return
        const callId = payload?.callId
        if (typeof callId !== 'string') return
        const conversationId = activeCalls.get(callId)
        if (!conversationId) return
        const okConv = await isMember(conversationId)
        if (!okConv) return
        const mic = payload?.mic
        const cam = payload?.cam
        const screen = payload?.screen
        if (
          typeof mic !== 'boolean' ||
          typeof cam !== 'boolean' ||
          typeof screen !== 'boolean'
        ) {
          return
        }
        const memberIds = user.members[okConv] ?? []
        for (const memberId of memberIds) {
          io.to(`user:${memberId}`).emit('erk:call:state', {
            callId,
            userId: user.userId,
            mic,
            cam,
            screen,
          })
        }
      })()
    },
  )

  // ── Lifecycle ─────────────────────────────────────────────

  socket.on('disconnect', (reason: string) => {
    clearTimeout(authTimer)
    if (sweepTimer) {
      clearInterval(sweepTimer)
      sweepTimer = null
    }
    const user = userData()
    if (!user) {
      console.log(`[ERKAMA REALTIME] disconnect ${socket.id} (${reason}, never authenticated)`)
      return
    }
    const sockets = presence.get(user.userId)
    if (sockets) {
      sockets.delete(socket.id)
      if (sockets.size === 0) {
        presence.delete(user.userId)
        ghostUsers.delete(user.userId) // GHOST MODE: cleanup
        if (!user.ghost) {
          io.to('authed').emit('erk:presence', {
            userId: user.userId,
            online: false,
            onlineUserIds: onlineUserIds(),
          })
        }
        pushOnlineCount()
        console.log(
          `[ERKAMA REALTIME] offline user=${user.userId} (${reason}) online=${presence.size}`,
        )
      }
    }
    console.log(`[ERKAMA REALTIME] disconnect user=${user.userId} socket=${socket.id} (${reason})`)
  })

  socket.on('error', (error: Error) => {
    console.error(`[ERKAMA REALTIME] socket error ${socket.id}:`, error)
  })
})

// Engine-level handshake failures (bad requests, transport issues, etc.)
// AUDIT C5-L7: log code + message only — err.context is the raw request
// object (can carry X-Forwarded-For / User-Agent headers) and must never
// reach the logs.
io.engine.on('connection_error', (err) => {
  console.error('[ERKAMA REALTIME] engine connection_error:', {
    code: err.code,
    message: err.message,
  })
})

// ── Listen (port hardcoded per gateway contract) ────────────

// ── Internal control plane: instant membership revocation ───
// engine.io owns PORT and answers every request on it, so this gets its own
// listener. The TTL above bounds the damage of a missed revocation; this makes
// it immediate. It is DISABLED unless a token is configured — an unauthenticated
// revoke endpoint would let anyone evict anyone.
const CONTROL_PORT = Number(process.env.UCXP_REALTIME_CONTROL_PORT || PORT + 1)
const REVOKE_TOKEN = process.env.UCXP_REVOKE_TOKEN || resolveSyncToken()

const controlServer = createServer((req, res) => {
  const send = (code: number, payload: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json' })
    res.end(JSON.stringify(payload))
  }
  if (!REVOKE_TOKEN) return send(503, { error: 'REVOKE DISABLED — NO TOKEN CONFIGURED' })
  if (req.method !== 'POST' || !req.url?.startsWith('/revoke')) return send(404, { error: 'NOT FOUND' })
  if (req.headers['x-erkama-revoke-token'] !== REVOKE_TOKEN) return send(403, { error: 'FORBIDDEN' })

  let body = ''
  req.on('data', (chunk) => {
    body += chunk
    if (body.length > 4096) req.destroy()
  })
  req.on('end', () => {
    let parsed: { userId?: unknown; conversationId?: unknown } | null = null
    try {
      parsed = JSON.parse(body)
    } catch {
      return send(400, { error: 'INVALID JSON' })
    }
    const userId = typeof parsed?.userId === 'string' ? parsed.userId : ''
    const conversationId = typeof parsed?.conversationId === 'string' ? parsed.conversationId : ''
    if (!userId || !conversationId) return send(400, { error: 'userId AND conversationId REQUIRED' })

    let evicted = 0
    for (const [, peer] of io.sockets.sockets) {
      const data = peer.data as SocketUserData | undefined
      if (!data || data.userId !== userId) continue
      peer.leave(`conv:${conversationId}`)
      if (Array.isArray(data.conversationIds)) {
        data.conversationIds = data.conversationIds.filter((id) => id !== conversationId)
      }
      peer.emit('erk:conv:revoked', { conversationId })
      evicted++
    }
    console.log(`[ERKAMA REALTIME] revoked user=${userId} conv=${conversationId} sockets=${evicted}`)
    send(200, { ok: true, evicted })
  })
})

controlServer.on('connection', (socket) => {
  socket.on('error', () => {
    /* reset/aborted control connections are expected */
  })
})

if (REVOKE_TOKEN) {
  controlServer.listen(CONTROL_PORT, () => {
    console.log(`[ERKAMA REALTIME] revoke control listening on :${CONTROL_PORT}`)
  })
} else {
  console.warn('[ERKAMA REALTIME] revoke control DISABLED — set UCXP_REVOKE_TOKEN (or UCXP_SYNC_TOKEN)')
}

httpServer.listen(PORT, () => {
  console.log(`[ERKAMA REALTIME] listening on :${PORT}`)
})

// ── Graceful shutdown ───────────────────────────────────────

const shutdown = (signal: string) => {
  console.log(`[ERKAMA REALTIME] received ${signal}, shutting down...`)
  io.close()
  controlServer.close()
  httpServer.close(() => {
    console.log('[ERKAMA REALTIME] closed')
    process.exit(0)
  })
  // Safety net: force-exit if lingering sockets refuse to drain.
  setTimeout(() => process.exit(0), 3000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
