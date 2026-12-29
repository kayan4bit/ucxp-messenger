import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  requireUser,
  verifyPassword,
  errorResponse,
  logSecurityEvent,
  checkRate,
  assertBoundedBody,
} from '@/lib/auth'
import { verifyTotp } from '@/lib/totp'
import { openAtRest } from '@/lib/at-rest'
import { CreateKeyBackupBody, KeyBackupStatus, RotateKeysBody } from '@/lib/contracts'
import { appendKeyTransparency } from '@/lib/auth'
import { signalAccount } from '@/lib/account-durability'
import { writeUserFile } from '@/lib/entity-store'
import { db } from '@/lib/db'

// ── E2EE key backup + rotation ────────────────────────────────
// The user's keys are THEIRS: a passphrase-sealed backup can be
// downloaded and kept offline. Keys can be rotated at will — rooms
// re-key under the new identity. Forgotten passphrase = keys gone
// forever; we never escrow and never store the passphrase.

/** Wire-format whitelist (audit 6-a #10): only the four real JWK fields
 *  are stored — parity with the register route's canonPublicJWK. */
function isPublicJWK(v: unknown): v is { kty: string; crv: string; x: string; y: string } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return (
    typeof o.kty === 'string' && o.kty.length > 0 &&
    typeof o.crv === 'string' && o.crv.length > 0 &&
    typeof o.x === 'string' && o.x.length > 0 &&
    typeof o.y === 'string' && o.y.length > 0
  )
}
function canonPublicJWK(v: { kty: string; crv: string; x: string; y: string }): string {
  return JSON.stringify({ kty: v.kty, crv: v.crv, x: v.x, y: v.y })
}

export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const status: KeyBackupStatus = {
      hasBackup: !!me.keyBackupBlob,
      hint: me.keyBackupHint,
      createdAt: me.keyBackupAt ? me.keyBackupAt.toISOString() : null,
    }
    return NextResponse.json(status)
  } catch (err) {
    return errorResponse(err)
  }
}

// POST /api/key-backup — store a fresh passphrase-sealed backup.
export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // Backups are rare, heavy writes (full snapshot forced into the ledger
    // every call) — cap the rate to stop ledger growth loops (audit M-2).
    if (!checkRate(`keybackup:${me.id}`, 5, 60 * 60_000)) throw new HttpError(429, 'RATE LIMITED')
    // SECURITY (audit M-3 / 6-a #3): gate the parse — the POST path was the
    // only JSON route still buffering req.json() without a bound.
    assertBoundedBody(req, 528_384)
    const body = (await req.json().catch(() => null)) as CreateKeyBackupBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')
    if (typeof body.backupBlob !== 'string' || !body.backupBlob) throw new HttpError(400, 'INVALID BACKUP BLOB')
    if (typeof body.backupSalt !== 'string' || !body.backupSalt) throw new HttpError(400, 'INVALID BACKUP SALT')
    // SECURITY (audit F-16/M-2): cap blob sizes — same limits as the PUT
    // (rotation) path. Real passphrase-sealed backups are kilobytes.
    if (body.backupBlob.length > 524_288) throw new HttpError(413, 'BACKUP TOO LARGE')
    if (body.backupSalt.length > 256) throw new HttpError(413, 'BACKUP SALT TOO LARGE')
    if (body.hint !== undefined && body.hint !== null && String(body.hint).length > 64) {
      throw new HttpError(400, 'HINT TOO LONG (MAX 64)')
    }

    await db.user.update({
      where: { id: me.id },
      data: {
        keyBackupBlob: body.backupBlob,
        keyBackupSalt: body.backupSalt,
        keyBackupHint: body.hint ? String(body.hint) : null,
        keyBackupAt: new Date(),
      },
    })
    logSecurityEvent(me.id, 'KEY_BACKUP', 'PASSPHRASE-SEALED KEY BACKUP SAVED (DOWNLOADABLE)')
    // Key material changed — refresh the durability snapshot immediately
    // (AWAITED so the entity-store v3 mirror below is the last writer).
    const refreshed = await db.user.findUnique({ where: { id: me.id } })
    if (refreshed) {
      await signalAccount(refreshed, 'SYNC', { force: true })
      // ENTITY-STORE mirror — the user row carries the new key backup.
      await writeUserFile(me.id)
    }

    const status: KeyBackupStatus = {
      hasBackup: true,
      hint: body.hint ? String(body.hint) : null,
      createdAt: new Date().toISOString(),
    }
    return NextResponse.json(status)
  } catch (err) {
    return errorResponse(err)
  }
}

// PUT /api/key-backup — ROTATE the E2EE identity atomically:
// new vault + new public keys + every room re-wrapped for the new identity.
export async function PUT(req: NextRequest) {
  try {
    const me = await requireUser(req)
    // SECURITY (audit S-8): key rotation is a rare, heavy operation (up to
    // 2048 sequential key upserts) — throttle it so it can't be spun in a
    // loop as a DB/CPU amplifier. 3 rotations per 10 minutes is generous.
    if (!checkRate(`keyrotate:${me.id}`, 3, 10 * 60_000)) throw new HttpError(429, 'RATE LIMITED')
    // SECURITY (audit M-3): rotation carries the vault + wrapped-key batch.
    assertBoundedBody(req, 4_194_304)
    const body = (await req.json().catch(() => null)) as RotateKeysBody | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')
    // ISA-003: rotating the identity replaces the user's public keys and
    // re-wraps every room key — a hijacked session must re-authenticate
    // with the account password (and TOTP when enabled) first.
    if (!me.isTest) {
      const pw = typeof body.password === 'string' ? body.password : ''
      if (!pw) throw new HttpError(400, 'PASSWORD REQUIRED TO ROTATE E2EE IDENTITY')
      if (!checkRate(`keyrotate-auth:${me.id}`, 10, 15 * 60_000)) {
        throw new HttpError(429, 'TOO MANY ATTEMPTS — TRY AGAIN LATER')
      }
      if (!verifyPassword(pw, me.passwordHash)) throw new HttpError(401, 'WRONG PASSWORD')
      if (me.totpEnabled) {
        const secret = me.totpSecret ? openAtRest(me.totpSecret) : null
        const code = typeof body.totp === 'string' ? body.totp.trim() : ''
        // AUDIT MEDIUM: enforce the RFC 6238 §5.2 replay window here too —
        // the login/disable paths already persist totpLastStep, but this
        // route accepted a code from an already-consumed step.
        const matchedStep = secret && code ? verifyTotp(secret, code, 1, me.totpLastStep) : null
        if (!secret || matchedStep === null) {
          throw new HttpError(401, 'TOTP CODE REQUIRED OR INVALID')
        }
        await db.user.update({ where: { id: me.id }, data: { totpLastStep: matchedStep } })
      }
    }
    if (!body.vaultBlob || !body.vaultSalt) throw new HttpError(400, 'INVALID VAULT')
    // (audit 6-a #10): real JWK shape required — the bare truthiness check
    // let any object through and it would be re-broadcast to the directory.
    if (!isPublicJWK(body.publicIdentityKey) || !isPublicJWK(body.signingPublicKey)) {
      throw new HttpError(400, 'INVALID KEYS')
    }
    if (!Array.isArray(body.wrappedKeys)) throw new HttpError(400, 'INVALID WRAPPED KEYS')
    // SECURITY (audit M-3): bound blob + batch sizes — real vaults are
    // kilobytes; unbounded values let one request bloat the SQLite row.
    if (body.vaultBlob.length > 262_144) throw new HttpError(413, 'VAULT TOO LARGE')
    if (body.backupBlob && body.backupBlob.length > 524_288) throw new HttpError(413, 'BACKUP TOO LARGE')
    if (body.wrappedKeys.length > 2048) throw new HttpError(413, 'TOO MANY WRAPPED KEYS')

    // Verify each wrapped key targets a conversation the user is actually in.
    const myConvIds = new Set(
      (await db.conversationMember.findMany({ where: { userId: me.id } })).map(
        (m) => m.conversationId,
      ),
    )

    const data: Record<string, unknown> = {
      vaultBlob: body.vaultBlob,
      vaultSalt: body.vaultSalt,
      publicIdentityKey: canonPublicJWK(body.publicIdentityKey),
      signingPublicKey: canonPublicJWK(body.signingPublicKey),
    }
    if (body.pqPublicKey && typeof body.pqPublicKey === 'object') {
      const pk = (body.pqPublicKey as { pk?: unknown }).pk
      const k = (body.pqPublicKey as { k?: unknown }).k
      if (k === 'ml-kem-1024' && typeof pk === 'string' && pk.length > 0 && pk.length <= 4096) {
        data.pqPubKey = JSON.stringify({ k: 'ml-kem-1024', pk })
      }
    }
    if (body.backupBlob && body.backupSalt) {
      data.keyBackupBlob = body.backupBlob
      data.keyBackupSalt = body.backupSalt
      // (audit 6-a #10): enforce the 64-char hint cap the POST path uses.
      const hint = body.backupHint ?? me.keyBackupHint
      data.keyBackupHint = hint ? String(hint).slice(0, 64) : null
      data.keyBackupAt = new Date()
    }

    // Atomic-ish: rotate identity first, then rewrite every wrapped key.
    await db.user.update({ where: { id: me.id }, data })

    // Key-version guards: never overwrite a newer session or another
    // sender's wrap at the same version (split-brain protection parity
    // with POST /api/conversations/[id]/keys).
    const maxVersionByConv = new Map<string, number>()
    const governanceByConv = new Map<string, boolean>()
    for (const convId of myConvIds) {
      const agg = await db.conversationKey.aggregate({
        where: { conversationId: convId },
        _max: { keyVersion: true },
      })
      maxVersionByConv.set(convId, agg._max.keyVersion ?? 0)
      // ISA-008 parity: only a room governor may publish a NEW group key
      // version. Non-governors may only replace their OWN wrap row.
      const meta = await db.conversation.findUnique({
        where: { id: convId },
        select: {
          type: true,
          members: { orderBy: { joinedAt: 'asc' }, select: { userId: true, role: true } },
        },
      })
      if (!meta) continue
      if (meta.type !== 'GROUP') {
        governanceByConv.set(convId, true)
        continue
      }
      const mine = meta.members.find((m) => m.userId === me.id)
      const hasGovernor = meta.members.some((m) => m.role === 'OWNER' || m.role === 'ADMIN')
      governanceByConv.set(
        convId,
        hasGovernor
          ? mine?.role === 'OWNER' || mine?.role === 'ADMIN'
          : meta.members[0]?.userId === me.id,
      )
    }

    let stored = 0
    for (const wk of body.wrappedKeys) {
      if (!wk || typeof wk !== 'object') continue
      if (typeof wk.conversationId !== 'string' || typeof wk.forUserId !== 'string') continue
      if (!Number.isInteger(wk.keyVersion) || (wk.keyVersion as number) < 1) {
        // Bad entry shape used to surface as a 500 from Prisma (audit L-8);
        // skip malformed entries instead of failing the whole rotation.
        continue
      }
      // SECURITY (audit 6-a #4): same ceiling as POST .../keys — a poisoned
      // max keyVersion would brick every future rekey for the room.
      if ((wk.keyVersion as number) > 100_000) continue
      if (typeof wk.wrappedKey !== 'string' || !wk.wrappedKey || wk.wrappedKey.length > 4096) continue
      if (typeof wk.iv !== 'string' || !wk.iv || wk.iv.length > 64) continue
      let pqCt: string | null = null
      if (wk.pqCt !== undefined && wk.pqCt !== null) {
        if (
          typeof wk.pqCt !== 'string' ||
          wk.pqCt.length !== 2092 ||
          !/^[A-Za-z0-9+/=_-]+={0,2}$/.test(wk.pqCt)
        ) {
          continue
        }
        pqCt = wk.pqCt
      }
      if (!myConvIds.has(wk.conversationId)) continue
      const maxVersion = maxVersionByConv.get(wk.conversationId) ?? 0
      const isGovernor = governanceByConv.get(wk.conversationId) ?? false
      if ((wk.keyVersion as number) < maxVersion) continue
      if ((wk.keyVersion as number) > maxVersion && !isGovernor) continue
      if ((wk.keyVersion as number) === maxVersion) {
        const existing = await db.conversationKey.findFirst({
          where: {
            conversationId: wk.conversationId,
            forUserId: wk.forUserId,
            keyVersion: wk.keyVersion,
          },
          select: { fromUserId: true },
        })
        // Equal-version overwrite is allowed for a governor, or for the
        // caller's OWN row (identity self-heal). Never for someone else's.
        if (existing && existing.fromUserId !== me.id && wk.forUserId !== me.id && !isGovernor) continue
      }
      const member = await db.conversationMember.findFirst({
        where: { conversationId: wk.conversationId, userId: wk.forUserId },
      })
      if (!member) continue
      await db.conversationKey.upsert({
        where: {
          conversationId_forUserId_keyVersion: {
            conversationId: wk.conversationId,
            forUserId: wk.forUserId,
            keyVersion: wk.keyVersion,
          },
        },
        create: {
          conversationId: wk.conversationId,
          fromUserId: me.id,
          forUserId: wk.forUserId,
          wrappedKey: wk.wrappedKey,
          iv: wk.iv,
          keyVersion: wk.keyVersion,
          pqCt,
        },
        update: {
          fromUserId: me.id,
          wrappedKey: wk.wrappedKey,
          iv: wk.iv,
          pqCt,
        },
      })
      maxVersionByConv.set(
        wk.conversationId,
        Math.max(maxVersion, wk.keyVersion as number),
      )
      stored++
    }

    logSecurityEvent(me.id, 'KEY_ROTATION', `E2EE IDENTITY ROTATED — ${stored} ROOMS RE-KEYED`)
    // Key material changed — refresh the durability snapshot immediately
    // (AWAITED so the entity-store v3 mirror below is the last writer).
    const rotated = await db.user.findUnique({ where: { id: me.id } })
    if (rotated) {
      await signalAccount(rotated, 'SYNC', { force: true })
      // ENTITY-STORE mirror — the user row carries the new identity.
      await writeUserFile(me.id)
    }
    const iKey = body.publicIdentityKey
    const sKey = body.signingPublicKey
    void appendKeyTransparency(
      me.id,
      JSON.stringify({ crv: iKey.crv, kty: iKey.kty, x: iKey.x, y: iKey.y }),
      JSON.stringify({ crv: sKey.crv, kty: sKey.kty, x: sKey.x, y: sKey.y }),
    )

    return NextResponse.json({ ok: true, rotatedAt: new Date().toISOString(), roomsRekeyed: stored })
  } catch (err) {
    return errorResponse(err)
  }
}
