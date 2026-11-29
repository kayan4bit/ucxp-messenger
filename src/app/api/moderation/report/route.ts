// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/moderation/report
// On-device safety verification (6/6 passes) reports severe-
// violation content. The server performs SECONDARY VALIDATION:
//   · category ∈ CSAM | SEVERE_ABUSE | TERRORISM | EXPLOITATION
//   · exactly 6 confidence scores, every one ≥ 0.85
//   · optional ECDSA P-256/SHA-256 signature by the reporter's
//     signingPublicKey over the canonical JSON
//     {category, confidenceScores} (compact, sorted keys).
// On success the account is BANNED: sessions revoked, BanRecord
// upserted (device-gated — new registrations from the same device
// are blocked), SecurityEvent appended, and the entity-store
// mirror refreshed. All validation errors → 400 with clear messages.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { createPublicKey, createVerify } from 'crypto'
import { db } from '@/lib/db'
import {
  requireUser,
  HttpError,
  errorResponse,
  logSecurityEvent,
  assertSameOrigin,
  checkRate,
  isOwnerUser,
  assertBoundedBody,
} from '@/lib/auth'
import { ModerationCategory, ModerationReportBody, ModerationReportResponse } from '@/lib/contracts'
import { writeUserFile } from '@/lib/entity-store'

const CATEGORIES = new Set<ModerationCategory>([
  'CSAM',
  'SEVERE_ABUSE',
  'TERRORISM',
  'EXPLOITATION',
])
const MIN_CONFIDENCE = 0.85

/** Canonical payload that is signed: compact JSON, keys in sorted order
 *  ({category, confidenceScores}) — exactly JSON.stringify of the object
 *  literal with those two keys in alphabetical insertion order. */
function canonicalReportPayload(category: string, scores: number[]): string {
  return JSON.stringify({ category, confidenceScores: scores })
}

function b64uToBuffer(s: string): Buffer {
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}

function pad32(b: Buffer): Buffer {
  const out = Buffer.alloc(32)
  if (b.length <= 32) b.copy(out, 32 - b.length)
  else b.subarray(0, 32).copy(out)
  return out
}

/** Verify an ECDSA P-256 / SHA-256 (base64, DER) signature with the
 *  reporter's signingPublicKey (JWK JSON). Tolerant: any failure → false. */
function verifyReportSignature(
  signingPublicKeyRaw: string,
  signatureB64: string,
  message: string,
): boolean {
  try {
    const jwk = JSON.parse(signingPublicKeyRaw) as {
      kty?: string
      crv?: string
      x?: string
      y?: string
    }
    if (!jwk.x || !jwk.y || !jwk.crv) return false
    let publicKey: ReturnType<typeof createPublicKey>
    try {
      publicKey = createPublicKey({ key: jwk as never, format: 'jwk' })
    } catch {
      // Fallback: rebuild the SPKI from the raw coordinates (fixed P-256 prefix).
      const spki = Buffer.concat([
        Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'),
        Buffer.from([0x04]),
        pad32(b64uToBuffer(jwk.x)),
        pad32(b64uToBuffer(jwk.y)),
      ])
      publicKey = createPublicKey({ key: spki, format: 'der', type: 'spki' })
    }
    const verifier = createVerify('SHA256')
    verifier.update(message, 'utf8')
    return verifier.verify(publicKey, Buffer.from(signatureB64, 'base64'))
  } catch {
    return false
  }
}

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const me = await requireUser(req)

    // Simple per-user rate limit: 1 report / minute.
    if (!checkRate(`moderation:${me.id}`, 1, 60_000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }

    // SECURITY (audit M-3): reports carry small metadata — 64KB bound.
    assertBoundedBody(req, 65_536)

    const body = (await req.json().catch(() => null)) as Partial<ModerationReportBody> | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const deviceToken =
      typeof body.deviceToken === 'string' ? body.deviceToken.trim().slice(0, 128) : ''
    if (!deviceToken) throw new HttpError(400, 'MISSING deviceToken')

    const category = body.category
    if (!category || typeof category !== 'string' || !CATEGORIES.has(category as ModerationCategory)) {
      throw new HttpError(400, 'INVALID CATEGORY — CSAM | SEVERE_ABUSE | TERRORISM | EXPLOITATION')
    }

    const scores = body.confidenceScores
    if (!Array.isArray(scores) || scores.length !== 6) {
      throw new HttpError(400, 'INVALID confidenceScores — EXACTLY 6 NUMBERS REQUIRED')
    }
    for (let i = 0; i < scores.length; i++) {
      const s = scores[i]
      if (typeof s !== 'number' || !Number.isFinite(s)) {
        throw new HttpError(400, `INVALID confidenceScores[${i}] — MUST BE A NUMBER`)
      }
      if (s < MIN_CONFIDENCE) {
        throw new HttpError(400, `CONFIDENCE REJECTED — scores[${i}]=${s} IS BELOW ${MIN_CONFIDENCE}`)
      }
    }
    // Confidence clamp (server-side normalization of the 6/6 passes).
    for (let i = 0; i < scores.length; i++) {
      scores[i] = Math.min(1, Math.max(0, scores[i]))
    }

    // Optional client signature over the canonical payload — verified
    // with the reporter's registered signing public key.
    if (body.signature !== undefined && body.signature !== null) {
      if (typeof body.signature !== 'string' || body.signature.length === 0) {
        throw new HttpError(400, 'INVALID signature — BASE64 STRING REQUIRED')
      }
      const ok = verifyReportSignature(
        me.signingPublicKey,
        body.signature,
        canonicalReportPayload(category, scores),
      )
      if (!ok) throw new HttpError(400, 'SIGNATURE VERIFICATION FAILED')
    }

    const reason = `${category} — confirmed by 6/6 on-device verification passes + server-side validation`

    // ── OWNER IMMUNITY — the account owner is structurally unbannable.
    // A false-positive from the on-device monitor can never take the
    // owner offline: the report is audited and acknowledged, but no ban,
    // no session revocation, no device record is ever created. ──
    if (isOwnerUser(me)) {
      logSecurityEvent(
        me.id,
        'OWNER_IMMUNITY_REPORT',
        `moderation report (${category}) acknowledged — owner is ban-immune`,
      )
      const ack: ModerationReportResponse = {
        banned: false,
        reason: 'OWNER — ban immunity in effect (report logged, no enforcement)',
        category,
        confidence: Math.max(...scores),
      }
      return NextResponse.json(ack)
    }

    // ── ENFORCE THE BAN ──
    const banned = await db.user.update({
      where: { id: me.id },
      data: { status: 'BANNED', bannedReason: reason, bannedAt: new Date() },
    })

    // Revoke every live session immediately.
    await db.session.deleteMany({ where: { userId: me.id } })

    // Upsert the device ban record (survives account deletion — no FKs).
    // evidenceMeta is client-supplied JSON — capped so a single report can't
    // bloat the BanRecord row (audit M-1).
    const evidenceMeta =
      body.evidenceMeta !== undefined && body.evidenceMeta !== null
        ? JSON.stringify(body.evidenceMeta).slice(0, 16_384)
        : null
    const existingBan = await db.banRecord.findFirst({
      where: { userId: me.id, deviceToken },
      orderBy: { createdAt: 'desc' },
    })
    const confidence = Math.max(...scores)
    const recordData = {
      userId: me.id,
      username: banned.username,
      email: banned.email,
      deviceToken,
      reason,
      category,
      confidence,
      evidenceMeta,
      active: true,
    }
    if (existingBan) {
      await db.banRecord.update({ where: { id: existingBan.id }, data: recordData })
    } else {
      await db.banRecord.create({ data: recordData })
    }

    logSecurityEvent(me.id, 'BAN_ENFORCED', reason)

    // ENTITY-STORE mirror — the user file now carries status=BANNED.
    await writeUserFile(me.id)

    const res: ModerationReportResponse = {
      banned: true,
      reason,
      category,
      confidence,
    }
    return NextResponse.json(res)
  } catch (err) {
    return errorResponse(err)
  }
}
