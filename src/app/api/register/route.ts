// POST /api/register — username-only account creation + web session.
import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { checkHandle, createSession, errorResponse, hashPassword, HttpError, USERNAME_RE } from '@/lib/server/auth'
import { toPublicUser } from '@/lib/server/dto'
import { parseBody } from '@/lib/server/http'
import { RegisterBodySchema } from '@/lib/server/schemas'

export async function POST(req: NextRequest) {
  try {
    const body = await parseBody(req, RegisterBodySchema)

    const username = body.username.trim().toLowerCase()
    const displayName = body.displayName.trim()
    if (!USERNAME_RE.test(username)) throw new HttpError(400, 'BAD USERNAME')
    if (body.password.length < 8) throw new HttpError(400, 'BAD PASSWORD')
    if (displayName.length < 1 || displayName.length > 48) throw new HttpError(400, 'BAD NAME')

    await checkHandle(username)
    const clash = await db.user.findUnique({ where: { username }, select: { id: true } })
    if (clash) throw new HttpError(409, 'USERNAME TAKEN')

    let user
    try {
      user = await db.user.create({
        data: { username, displayName, passwordHash: hashPassword(body.password) },
      })
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new HttpError(409, 'USERNAME TAKEN')
      }
      throw err
    }

    // Wire parity: every account gets its self conversation ("My Notes").
    await db.conversation.create({
      data: {
        kind: 0,
        creatorId: user.id,
        members: { create: { userId: user.id } },
      },
    })

    const { token } = await createSession(user.id, 'web')
    return NextResponse.json({ id: user.id, token, user: toPublicUser(user) }, { status: 201 })
  } catch (err) {
    return errorResponse(err)
  }
}
