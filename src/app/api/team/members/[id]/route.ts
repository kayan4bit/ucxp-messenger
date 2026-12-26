// PATCH  /api/team/members/[id] — approve, suspend, reactivate, reset.
// DELETE /api/team/members/[id] — remove from the workspace.
// Manager-only; the manager cannot suspend or remove themselves
// (the DB guard trigger would refuse it anyway).
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  assertBoundedBody,
  assertSameOrigin,
  errorResponse,
  hashPassword,
} from '@/lib/auth'
import { db } from '@/lib/db'
import { syncTeamFiles } from '@/lib/entity-store'
import { logTeamAudit, requireTeamManager, toTeamMemberDTO } from '@/lib/teams'

async function loadTarget(teamId: string, id: string) {
  const target = await db.teamMember.findFirst({ where: { id, teamId } })
  if (!target) throw new HttpError(404, 'MEMBER NOT FOUND IN THIS TEAM')
  return target
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req)
    const { team, member: manager } = await requireTeamManager(req)
    const { id } = await params
    const target = await loadTarget(team.id, id)
    assertBoundedBody(req, 8_192)
    const body = (await req.json().catch(() => null)) as
      | {
          status?: string
          displayName?: string
          password?: string
          /** E2EE (manager, on credential reset): a fresh key pair sealed under
           *  the NEW password + the current channel key sealed to its public key. */
          e2eePubKey?: string
          e2eePrivWrapped?: string
          e2eePrivSalt?: string
          channelWrap?: { ephPub?: string; iv?: string; ct?: string }
        }
      | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const data: {
      status?: string
      displayName?: string
      passwordHash?: string
      mustChangePassword?: boolean
      e2eePubKey?: string | null
      e2eePrivWrapped?: string | null
      e2eePrivSalt?: string | null
    } = {}

    if (body.status !== undefined) {
      const status = String(body.status).toUpperCase()
      if (!['INVITED', 'ACTIVE', 'SUSPENDED'].includes(status)) {
        throw new HttpError(400, 'STATUS MUST BE INVITED, ACTIVE OR SUSPENDED')
      }
      if (target.role === 'MANAGER' && status !== 'ACTIVE') {
        throw new HttpError(403, 'TRANSFER OWNERSHIP BEFORE CHANGING THE MANAGER STATUS')
      }
      data.status = status
    }
    if (body.displayName !== undefined) {
      const name = String(body.displayName).trim()
      if (name.length < 1 || name.length > 32) throw new HttpError(400, 'INVALID DISPLAY NAME')
      data.displayName = name
    }
    const jwk = (raw: unknown) => {
      if (typeof raw !== 'string' || raw.length === 0 || raw.length > 1024) return null
      try {
        const j = JSON.parse(raw) as Record<string, unknown>
        return j.kty === 'EC' && j.crv === 'P-256' && typeof j.x === 'string' && typeof j.y === 'string'
          ? raw
          : null
      } catch {
        return null
      }
    }
    const b64 = (raw: unknown) =>
      typeof raw === 'string' && raw.length > 0 && raw.length <= 4096 && /^[A-Za-z0-9+/=|]+$/.test(raw) ? raw : null
    const newPub = jwk(body.e2eePubKey)
    const newWrapped = b64(body.e2eePrivWrapped)
    const newSalt =
      typeof body.e2eePrivSalt === 'string' && /^[A-Za-z0-9+/=]{16,64}$/.test(body.e2eePrivSalt)
        ? body.e2eePrivSalt
        : null
    const newKeyReady = !!(newPub && newWrapped && newSalt)
    if (body.password !== undefined) {
      const pw = String(body.password)
      if (pw.length < 10 || pw.length > 128) throw new HttpError(400, 'PASSWORD MUST BE 10..128')
      data.passwordHash = hashPassword(pw)
      data.mustChangePassword = true
      // The old private key was sealed under the OLD password and is now
      // unrecoverable: replace it with the re-issued key, or clear it so the
      // member registers a fresh pair at next sign-in (manager then wraps).
      if (newKeyReady) {
        Object.assign(data, {
          e2eePubKey: newPub as string,
          e2eePrivWrapped: newWrapped as string,
          e2eePrivSalt: newSalt as string,
        })
      } else {
        Object.assign(data, { e2eePubKey: null, e2eePrivWrapped: null, e2eePrivSalt: null })
      }
      // Either way the member's old wraps are now useless (sealed to a key
      // they no longer hold / will replace at next registration): drop them,
      // or the manager's "who still needs a wrap" view counts a dead row and
      // the member is stuck unable to decrypt forever.
      await db.teamKeyWrap.deleteMany({ where: { memberId: target.id } })
    }
    if (Object.keys(data).length === 0) throw new HttpError(400, 'NOTHING TO UPDATE')

    const updated = await db.teamMember.update({ where: { id: target.id }, data })
    if (newKeyReady && body.channelWrap && team.currentKeyEpoch > 0) {
      const cw = body.channelWrap
      const eph = jwk(cw.ephPub)
      const iv = b64(cw.iv)
      const ct = b64(cw.ct)
      if (eph && iv && ct) {
        await db.teamKeyWrap.upsert({
          where: { teamId_epoch_memberId: { teamId: team.id, epoch: team.currentKeyEpoch, memberId: target.id } },
          create: { teamId: team.id, epoch: team.currentKeyEpoch, memberId: target.id, ephPub: eph, iv, ct },
          update: { ephPub: eph, iv, ct },
        })
      }
    }

    // A credential reset or a suspension revokes every live session —
    // otherwise a removed device keeps its access until expiry.
    if (data.passwordHash || (data.status && data.status !== 'ACTIVE')) {
      await db.teamSession.deleteMany({ where: { memberId: target.id } })
    }
    await logTeamAudit(
      team.id,
      manager.id,
      data.passwordHash ? 'CREDENTIAL_RESET' : 'MEMBER_UPDATED',
      `${target.username}@${team.slug}${data.status ? ` → ${data.status}` : ''}`,
    )
    await syncTeamFiles(team.id)
    return NextResponse.json({ member: toTeamMemberDTO(updated, team.slug) })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req)
    const { team, member: manager } = await requireTeamManager(req)
    const { id } = await params
    const target = await loadTarget(team.id, id)
    if (target.id === manager.id) {
      throw new HttpError(403, 'YOU ARE THE MANAGER — TRANSFER OWNERSHIP FIRST')
    }
    if (target.role === 'MANAGER') {
      throw new HttpError(403, 'TRANSFER OWNERSHIP BEFORE REMOVING THE MANAGER')
    }
    // Removal must rotate the channel key: the member still HOLDS the
    // current-epoch key on their device. Their wrap rows cascade away with
    // the member row, so the normal "non-ACTIVE member still holds the epoch"
    // check can never fire for removals — persist an explicit rotation flag
    // instead; the manager's next console unlock bootstraps a fresh epoch
    // (and clears the flag in the same transaction).
    const heldWrap = await db.teamKeyWrap.findFirst({
      where: { teamId: team.id, memberId: target.id, epoch: team.currentKeyEpoch },
      select: { id: true },
    })
    await db.$transaction([
      ...(team.currentKeyEpoch > 0 && heldWrap
        ? [db.team.update({ where: { id: team.id }, data: { rotationRequired: true } })]
        : []),
      db.teamMember.delete({ where: { id: target.id } }),
    ])
    if (team.currentKeyEpoch > 0 && heldWrap) {
      await logTeamAudit(team.id, manager.id, 'E2EE_ROTATION_REQUIRED', `${target.username}@${team.slug} removed while holding epoch ${team.currentKeyEpoch}`)
    }
    await logTeamAudit(team.id, manager.id, 'MEMBER_REMOVED', `${target.username}@${team.slug}`)
    await syncTeamFiles(team.id)
    return NextResponse.json({ removed: true })
  } catch (err) {
    return errorResponse(err)
  }
}
