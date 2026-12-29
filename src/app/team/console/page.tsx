'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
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
import { useI18n } from '@/lib/i18n'
import type { TeamDTO, TeamMemberDTO } from '@/lib/team-contracts'
import {
  issueMemberKeys,
  recalledTeamPassword,
  rememberTeamPassword,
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
  const { t } = useI18n()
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
  // Client-side roster filter (handle or display name, case-insensitive).
  const [memberFilter, setMemberFilter] = useState('')
  // ── END-TO-END ENCRYPTION status (manager view) ──
  const [e2eeEpoch, setE2eeEpoch] = useState(0)
  const [e2eePending, setE2eePending] = useState(0)
  const [e2eeError, setE2eeError] = useState<string | null>(null)
  const [unlocked, setUnlocked] = useState(false)
  const [unlockPw, setUnlockPw] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const [unlockNotice, setUnlockNotice] = useState<string | null>(null)
  // Inline "reset access" flow (replaces window.prompt — blocked inside
  // embedded webviews, no i18n, no validation).
  const [resetTarget, setResetTarget] = useState<TeamMemberDTO | null>(null)
  const [resetPw, setResetPw] = useState('')

  const [retention, setRetention] = useState('0')
  const [defaultTtl, setDefaultTtl] = useState('0')
  const [maxMembers, setMaxMembers] = useState('50')
  const [requireApproval, setRequireApproval] = useState(true)
  const [allowChannels, setAllowChannels] = useState(false)

  // Derived over `members` (never a copied list) — a roster reload simply
  // re-derives it, so the filter and the console's refreshes cannot fight.
  const memberQuery = memberFilter.trim().toLowerCase()
  const visibleMembers = useMemo(
    () =>
      memberQuery
        ? members.filter(
            (member) =>
              member.handle.toLowerCase().includes(memberQuery) ||
              member.displayName.toLowerCase().includes(memberQuery),
          )
        : members,
    [members, memberQuery],
  )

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
      setError(err instanceof TeamApiError ? err.message : t('team.loadConsoleFailed'))
    } finally {
      setLoading(false)
    }
  }, [router])

  // Unlock the workspace right after the console loads: this is what
  // creates epoch 1 on a fresh team, fills late-joiner wraps and rotates
  // after a removal/suspension. With a remembered password it happens
  // automatically; otherwise the manager gets the unlock form below — an
  // E2EE console that silently reports "Off/Pending" with no way to unlock
  // (e.g. after a browser restart with a live remember-me cookie) leaves
  // key maintenance permanently dead: no bootstrap, no rotation, and
  // members provisioned WITHOUT keys.
  const unlock = useCallback(async (password?: string) => {
    const pw = password ?? (await recalledTeamPassword())
    if (!pw) {
      // Still surface the TRUE epoch so the card above never lies.
      void teamApi
        .keys()
        .then((k) => setE2eeEpoch(k.currentEpoch))
        .catch(() => undefined)
      return
    }
    try {
      const state = await unlockTeamWorkspace(pw)
      setE2eeEpoch(state.currentEpoch)
      setE2eePending(state.pendingMembers)
      setE2eeError(null)
      setUnlocked(state.ready)
      if (state.ready) setUnlockNotice(null)
    } catch (err) {
      setUnlocked(false)
      setE2eeError(err instanceof Error ? err.message : t('team.unlockKeyFailed'))
    }
  }, [])

  const unlockFormSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (unlockPw.length === 0) return
    setUnlocking(true)
    setUnlockNotice(t('team.unlocking'))
    try {
      // rememberTeamPassword persists it for this tab — subsequent
      // unlocks (e.g. after each manager action below) reuse it.
      void rememberTeamPassword(unlockPw)
      await unlock(unlockPw)
      setUnlockNotice(t('team.workspaceKeyUnlocked'))
    } finally {
      setUnlocking(false)
    }
  }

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
      setError(err instanceof TeamApiError ? err.message : t('team.actionFailed'))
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
          <p className="text-[13px] font-semibold text-white/40">{t('team.loadingConsole')}</p>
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
            {t('team.goToSignin')}
          </Link>
        </div>
      </div>
    )
  }

  if (me.role !== 'MANAGER') {
    return (
      <TeamShell team={team} member={me} active="console">
        <Card title={t('team.managerConsole')} subtitle={t('team.managerOnlyArea')}>
          <Alert tone="info">
            {t('team.memberRoleNotice', { team: team.name })}
          </Alert>
          <Link href="/team/chat" className={`${buttonPrimary} mt-4`}>
            {t('team.openTeamChat')}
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
          title={t('team.e2ee')}
          subtitle={
            e2eeEpoch > 0
              ? t('team.e2eeOn', { epoch: e2eeEpoch })
              : unlocked
                ? t('team.e2eeOffUnlocked')
                : t('team.e2eeOffLocked')
          }
        >
          <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-white/60">
            <span
              className="rounded-full px-2.5 py-1 font-bold"
              style={{ background: e2eeEpoch > 0 ? 'rgba(47,201,141,0.15)' : 'rgba(255,255,255,0.06)', color: e2eeEpoch > 0 ? '#2fc98d' : '#9aa4bb' }}
            >
              {e2eeEpoch > 0 ? t('team.e2eeActiveBadge') : t('team.e2eePendingBadge')}
            </span>
            {e2eeEpoch > 0 && e2eePending > 0 && (
              <span>
                {t('team.pendingKeyMembers', { n: e2eePending })}
              </span>
            )}
            {e2eeEpoch > 0 && e2eePending === 0 && <span>{t('team.allMembersHaveKey')}</span>}
            {e2eeError && <span className="text-[#ff7a86]">{e2eeError}</span>}
          </div>
          <p className="mt-2 text-[11.5px] leading-relaxed text-white/40">
            {t('team.e2eeRotationNote')}
          </p>

          {e2eeEpoch > 0 && !unlocked && (
            <div className="mt-4 rounded-2xl bg-[#8f74ff]/[0.06] p-4 ring-1 ring-[#8f74ff]/15">
              <form className="flex flex-wrap items-center gap-2" onSubmit={unlockFormSubmit}>
                <input
                  className={`${inputClass} flex-1`}
                  type="password"
                  value={unlockPw}
                  onChange={(event) => setUnlockPw(event.target.value)}
                  placeholder={t('team.unlockPwPlaceholder')}
                  autoComplete="current-password"
                  aria-label={t('team.teamPassword')}
                  required
                />
                <button type="submit" className={buttonPrimary} disabled={unlocking || unlockPw.length === 0}>
                  {unlocking ? t('team.unlocking') : t('team.unlockKeyAction')}
                </button>
              </form>
              {unlockNotice && <p className="mt-2 text-[12px] font-medium text-[#c9bcff]">{unlockNotice}</p>}
            </div>
          )}
        </Card>

        {resetTarget && (
          <Card
            title={t('team.resetAccessTitle', { handle: resetTarget.handle })}
            subtitle={t('team.resetAccessSubtitle')}
          >
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                const target = resetTarget
                const next = resetPw.trim()
                if (!next || next.length < 10) return
                setResetTarget(null)
                setResetPw('')
                void run(
                  async () => {
                    const issued = e2eeEpoch > 0 ? await issueMemberKeys(next) : null
                    const res = await teamApi.patchMember(target.id, { password: next, ...(issued ?? {}) })
                    setNotice(
                      t('team.tempPasswordShownOnce', { handle: res.member.handle, password: next }),
                    )
                  },
                  t('team.credentialResetDone', { handle: target.handle }),
                )
              }}
            >
              <div className="min-w-[240px] flex-1">
                <Field label={t('team.newTempPassword')} hint={t('team.newTempPasswordHint')}>
                  <input
                    className={inputClass}
                    type="text"
                    value={resetPw}
                    onChange={(event) => setResetPw(event.target.value)}
                    minLength={10}
                    maxLength={128}
                    autoComplete="new-password"
                    required
                  />
                </Field>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={buttonGhost}
                  onClick={() => {
                    setResetPw(`${generateTempPassword()}`)
                  }}
                >
                  {t('team.generate')}
                </button>
                <button type="submit" className={buttonPrimary} disabled={busy || resetPw.trim().length < 10}>
                  {t('team.resetNow')}
                </button>
                <button
                  type="button"
                  className={buttonGhost}
                  onClick={() => {
                    setResetTarget(null)
                    setResetPw('')
                  }}
                >
                  {t('team.cancel')}
                </button>
              </div>
            </form>
          </Card>
        )}

        <Card
          title={t('team.provisionMember')}
          subtitle={t('team.provisionSubtitle', { slug: team.slug })}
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
                  `${t('team.tempPasswordShownOnce', {
                    handle: result.member.handle,
                    password: tempPassword,
                  })}${issued ? ` ${t('team.tempPasswordKeySealed')}` : ''}`,
                )
              }, t('team.memberProvisioned'))
            }}
          >
            <Field label={t('team.usernameLabel')} hint={t('team.loginWillBe', { handle: `${newUsername || 'username'}@${team.slug}` })}>
              <input
                className={inputClass}
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                minLength={3}
                maxLength={24}
                required
              />
            </Field>
            <Field label={t('team.displayName')}>
              <input
                className={inputClass}
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                maxLength={32}
              />
            </Field>
            <Field label={t('team.passwordOptional')} hint={t('team.passwordAutoHint')}>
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
                {t('team.activateImmediately')}
              </label>
              <button type="submit" disabled={busy} className={buttonPrimary}>
                {busy ? t('team.working') : t('team.createMember')}
              </button>
            </div>
          </form>
          {team.requireMemberApproval && !activateNow && (
            <p className="mt-3 text-[12px] font-semibold text-[#6f7a95]">
              {t('team.approvalRequired')}
            </p>
          )}
        </Card>

        <Card
          title={t('team.membersCount', { n: members.length, max: team.maxMembers })}
          subtitle={t('team.membersOnlyYou')}
        >
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="w-[240px]">
              <input
                className={inputClass}
                value={memberFilter}
                onChange={(event) => setMemberFilter(event.target.value)}
                placeholder={t('team.filterMembers')}
                maxLength={64}
                aria-label={t('team.filterMembers')}
              />
            </div>
            {memberQuery && (
              <span className="whitespace-nowrap rounded-full bg-[#8f74ff]/10 px-2.5 py-1 text-[10.5px] font-bold text-[#c9bcff] ring-1 ring-[#8f74ff]/25">
                {t('team.filterCount', { n: visibleMembers.length, total: members.length })}
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-[13px]">
              <thead>
                <tr className="text-[10.5px] uppercase tracking-[0.14em] text-white/30">
                  <th className="pb-3 font-semibold">{t('team.thHandle')}</th>
                  <th className="pb-3 font-semibold">{t('team.thName')}</th>
                  <th className="pb-3 font-semibold">{t('team.thRole')}</th>
                  <th className="pb-3 font-semibold">{t('team.thStatus')}</th>
                  <th className="pb-3 font-semibold">{t('team.thLastLogin')}</th>
                  <th className="pb-3 text-right font-semibold">{t('team.thActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {visibleMembers.map((member) => (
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
                                t('team.approved', { handle: member.handle }),
                              )
                            }
                          >
                            {t('team.approveAction')}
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
                                t('team.suspended', { handle: member.handle }),
                              )
                            }
                          >
                            {t('team.suspendAction')}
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
                                t('team.reactivated', { handle: member.handle }),
                              )
                            }
                          >
                            {t('team.reactivateAction')}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          className={buttonGhost}
                          onClick={() => {
                            setResetTarget(member)
                            setResetPw('')
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                          }}
                        >
                          {t('team.resetAccess')}
                        </button>
                        {member.role !== 'MANAGER' && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              className={buttonGhost}
                              onClick={() => {
                                if (!window.confirm(t('team.transferConfirm', { handle: member.handle }))) {
                                  return
                                }
                                void run(
                                  () => teamApi.transfer(member.id),
                                  t('team.transferDone', { handle: member.handle }),
                                )
                              }}
                            >
                              {t('team.makeManager')}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              className={buttonGhost}
                              onClick={() => {
                                if (!window.confirm(t('team.removeConfirm', { handle: member.handle, team: team.name }))) {
                                  return
                                }
                                void run(
                                  () => teamApi.removeMember(member.id),
                                  t('team.removed', { handle: member.handle }),
                                )
                              }}
                            >
                              {t('team.removeAction')}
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
          <Card title={t('team.retentionSecurity')} subtitle={t('team.retentionHint')}>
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
                  t('team.settingsSaved'),
                )
              }}
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t('team.retentionDays')} hint={t('team.retentionZeroHint')}>
                  <input
                    className={inputClass}
                    type="number"
                    min={0}
                    max={3650}
                    value={retention}
                    onChange={(e) => setRetention(e.target.value)}
                  />
                </Field>
                <Field label={t('team.defaultTtl')} hint={t('team.ttlZeroHint')}>
                  <input
                    className={inputClass}
                    type="number"
                    min={0}
                    max={86400}
                    value={defaultTtl}
                    onChange={(e) => setDefaultTtl(e.target.value)}
                  />
                </Field>
                <Field label={t('team.maxMembers')}>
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
                {t('team.requireApprovalLabel')}
              </label>
              <label className="flex items-center gap-2.5 text-[12.5px] font-medium text-white/60">
                <input
                  type="checkbox"
                  checked={allowChannels}
                  onChange={(e) => setAllowChannels(e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 bg-white/[0.04] accent-[#8f74ff]"
                />
                {t('team.allowChannelsLabel')}
              </label>
              <button type="submit" disabled={busy} className={buttonPrimary}>
                {t('team.saveSettings')}
              </button>
            </form>
          </Card>

          <Card title={t('team.auditTrail')} subtitle={t('team.auditHint')}>
            {events.length === 0 ? (
              <p className="text-[12.5px] text-[#6f7a95]">{t('team.noEvents')}</p>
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
