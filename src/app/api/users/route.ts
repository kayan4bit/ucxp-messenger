// GET /api/users?q= — directory search (SQLite LIKE is ASCII-case-insensitive).
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, requireUser } from '@/lib/server/auth'
import { toPublicUser } from '@/lib/server/dto'

export async function GET(req: NextRequest) {
  try {
    await requireUser(req)
    const q = (req.nextUrl.searchParams.get('q') ?? '').trim()
    if (!q) return NextResponse.json([])

    const users = await db.user.findMany({
      where: {
        OR: [{ username: { contains: q } }, { displayName: { contains: q } }],
      },
      orderBy: { username: 'asc' },
      take: 25,
    })
    return NextResponse.json(users.map(toPublicUser))
  } catch (err) {
    return errorResponse(err)
  }
}
