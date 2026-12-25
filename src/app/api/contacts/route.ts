// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — /api/contacts
// Personal address book: each user's own saved people, pulled
// live from the database (their own place in it — it persists
// across every update via the per-user rows + durability ledger).
//
//   GET    → my contacts (with fresh public profiles)
//   POST   → save a contact   { userId, nickname? }
//   DELETE → remove a contact ?userId=
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, toPublicUser, assertBoundedBody, checkRate } from '@/lib/auth'
import { AddContactBody, ContactDTO } from '@/lib/contracts'
import { writeMailboxFile } from '@/lib/entity-store'
import { isBlockedPair, getOrCreatePrivacy, audienceAllows } from '@/lib/privacy-server'

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const rows = await db.contact.findMany({
      where: { ownerId: me.id },
      orderBy: { createdAt: 'asc' },
      include: { target: true },
    })
    const contacts: ContactDTO[] = rows.map((r) => ({
      id: r.id,
      targetUserId: r.targetUserId,
      nickname: r.nickname,
      createdAt: r.createdAt.toISOString(),
      user: toPublicUser(r.target),
    }))
    return NextResponse.json({ contacts })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    assertBoundedBody(req, 16_384)
    const body = (await req.json().catch(() => null)) as AddContactBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')
    if (typeof body.userId !== 'string' || body.userId.length === 0) {
      throw new HttpError(400, 'INVALID userId')
    }
    if (body.userId === me.id) throw new HttpError(400, 'CANNOT SAVE YOURSELF AS A CONTACT')

    const target = await db.user.findUnique({ where: { id: body.userId } })
    if (!target) throw new HttpError(404, 'USER NOT FOUND')

    // ── PRIVACY: a hard block refuses the save entirely.
    if (await isBlockedPair(me.id, target.id)) {
      throw new HttpError(403, 'BLOCKED RELATIONSHIP — CONTACT REFUSED')
    }

    let nickname: string | null = null
    if (body.nickname !== undefined && body.nickname !== null) {
      const nick = String(body.nickname).trim()
      if (nick.length > 64) throw new HttpError(400, 'NICKNAME TOO LONG (MAX 64)')
      nickname = nick === '' ? null : nick
    }

    const saved = await db.contact.upsert({
      where: { ownerId_targetUserId: { ownerId: me.id, targetUserId: body.userId } },
      create: { ownerId: me.id, targetUserId: body.userId, nickname },
      update: { nickname },
      include: { target: true },
    })
    // ENTITY-STORE mirror — refresh the owner's mailbox tier (contacts).
    await writeMailboxFile(me.id)

    const dto: ContactDTO = {
      id: saved.id,
      targetUserId: saved.targetUserId,
      nickname: saved.nickname,
      createdAt: saved.createdAt.toISOString(),
      user: toPublicUser(saved.target),
    }
    return NextResponse.json({ contact: dto })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // RATE LIMIT (audit wave 3): the mailbox-mirror refresh below scans +
    // rewrites DISK files for TWO users per call — unthrottled, that was a
    // free I/O amplifier against other users' mirror files.
    if (!checkRate(`contact-del:${me.id}`, 20, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    const userId = req.nextUrl.searchParams.get('userId') ?? ''
    if (!userId) throw new HttpError(400, 'MISSING userId')
    const edge = await db.contact.deleteMany({ where: { ownerId: me.id, targetUserId: userId } })
    // ENTITY-STORE mirror — refresh BOTH users' mailbox tiers (each file
    // lists its own contact edges). Only when the caller ACTUALLY had this
    // edge: mirroring an arbitrary userId with no edge was pure I/O waste.
    if (edge.count > 0) {
      await writeMailboxFile(me.id)
      await writeMailboxFile(userId)
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
