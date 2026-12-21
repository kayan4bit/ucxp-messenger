'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import type { TeamDTO, TeamMemberDTO } from '@/lib/team-contracts'
import { teamApi } from '@/lib/team-api'

export function TeamShell({
  team,
  member,
  active,
  children,
}: {
  team: TeamDTO
  member: TeamMemberDTO
  active: 'console' | 'chat'
  children: React.ReactNode
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const isManager = member.role === 'MANAGER'

  const signOut = async () => {
    setBusy(true)
    try {
      await teamApi.signout()
    } catch {
      /* the cookie is cleared server-side; ignore network errors */
    }
    router.replace('/team/signin')
  }

  return (
    <div
      className="min-h-dvh text-[#18232f]"
      style={{
        background:
          'radial-gradient(1200px 600px at 12% -10%, rgba(0,120,252,0.16), transparent 60%), radial-gradient(900px 500px at 90% 8%, rgba(215,25,33,0.10), transparent 62%), linear-gradient(180deg,#f8fafd 0%,#eef3fa 45%,#f7f9fc 100%)',
      }}
    >
      <header className="border-b border-black/5 bg-white/80 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-3 px-5 py-4">
          <Link href="/" className="flex items-center gap-2.5" aria-label="UCXP home">
            <span
              className="grid h-8 w-8 place-items-center rounded-lg text-[13px] font-black text-white"
              style={{
                background: 'linear-gradient(150deg,#18232f 0%,#0f4c9c 55%,#0078fc 100%)',
                boxShadow: '0 10px 22px -12px rgba(20,60,120,0.9)',
              }}
              aria-hidden="true"
            >
              u
            </span>
            <span className="text-[15px] font-extrabold tracking-tight">ucxp</span>
          </Link>
          <span className="hidden text-[12px] font-bold uppercase tracking-[0.14em] text-[#94a0b2] sm:block">
            teams
          </span>

          <div className="ml-1 rounded-lg bg-[#0078fc]/10 px-2.5 py-1 text-[12px] font-extrabold text-[#0078fc]">
            {team.name} · {team.slug}
          </div>

          <nav className="ml-auto flex items-center gap-1" aria-label="Team">
            <Link
              href="/team/chat"
              className={`rounded-lg px-3 py-1.5 text-[13px] font-bold ${
                active === 'chat' ? 'bg-[#18232f] text-white' : 'text-[#3c445e] hover:bg-black/5'
              }`}
            >
              Chat
            </Link>
            {isManager && (
              <Link
                href="/team/console"
                className={`rounded-lg px-3 py-1.5 text-[13px] font-bold ${
                  active === 'console' ? 'bg-[#18232f] text-white' : 'text-[#3c445e] hover:bg-black/5'
                }`}
              >
                Manager console
              </Link>
            )}
            <span className="ml-2 hidden text-[12px] font-semibold text-[#667284] sm:block">
              {member.handle}
              {isManager && <span className="ml-1 text-[#0078fc]">· manager</span>}
            </span>
            <button
              type="button"
              onClick={signOut}
              disabled={busy}
              className="ml-2 rounded-lg px-3 py-1.5 text-[13px] font-bold text-[#3c445e] ring-1 ring-black/10 hover:bg-black/5 disabled:opacity-50"
            >
              {busy ? 'Signing out…' : 'Sign out'}
            </button>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl px-5 py-6">{children}</main>
    </div>
  )
}

export function Card({
  title,
  subtitle,
  children,
  actions,
}: {
  title: string
  subtitle?: string
  children: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <section className="rounded-2xl bg-white p-5 shadow-[0_18px_40px_-30px_rgba(20,45,90,0.6)] ring-1 ring-black/5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-extrabold tracking-tight">{title}</h2>
          {subtitle && <p className="mt-1 text-[12.5px] leading-relaxed text-[#667284]">{subtitle}</p>}
        </div>
        {actions}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  )
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#94a0b2]">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint && <span className="mt-1 block text-[11.5px] text-[#94a0b2]">{hint}</span>}
    </label>
  )
}

export const inputClass =
  'w-full rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-[14px] font-semibold text-[#18232f] outline-none transition focus:border-[#0078fc] focus:ring-2 focus:ring-[#0078fc]/20'

export const buttonPrimary =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-[#0078fc] px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#0068dc] disabled:cursor-not-allowed disabled:opacity-60'

export const buttonGhost =
  'inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-[12.5px] font-bold text-[#3c445e] ring-1 ring-black/10 transition hover:bg-black/5 disabled:opacity-50'

export function Alert({ tone, children }: { tone: 'error' | 'ok' | 'info'; children: React.ReactNode }) {
  const tones = {
    error: 'bg-[#d71921]/8 text-[#a5101a] ring-[#d71921]/20',
    ok: 'bg-[#248068]/8 text-[#1c6553] ring-[#248068]/20',
    info: 'bg-[#0078fc]/8 text-[#0060c8] ring-[#0078fc]/20',
  } as const
  return (
    <p role="status" className={`rounded-xl px-3.5 py-2.5 text-[12.5px] font-semibold ring-1 ${tones[tone]}`}>
      {children}
    </p>
  )
}
