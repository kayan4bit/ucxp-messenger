import { NextRequest, NextResponse } from 'next/server'
import { HttpError, requireUser, toPublicUser, errorResponse } from '@/lib/auth'
import { MutualGroupDTO, PublicUser } from '@/lib/contracts'
import { db } from '@/lib/db'
import { isBlockedPair } from '@/lib/privacy-server'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const me = await requireUser(req)
    const { id } = await params
    const user = await db.user.findUnique({ where: { id } })
    if (!user) throw new HttpError(404, 'USER NOT FOUND')

    // BLOCK PRIVACY: a block is supposed to sever the relationship, but this
    // route bypasses filterSearchable(), so a blocked account could still read
    // the blocker's profile — including shared group names and last-seen.
    // Keep the handle resolvable (an existing chat must not error) and strip
    // everything the block is meant to hide.
    const blocked = id !== me.id && (await isBlockedPair(me.id, id))

    // MUTUAL GROUPS — GROUP conversations where BOTH the requester and
    // the target user are current members (shared context discovery).
    let mutualGroups: MutualGroupDTO[] = []
    if (id !== me.id && !blocked) {
      const myGroupIds = await db.conversation.findMany({
        where: { type: 'GROUP', members: { some: { userId: me.id } } },
        select: { id: true },
      })
      if (myGroupIds.length > 0) {
        const mutual = await db.conversation.findMany({
          where: {
            type: 'GROUP',
            id: { in: myGroupIds.map((g) => g.id) },
            members: { some: { userId: id } },
          },
          select: { id: true, name: true, avatar: true },
          orderBy: { updatedAt: 'desc' },
        })
        mutualGroups = mutual.map((g) => ({
          id: g.id,
          name: g.name,
          avatar: g.avatar,
        }))
      }
    }

    const dto = toPublicUser(user)
    return NextResponse.json<PublicUser>({
      ...dto,
      lastSeenAt: blocked ? null : dto.lastSeenAt,
      mutualGroups,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
