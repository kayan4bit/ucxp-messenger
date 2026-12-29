import { NextRequest, NextResponse } from 'next/server'
import { HttpError, requireUser, toPublicUser, errorResponse, USER_PUBLIC_SELECT } from '@/lib/auth'
import { MutualGroupDTO, PublicUser } from '@/lib/contracts'
import { db } from '@/lib/db'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const me = await requireUser(req)
    const { id } = await params
    // AUD-PERF MEDIUM: full row (vault/backup blobs) → public select; the
    // profile DTO reads exactly the toPublicUser columns.
    const user = await db.user.findUnique({ where: { id }, select: USER_PUBLIC_SELECT })
    if (!user) throw new HttpError(404, 'USER NOT FOUND')

    // MUTUAL GROUPS — GROUP conversations where BOTH the requester and
    // the target user are current members (shared context discovery).
    let mutualGroups: MutualGroupDTO[] = []
    if (id !== me.id) {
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

    return NextResponse.json<PublicUser>({
      ...toPublicUser(user),
      mutualGroups,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
