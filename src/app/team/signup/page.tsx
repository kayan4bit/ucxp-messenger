'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import {
  AuthAlert,
  AuthField,
  AuthShell,
  AuthSubmit,
  authInput,
} from '@/components/marketing/auth-shell'
import { useI18n } from '@/lib/i18n'
import { teamApi, TeamApiError } from '@/lib/team-api'
import { rememberTeamPassword } from '@/lib/team-crypto-client'

export default function TeamSignUpPage() {
  const router = useRouter()
  const { t } = useI18n()
  const [teamName, setTeamName] = useState('')
  const [slug, setSlug] = useState('')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    if (password !== confirm) {
      setError(t('team.passwordsDontMatch'))
      return
    }
    setBusy(true)
    try {
      await teamApi.signup({
        teamName: teamName.trim(),
        slug: slug.trim().toLowerCase(),
        username: username.trim().toLowerCase(),
        displayName: displayName.trim() || username.trim(),
        password,
      })
      void rememberTeamPassword(password)
      router.replace('/team/console')
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : t('team.createWorkspaceFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell
      kind="team"
      title={t('team.signupTitle')}
      subtitle={t('team.signupSubtitle')}
      footer={
        <>
          <Link href="/team/signin">{t('team.footerHaveHandle')}</Link>
          <Link href="/chat">{t('team.footerPersonalSignin')}</Link>
        </>
      }
    >
      <form onSubmit={submit} className="mt-5 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <AuthField label={t('team.workspaceName')} hint={t('team.workspaceNameHint')}>
            <input
              className={authInput}
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="Acme Inc."
              maxLength={64}
              required
            />
          </AuthField>
          <AuthField label={t('team.domainLabel')} hint={t('team.domainHint')}>
            <input
              className={authInput}
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
              placeholder="acme"
              maxLength={32}
              required
            />
          </AuthField>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <AuthField label={t('team.managerUsername')} hint={t('team.managerUsernameHint')}>
            <input
              className={authInput}
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
              placeholder="alex"
              maxLength={24}
              required
            />
          </AuthField>
          <AuthField label={t('team.displayName')}>
            <input
              className={authInput}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Alex Doe"
              maxLength={32}
            />
          </AuthField>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <AuthField label={t('team.passwordLabel')} hint={t('team.passwordMinHint')}>
            <input
              className={authInput}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              minLength={10}
              required
            />
          </AuthField>
          <AuthField label={t('team.confirmPassword')}>
            <input
              className={authInput}
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              minLength={10}
              required
            />
          </AuthField>
        </div>

        {slug && username && (
          <p className="rounded-xl bg-[#0078fc]/8 px-3.5 py-2.5 text-[12.5px] font-bold text-[#0060c8] ring-1 ring-[#0078fc]/20">
            {t('team.yourLoginWillBe', { handle: `${username}@${slug}` })}
          </p>
        )}
        {error && <AuthAlert>{error}</AuthAlert>}

        <AuthSubmit kind="team" busy={busy}>
          {busy ? t('team.creatingWorkspace') : t('team.createWorkspaceAction')}
        </AuthSubmit>
      </form>
    </AuthShell>
  )
}
