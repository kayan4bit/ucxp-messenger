// POST /api/login — username/password → bearer session token.
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { createSession, errorResponse, HttpError, verifyPassword } from '@/lib/server/auth'
import { toPublicUser } from '@/lib/server/dto'
import { parseBody } from '@/lib/server/http'
import { LoginBodySchema } from '@/lib/server/schemas'

export async function POST(req: NextRequest) {
  try {
    const body = await parseBody(req, LoginBodySchema)
    const username = body.username.trim().toLowerCase()

    const user = await db.user.findUnique({ where: { username } })
    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      throw new HttpError(401, 'INVALID CREDENTIALS')
    }

    const { token } = await createSession(user.id, 'web')
    return NextResponse.json({ id: user.id, token, user: toPublicUser(user) })
  } catch (err) {
    return errorResponse(err)
  }
}
