// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — PATCH/DELETE /api/conversations/[id]/messages/[messageId]
// WhatsApp-style retraction + edit:
//   DELETE body { mode: 'EVERYONE' } — only the SENDER may retract:
//     hard-deletes the Message row (+ its MediaAsset) server-side,
//     then mirrors the change into the entity-store files.
//   DELETE body { mode: 'ME' } — client-local delete; the server row is
//     kept and { deleted: true } is returned.
//   PATCH body { ciphertext, iv, signature? } — the SENDER may re-seal
//     (edit) a TEXT message within a 15-MINUTE window of createdAt.
//     The row is updated with a fresh `editedAt` stamp, mirrored into
//     the entity-store files, and returned as { ok, editedAt }.
//     Older messages, non-TEXT kinds and other members are refused.
// The server stores ONLY opaque ciphertext; it can never read
// message content.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { rmSync } from 'fs'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, checkRate, assertBoundedBody } from '@/lib/auth'
import { DeleteMessageBody, DeleteMessageResponse } from '@/lib/contracts'
import { syncConversationFiles } from '@/lib/entity-store'

async function assertMember(conversationId: string, userId: string): Promise<void> {
  const member = await db.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { id: true },
  })
  if (!member) throw new HttpError(404, 'CONVERSATION NOT FOUND')
}

// Base64 (standard or url-safe), non-empty — same charset the POST
// route accepts for envelope fields.
const B64_RE = /^[A-Za-z0-9+/\-_]+={0,2}$/
// UCXP-MEGOLM framing prefixes ('E3:' ratchet / 'E4:' composite armor)
// followed by pure base64 — accepted, verified cryptographically on the
// client. Mirrored from the sibling POST route.
const RATCHET_PREFIXES = ['E4:', 'E3:'] as const
function isB64ish(v: unknown): v is string {
  if (typeof v !== 'string' || v.length === 0) return false
  for (const p of RATCHET_PREFIXES) {
    if (v.startsWith(p)) return B64_RE.test(v.slice(p.length))
  }
  return B64_RE.test(v)
}

// ── PATCH: sender edits (re-seals) one of their own messages ──

// Edit-window caps: a re-sealed TEXT envelope stays small (≤ 12 000 base64
// chars), the IV must decode like a real one (16..32 chars), signatures
// stay ECDSA-sized (≤ 4 096 chars).
const MAX_EDIT_CIPHERTEXT = 12_000
const MIN_EDIT_IV = 16
const MAX_EDIT_IV = 32
const MAX_EDIT_SIGNATURE = 4_096
const EDIT_WINDOW_MS = 15 * 60_000 // edit window: 15 minutes after createdAt

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; messageId: string }> },
) {
  try {
    const me = await requireUser(req)
    const { id, messageId } = await params

    await assertMember(id, me.id)

    // Rate limit: 30 message edits per minute per user (same helper usage
    // as the message-send limiter in the sibling POST route).
    if (!checkRate(`msg-edit:${me.id}`, 30, 60_000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }

    // SECURITY (audit M-3): bound the body before it is buffered. A re-seal
    // is a small JSON envelope — anything larger is hostile.
    assertBoundedBody(req, 32_768)
    const body = (await req.json().catch(() => null)) as
      | { ciphertext?: string; iv?: string; signature?: string | null }
      | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const message = await db.message.findUnique({ where: { id: messageId } })
    if (!message || message.conversationId !== id) {
      throw new HttpError(404, 'MESSAGE NOT FOUND')
    }
    if (message.senderId !== me.id) {
      throw new HttpError(403, 'ONLY THE SENDER CAN EDIT A MESSAGE')
    }
    if (message.kind !== 'TEXT') {
      throw new HttpError(400, 'ONLY TEXT MESSAGES CAN BE EDITED')
    }
    // EDIT WINDOW — 15 minutes after the original send. The re-sealed
    // envelope replaces history only while the conversation context is
    // still "live"; anything older is immutable by design.
    if (Date.now() - message.createdAt.getTime() > EDIT_WINDOW_MS) {
      throw new HttpError(403, 'EDIT WINDOW EXPIRED (15 MINUTES)')
    }

    if (!isB64ish(body.ciphertext)) throw new HttpError(400, 'INVALID CIPHERTEXT')
    if (body.ciphertext.length > MAX_EDIT_CIPHERTEXT) {
      throw new HttpError(400, 'CIPHERTEXT TOO LARGE (MAX 12,000 CHARS)')
    }
    if (!isB64ish(body.iv)) throw new HttpError(400, 'INVALID IV')
    if (body.iv.length < MIN_EDIT_IV || body.iv.length > MAX_EDIT_IV) {
      throw new HttpError(400, 'INVALID IV LENGTH (16..32 CHARS)')
    }
    if (
      body.signature !== undefined &&
      body.signature !== null &&
      typeof body.signature !== 'string'
    ) {
      throw new HttpError(400, 'INVALID SIGNATURE')
    }
    if (typeof body.signature === 'string') {
      if (!B64_RE.test(body.signature)) throw new HttpError(400, 'INVALID SIGNATURE')
      if (body.signature.length > MAX_EDIT_SIGNATURE) {
        throw new HttpError(400, 'SIGNATURE TOO LARGE')
      }
    }
    // AUDIT ISA2-009: an edit must not strip an existing signature — a
    // null would downgrade the row to UNVERIFIED for every receiver. New
    // value required whenever the original was signed.
    if (message.signature && typeof body.signature !== 'string') {
      throw new HttpError(400, 'SIGNATURE REQUIRED — THE ORIGINAL MESSAGE IS SIGNED')
    }

    const editedAt = new Date()
    await db.message.update({
      where: { id: messageId },
      data: {
        ciphertext: body.ciphertext,
        iv: body.iv,
        signature: typeof body.signature === 'string' ? body.signature : null,
        editedAt,
      },
    })

    await db.conversation.update({ where: { id }, data: { updatedAt: new Date() } })

    // ENTITY-STORE mirror — GROUP → group file; DIRECT → both mailbox files.
    await syncConversationFiles(id)

    const res = NextResponse.json({ ok: true, editedAt: editedAt.toISOString() })
    res.headers.set('Cache-Control', 'no-store')
    return res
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
        // ISA-019: only purge the asset when no other message references it.
        if ((await db.message.count({ where: { mediaId } })) > 0) {
          await db.conversation.update({ where: { id }, data: { updatedAt: new Date() } })
          await syncConversationFiles(id)
          const res: DeleteMessageResponse = { deleted: true, mode: 'EVERYONE' }
          return NextResponse.json(res)
        }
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
