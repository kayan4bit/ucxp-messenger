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

export default function TeamSignInPage() {
  const router = useRouter()
  const { t } = useI18n()
  const [handle, setHandle] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const result = await teamApi.signin({ handle: handle.trim(), password, rememberMe })
      void rememberTeamPassword(password)
      router.replace(result.member.role === 'MANAGER' ? '/team/console' : '/team/chat')
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : t('team.signinFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell
      kind="team"
      title={t('team.signinTitle')}
      subtitle={
        <>
          {t('team.signinSubtitle')}{' '}
          <Link href="/chat">{t('team.here')}</Link>.
        </>
      }
      footer={
        <>
          <Link href="/team/signup">{t('team.footerCreateWorkspace')}</Link>
          <Link href="/chat">{t('team.footerPersonalSignin')}</Link>
        </>
      }
    >
      <form onSubmit={submit} className="mt-5 space-y-4">
        <AuthField label={t('team.handleLabel')} hint={t('team.handleHint')}>
          <input
            className={authInput}
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            autoComplete="username"
            placeholder="alex@acme"
            required
            aria-label={t('team.handleLabel')}
          />
        </AuthField>
        <AuthField label={t('team.passwordLabel')}>
          <input
            className={authInput}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
            aria-label={t('team.passwordLabel')}
          />
        </AuthField>
        <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[#3c445e]">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            className="h-4 w-4 rounded border-black/20"
          />
          {t('team.rememberMe14')}
        </label>

        {error && <AuthAlert>{error}</AuthAlert>}

        <AuthSubmit kind="team" busy={busy}>
          {busy ? t('team.signingIn') : t('team.signinAction')}
        </AuthSubmit>
      </form>

      <p className="mt-4 text-[12.5px] leading-relaxed text-[#667284]">
        {t('team.awaitingApproval')}
      </p>
    </AuthShell>
  )
}
