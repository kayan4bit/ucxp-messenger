'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Alert, Field, buttonPrimary, inputClass } from '@/components/team/team-shell'
import { teamApi, TeamApiError } from '@/lib/team-api'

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
      router.replace(result.member.role === 'MANAGER' ? '/team/console' : '/team/chat')
    } catch (err) {
      setError(err instanceof TeamApiError ? err.message : 'SIGN-IN FAILED — TRY AGAIN')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-dvh bg-[#f7f9fc] lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-[#18232f] p-10 text-white lg:flex">
        <div
          className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full opacity-30 blur-3xl"
          style={{ background: '#0078fc' }}
          aria-hidden="true"
        />
        <Link href="/" className="relative flex items-center gap-2.5 text-[15px] font-extrabold">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-[13px] font-black" aria-hidden="true">
            u
          </span>
          ucxp teams
        </Link>
        <div className="relative">
          <h1 className="max-w-sm text-3xl font-black leading-tight tracking-tight">
            Your workspace, your manager, your rules.
          </h1>
          <p className="mt-4 max-w-sm text-[14px] leading-relaxed text-white/70">
            Team accounts are isolated from personal messaging. Sign in with the handle your manager
            issued — <code className="rounded bg-white/10 px-1.5 py-0.5 text-[12.5px]">alex@acme</code>.
          </p>
        </div>
        <p className="relative text-[12px] text-white/40">
          UCXP PROJECT × GHOST PROJECT — Kayan Erkama
        </p>
      </aside>

      <div className="flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Teams</p>
          <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-[#18232f]">Sign in for Teams</h2>
          <p className="mt-2 text-[13px] leading-relaxed text-[#667284]">
            This is the team door. Personal accounts sign in{' '}
            <Link href="/chat" className="font-bold text-[#0078fc] underline">
              here
            </Link>
            .
          </p>

          <form onSubmit={submit} className="mt-6 space-y-4">
            <Field label="Team handle" hint="username@team — for example alex@acme">
              <input
                className={inputClass}
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                autoComplete="username"
                placeholder="alex@acme"
                required
                aria-label="Team handle"
              />
            </Field>
            <Field label="Password">
              <input
                className={inputClass}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
                aria-label="Password"
              />
            </Field>
            <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[#3c445e]">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-4 w-4 rounded border-black/20"
              />
              Keep me signed in on this device (14 days)
            </label>

            {error && <Alert tone="error">{error}</Alert>}

            <button type="submit" disabled={busy} className={`${buttonPrimary} w-full`}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          <p className="mt-6 text-[12.5px] text-[#667284]">
            No workspace yet?{' '}
            <Link href="/team/signup" className="font-bold text-[#0078fc] underline">
              Create one as manager
            </Link>
          </p>
          <p className="mt-2 text-[12.5px] text-[#667284]">
            Member awaiting approval? Your manager has to activate your account first.
          </p>
        </div>
      </div>
    </div>
  )
}
