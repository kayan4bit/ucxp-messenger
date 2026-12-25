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
import {
  issueMemberKeys,
  recalledTeamPassword,
  unlockTeamWorkspace,
} from '@/lib/team-crypto-client'

/** 14-char temporary credential (client-generated so the manager's device can
 *  seal the new member's private key under it before it is sent). */
function generateTempPassword(): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(14))
  let out = ''
  for (const b of bytes) out += alphabet[b % alphabet.length]
  return `${out}!a9`
}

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
  // ── END-TO-END ENCRYPTION status (manager view) ──
  const [e2eeEpoch, setE2eeEpoch] = useState(0)
  const [e2eePending, setE2eePending] = useState(0)
  const [e2eeError, setE2eeError] = useState<string | null>(null)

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

  // Unlock the workspace right after the console loads: this is what
  // creates epoch 1 on a fresh team and rotates after a member removal.
  const unlock = useCallback(async () => {
    const pw = recalledTeamPassword()
    if (!pw) return
    try {
      const state = await unlockTeamWorkspace(pw)
      setE2eeEpoch(state.currentEpoch)
      setE2eePending(state.pendingMembers)
      setE2eeError(null)
    } catch (err) {
      setE2eeError(err instanceof Error ? err.message : 'COULD NOT UNLOCK THE WORKSPACE KEY')
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      await Promise.resolve()
      if (!cancelled) await load()
      if (!cancelled) await unlock()
    })()
    return () => {
      cancelled = true
    }
  }, [load, unlock])

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await action()
      // An action may have set a more specific notice (a one-time temporary
      // password) — never clobber it with the generic success text.
      setNotice((current) => current ?? success)
      await load()
      // Roster changed → re-run key maintenance: a suspension/removal rotates
      // the channel key; an approval hands the key to the new active member.
      await unlock()
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : 'ACTION FAILED')
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div
        className="grid min-h-dvh place-items-center"
        style={{ background: 'linear-gradient(180deg,#07070c 0%,#040407 100%)' }}
      >
        <div className="flex items-center gap-3">
          <span
            className="h-4 w-4 animate-spin rounded-full"
            style={{ border: '2px solid rgba(255,255,255,0.12)', borderTopColor: '#8f74ff' }}
          />
          <p className="text-[13px] font-semibold text-white/40">Loading manager console…</p>
        </div>
      </div>
    )
  }

  if (!team || !me) {
    return (
      <div
        className="grid min-h-dvh place-items-center px-5"
        style={{ background: 'linear-gradient(180deg,#07070c 0%,#040407 100%)' }}
      >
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
          title="End-to-end encryption"
          subtitle={
            e2eeEpoch > 0
              ? `On — channel key epoch ${e2eeEpoch}. Messages are sealed on member devices; the server stores ciphertext only.`
              : 'Off — unlock with your password below to create the channel key and encrypt this workspace.'
          }
        >
          <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-white/60">
            <span
              className="rounded-full px-2.5 py-1 font-bold"
              style={{ background: e2eeEpoch > 0 ? 'rgba(47,201,141,0.15)' : 'rgba(255,255,255,0.06)', color: e2eeEpoch > 0 ? '#2fc98d' : '#9aa4bb' }}
            >
              {e2eeEpoch > 0 ? 'E2EE ACTIVE' : 'E2EE PENDING'}
            </span>
            {e2eeEpoch > 0 && e2eePending > 0 && (
              <span>
                {e2eePending} member(s) get the key the next time they sign in.
              </span>
            )}
            {e2eeEpoch > 0 && e2eePending === 0 && <span>Every active member holds the current key.</span>}
            {e2eeError && <span className="text-[#ff7a86]">{e2eeError}</span>}
          </div>
          <p className="mt-2 text-[11.5px] leading-relaxed text-white/40">
            Removing or suspending a member rotates to a new key they never receive. Manager audit and retention
            apply to message lifetime and membership — never to message content.
          </p>
        </Card>

        <Card
          title="Provision a member"
          subtitle={`New accounts sign in as username@${team.slug}. You issue the credential — the member never sets their own initial password.`}
        >
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                // E2EE: the member's key pair is generated HERE and sealed under
                // the temporary password, and the current channel key is sealed
                // to their public key — so they can read the workspace from
                // their first sign-in without any further manager action.
                const tempPassword = newPassword.trim() || generateTempPassword()
                const issued = e2eeEpoch > 0 ? await issueMemberKeys(tempPassword) : null
                const result = await teamApi.provision({
                  username: newUsername.trim().toLowerCase(),
                  displayName: newDisplayName.trim() || undefined,
                  password: tempPassword,
                  activate: activateNow,
                  ...(issued ?? {}),
                })
                setNewUsername('')
                setNewDisplayName('')
                setNewPassword('')
                setNotice(
                  `Temporary password for ${result.member.handle}: ${tempPassword} — copy it now, it is shown once.${
                    issued ? ' Their encryption key is sealed under it.' : ''
                  }`,
                )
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
              <label className="flex items-center gap-2.5 text-[12.5px] font-medium text-white/60">
                <input
                  type="checkbox"
                  checked={activateNow}
                  onChange={(e) => setActivateNow(e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 bg-white/[0.04] accent-[#8f74ff]"
                />
                Activate immediately
              </label>
              <button type="submit" disabled={busy} className={buttonPrimary}>
                {busy ? 'Working…' : 'Create member'}
              </button>
            </div>
          </form>
          {team.requireMemberApproval && !activateNow && (
            <p className="mt-3 text-[12px] font-semibold text-[#6f7a95]">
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
                <tr className="text-[10.5px] uppercase tracking-[0.14em] text-white/30">
                  <th className="pb-3 font-semibold">Handle</th>
                  <th className="pb-3 font-semibold">Name</th>
                  <th className="pb-3 font-semibold">Role</th>
                  <th className="pb-3 font-semibold">Status</th>
                  <th className="pb-3 font-semibold">Last sign-in</th>
                  <th className="pb-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {members.map((member) => (
                  <tr key={member.id} className="align-middle transition-colors duration-150 hover:bg-white/[0.02]">
                    <td className="py-3 font-semibold text-white/95">{member.handle}</td>
                    <td className="py-3 text-white/55">{member.displayName}</td>
                    <td className="py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold tracking-wide ${
                          member.role === 'MANAGER'
                            ? 'bg-[#8f74ff]/15 text-[#c9bcff] ring-1 ring-[#8f74ff]/25'
                            : 'bg-white/[0.05] text-white/45 ring-1 ring-white/[0.07]'
                        }`}
                      >
                        {member.role}
                      </span>
                    </td>
                    <td className="py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-bold tracking-wide ${
                          member.status === 'ACTIVE'
                            ? 'bg-[#34d399]/10 text-[#8ff0c8] ring-1 ring-[#34d399]/20'
                            : member.status === 'INVITED'
                              ? 'bg-[#ffb703]/10 text-[#ffd47f] ring-1 ring-[#ffb703]/25'
                              : 'bg-[#ff5c5c]/10 text-[#ffb4b4] ring-1 ring-[#ff5c5c]/20'
                        }`}
                      >
                        <span
                          className={`h-1 w-1 rounded-full ${
                            member.status === 'ACTIVE'
                              ? 'bg-[#34d399]'
                              : member.status === 'INVITED'
                                ? 'bg-[#ffb703]'
                                : 'bg-[#ff5c5c]'
                          }`}
                        />
                        {member.status}
                      </span>
                    </td>
                    <td className="py-3 text-white/40">
                      {member.lastLoginAt ? new Date(member.lastLoginAt).toLocaleString() : '—'}
                    </td>
                    <td className="py-3">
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
                            const next = window.prompt(
                              `New password for ${member.handle} (min 10 chars). Their encryption key is re-sealed under it.`,
                            )
                            if (!next) return
                            void run(
                              async () => {
                                const issued = e2eeEpoch > 0 ? await issueMemberKeys(next) : null
                                const res = await teamApi.patchMember(member.id, { password: next, ...(issued ?? {}) })
                                setNotice(`Temporary password for ${res.member.handle}: ${next} — copy it now, it is shown once.`)
                              },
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
              <label className="flex items-center gap-2.5 text-[12.5px] font-medium text-white/60">
                <input
                  type="checkbox"
                  checked={requireApproval}
                  onChange={(e) => setRequireApproval(e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 bg-white/[0.04] accent-[#8f74ff]"
                />
                New members need my approval before they can sign in
              </label>
              <label className="flex items-center gap-2.5 text-[12.5px] font-medium text-white/60">
                <input
                  type="checkbox"
                  checked={allowChannels}
                  onChange={(e) => setAllowChannels(e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 bg-white/[0.04] accent-[#8f74ff]"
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
              <p className="text-[12.5px] text-[#6f7a95]">No events yet.</p>
            ) : (
              <ul className="max-h-72 space-y-2.5 overflow-y-auto pr-1 text-[12.5px]">
                {events.map((event) => (
                  <li key={event.id} className="flex gap-2 border-b border-white/[0.05] pb-2.5 last:border-0">
                    <span className="font-semibold text-[#c9bcff]">{event.action}</span>
                    <span className="text-white/50">{event.detail}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-white/25">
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
