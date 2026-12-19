// GET /api — liveness probe for the REST surface.
import { NextResponse } from 'next/server'
import { APP_NAME } from '@/lib/wire/types'

export async function GET() {
  return NextResponse.json({ ok: true, app: APP_NAME })
}
