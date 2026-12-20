'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import {
  Alert,
  Card,
  Field,
  TeamShell,
  buttonGhost,
  buttonPrimary,
  inputClass,
} from '@/components/team/team-shell'
import { teamApi, TeamApiError } from '@/lib/team-api'
import type { TeamDTO, TeamMemberDTO } from '@/lib/team-contracts'

interface AuditEvent {
  id: string
  action: string
  detail: string | null
  createdAt: string
}

export default function TeamConsolePage() {
  const router = useRouter()
  const [team, setTeam] = useState<TeamDTO | null>(null)
  const [me, setMe] = useState<TeamMemberDTO | null>(null)
  const [members, setMembers] = useState<TeamMemberDTO[]>([])
  const [events, setEvents] = useState<AuditEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [newUsername, setNewUsername] = useState('')
  const [newDisplayName, setNewDisplayName] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [activateNow, setActivateNow] = useState(false)

  const [retention, setRetention] = useState('0')
  const [defaultTtl, setDefaultTtl] = useState('0')
  const [maxMembers, setMaxMembers] = useState('50')
  const [requireApproval, setRequireApproval] = useState(true)
  const [allowChannels, setAllowChannels] = useState(false)

  const load = useCallback(async () => {
    try {
      const session = await teamApi.me()
      setTeam(session.team)
      setMe(session.member)
      if (session.member.role !== 'MANAGER') {
        setLoading(false)
        return
      }
      setRetention(String(session.team.messageRetentionDays))
      setDefaultTtl(String(session.team.defaultMessageTtlSeconds))
      setMaxMembers(String(session.team.maxMembers))
      setRequireApproval(session.team.requireMemberApproval)
      setAllowChannels(session.team.allowMemberChannelCreate)
      const [roster, audit] = await Promise.all([teamApi.members(), teamApi.audit()])
      setMembers(roster.members)
      setEvents(audit.events)
      setError(null)
    } catch (err) {
      if (err instanceof TeamApiError && err.status === 401) {
        router.replace('/team/signin')
        return
      }
      setError(err instanceof TeamApiError ? err.message : 'COULD NOT LOAD THE CONSOLE')
    } finally {
      setLoading(false)
    }
  }, [router])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      await Promise.resolve()
      if (!cancelled) await load()
    })()
    return () => {
      cancelled = true
    }
  }, [load])

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await action()
      setNotice(success)
      await load()
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : 'ACTION FAILED')
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#f7f9fc]">
        <p className="text-[13px] font-bold text-[#667284]">Loading manager console…</p>
      </div>
    )
  }

  if (!team || !me) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#f7f9fc] px-5">
        <div className="w-full max-w-sm space-y-3">
          {error && <Alert tone="error">{error}</Alert>}
          <Link href="/team/signin" className={buttonPrimary}>
            Go to team sign-in
          </Link>
        </div>
      </div>
    )
  }

  if (me.role !== 'MANAGER') {
    return (
      <TeamShell team={team} member={me} active="console">
        <Card title="Manager console" subtitle="This area belongs to the workspace manager.">
          <Alert tone="info">
            Your role is MEMBER. Member management, credential resets and retention settings are
            restricted to the single manager of {team.name}.
          </Alert>
          <Link href="/team/chat" className={`${buttonPrimary} mt-4`}>
            Open team chat
          </Link>
        </Card>
      </TeamShell>
    )
  }

  return (
    <TeamShell team={team} member={me} active="console">
      <div className="space-y-5">
        {error && <Alert tone="error">{error}</Alert>}
        {notice && <Alert tone="ok">{notice}</Alert>}

        <Card
          title="Provision a member"
          subtitle={`New accounts sign in as username@${team.slug}. You issue the credential — the member never sets their own initial password.`}
        >
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                const result = await teamApi.provision({
                  username: newUsername.trim().toLowerCase(),
                  displayName: newDisplayName.trim() || undefined,
                  password: newPassword.trim() || undefined,
                  activate: activateNow,
                })
                setNewUsername('')
                setNewDisplayName('')
                setNewPassword('')
                if (result.temporaryPassword) {
                  setNotice(
                    `Temporary password for ${result.member.handle}: ${result.temporaryPassword} — copy it now, it is shown once.`,
                  )
                }
              }, 'Member provisioned.')
            }}
          >
            <Field label="Username" hint={`Login will be ${newUsername || 'username'}@${team.slug}`}>
              <input
                className={inputClass}
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                minLength={3}
                maxLength={24}
                required
              />
            </Field>
            <Field label="Display name">
              <input
                className={inputClass}
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                maxLength={32}
              />
            </Field>
            <Field label="Password (optional)" hint="Leave empty to auto-generate a temporary one">
              <input
                className={inputClass}
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={10}
                maxLength={128}
                autoComplete="new-password"
              />
            </Field>
            <div className="flex items-end gap-3">
              <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[#3c445e]">
                <input
                  type="checkbox"
                  checked={activateNow}
                  onChange={(e) => setActivateNow(e.target.checked)}
                  className="h-4 w-4 rounded border-black/20"
                />
                Activate immediately
              </label>
              <button type="submit" disabled={busy} className={buttonPrimary}>
                {busy ? 'Working…' : 'Create member'}
              </button>
            </div>
          </form>
          {team.requireMemberApproval && !activateNow && (
            <p className="mt-3 text-[12px] font-semibold text-[#94a0b2]">
              Approval is required: the new member stays INVITED until you approve them below.
            </p>
          )}
        </Card>

        <Card
          title={`Members (${members.length}/${team.maxMembers})`}
          subtitle="Only you can approve, suspend, reset or remove a member."
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-[13px]">
              <thead>
                <tr className="text-[10.5px] uppercase tracking-[0.12em] text-[#94a0b2]">
                  <th className="pb-2">Handle</th>
                  <th className="pb-2">Name</th>
                  <th className="pb-2">Role</th>
                  <th className="pb-2">Status</th>
                  <th className="pb-2">Last sign-in</th>
                  <th className="pb-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {members.map((member) => (
                  <tr key={member.id} className="align-middle">
                    <td className="py-2.5 font-bold text-[#18232f]">{member.handle}</td>
                    <td className="py-2.5 text-[#3c445e]">{member.displayName}</td>
                    <td className="py-2.5">
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-black ${
                          member.role === 'MANAGER'
                            ? 'bg-[#0078fc]/12 text-[#0078fc]'
                            : 'bg-black/5 text-[#667284]'
                        }`}
                      >
                        {member.role}
                      </span>
                    </td>
                    <td className="py-2.5">
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-black ${
                          member.status === 'ACTIVE'
                            ? 'bg-[#248068]/12 text-[#1c6553]'
                            : member.status === 'INVITED'
                              ? 'bg-[#ffb703]/15 text-[#8a5a00]'
                              : 'bg-[#d71921]/10 text-[#a5101a]'
                        }`}
                      >
                        {member.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-[#667284]">
                      {member.lastLoginAt ? new Date(member.lastLoginAt).toLocaleString() : '—'}
                    </td>
                    <td className="py-2.5">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {member.status === 'INVITED' && (
                          <button
                            type="button"
                            disabled={busy}
                            className={buttonGhost}
                            onClick={() =>
                              void run(
                                () => teamApi.patchMember(member.id, { status: 'ACTIVE' }),
                                `${member.handle} approved.`,
                              )
                            }
                          >
                            Approve
                          </button>
                        )}
                        {member.status === 'ACTIVE' && member.role !== 'MANAGER' && (
                          <button
                            type="button"
                            disabled={busy}
                            className={buttonGhost}
                            onClick={() =>
                              void run(
                                () => teamApi.patchMember(member.id, { status: 'SUSPENDED' }),
                                `${member.handle} suspended.`,
                              )
                            }
                          >
                            Suspend
                          </button>
                        )}
                        {member.status === 'SUSPENDED' && (
                          <button
                            type="button"
                            disabled={busy}
                            className={buttonGhost}
                            onClick={() =>
                              void run(
                                () => teamApi.patchMember(member.id, { status: 'ACTIVE' }),
                                `${member.handle} reactivated.`,
                              )
                            }
                          >
                            Reactivate
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          className={buttonGhost}
                          onClick={() => {
                            const next = window.prompt(`New password for ${member.handle} (min 10 chars)`)
                            if (!next) return
                            void run(
                              () => teamApi.patchMember(member.id, { password: next }),
                              `Credential reset for ${member.handle} — all their sessions were revoked.`,
                            )
                          }}
                        >
                          Reset access
                        </button>
                        {member.role !== 'MANAGER' && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              className={buttonGhost}
                              onClick={() => {
                                if (!window.confirm(`Make ${member.handle} the single manager? You become a MEMBER.`)) {
                                  return
                                }
                                void run(
                                  () => teamApi.transfer(member.id),
                                  `Ownership transferred to ${member.handle}.`,
                                )
                              }}
                            >
                              Make manager
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              className={buttonGhost}
                              onClick={() => {
                                if (!window.confirm(`Remove ${member.handle} from ${team.name}? Their sessions end immediately.`)) {
                                  return
                                }
                                void run(
                                  () => teamApi.removeMember(member.id),
                                  `${member.handle} removed.`,
                                )
                              }}
                            >
                              Remove
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Retention & security" subtitle="Applies to every new team message.">
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault()
                void run(
                  () =>
                    teamApi.updateSettings({
                      messageRetentionDays: Number(retention),
                      defaultMessageTtlSeconds: Number(defaultTtl),
                      maxMembers: Number(maxMembers),
                      requireMemberApproval: requireApproval,
                      allowMemberChannelCreate: allowChannels,
                    }),
                  'Team settings saved.',
                )
              }}
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Retention (days)" hint="0 = keep forever">
                  <input
                    className={inputClass}
                    type="number"
                    min={0}
                    max={3650}
                    value={retention}
                    onChange={(e) => setRetention(e.target.value)}
                  />
                </Field>
                <Field label="Default TTL (s)" hint="0 = off">
                  <input
                    className={inputClass}
                    type="number"
                    min={0}
                    max={86400}
                    value={defaultTtl}
                    onChange={(e) => setDefaultTtl(e.target.value)}
                  />
                </Field>
                <Field label="Max members">
                  <input
                    className={inputClass}
                    type="number"
                    min={1}
                    max={10000}
                    value={maxMembers}
                    onChange={(e) => setMaxMembers(e.target.value)}
                  />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[#3c445e]">
                <input
                  type="checkbox"
                  checked={requireApproval}
                  onChange={(e) => setRequireApproval(e.target.checked)}
                  className="h-4 w-4 rounded border-black/20"
                />
                New members need my approval before they can sign in
              </label>
              <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[#3c445e]">
                <input
                  type="checkbox"
                  checked={allowChannels}
                  onChange={(e) => setAllowChannels(e.target.checked)}
                  className="h-4 w-4 rounded border-black/20"
                />
                Members may create their own channels
              </label>
              <button type="submit" disabled={busy} className={buttonPrimary}>
                Save settings
              </button>
            </form>
          </Card>

          <Card title="Audit trail" subtitle="Manager-visible only.">
            {events.length === 0 ? (
              <p className="text-[12.5px] text-[#94a0b2]">No events yet.</p>
            ) : (
              <ul className="max-h-72 space-y-2 overflow-y-auto text-[12.5px]">
                {events.map((event) => (
                  <li key={event.id} className="flex gap-2 border-b border-black/5 pb-2 last:border-0">
                    <span className="font-black text-[#0078fc]">{event.action}</span>
                    <span className="text-[#667284]">{event.detail}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-[#94a0b2]">
                      {new Date(event.createdAt).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </TeamShell>
  )
}
