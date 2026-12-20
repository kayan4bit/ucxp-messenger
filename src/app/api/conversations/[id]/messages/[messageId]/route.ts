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
import { DeleteMessageBody, DeleteMessageResponse } from '@/lib/contracts'
import { syncConversationFiles } from '@/lib/entity-store'

async function assertMember(conversationId: string, userId: string): Promise<void> {
  const member = await db.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { id: true },
  })
  if (!member) throw new HttpError(404, 'CONVERSATION NOT FOUND')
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
