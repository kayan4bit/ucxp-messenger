// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — DELETE /api/conversations/[id]/messages/[messageId]
// WhatsApp-style retraction:
//   body { mode: 'EVERYONE' } — only the SENDER may retract:
//     hard-deletes the Message row (+ its MediaAsset) server-side,
//     then mirrors the change into the entity-store files.
//   body { mode: 'ME' } — client-local delete; the server row is
//     kept and { deleted: true } is returned.
// The server stores ONLY opaque ciphertext; it can never read
// message content.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { rmSync } from 'fs'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, assertBoundedBody } from '@/lib/auth'
import { DeleteMessageBody, DeleteMessageResponse, EditMessageBody, EditMessageResponse } from '@/lib/contracts'
import { syncConversationFiles } from '@/lib/entity-store'
import { toMessageDTO, MessageWithRels } from '@/lib/message-dto'
import { assertBoundedBody as bound } from '@/lib/auth'

async function assertMember(conversationId: string, userId: string): Promise<void> {
  const member = await db.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { id: true },
  })
  if (!member) throw new HttpError(404, 'CONVERSATION NOT FOUND')
}

// ── PATCH — sender-only rewrite of a text message ─────────────
// The client re-seals for the same conversation (the server still stores
// only ciphertext). Rules:
//   · only the AUTHOR may rewrite (403 otherwise, checked before any write)
//   · only TEXT (media captions would need a re-upload; SYSTEM is server-only)
//   · expired/disappearing messages cannot be rewritten — the TTL stands
//   · the FIRST rewrite stamps editedAt; later rewrites keep the original
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; messageId: string }> },
) {
  try {
    const me = await requireUser(req)
    const { id, messageId } = await params
    await assertMember(id, me.id)

    bound(req, 131_072)
    const body = (await req.json().catch(() => null)) as Partial<EditMessageBody> | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')
    if (typeof body.ciphertext !== 'string' || body.ciphertext.length === 0) {
      throw new HttpError(400, 'INVALID CIPHERTEXT')
    }
    if (body.ciphertext.length > 87_382) throw new HttpError(400, 'CIPHERTEXT TOO LARGE (MAX ≈64KB)')
    if (typeof body.iv !== 'string' || body.iv.length === 0 || body.iv.length > 64) {
      throw new HttpError(400, 'INVALID IV')
    }
    if (body.signature !== undefined && body.signature !== null &&
        (typeof body.signature !== 'string' || body.signature.length > 1024)) {
      throw new HttpError(400, 'INVALID SIGNATURE')
    }

    const existing = await db.message.findUnique({ where: { id: messageId } })
    if (!existing || existing.conversationId !== id) throw new HttpError(404, 'MESSAGE NOT FOUND')
    if (existing.senderId !== me.id) throw new HttpError(403, 'ONLY THE SENDER CAN EDIT A MESSAGE')
    if (existing.kind !== 'TEXT') throw new HttpError(400, 'ONLY TEXT MESSAGES CAN BE EDITED')
    if (existing.expiresAt && existing.expiresAt.getTime() <= Date.now()) {
      throw new HttpError(410, 'MESSAGE ALREADY EXPIRED')
    }

    const updated = await db.message.update({
      where: { id: messageId },
      data: {
        ciphertext: body.ciphertext,
        iv: body.iv,
        signature: body.signature ?? existing.signature,
        editedAt: existing.editedAt ?? new Date(),
      },
      include: { sender: true, media: true },
    })

    await syncConversationFiles(id)

    const res: EditMessageResponse = { message: toMessageDTO(updated as unknown as MessageWithRels) }
    return NextResponse.json(res)
  } catch (err) {
    return errorResponse(err)
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; messageId: string }> },
) {
  try {
    const me = await requireUser(req)
    const { id, messageId } = await params

    await assertMember(id, me.id)

    assertBoundedBody(req, 4096)
    const body = (await req.json().catch(() => null)) as Partial<DeleteMessageBody> | null
    if (!body || typeof body !== 'object' || (body.mode !== 'EVERYONE' && body.mode !== 'ME')) {
      throw new HttpError(400, "INVALID BODY — mode MUST BE 'EVERYONE' OR 'ME'")
    }

    // 'ME' — client-local retract only: the server keeps its row.
    if (body.mode === 'ME') {
      const res: DeleteMessageResponse = { deleted: true, mode: 'ME' }
      return NextResponse.json(res)
    }

    // 'EVERYONE' — hard delete; ONLY the sender may retract their message.
    const message = await db.message.findUnique({ where: { id: messageId } })
    if (!message || message.conversationId !== id) {
      throw new HttpError(404, 'MESSAGE NOT FOUND')
    }
    if (message.senderId !== me.id) {
      throw new HttpError(403, 'ONLY THE SENDER CAN RETRACT A MESSAGE FOR EVERYONE')
    }

    // Detach the referenced media asset (and unlink its disk file best-effort).
    let mediaId: string | null = null
    if (message.mediaId) mediaId = message.mediaId

    await db.message.delete({ where: { id: messageId } })

    if (mediaId) {
      try {
        const asset = await db.mediaAsset.findUnique({ where: { id: mediaId } })
        if (asset) {
          if (asset.storagePath) {
            try {
              rmSync(asset.storagePath, { force: true })
            } catch {
              /* best-effort disk unlink */
            }
          }
          await db.mediaAsset.delete({ where: { id: mediaId } })
        }
      } catch {
        /* asset may already be gone */
      }
    }

    await db.conversation.update({ where: { id }, data: { updatedAt: new Date() } })

    // ENTITY-STORE mirror — GROUP → group file; DIRECT → both mailbox files.
    await syncConversationFiles(id)

    const res: DeleteMessageResponse = { deleted: true, mode: 'EVERYONE' }
    return NextResponse.json(res)
  } catch (err) {
    return errorResponse(err)
  }
}
