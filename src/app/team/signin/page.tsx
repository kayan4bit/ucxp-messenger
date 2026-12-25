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
import { teamApi, TeamApiError } from '@/lib/team-api'
import { rememberTeamPassword } from '@/lib/team-crypto-client'

export default function TeamSignInPage() {
  const router = useRouter()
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
      rememberTeamPassword(password)
      router.replace(result.member.role === 'MANAGER' ? '/team/console' : '/team/chat')
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : 'SIGN-IN FAILED — TRY AGAIN')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell
      kind="team"
      title="Sign in for Teams"
      subtitle={
        <>
          This is the workspace door. Personal accounts sign in{' '}
          <Link href="/chat">here</Link>.
        </>
      }
      footer={
        <>
          <Link href="/team/signup">Create a workspace as manager</Link>
          <Link href="/chat">Personal sign in</Link>
        </>
      }
    >
      <form onSubmit={submit} className="mt-5 space-y-4">
        <AuthField label="Team handle" hint="username@team — for example alex@acme">
          <input
            className={authInput}
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            autoComplete="username"
            placeholder="alex@acme"
            required
            aria-label="Team handle"
          />
        </AuthField>
        <AuthField label="Password">
          <input
            className={authInput}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
            aria-label="Password"
          />
        </AuthField>
        <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[#3c445e]">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            className="h-4 w-4 rounded border-black/20"
          />
          Keep me signed in on this device (14 days)
        </label>

        {error && <AuthAlert>{error}</AuthAlert>}

        <AuthSubmit kind="team" busy={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </AuthSubmit>
      </form>

      <p className="mt-4 text-[12.5px] leading-relaxed text-[#667284]">
        Member awaiting approval? Your manager has to activate your account first.
      </p>
    </AuthShell>
  )
}
