// /api/conversations/:id/messages — fetch envelopes for my client / send
// a Wire message (per-recipient-client opaque ciphertext map).
import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { errorResponse, HttpError, requireUser } from '@/lib/server/auth'
import { toEnvelopeDTO } from '@/lib/server/dto'
import { parseBody, requireMember } from '@/lib/server/http'
import { SendBodySchema } from '@/lib/server/schemas'
import { pushNotify } from '@/lib/server/notify'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params
    await requireMember(me.id, id)

    const clientId = req.nextUrl.searchParams.get('client') ?? ''
    if (!clientId) throw new HttpError(400, 'BAD REQUEST')
    const device = await db.clientDevice.findUnique({ where: { clientId }, select: { userId: true } })
    if (!device || device.userId !== me.id) throw new HttpError(403, 'FOREIGN CLIENT')

    const sinceRaw = req.nextUrl.searchParams.get('since')
    let since: Date | undefined
    if (sinceRaw) {
      const t = Date.parse(sinceRaw)
      if (Number.isNaN(t)) throw new HttpError(400, 'BAD REQUEST')
      since = new Date(t)
    }

    const where: Prisma.MessageEnvelopeWhereInput = {
      conversationId: id,
      recipientUserId: me.id,
      recipientClientId: clientId,
    }
    if (since) where.createdAt = { gt: since }

    const order: Prisma.MessageEnvelopeOrderByWithRelationInput[] = since
      ? [{ createdAt: 'asc' }, { id: 'asc' }]
      : [{ createdAt: 'desc' }, { id: 'desc' }]

    const envelopes = await db.messageEnvelope.findMany({
      where,
      orderBy: order,
      take: 200,
      include: { message: { include: { sender: true } } },
    })
    // Without `since` we took the LAST 200 — flip back to ascending.
    if (!since) envelopes.reverse()

    return NextResponse.json(envelopes.map(toEnvelopeDTO))
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireUser(req)
    const { id } = await params
    await requireMember(me.id, id)

    const body = await parseBody(req, SendBodySchema)

    const senderDevice = await db.clientDevice.findUnique({
      where: { clientId: body.sender },
      select: { userId: true },
    })
    if (!senderDevice || senderDevice.userId !== me.id) throw new HttpError(403, 'FOREIGN SENDER')

    const recipientUserIds = Array.from(new Set(Object.keys(body.recipients)))
    if (recipientUserIds.length > 0) {
      const memberRows = await db.conversationMember.findMany({
        where: { conversationId: id, userId: { in: recipientUserIds } },
        select: { userId: true },
      })
      if (memberRows.length !== recipientUserIds.length) throw new HttpError(403, 'UNKNOWN RECIPIENT')
    }

    // Envelope rows are FK-bound to live devices — stale client ids are
    // silently dropped (Wire deactivates departed devices server-side).
    const referencedClientIds = new Set<string>()
    for (const perClient of Object.values(body.recipients)) {
      for (const cid of Object.keys(perClient)) referencedClientIds.add(cid)
    }
    const validClientIds = new Set(
      referencedClientIds.size === 0
        ? []
        : (
            await db.clientDevice.findMany({
              where: { clientId: { in: Array.from(referencedClientIds) } },
              select: { clientId: true },
            })
          ).map(row => row.clientId),
    )

    const message = await db.$transaction(async (tx) => {
      const created = await tx.message.create({
        data: { conversationId: id, senderUserId: me.id, senderClientId: body.sender },
      })

      const envelopeRows: Prisma.MessageEnvelopeCreateManyInput[] = []
      for (const [recipientUserId, perClient] of Object.entries(body.recipients)) {
        for (const [recipientClientId, entry] of Object.entries(perClient)) {
          if (!validClientIds.has(recipientClientId)) continue
          envelopeRows.push({
            messageId: created.id,
            conversationId: id,
            recipientUserId,
            recipientClientId,
            payload: entry.content,
            isPreKey: entry.prekey,
          })
        }
      }
      if (envelopeRows.length > 0) await tx.messageEnvelope.createMany({ data: envelopeRows })

      await tx.conversation.updateMany({ where: { id }, data: { lastActivityAt: new Date() } })

      if (recipientUserIds.length > 0) {
        await tx.notificationEvent.createMany({
          data: recipientUserIds.map(userId => ({
            userId,
            type: 'conversation.message',
            payload: JSON.stringify({ conversationId: id, messageId: created.id }),
          })),
        })
      }
      return created
    })

    // Live notification fan-out through the :3005 relay (recipients
    // fetch their opaque envelopes over REST — relay stays blind).
    pushNotify({
      userIds: recipientUserIds,
      type: 'conversation.message',
      conversationId: id,
      payload: JSON.stringify({ conversationId: id, messageId: message.id }),
    })

    return NextResponse.json({ id: message.id }, { status: 201 })
  } catch (err) {
    return errorResponse(err)
  }
}
