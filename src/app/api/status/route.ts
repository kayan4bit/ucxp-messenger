// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — /api/status
// WhatsApp-style 24h ephemeral status updates. END-TO-END ENCRYPTED:
// the server stores AES-256-GCM ciphertext + per-viewer ECDH-wrapped
// content keys (the ConversationKey pattern, domain = statusId) and
// can never open either. The recipient set is enforced to be the
// poster's OWN contact list (+ the poster) — status can never be
// abused as a broadcast channel to arbitrary users.
//
//   GET    → sweep expired, then my statuses + statuses addressed to me
//   POST   → sealed status { ciphertext, iv, keys[] }  (12/hour cap)
//   DELETE → ?id=  remove my own status early
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, toPublicUser, checkRate, assertBoundedBody, USER_PUBLIC_SELECT } from '@/lib/auth'
import type { PostStatusBody, StatusAudienceMemberDTO, StatusDTO, StatusKeyDTO } from '@/lib/contracts'

const STATUS_TTL_MS = 24 * 60 * 60 * 1000
const MAX_CIPHERTEXT = 8 * 1024 // 700-char text sealed → < 1.5 KB base64
const MAX_KEYS = 256

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/
const STATUS_ID_RE = /^[A-Za-z0-9_-]{16,40}$/

function isB64(s: unknown, maxLen: number): s is string {
  return typeof s === 'string' && s.length > 0 && s.length <= maxLen && B64_RE.test(s)
}

/** Sweep expired rows (StatusKey rows cascade). Cheap + indexed. */
async function sweepExpired() {
  await db.statusPost.deleteMany({ where: { expiresAt: { lt: new Date() } } })
}

/** AUDIT F14 — the MUTUAL status audience of a user: their own contacts
 *  (people I store) ∪ followers (people who store ME). Statuses are a
 *  reciprocal relationship — the old one-directional allow-list silently
 *  hid MY statuses from anyone who had added me without me adding them
 *  back (the real "I don't see status" semantics), because no key row
 *  could exist for a viewer outside the poster's own contact list.
 *  PRIVACY: blocked pairs (either direction) are excluded from the
 *  audience — a blocked account never receives status keys. */
async function statusAudienceIds(userId: string): Promise<Set<string>> {
  const [contacts, followers, blocks] = await Promise.all([
    db.contact.findMany({ where: { ownerId: userId }, select: { targetUserId: true } }),
    db.contact.findMany({ where: { targetUserId: userId }, select: { ownerId: true } }),
    db.blockRecord.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      select: { blockerId: true, blockedId: true },
    }),
  ])
  const blocked = new Set<string>()
  for (const b of blocks) {
    blocked.add(b.blockerId)
    blocked.add(b.blockedId)
  }
  const ids = new Set<string>([userId])
  for (const c of contacts) if (!blocked.has(c.targetUserId)) ids.add(c.targetUserId)
  for (const f of followers) if (!blocked.has(f.ownerId)) ids.add(f.ownerId)
  return ids
}

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    await sweepExpired()
    const rows = await db.statusPost.findMany({
      where: {
        expiresAt: { gt: new Date() },
        OR: [{ userId: me.id }, { keys: { some: { forUserId: me.id } } }],
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { user: { select: USER_PUBLIC_SELECT }, keys: true },
    })
    const statuses: StatusDTO[] = rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      user: toPublicUser(r.user),
      ciphertext: r.ciphertext,
      iv: r.iv,
      // Addressed-to-me copies only — for my OWN rows return every key so
      // my other devices can unwrap the self-addressed copy. Wrapped keys
      // are useless to anyone without the target private key either way.
      keys:
        r.userId === me.id
          ? r.keys.map((k) => ({
              forUserId: k.forUserId,
              wrappedKey: k.wrappedKey,
              iv: k.iv,
              keyVersion: k.keyVersion,
            }))
          : r.keys
              .filter((k) => k.forUserId === me.id)
              .map((k) => ({
                forUserId: k.forUserId,
                wrappedKey: k.wrappedKey,
                iv: k.iv,
                keyVersion: k.keyVersion,
              })),
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
    }))

    // AUDIT F14 — ship the MUTUAL audience (with public identity keys) so
    // the poster's client can wrap a content key for EVERY entitled viewer,
    // including followers that are not in the poster's own address book.
    const audienceIds = await statusAudienceIds(me.id)
    const audienceUsers = await db.user.findMany({
      where: { id: { in: [...audienceIds] } },
      select: { id: true, username: true, displayName: true, publicIdentityKey: true },
    })
    const audience: StatusAudienceMemberDTO[] = audienceUsers.map((u) => ({
      id: u.id,
      username: u.username ?? '',
      displayName: u.displayName,
      publicIdentityKey: u.publicIdentityKey,
    }))

    return NextResponse.json({ statuses, audience })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (!checkRate(`status:${me.id}`, 12, 60 * 60_000)) {
      throw new HttpError(429, 'RATE LIMITED — TOO MANY STATUSES')
    }
    assertBoundedBody(req, 131_072)
    const body = (await req.json().catch(() => null)) as PostStatusBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')
    // The client-generated id doubles as the HKDF wrap domain — charset-checked.
    if (typeof body.id !== 'string' || !STATUS_ID_RE.test(body.id)) throw new HttpError(400, 'INVALID STATUS ID')
    if (!isB64(body.ciphertext, MAX_CIPHERTEXT)) throw new HttpError(400, 'INVALID CIPHERTEXT')
    if (!isB64(body.iv, 24)) throw new HttpError(400, 'INVALID IV')
    if (!Array.isArray(body.keys) || body.keys.length === 0 || body.keys.length > MAX_KEYS) {
      throw new HttpError(400, 'INVALID KEYS')
    }

    // AUDIT F14 — recipient allow-list: the poster + their contacts ∪ their
    // followers (mutual relationship set). Status can still never become a
    // broadcast channel to arbitrary users.
    const allowed = await statusAudienceIds(me.id)
    const seen = new Set<string>()
    for (const k of body.keys) {
      if (!k || typeof k !== 'object') throw new HttpError(400, 'INVALID KEY ROW')
      if (typeof k.forUserId !== 'string' || !allowed.has(k.forUserId)) {
        throw new HttpError(403, 'RECIPIENT NOT IN CONTACTS')
      }
      if (!isB64(k.wrappedKey, 512)) throw new HttpError(400, 'INVALID WRAPPED KEY')
      if (!isB64(k.iv, 24)) throw new HttpError(400, 'INVALID KEY IV')
      if (seen.has(k.forUserId)) throw new HttpError(400, 'DUPLICATE RECIPIENT')
      seen.add(k.forUserId)
    }
    // The poster must wrap a copy for themselves — that is what lets their
    // other devices decrypt the same status.
    if (!seen.has(me.id)) throw new HttpError(400, 'MISSING SELF KEY')

    const created = await db.statusPost.create({
      data: {
        id: body.id,
        userId: me.id,
        ciphertext: body.ciphertext,
        iv: body.iv,
        expiresAt: new Date(Date.now() + STATUS_TTL_MS), // server-set, client cannot extend
        keys: {
          create: body.keys.map((k) => ({
            forUserId: k.forUserId,
            wrappedKey: k.wrappedKey,
            iv: k.iv,
            keyVersion: 1,
          })),
        },
      },
      include: { user: { select: USER_PUBLIC_SELECT }, keys: true },
    })

    const dto: StatusDTO = {
      id: created.id,
      userId: created.userId,
      user: toPublicUser(created.user),
      ciphertext: created.ciphertext,
      iv: created.iv,
      keys: created.keys.map(
        (k): StatusKeyDTO => ({
          forUserId: k.forUserId,
          wrappedKey: k.wrappedKey,
          iv: k.iv,
          keyVersion: k.keyVersion,
        }),
      ),
      createdAt: created.createdAt.toISOString(),
      expiresAt: created.expiresAt.toISOString(),
    }
    return NextResponse.json({ ok: true, status: dto })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!id) throw new HttpError(400, 'MISSING id')
    const row = await db.statusPost.findUnique({ where: { id } })
    if (!row || row.userId !== me.id) throw new HttpError(404, 'STATUS NOT FOUND')
    await db.statusPost.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
