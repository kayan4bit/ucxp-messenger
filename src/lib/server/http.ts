// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — HTTP helpers shared by all route handlers.
// ─────────────────────────────────────────────────────────────
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { HttpError } from '@/lib/server/auth'

/** Reads + zod-validates a JSON request body. */
export async function parseBody<S extends z.ZodType>(req: NextRequest, schema: S): Promise<z.output<S>> {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    throw new HttpError(400, 'BAD REQUEST')
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new HttpError(400, 'BAD REQUEST')
  return parsed.data
}

/** Extracts the raw bearer token (mirrors the matcher in `requireUser`). */
export function bearerToken(req: NextRequest): string {
  const match = (req.headers.get('authorization') ?? '').match(/^Bearer\s+([0-9a-f]{64})$/i)
  if (!match) throw new HttpError(401, 'ACCESS TOKEN MISSING')
  return match[1].toLowerCase()
}

/** Asserts the conversation exists and the caller is a member of it. */
export async function requireMember(userId: string, conversationId: string): Promise<void> {
  const [conversation, member] = await Promise.all([
    db.conversation.findUnique({ where: { id: conversationId }, select: { id: true } }),
    db.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
      select: { userId: true },
    }),
  ])
  if (!conversation) throw new HttpError(404, 'NOT FOUND')
  if (!member) throw new HttpError(403, 'NOT A MEMBER')
}
