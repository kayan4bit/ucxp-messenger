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

export default function TeamSignUpPage() {
  const router = useRouter()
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
      setError('PASSWORDS DO NOT MATCH')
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
      rememberTeamPassword(password)
      router.replace('/team/console')
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : 'COULD NOT CREATE THE WORKSPACE')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell
      kind="team"
      title="Create a team workspace"
      subtitle="You become the workspace's single manager: you provision every member, approve access, reset credentials and set retention. Team accounts are completely separate from personal UCXP accounts."
      footer={
        <>
          <Link href="/team/signin">Already have a team handle? Sign in</Link>
          <Link href="/chat">Personal sign in</Link>
        </>
      }
    >
      <form onSubmit={submit} className="mt-5 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <AuthField label="Workspace name" hint="Shown in the team header">
            <input
              className={authInput}
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="Acme Inc."
              maxLength={64}
              required
            />
          </AuthField>
          <AuthField label="Team domain" hint="Members sign in as username@domain">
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
          <AuthField label="Manager username" hint="Lowercase letters, digits, underscore">
            <input
              className={authInput}
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
              placeholder="alex"
              maxLength={24}
              required
            />
          </AuthField>
          <AuthField label="Display name">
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
          <AuthField label="Password" hint="At least 10 characters">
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
          <AuthField label="Confirm password">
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
            Your team login will be {username}@{slug}
          </p>
        )}
        {error && <AuthAlert>{error}</AuthAlert>}

        <AuthSubmit kind="team" busy={busy}>
          {busy ? 'Creating workspace…' : 'Create workspace'}
        </AuthSubmit>
      </form>
    </AuthShell>
  )
}
