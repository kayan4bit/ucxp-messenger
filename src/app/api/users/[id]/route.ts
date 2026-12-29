import { NextRequest, NextResponse } from 'next/server'
import { HttpError, requireUser, toPublicUser, errorResponse, USER_PUBLIC_SELECT } from '@/lib/auth'
import { MutualGroupDTO, PublicUser } from '@/lib/contracts'
import { applyViewerPrivacyBatch } from '@/lib/privacy-server'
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
    // AUDIT MEDIUM: direct-id lookups bypassed the privacy gates that the
    // directory listing applies — hidden avatars and last-seen leaked to
    // anyone holding a user id (ids are visible in every roster/senderId).
    const [entitled] = await applyViewerPrivacyBatch(me.id, [user] as never)
    const visibleUser = entitled ?? user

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
      ...toPublicUser(visibleUser as never),
      mutualGroups,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
