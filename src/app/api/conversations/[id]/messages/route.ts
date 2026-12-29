// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET/POST /api/conversations/[id]/messages
// Server stores ONLY opaque AES-256-GCM ciphertext + IV + signature.
// GET also purges expired (self-destructed) messages globally.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, checkRate, assertBoundedBody } from '@/lib/auth'
import {
  ErJWK,
  MessageDTO,
  MessageKind,
  SendMessageBody,
} from '@/lib/contracts'
import { MESSAGE_WITH_RELS_INCLUDE } from '@/lib/serial-selects'
import { syncConversationFiles } from '@/lib/entity-store'
import { pushNewMessage } from '@/lib/push'
import { messageSendDenied } from '@/lib/privacy-server'

type MessageWithRels = Prisma.MessageGetPayload<{ include: typeof MESSAGE_WITH_RELS_INCLUDE }>

const MESSAGE_KINDS: MessageKind[] = [
  'TEXT', 'IMAGE', 'FILE', 'REACTION',
  // ── SUPER-APP WAVE (all sealed E2EE envelopes — the relay stays blind) ──
  'INK',      // SECRET INK — hold-to-reveal text
  'CAPSULE',  // TIME CAPSULE — sealed until unlockAt
  'BURN',     // BURN AFTER READ — melts on read
  'SIGNAL',   // client protocol signals {t:'burnack'} — never rendered
  'POLL',     // mini-app poll
  'VOTE',     // poll vote envelope (metadata-grade, like REACTION)
  'ROLL',     // provably fair coin/dice
  'IOU',      // E2EE wallet ledger entry
]
// 'REACTION' = E2EE emoji reaction envelope (encrypted {t:'reaction', targetId, emoji});
// the server never sees the plaintext, it only relays the opaque envelope.
// 'SYSTEM' is server-internal ONLY: letting members post kind:'SYSTEM' would let
// anyone fabricate trusted-looking "[SYSTEM EVENT]" bubbles
// (fake removals, fake rekey notices, phishing in the trusted style).
const MAX_MESSAGE_CIPHERTEXT = 87_382 // ≈64KB binary, base64
const MAX_MESSAGE_IV = 64 // AES-GCM IVs are 12 bytes → ≤16 base64 chars; 64 is generous
const MAX_MESSAGE_SIGNATURE = 1024 // ECDSA P-256 signatures ≈96 base64 chars
const MAX_MESSAGE_SIGNATURE_PQ = 8192 // ML-DSA-65 signatures ≈4412 base64 chars

// Throttle for the global expired-message purge (runs at most once per
// minute per process — the GET path used to scan-delete on every request).
let lastPurgeAt = 0

// Base64 (standard or url-safe), non-empty.
const B64_RE = /^[A-Za-z0-9+/\-_]+={0,2}$/
// UCXP-MEGOLM framing prefixes: 'E3:' = ratchet envelope, 'E4:' =
// UCXP-MEGOLM-v4 COMPOSITE (Megolm ratchet inside the UCXP armor layer).
// Both are framing prefixes followed by pure base64 — accepted here,
// verified cryptographically on every client.
const RATCHET_PREFIXES = ['E4:', 'E3:'] as const
function isB64ish(v: unknown): v is string {
  if (typeof v !== 'string' || v.length === 0) return false
  for (const p of RATCHET_PREFIXES) {
    if (v.startsWith(p)) return B64_RE.test(v.slice(p.length))
  }
  return B64_RE.test(v)
}

function parseJwk(raw: string): ErJWK {
  try {
    return JSON.parse(raw) as ErJWK
  } catch {
    return { kty: 'EC', crv: 'P-256' }
  }
}

function toMessageDTO(m: MessageWithRels): MessageDTO {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    kind: m.kind as MessageKind,
    replyToId: m.replyToId,
    ciphertext: m.ciphertext,
    iv: m.iv,
    signature: m.signature,
    signaturePq: m.signaturePq ?? null,
    mediaId: m.mediaId,
    media: m.media ? { id: m.media.id, mimeType: m.media.mimeType, size: m.media.size } : null,
    ttlSeconds: m.ttlSeconds,
    expiresAt: m.expiresAt ? m.expiresAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    editedAt: m.editedAt ? m.editedAt.toISOString() : null,
    sender: {
      id: m.sender.id,
      displayName: m.sender.displayName,
      accent: m.sender.accent,
      avatar: m.sender.avatar,
      publicIdentityKey: parseJwk(m.sender.publicIdentityKey),
      signingPublicKey: parseJwk(m.sender.signingPublicKey),
      pqSigningPublicKey: m.sender.pqSigningPubKey ? (JSON.parse(m.sender.pqSigningPubKey) as { k: string; pk: string }) : null,
    },
  }
}

async function assertMember(conversationId: string, userId: string): Promise<void> {
  const member = await db.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { id: true },
  })
  if (!member) throw new HttpError(404, 'CONVERSATION NOT FOUND')
}

// ── GET: message history (oldest → newest, last `limit`) ────
// Supports a `before` ISO-date cursor for back-pagination: returns the
// `limit` messages strictly older than that instant (still newest-first
// query, reversed to ASC for the client). Absent → newest page as before.

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    await assertMember(id, me.id)

    // Enforce self-destruct globally: purge every expired message.
    // Throttled to 1/min per process — a hot polling path must not run a
    // table-wide delete scan on every request.
    const now = Date.now()
    if (now - lastPurgeAt > 60_000) {
      lastPurgeAt = now
      await db.message.deleteMany({ where: { expiresAt: { lt: new Date() } } })
    }

    const url = new URL(req.url)
    const rawLimit = url.searchParams.get('limit')
    let limit = 200
    if (rawLimit !== null) {
      const n = Number(rawLimit)
      if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'INVALID LIMIT')
      limit = Math.min(n, 500)
    }

    // Back-pagination cursor: (createdAt, id) COMPOUND (audit ISA2-004).
    // `createdAt` alone permanently skipped same-instant messages at the
    // page boundary (bulk sends / restored imports) — they were excluded
    // from the current page AND every later `before` page. The tie-break
    // mirrors the orderBy exactly: (t' < t) OR (t' = t AND id' < id).
    const rawBefore = url.searchParams.get('before')
    const rawBeforeId = url.searchParams.get('beforeId')
    let before: Date | null = null
    let beforeId: string | null = null
    if (rawBefore !== null) {
      const t = new Date(rawBefore).getTime()
      if (!Number.isFinite(t)) throw new HttpError(400, 'INVALID BEFORE CURSOR')
      before = new Date(t)
      if (rawBeforeId !== null) {
        if (typeof rawBeforeId !== 'string' || rawBeforeId.length === 0 || rawBeforeId.length > 64) {
          throw new HttpError(400, 'INVALID BEFORE CURSOR ID')
        }
        beforeId = rawBeforeId
      }
    }

    // NOTE: Prisma object literals cannot carry two `OR` keys — the cursor
    // filter and the expiry filter are combined through `AND` instead.
    const rows = await db.message.findMany({
      // The purge above is throttled, so a TTL can expire between sweeps.
      // Filtering here is what actually makes a message disappear on time.
      where: {
        conversationId: id,
        AND: [
          before
            ? beforeId
              ? { OR: [{ createdAt: { lt: before } }, { AND: [{ createdAt: before }, { id: { lt: beforeId } }] }] }
              : { createdAt: { lt: before } }
            : {},
          { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      include: MESSAGE_WITH_RELS_INCLUDE,
    })
    rows.reverse() // createdAt ASC for the client

    const res = NextResponse.json({ messages: rows.map(toMessageDTO) })
    // Message payloads are private, authenticated data (audit ISA2-005).
    res.headers.set('Cache-Control', 'no-store')
    return res
  } catch (err) {
    return errorResponse(err)
  }
}

// ── POST: append an encrypted message ───────────────────────

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    await assertMember(id, me.id)

    // ── PRIVACY ENFORCEMENT (blocks + whoCanMessage) ──
    // Hard blocks in EITHER direction and DM messaging gates are
    // enforced server-side BEFORE any ciphertext is stored.
    const memberRows = await db.conversationMember.findMany({
      where: { conversationId: id },
      select: { userId: true },
    })
    const convRow = await db.conversation.findUnique({
      where: { id },
      select: { type: true },
    })
    const denial = await messageSendDenied(
      me.id,
      { id, type: convRow?.type ?? 'DIRECT' },
      memberRows.map((m) => m.userId),
    )
    if (denial === 'BLOCKED') {
      throw new HttpError(403, 'BLOCKED RELATIONSHIP — MESSAGE REFUSED')
    }
    if (denial === 'MESSAGES_RESTRICTED') {
      throw new HttpError(403, 'RECIPIENT DOES NOT ACCEPT MESSAGES FROM YOU')
    }

    // Rate limit: 60 message sends per minute per user.
    if (!checkRate(`msg:${me.id}`, 60, 60_000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }

    // SECURITY (audit M-3): bound the body before it is buffered. Real
    // sends are ≤ ~96KB (ciphertext cap + envelope fields).
    assertBoundedBody(req, 131_072)

    const body = (await req.json().catch(() => null)) as Partial<SendMessageBody> | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const kind = body.kind
    if (!kind || !MESSAGE_KINDS.includes(kind)) throw new HttpError(400, 'INVALID MESSAGE KIND')
    if (!isB64ish(body.ciphertext)) throw new HttpError(400, 'INVALID CIPHERTEXT')
    if (body.ciphertext.length > MAX_MESSAGE_CIPHERTEXT) {
      throw new HttpError(400, 'CIPHERTEXT TOO LARGE (MAX ≈64KB)')
    }
    if (!isB64ish(body.iv)) throw new HttpError(400, 'INVALID IV')
    if (body.iv.length > MAX_MESSAGE_IV) throw new HttpError(400, 'IV TOO LARGE')
    if (body.signature !== undefined && body.signature !== null && typeof body.signature !== 'string') {
      throw new HttpError(400, 'INVALID SIGNATURE')
    }
    if (typeof body.signature === 'string' && body.signature.length > MAX_MESSAGE_SIGNATURE) {
      throw new HttpError(400, 'SIGNATURE TOO LARGE')
    }
    if (body.signaturePq !== undefined && body.signaturePq !== null && typeof body.signaturePq !== 'string') {
      throw new HttpError(400, 'INVALID PQ SIGNATURE')
    }
    if (typeof body.signaturePq === 'string' && body.signaturePq.length > MAX_MESSAGE_SIGNATURE_PQ) {
      throw new HttpError(400, 'PQ SIGNATURE TOO LARGE')
    }

    let ttlSeconds: number | null = null
    if (body.ttlSeconds !== undefined && body.ttlSeconds !== null) {
      if (!Number.isInteger(body.ttlSeconds) || body.ttlSeconds < 5 || body.ttlSeconds > 86_400) {
        throw new HttpError(400, 'INVALID ttlSeconds (INTEGER 5..86400)')
      }
      ttlSeconds = body.ttlSeconds
    }

    // ── WhatsApp-style reply: must reference a message in the SAME conversation ──
    let replyToId: string | null = null
    if (body.replyToId !== undefined && body.replyToId !== null) {
      if (typeof body.replyToId !== 'string' || body.replyToId.length === 0) {
        throw new HttpError(400, 'INVALID replyToId')
      }
      const target = await db.message.findUnique({
        where: { id: body.replyToId },
        select: { conversationId: true },
      })
      if (!target || target.conversationId !== id) {
        throw new HttpError(400, 'REPLY TARGET NOT IN THIS CONVERSATION')
      }
      replyToId = body.replyToId
    }

    let mediaId: string | null = null
    if (kind === 'IMAGE' || kind === 'FILE') {
      if (typeof body.mediaId !== 'string' || body.mediaId.length === 0) {
        throw new HttpError(400, 'mediaId REQUIRED FOR MEDIA MESSAGES')
      }
      // Ownership enforced: the sender may only attach media they uploaded
      // themselves. Without this, any member could attach another user's
      // asset id and give their own conversation members a download path
      // to ciphertext the sender never intended to share.
      const media = await db.mediaAsset.findUnique({
        where: { id: body.mediaId },
        select: { id: true, ownerId: true },
      })
      if (!media) throw new HttpError(404, 'MEDIA NOT FOUND')
      if (media.ownerId !== me.id) throw new HttpError(403, 'NOT YOUR MEDIA ASSET')
      mediaId = body.mediaId
    } else if (body.mediaId) {
      throw new HttpError(400, 'mediaId ONLY ALLOWED FOR MEDIA MESSAGES')
    }

    const expiresAt = ttlSeconds ? new Date(Date.now() + ttlSeconds * 1000) : null

    // IDEMPOTENT RETRY: the IV is random per encryption, so a second request
    // carrying the same (ciphertext, iv) from the same sender is a retry of a
    // send the client never saw acknowledged — not a new message. Returning the
    // stored row keeps a flaky network from producing duplicates.
    const replay = await db.message.findFirst({
      where: {
        conversationId: id,
        senderId: me.id,
        ciphertext: body.ciphertext,
        iv: body.iv,
        createdAt: { gte: new Date(Date.now() - 10 * 60_000) },
      },
      include: MESSAGE_WITH_RELS_INCLUDE,
      orderBy: { createdAt: 'desc' },
    })
    if (replay) return NextResponse.json({ message: toMessageDTO(replay), duplicate: true })

    const message = await db.message.create({
      data: {
        conversationId: id,
        senderId: me.id,
        kind,
        replyToId,
        ciphertext: body.ciphertext,
        iv: body.iv,
        signature: body.signature ?? null,
        signaturePq: body.signaturePq ?? null,
        mediaId,
        ttlSeconds,
        expiresAt,
      },
      include: MESSAGE_WITH_RELS_INCLUDE,
    })

    // Metadata-grade envelopes (REACTION / VOTE / SIGNAL) never bump the
    // conversation list — they are signals, not messages.
    const METADATA_KINDS = new Set(['REACTION', 'VOTE', 'SIGNAL'])
    if (!METADATA_KINDS.has(kind)) {
      await db.conversation.update({ where: { id }, data: { updatedAt: new Date() } })
    }

    // ENTITY-STORE mirror — GROUP → group file; DIRECT → both mailbox files.
    // AUD-PERF HIGH: this used to be AWAITED inside the send request. The
    // DIRECT path re-fetches ALL the sender's conversations × last-500
    // messages (with ciphertext) and rewrites both mailbox JSONC files
    // synchronously — 100ms-2s of added latency on EVERY single message.
    // The mirror exists only for disaster recovery; it is best-effort by
    // design (its own errors are caught internally), so it now runs
    // detached: the response no longer waits for disk writes.
    void syncConversationFiles(id)

    // ── LOCK-SCREEN PUSH (fire-and-forget, never blocks the response) ──
    // Metadata-only fanout (sender name + conversation name — NEVER
    // plaintext) to every other member's subscribed devices so locked /
    // closed browsers still pop a real system notification.
    // Metadata-grade envelopes (VOTE / SIGNAL) never push.
    if (!METADATA_KINDS.has(kind)) {
      void pushNewMessage({
        conversationId: id,
        senderId: me.id,
        senderName: me.displayName,
        messageKind: kind,
      })
    }

    return NextResponse.json({ message: toMessageDTO(message) })
  } catch (err) {
    return errorResponse(err)
  }
}
