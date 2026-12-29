import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  requireUser,
  verifyPassword,
  createSession,
  attachSessionCookie,
  toPublicUser,
  toSettings,
  errorResponse,
  assertSameOrigin,
  checkRate,
  rateKeyFromRequest,
  assertBoundedBody,
  coarseDeviceClass,
  logSecurityEvent,
} from '@/lib/auth'
import { db } from '@/lib/db'
import {
  generateTotpSecret,
  verifyTotp,
  otpauthUrl,
  issueTotpLoginToken,
  consumeTotpLoginToken,
} from '@/lib/totp'
import { pushSecurityAlert } from '@/lib/push'
import { sealAtRest, openAtRest } from '@/lib/at-rest'
import { AuthPayload } from '@/lib/contracts'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    assertBoundedBody(req, 16_384)
    const body = (await req.json().catch(() => null)) as {
      action?: string
      code?: string
      password?: string
      loginToken?: string
      deviceToken?: string
      rememberMe?: boolean
    } | null
    if (!body || typeof body.action !== 'string') throw new HttpError(400, 'INVALID BODY')

    // ── STEP 2 OF LOGIN: exchange password-stage token + code ──
    if (body.action === 'verify-login') {
      if (!checkRate(rateKeyFromRequest(req) + ':totp-login', 10, 10 * 60 * 1000)) {
        throw new HttpError(429, 'RATE LIMITED')
      }
      const token = typeof body.loginToken === 'string' ? body.loginToken : ''
      const code = typeof body.code === 'string' ? body.code : ''
      const pending = consumeTotpLoginToken(token)
      if (!pending) throw new HttpError(401, 'LOGIN WINDOW EXPIRED — SIGN IN AGAIN')
      const user = await db.user.findUnique({ where: { id: pending.userId } })
      if (!user || !user.totpEnabled || !user.totpSecret) {
        throw new HttpError(401, 'TOTP NOT ENABLED')
      }
      // AT-REST: the TOTP secret is sealed with the machine key (enc1:).
      const secretPlain = openAtRest(user.totpSecret)
      // REPLAY PROTECTION (audit M-6): reject steps at/below the last
      // accepted one, then persist the newly used step.
      const matchedStep = secretPlain
        ? verifyTotp(secretPlain, code, 1, user.totpLastStep)
        : null
      if (secretPlain === null || matchedStep === null) {
        logSecurityEvent(user.id, 'TOTP_FAIL')
        throw new HttpError(401, 'INVALID CODE')
      }
      await db.user
        .update({ where: { id: user.id }, data: { totpLastStep: matchedStep } })
        .catch(() => undefined)
      logSecurityEvent(user.id, 'LOGIN_OK', 'TOTP SECOND FACTOR VERIFIED')
      // BUGFIX (audit, same as password login): the prior-device lookup must
      // run BEFORE createSession inserts the Session row with this
      // deviceToken, otherwise it always matches and never alerts.
      if (pending.deviceToken) {
        const prior = await db.session.findFirst({
          where: { userId: user.id, deviceToken: pending.deviceToken },
          select: { id: true },
        })
        if (!prior) {
          logSecurityEvent(user.id, 'LOGIN_NEW_DEVICE', pending.deviceClass ?? 'unknown class')
          void pushSecurityAlert({
            userId: user.id,
            reason: 'new-device',
            title: 'UCXP · new sign-in',
            body: 'A new device signed in to your account. If this was not you, revoke sessions now.',
          })
        }
      }
      const session = await createSession(
        user.id,
        pending.rememberMe,
        pending.deviceClass,
        pending.deviceToken,
      )
      const payload: AuthPayload = {
        user: { ...toPublicUser(user), settings: toSettings(user) },
        vault: user.vaultBlob && user.vaultSalt ? { blob: user.vaultBlob, salt: user.vaultSalt } : null,
        sessionToken: session.token,
      }
      const res = NextResponse.json(payload)
      res.headers.set('Cache-Control', 'no-store')
      return attachSessionCookie(res, session.token, pending.rememberMe, req)
    }

    // ── everything below requires an authenticated session ──
    const me = await requireUser(req)

    if (body.action === 'setup') {
      const secret = generateTotpSecret()
      // AT-REST: the pending secret is sealed with the machine key — the
      // plaintext leaves this handler exactly once (in this response body,
      // over TLS, into the user's authenticator app) and is never stored.
      await db.user.update({ where: { id: me.id }, data: { totpPending: sealAtRest(secret) } })
      const account = me.username ? `@${me.username}` : me.displayName
      return NextResponse.json({
        secret,
        otpauth: otpauthUrl(secret, account),
      })
    }

    if (body.action === 'enable') {
      const code = typeof body.code === 'string' ? body.code : ''
      const pendingPlain = openAtRest(me.totpPending)
      if (!pendingPlain) throw new HttpError(400, 'RUN SETUP FIRST')
      const enableStep = verifyTotp(pendingPlain, code, 1, me.totpLastStep)
      if (enableStep === null) throw new HttpError(401, 'INVALID CODE')
      await db.user.update({
        where: { id: me.id },
        data: { totpSecret: sealAtRest(pendingPlain), totpEnabled: true, totpPending: null, totpLastStep: enableStep },
      })
      logSecurityEvent(me.id, 'TOTP_ENABLED')
      return NextResponse.json({ ok: true })
    }

    if (body.action === 'disable') {
      const password = typeof body.password === 'string' ? body.password : ''
      if (password.length > 1024) throw new HttpError(400, 'INVALID BODY')
      if (!verifyPassword(password, me.passwordHash)) throw new HttpError(401, 'INVALID PASSWORD')
      if (me.totpEnabled && me.totpSecret) {
        const code = typeof body.code === 'string' ? body.code : ''
        const secretPlain = openAtRest(me.totpSecret)
        const disableStep = secretPlain
          ? verifyTotp(secretPlain, code, 1, me.totpLastStep)
          : null
        if (secretPlain === null || disableStep === null) throw new HttpError(401, 'INVALID CODE')
        await db.user
          .update({ where: { id: me.id }, data: { totpLastStep: disableStep } })
          .catch(() => undefined)
      }
      await db.user.update({
        where: { id: me.id },
        data: { totpSecret: null, totpEnabled: false, totpPending: null },
      })
      logSecurityEvent(me.id, 'TOTP_DISABLED')
      return NextResponse.json({ ok: true })
    }

    throw new HttpError(400, 'UNKNOWN ACTION')
  } catch (err) {
    return errorResponse(err)
  }
}

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    return NextResponse.json({ enabled: me.totpEnabled, pending: Boolean(me.totpPending) })
  } catch {
    return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  }
}
