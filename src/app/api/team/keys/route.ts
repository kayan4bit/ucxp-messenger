// ─────────────────────────────────────────────────────────────
// /api/team/keys — END-TO-END ENCRYPTION key management.
//
//   GET   → the caller's wraps (every epoch they hold), the current
//           epoch, their own password-sealed private key (ciphertext)
//           and — for the manager — who still lacks a current-epoch
//           wrap and whether a removal makes rotation necessary.
//   POST  { action: 'register' }  member uploads its public key +
//                                 password-sealed private key.
//         { action: 'bootstrap' } manager creates the NEXT epoch and
//                                 its wraps (server assigns the epoch
//                                 number — clients can never race it).
//         { action: 'wrap' }      manager seals the current epoch for
//                                 one member that joined late.
//
// The server stores only public keys, ECIES wraps and password-sealed
// private keys. It never has a channel key or a private key in the clear,
// so it cannot decrypt any 'e2ee-v1' message body.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { assertBoundedBody, assertSameOrigin, checkRate, errorResponse, HttpError } from '@/lib/auth'
import { db } from '@/lib/db'
import { logTeamAudit, requireTeamManager, requireTeamMember } from '@/lib/teams'
import { syncTeamFiles } from '@/lib/entity-store'

const MAX_JWK = 1_024
const MAX_WRAP_FIELD = 4_096

function validJwk(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_JWK) return false
  try {
    const j = JSON.parse(raw) as Record<string, unknown>
    return j.kty === 'EC' && j.crv === 'P-256' && typeof j.x === 'string' && typeof j.y === 'string'
  } catch {
    return false
  }
}

function validB64Field(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length > 0 && raw.length <= MAX_WRAP_FIELD && /^[A-Za-z0-9+/=|]+$/.test(raw)
}

export async function GET(req: NextRequest) {
  try {
    const { member, team } = await requireTeamMember(req)
    // Manager-only convenience: one member's public key (to seal a wrap).
    const wanted = req.nextUrl.searchParams.get('memberId')
    if (wanted) {
      if (member.role !== 'MANAGER') throw new HttpError(403, 'MANAGER ONLY')
      const target = await db.teamMember.findFirst({
        where: { id: wanted, teamId: team.id },
        select: { e2eePubKey: true },
      })
      return NextResponse.json({ pubKey: target?.e2eePubKey ?? null })
    }
    const wraps = await db.teamKeyWrap.findMany({
      where: { teamId: team.id, memberId: member.id },
      select: { epoch: true, ephPub: true, iv: true, ct: true },
      orderBy: { epoch: 'desc' },
    })
    const members = await db.teamMember.findMany({
      where: { teamId: team.id },
      select: { id: true, displayName: true, status: true, e2eePubKey: true },
    })
    const currentWraps = new Set(
      (
        await db.teamKeyWrap.findMany({
          where: { teamId: team.id, epoch: team.currentKeyEpoch },
          select: { memberId: true },
        })
      ).map((w) => w.memberId),
    )
    const active = members.filter((m) => m.status === 'ACTIVE')
    const unwrappedMembers = active
      .filter((m) => !currentWraps.has(m.id))
      .map((m) => ({ id: m.id, displayName: m.displayName, hasPublicKey: !!m.e2eePubKey }))
    // A removed/suspended member that still holds the current epoch forces a
    // rotation so they can never read what is sent next. Removals cascade away
    // the wrap rows, so they persist a flag instead (see members/[id] DELETE).
    const rotationNeeded =
      (team.currentKeyEpoch > 0 && members.some((m) => m.status !== 'ACTIVE' && currentWraps.has(m.id))) ||
      team.rotationRequired
    const isManager = member.role === 'MANAGER'
    const res = NextResponse.json({
      currentEpoch: team.currentKeyEpoch,
      role: member.role,
      memberId: member.id,
      hasPublicKey: !!member.e2eePubKey,
      myWrappedPrivateKey: member.e2eePrivWrapped ?? null,
      myPrivateKeySalt: member.e2eePrivSalt ?? null,
      wraps,
      unwrappedMembers: isManager ? unwrappedMembers : [],
      rotationNeeded: isManager ? rotationNeeded : false,
      members: isManager
        ? members.map((m) => ({ id: m.id, displayName: m.displayName, status: m.status, hasPublicKey: !!m.e2eePubKey }))
        : [],
    })
    // Sealed-key material leaves the server no-cache every time.
    res.headers.set('Cache-Control', 'no-store')
    return res
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    assertBoundedBody(req, 262_144)
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')
    const action = typeof body.action === 'string' ? body.action : ''

    if (action === 'register') {
      const { member, team } = await requireTeamMember(req)
      if (!checkRate(`team-key-reg:${member.id}`, 20, 60 * 60 * 1000)) throw new HttpError(429, 'RATE LIMITED')
      const pubKey = body.pubKey
      const privWrapped = body.privWrapped
      const privSalt = body.privSalt
      if (!validJwk(pubKey) || !validB64Field(privWrapped)) throw new HttpError(400, 'KEY MATERIAL INVALID')
      if (typeof privSalt !== 'string' || !/^[A-Za-z0-9+/=]{16,64}$/.test(privSalt)) {
        throw new HttpError(400, 'KEY SALT INVALID')
      }
      // Replacing a key pair orphans every existing wrap (they are sealed to
      // the OLD public key and can never be opened again). Drop them so the
      // member shows up as "lacking the current epoch" and the manager
      // re-wraps for the new key — otherwise they are stuck unreadable forever.
      if (member.e2eePubKey && member.e2eePubKey !== pubKey) {
        await db.teamKeyWrap.deleteMany({ where: { memberId: member.id } })
      }
      await db.teamMember.update({
        where: { id: member.id },
        data: { e2eePubKey: pubKey, e2eePrivWrapped: privWrapped, e2eePrivSalt: privSalt },
      })
      // First-device registration is a vault-visible member change too.
      await syncTeamFiles(team.id).catch(() => undefined)
      return NextResponse.json({ ok: true })
    }

    if (action === 'bootstrap' || action === 'wrap') {
      const { member: manager, team } = await requireTeamManager(req)
      if (!checkRate(`team-key-mgmt:${manager.id}`, 30, 60 * 60 * 1000)) throw new HttpError(429, 'RATE LIMITED')

      if (action === 'bootstrap') {
        const wraps = Array.isArray(body.wraps) ? (body.wraps as Array<Record<string, unknown>>) : []
        if (wraps.length === 0) throw new HttpError(400, 'NO WRAPS SUPPLIED')
        if (wraps.length > 200) throw new HttpError(400, 'TOO MANY WRAPS')
        const epoch = team.currentKeyEpoch + 1
        const active = await db.teamMember.findMany({
          where: { teamId: team.id, status: 'ACTIVE', e2eePubKey: { not: null } },
          select: { id: true },
        })
        const ids = new Set(active.map((m) => m.id))
        if (!ids.has(manager.id)) throw new HttpError(409, 'MANAGER HAS NO PUBLIC KEY YET — UNLOCK THE WORKSPACE FIRST')
        for (const w of wraps) {
          if (typeof w.memberId !== 'string' || !ids.has(w.memberId)) {
            throw new HttpError(400, 'WRAP TARGET IS NOT AN ACTIVE KEYED MEMBER')
          }
          if (!validJwk(w.ephPub) || !validB64Field(w.iv) || !validB64Field(w.ct)) {
            throw new HttpError(400, 'WRAP INVALID')
          }
        }
        if (!wraps.some((w) => w.memberId === manager.id)) {
          throw new HttpError(400, 'THE MANAGER MUST HOLD THE NEW EPOCH')
        }
        await db.$transaction([
          db.teamKeyWrap.deleteMany({ where: { teamId: team.id, epoch } }),
          db.teamKeyWrap.createMany({
            data: wraps.map((w) => ({
              teamId: team.id,
              epoch,
              memberId: w.memberId as string,
              ephPub: w.ephPub as string,
              iv: w.iv as string,
              ct: w.ct as string,
            })),
          }),
          // A fresh epoch is exactly what a pending removal-rotation asked
          // for — the removed member's wraps were dropped, actives got new
          // ones, so the flag is satisfied.
          db.team.update({
            where: { id: team.id },
            data: { currentKeyEpoch: epoch, rotationRequired: false },
          }),
        ])
        await logTeamAudit(team.id, manager.id, 'E2EE_KEY_EPOCH', `epoch ${epoch} sealed to ${wraps.length} member(s)`)
        // Mirror the new epoch (and the cleared rotation flag) into the vault.
        await syncTeamFiles(team.id).catch(() => undefined)
        return NextResponse.json({ ok: true, epoch })
      }

      // action === 'wrap' — late joiner for the CURRENT epoch
      if (team.currentKeyEpoch === 0) throw new HttpError(409, 'WORKSPACE NOT YET ENCRYPTED — BOOTSTRAP FIRST')
      // ROTATION PENDING (audit ISA2-003): a removed member still holds this
      // epoch; handing it to a late joiner extends the compromised window.
      // The manager must bootstrap the next epoch first — then everyone
      // (including the late joiner) gets the fresh key.
      if (team.rotationRequired) {
        throw new HttpError(409, 'ROTATION PENDING — BOOTSTRAP THE NEW EPOCH FIRST')
      }
      const memberId = typeof body.memberId === 'string' ? body.memberId : ''
      if (!validJwk(body.ephPub) || !validB64Field(body.iv) || !validB64Field(body.ct)) {
        throw new HttpError(400, 'WRAP INVALID')
      }
      const target = await db.teamMember.findFirst({
        where: { id: memberId, teamId: team.id, status: 'ACTIVE' },
        select: { id: true, displayName: true },
      })
      if (!target) throw new HttpError(404, 'MEMBER NOT FOUND OR NOT ACTIVE')
      await db.teamKeyWrap.upsert({
        where: { teamId_epoch_memberId: { teamId: team.id, epoch: team.currentKeyEpoch, memberId } },
        create: {
          teamId: team.id,
          epoch: team.currentKeyEpoch,
          memberId,
          ephPub: body.ephPub as string,
          iv: body.iv as string,
          ct: body.ct as string,
        },
        update: { ephPub: body.ephPub as string, iv: body.iv as string, ct: body.ct as string },
      })
      await logTeamAudit(team.id, manager.id, 'E2EE_KEY_GRANTED', `${target.displayName} → epoch ${team.currentKeyEpoch}`)
      await syncTeamFiles(team.id).catch(() => undefined)
      return NextResponse.json({ ok: true, epoch: team.currentKeyEpoch })
    }

    throw new HttpError(400, 'UNKNOWN ACTION')
  } catch (err) {
    return errorResponse(err)
  }
}
