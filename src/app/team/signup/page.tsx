'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Alert, Field, buttonPrimary, inputClass } from '@/components/team/team-shell'
import { teamApi, TeamApiError } from '@/lib/team-api'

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
      router.replace('/team/console')
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : 'COULD NOT CREATE THE WORKSPACE')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-dvh bg-[#f7f9fc] px-5 py-12">
      <div className="mx-auto w-full max-w-xl">
        <Link href="/" className="text-[13px] font-bold text-[#667284] hover:text-[#0078fc]">
          ← Back to ucxp
        </Link>
        <p className="mt-6 text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Teams</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-[#18232f]">
          Create a team workspace
        </h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-[#667284]">
          You become the workspace&apos;s single manager: you provision every member, approve access,
          reset credentials and set retention. Team accounts are completely separate from personal
          UCXP accounts.
        </p>

        <form onSubmit={submit} className="mt-7 space-y-4 rounded-2xl bg-white p-5 ring-1 ring-black/5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Workspace name" hint="Shown in the team header">
              <input
                className={inputClass}
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="Acme Inc."
                maxLength={64}
                required
              />
            </Field>
            <Field label="Team domain" hint="Members sign in as username@domain">
              <input
                className={inputClass}
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="acme"
                maxLength={32}
                required
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Your manager username" hint="Lowercase letters, digits, underscore">
              <input
                className={inputClass}
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                placeholder="alex"
                maxLength={24}
                required
              />
            </Field>
            <Field label="Your display name">
              <input
                className={inputClass}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Alex Doe"
                maxLength={32}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Password" hint="At least 10 characters">
              <input
                className={inputClass}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                minLength={10}
                required
              />
            </Field>
            <Field label="Confirm password">
              <input
                className={inputClass}
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                minLength={10}
                required
              />
            </Field>
          </div>

          {slug && username && (
            <p className="rounded-xl bg-[#0078fc]/8 px-3.5 py-2.5 text-[12.5px] font-bold text-[#0060c8] ring-1 ring-[#0078fc]/20">
              Your team login will be {username}@{slug}
            </p>
          )}
          {error && <Alert tone="error">{error}</Alert>}

          <button type="submit" disabled={busy} className={`${buttonPrimary} w-full`}>
            {busy ? 'Creating workspace…' : 'Create workspace'}
          </button>
          <p className="text-center text-[12.5px] text-[#667284]">
            Already have a team handle?{' '}
            <Link href="/team/signin" className="font-bold text-[#0078fc] underline">
              Sign in for Teams
            </Link>
          </p>
        </form>
      </div>
    </div>
  )
}
