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
      | { status?: string; displayName?: string; password?: string }
      | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const data: { status?: string; displayName?: string; passwordHash?: string; mustChangePassword?: boolean } = {}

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
    if (body.password !== undefined) {
      const pw = String(body.password)
      if (pw.length < 10 || pw.length > 128) throw new HttpError(400, 'PASSWORD MUST BE 10..128')
      data.passwordHash = hashPassword(pw)
      data.mustChangePassword = true
    }
    if (Object.keys(data).length === 0) throw new HttpError(400, 'NOTHING TO UPDATE')

    const updated = await db.teamMember.update({ where: { id: target.id }, data })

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
    await db.teamMember.delete({ where: { id: target.id } })
    await logTeamAudit(team.id, manager.id, 'MEMBER_REMOVED', `${target.username}@${team.slug}`)
    await syncTeamFiles(team.id)
    return NextResponse.json({ removed: true })
  } catch (err) {
    return errorResponse(err)
  }
}
