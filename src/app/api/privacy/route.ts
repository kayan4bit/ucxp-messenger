import { NextRequest, NextResponse } from 'next/server'
import { requireUser, logSecurityEvent, assertBoundedBody, errorResponse, HttpError } from '@/lib/auth'
import { db } from '@/lib/db'
import { getOrCreatePrivacy } from '@/lib/privacy-server'
import { DEFAULT_CLIENT_PREFS, type ClientPrivacyPrefs } from '@/lib/privacy/contracts'

export const dynamic = 'force-dynamic'

const SERVER_FIELDS = [
  'searchVisible',
  'showOnline',
  'showLastSeen',
  'showAvatar',
] as const
const AUDIENCE_FIELDS = ['whoCanMessage', 'whoCanCall', 'whoCanInvite'] as const
const AUDIENCES = new Set(['EVERYONE', 'CONTACTS', 'NOBODY'])

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const privacy = await getOrCreatePrivacy(me.id)
    const row = await db.privacySetting.findUnique({ where: { userId: me.id } })
    let client: ClientPrivacyPrefs = { ...DEFAULT_CLIENT_PREFS }
    try {
      if (row?.clientPrefs) client = { ...DEFAULT_CLIENT_PREFS, ...JSON.parse(row.clientPrefs) }
    } catch {
      /* defaults */
    }
    return NextResponse.json({ server: privacy, client })
  } catch (err) {
    // BUGFIX (audit): every throwable used to collapse into 401 UNAUTHORIZED
    // (bad JSON / Prisma errors included) which logged users out client-side.
    // Real auth failures still 401 via errorResponse; everything else reports
    // its true status.
    return errorResponse(err)
  }
}

export async function PUT(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // privacy prefs are a few hundred bytes; reject oversized bodies before
    // JSON.parse (uniform bound with every other body-reading route).
    assertBoundedBody(req, 32_768)
    const body = (await req.json().catch(() => null)) as {
      server?: Record<string, unknown>
      client?: Partial<ClientPrivacyPrefs>
    } | null
    if (!body) throw new HttpError(400, 'INVALID BODY')

    await getOrCreatePrivacy(me.id)
    const data: Record<string, unknown> = {}

    if (body.server) {
      for (const f of SERVER_FIELDS) {
        if (typeof body.server[f] === 'boolean') data[f] = body.server[f]
      }
      for (const f of AUDIENCE_FIELDS) {
        const v = body.server[f]
        if (typeof v === 'string' && AUDIENCES.has(v)) data[f] = v
      }
    }

    if (body.client) {
      // client prefs are merged into the stored JSON (whitelist by shape)
      const row = await db.privacySetting.findUnique({ where: { userId: me.id } })
      let current: ClientPrivacyPrefs = { ...DEFAULT_CLIENT_PREFS }
      try {
        if (row?.clientPrefs) current = { ...current, ...JSON.parse(row.clientPrefs) }
      } catch {
        /* defaults */
      }
      const c = body.client
      const merged: ClientPrivacyPrefs = {
        imageFaceGuard: typeof c.imageFaceGuard === 'boolean' ? c.imageFaceGuard : current.imageFaceGuard,
        autoBlurAll: typeof c.autoBlurAll === 'boolean' ? c.autoBlurAll : current.autoBlurAll,
        faceMode: c.faceMode === 'blur' || c.faceMode === 'pixelate' || c.faceMode === 'solid' ? c.faceMode : current.faceMode,
        faceStrength: typeof c.faceStrength === 'number' ? Math.max(1, Math.min(10, Math.round(c.faceStrength))) : current.faceStrength,
        faceSensitivity: typeof c.faceSensitivity === 'number' ? Math.max(0.2, Math.min(0.8, c.faceSensitivity)) : current.faceSensitivity,
        stripMetadata: typeof c.stripMetadata === 'boolean' ? c.stripMetadata : current.stripMetadata,
        metaPreview: typeof c.metaPreview === 'boolean' ? c.metaPreview : current.metaPreview,
        videoFaceGuard: typeof c.videoFaceGuard === 'boolean' ? c.videoFaceGuard : current.videoFaceGuard,
        callFaceBlur: typeof c.callFaceBlur === 'boolean' ? c.callFaceBlur : current.callFaceBlur,
        callFailClosed: typeof c.callFailClosed === 'boolean' ? c.callFailClosed : current.callFailClosed,
        piiGuard: typeof c.piiGuard === 'boolean' ? c.piiGuard : current.piiGuard,
        gpsWarn: typeof c.gpsWarn === 'boolean' ? c.gpsWarn : current.gpsWarn,
      }
      data.clientPrefs = JSON.stringify(merged)
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: 'NO_VALID_FIELDS' }, { status: 400 })
    }

    await db.privacySetting.update({ where: { userId: me.id }, data })
    logSecurityEvent(me.id, 'PRIVACY_CHANGED', `fields: ${Object.keys(data).join(',')}`)
    const privacy = await getOrCreatePrivacy(me.id)
    return NextResponse.json({ server: privacy, client: JSON.parse((data.clientPrefs ?? '{}') as string) })
  } catch (err) {
    // BUGFIX (audit): same as GET — real status codes, no blanket 401.
    return errorResponse(err)
  }
}
