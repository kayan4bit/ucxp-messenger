// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET/POST /api/conversations/[id]/keys
// Per-recipient wrapped conversation keys. The server only sees
// ECDH-wrapped opaque blobs — it cannot derive the group key.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, assertBoundedBody, checkRate } from '@/lib/auth'
import { PostKeysBody, WrappedKeyDTO } from '@/lib/contracts'
import { writeGroupFile, writeMailboxFile } from '@/lib/entity-store'

// SECURITY (audit 6-a #4): a hard CEILING on key versions. Any member used
// to be able to publish keyVersion = 2^31-1 in one request; the split-brain
// guard then rejected every legitimate future rekey at lower versions
// forever — permanently bricking key distribution for the room. Real
// rekey counts are tiny (rotation is a rare manual operation).
const KEY_VERSION_CEILING = 100_000

// Base64 (standard or url-safe), non-empty.
const B64_RE = /^[A-Za-z0-9+/\-_]+={0,2}$/
function isB64ish(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && B64_RE.test(v)
}

async function assertMember(conversationId: string, userId: string): Promise<void> {
  const member = await db.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { id: true },
  })
  if (!member) throw new HttpError(404, 'CONVERSATION NOT FOUND')
}

// ── GET: every key wrapped FOR the authenticated member ─────

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    await assertMember(id, me.id)

    const rows = await db.conversationKey.findMany({
      where: { conversationId: id, forUserId: me.id },
      orderBy: [{ keyVersion: 'asc' }, { createdAt: 'asc' }],
    })

    const keys: WrappedKeyDTO[] = rows.map((k) => ({
      id: k.id,
      conversationId: k.conversationId,
      fromUserId: k.fromUserId,
      forUserId: k.forUserId,
      wrappedKey: k.wrappedKey,
      iv: k.iv,
      pqCt: k.pqCt,
      wrapMode: (k.wrapMode as 'PQ' | 'HYBRID' | null) ?? null,
      keyVersion: k.keyVersion,
      createdAt: k.createdAt.toISOString(),
    }))

    return NextResponse.json({ keys })
  } catch (err) {
    return errorResponse(err)
  }
}

// ── POST: publish wrapped keys for other members ────────────

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params

    await assertMember(id, me.id)

    // SECURITY (audit 6-a #12): publishing writes up to 512 rows + rewrites
    // mirror files per call — unthrottled, that is a DB/file churn vector.
    if (!checkRate(`keys:${me.id}`, 20, 60_000)) throw new HttpError(429, 'RATE LIMITED')

    // SECURITY (audit M-3): bound the batch body before buffering.
    assertBoundedBody(req, 4_194_304)

    const body = (await req.json().catch(() => null)) as Partial<PostKeysBody> | null
    if (!body || !Array.isArray(body.keys) || body.keys.length === 0) {
      throw new HttpError(400, 'INVALID BODY')
    }
    // SECURITY (audit M-3): bound the batch — a conversation has bounded
    // members; 512 entries covers any realistic member×version matrix and
    // stops write-amplification abuse (100k-entry batches).
    if (body.keys.length > 512) throw new HttpError(413, 'TOO MANY KEY ENTRIES')

    const entries: Array<{
      forUserId: string
      wrappedKey: string
      iv: string
      keyVersion: number
      pqCt: string | null
      wrapMode: 'PQ' | 'HYBRID' | null
    }> = []
    for (const k of body.keys) {
      if (!k || typeof k.forUserId !== 'string' || !isB64ish(k.wrappedKey) || !isB64ish(k.iv)) {
        throw new HttpError(400, 'INVALID KEY ENTRY')
      }
      // SECURITY (audit M-3): per-entry size caps (real wrapped keys are
      // ~64-200 base64 chars; iv is 16 chars).
      // PURE POST-QUANTUM handshake rows carry two KEM ciphertexts + an
      // ML-DSA-65 signature inside the wrapped payload (~12 KB base64).
      if (k.wrappedKey.length > 65_536 || k.iv.length > 64) {
        throw new HttpError(413, 'KEY ENTRY TOO LARGE')
      }
      // POST-QUANTUM HYBRID: optional ML-KEM ciphertext (base64, exactly
      // 1568 bytes → 2092 b64 chars). Validated strictly; NULL keeps the
      // wrap classical-only (legacy clients / PQ-less recipients).
      let pqCt: string | null = null
      if (k.pqCt !== undefined && k.pqCt !== null) {
        if (typeof k.pqCt !== 'string' || !isB64ish(k.pqCt) || k.pqCt.length !== 2092) {
          throw new HttpError(400, 'INVALID PQ CIPHERTEXT')
        }
        pqCt = k.pqCt
      }
      let wrapMode: 'PQ' | 'HYBRID' | null = null
      if (k.wrapMode !== undefined && k.wrapMode !== null) {
        if (k.wrapMode !== 'PQ' && k.wrapMode !== 'HYBRID') {
          throw new HttpError(400, 'INVALID WRAP MODE')
        }
        wrapMode = k.wrapMode
      }
      let keyVersion = 1
      if (k.keyVersion !== undefined && k.keyVersion !== null) {
        if (!Number.isInteger(k.keyVersion) || k.keyVersion < 1) {
          throw new HttpError(400, 'INVALID keyVersion')
        }
        if (k.keyVersion > KEY_VERSION_CEILING) {
          throw new HttpError(400, 'keyVersion ABOVE CEILING — rekey from the current version')
        }
        keyVersion = k.keyVersion
      }
      entries.push({
        forUserId: k.forUserId,
        wrappedKey: k.wrappedKey,
        iv: k.iv,
        keyVersion,
        pqCt,
        wrapMode,
      })
    }

    // Every recipient must be a member of this conversation.
    const members = await db.conversationMember.findMany({
      where: { conversationId: id },
      select: { userId: true },
    })
    const memberIds = new Set(members.map((m) => m.userId))
    for (const e of entries) {
      if (!memberIds.has(e.forUserId)) {
        throw new HttpError(400, 'TARGET USER IS NOT A CONVERSATION MEMBER')
      }
    }

    // SECURITY (audit F-8): rekey split-brain guard.
    // 1) A writer with a stale roster must not publish a version below the
    //    conversation's current max — that would drag members back onto an
    //    old session.
    // 2) Two different senders racing on the SAME version is a split-brain:
    //    last-writer-wins would leave members on incompatible keys at one
    //    version. Only idempotent identical re-POSTs (same sender, same
    //    blob — a client retry) may overwrite. A rejected re-key converges:
    //    the loser refetches keys, unwraps the winner's session, moves on.
    // AUDIT F2: the aggregate check + conflict probe + upserts now run in ONE
    // interactive transaction. SQLite serializes writes, so a second racing
    // rekey now OBSERVES the first writer's rows instead of both passing the
    // check-then-act window and forking the same keyVersion across two seeds
    // (which permanently deadlocked the conversation: no later re-key trigger
    // ever fires again once both peers hold entry.version == keyVersion).
    await db.$transaction(async (tx) => {
      const maxRow = await tx.conversationKey.aggregate({
        where: { conversationId: id },
        _max: { keyVersion: true },
      })
      const maxVersion = maxRow._max.keyVersion ?? 0
      // ISA-008: only a room governor (OWNER/ADMIN, or the earliest member
      // for legacy governor-less groups) may publish a NEW group session
      // version. A plain member can still publish the creator's initial
      // v1 (maxVersion 0) or re-wrap the current version idempotently, but
      // cannot rotate the room onto a key of their choosing.
      if (entries.some((e) => e.keyVersion > maxVersion)) {
        const convMeta = await tx.conversation.findUnique({
          where: { id },
          select: {
            type: true,
            members: { orderBy: { joinedAt: 'asc' }, select: { userId: true, role: true } },
          },
        })
        if (convMeta?.type === 'GROUP') {
          const mine = convMeta.members.find((m) => m.userId === me.id)
          const hasGovernor = convMeta.members.some((m) => m.role === 'OWNER' || m.role === 'ADMIN')
          const isGovernor = hasGovernor
            ? mine?.role === 'OWNER' || mine?.role === 'ADMIN'
            : convMeta.members[0]?.userId === me.id
          if (!isGovernor) {
            throw new HttpError(403, 'ONLY GROUP OWNERS OR ADMINS CAN ROTATE THE ROOM KEY')
          }
        }
      }
      for (const e of entries) {
        if (e.keyVersion < maxVersion) {
          throw new HttpError(409, 'KEY VERSION STALE — fetch keys and rekey with a higher version')
        }
        if (e.keyVersion === maxVersion) {
          const existing = await tx.conversationKey.findFirst({
            where: { conversationId: id, keyVersion: e.keyVersion },
            select: { fromUserId: true, wrappedKey: true },
          })
          if (existing && (existing.fromUserId !== me.id || existing.wrappedKey !== e.wrappedKey)) {
            throw new HttpError(409, 'KEY VERSION CONFLICT — this session version is already published')
          }
        }
      }

      for (const e of entries) {
        await tx.conversationKey.upsert({
          where: {
            conversationId_forUserId_keyVersion: {
              conversationId: id,
              forUserId: e.forUserId,
              keyVersion: e.keyVersion,
            },
          },
          create: {
            conversationId: id,
            fromUserId: me.id,
            forUserId: e.forUserId,
            wrappedKey: e.wrappedKey,
            iv: e.iv,
            keyVersion: e.keyVersion,
            pqCt: e.pqCt,
            wrapMode: e.wrapMode,
          },
          update: {
            wrappedKey: e.wrappedKey,
            iv: e.iv,
            fromUserId: me.id,
            wrapMode: e.wrapMode,
          },
        })
      }
    })

    // ENTITY-STORE mirror — the key distribution/rotation is recorded in
    // the conversation's file tier (the group file persists
    // keyVersion = max ConversationKey.keyVersion; DIRECT rooms refresh
    // both mailbox tiers).
    const conv = await db.conversation.findUnique({ where: { id }, select: { type: true } })
    if (conv?.type === 'GROUP') {
      await writeGroupFile(id)
    } else if (conv) {
      const members = await db.conversationMember.findMany({
        where: { conversationId: id },
        select: { userId: true },
      })
      for (const m of members) await writeMailboxFile(m.userId)
    }

    return NextResponse.json({ ok: true, stored: entries.length })
  } catch (err) {
    return errorResponse(err)
  }
}
