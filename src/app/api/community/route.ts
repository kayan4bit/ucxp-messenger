// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET/POST /api/community
// Public secure-chat community directory: every public GROUP
// conversation is discoverable here and joinable by its 6-char
// invite code. Members receive wrapped room keys from existing
// members (E2EE key healing) — the server stays blind.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, assertBoundedBody, checkRate, randomToken } from '@/lib/auth'
import { CommunityDTO } from '@/lib/contracts'
import { writeGroupFile } from '@/lib/entity-store'

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // SECURITY (audit 6-a #19): bounded, wildcard-safe, throttled search.
    // SQLite `contains` maps to LIKE — unescaped %/_ sweep the whole
    // directory, and an unbounded `q` is free enumeration amplification.
    if (!checkRate(`community-q:${me.id}`, 30, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    const rawQ = req.nextUrl.searchParams.get('q')?.trim().toLowerCase() ?? ''
    const q = rawQ.slice(0, 64).replace(/[%_\\]/g, ' ')

    const publicConvs = await db.conversation.findMany({
      where: {
        isPublic: true,
        ...(q
          ? {
              OR: [
                { name: { contains: q } },
                { topic: { contains: q } },
                { name: { contains: q.toLowerCase() } },
                { topic: { contains: q.toLowerCase() } },
              ],
            }
          : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: {
        members: { select: { userId: true } },
        messages: {
          where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true },
        },
      },
    })

    const mine = new Set(
      (await db.conversationMember.findMany({ where: { userId: me.id }, select: { conversationId: true } })).map(
        (m) => m.conversationId,
      ),
    )

    const dtos: CommunityDTO[] = publicConvs
      .filter((c) => q === '' || (c.name ?? '').toLowerCase().includes(q) || (c.topic ?? '').toLowerCase().includes(q))
      .map((c) => ({
        id: c.id,
        name: c.name ?? 'COMMUNITY',
        topic: c.topic,
        joinCode: c.joinCode ?? '——————',
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
        memberCount: c.members.length,
        isMember: mine.has(c.id),
      }))

    return NextResponse.json(dtos)
  } catch (err) {
    return errorResponse(err)
  }
}

// POST /api/community — create a new public community directly.
export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // AUDIT C6-L4: community creation writes a row + mirror file + CSPRNG
    // code per call — same budget as group creation.
    if (!checkRate(`community-create:${me.id}`, 10, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    assertBoundedBody(req, 16_384)
    const body = (await req.json().catch(() => null)) as
      | { name?: string; topic?: string }
      | null
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (name.length < 1 || name.length > 64) throw new HttpError(400, 'NAME REQUIRED (1..64)')
    const topic = typeof body?.topic === 'string' ? body.topic.trim() : ''
    if (topic.length > 160) throw new HttpError(400, 'TOPIC TOO LONG (MAX 160)')

    // SECURITY (audit 6-a #25): invite codes come from a CSPRNG (parity
    // with the conversations route) — Math.random is predictable.
    const joinCode = randomToken(6, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789')

    const conv = await db.conversation.create({
      data: {
        type: 'GROUP',
        name,
        isPublic: true,
        topic: topic || null,
        joinCode,
        // GOVERNANCE FIX: the creator MUST be OWNER. This route forgot the
        // role, so community creators were MEMBERs forever — nobody could
        // ever add/kick members or govern the community (the group roster
        // UI hides member management from non-governors).
        members: { create: [{ userId: me.id, role: 'OWNER' }] },
      },
    })

    // DURABILITY: mirror the new public group to db/groups/<id>.json
    try {
      await writeGroupFile(conv.id)
    } catch (syncErr) {
      console.error('[community] group file sync failed', syncErr)
    }

    const dto: CommunityDTO = {
      id: conv.id,
      name: conv.name ?? 'COMMUNITY',
      topic: conv.topic,
      joinCode: conv.joinCode ?? '——————',
      createdAt: conv.createdAt.toISOString(),
      updatedAt: conv.updatedAt.toISOString(),
      memberCount: 1,
      isMember: true,
    }
    return NextResponse.json({ conversation: dto })
  } catch (err) {
    return errorResponse(err)
  }
}
