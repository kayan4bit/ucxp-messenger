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
      className="min-h-dvh text-[#e8ecf7]"
      data-surface="team"
      style={{
        background:
          'radial-gradient(900px 520px at 8% -6%, rgba(124,92,255,0.28), transparent 62%), radial-gradient(760px 460px at 92% 4%, rgba(34,211,238,0.12), transparent 60%), linear-gradient(180deg,#070b14 0%,#0a1020 48%,#060a12 100%)',
      }}
    >
      <header className="border-b border-[#8b6cff]/15 bg-[#0b1020]/80 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-3 px-5 py-4">
          <Link href="/" className="flex items-center gap-2.5" aria-label="UCXP home">
            <span
              className="grid h-8 w-8 place-items-center rounded-lg text-[13px] font-black text-white"
              style={{
                background: 'linear-gradient(150deg,#8b6cff 0%,#5a37e0 100%)',
                boxShadow: '0 10px 22px -12px rgba(124,92,255,0.95)',
              }}
              aria-hidden="true"
            >
              u
            </span>
            <span className="text-[15px] font-extrabold tracking-tight">ucxp</span>
          </Link>
          <span className="hidden text-[12px] font-bold uppercase tracking-[0.14em] text-[#6f7a95] sm:block">
            teams
          </span>

          <div className="ml-1 rounded-lg bg-[#8b6cff]/15 px-2.5 py-1 text-[12px] font-extrabold text-[#c3b4ff] ring-1 ring-[#8b6cff]/30">
            {team.name} · {team.slug}
          </div>

          <nav className="ml-auto flex items-center gap-1" aria-label="Team">
            <Link
              href="/team/chat"
              className={`rounded-lg px-3 py-1.5 text-[13px] font-bold ${
                active === 'chat' ? 'bg-[#8b6cff] text-white' : 'text-[#a6b0c9] hover:bg-white/5'
              }`}
            >
              Chat
            </Link>
            {isManager && (
              <Link
                href="/team/console"
                className={`rounded-lg px-3 py-1.5 text-[13px] font-bold ${
                  active === 'console' ? 'bg-[#8b6cff] text-white' : 'text-[#a6b0c9] hover:bg-white/5'
                }`}
              >
                Manager console
              </Link>
            )}
            <span className="ml-2 hidden text-[12px] font-semibold text-[#8e99b4] sm:block">
              {member.handle}
              {isManager && <span className="ml-1 text-[#b3a2ff]">· manager</span>}
            </span>
            <button
              type="button"
              onClick={signOut}
              disabled={busy}
              className="ml-2 rounded-lg px-3 py-1.5 text-[13px] font-bold text-[#a6b0c9] ring-1 ring-white/10 hover:bg-white/5 disabled:opacity-50"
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
    <section className="rounded-2xl bg-[#0f1524]/95 p-5 shadow-[0_30px_60px_-40px_rgba(0,0,0,0.95)] ring-1 ring-[#8b6cff]/20">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-extrabold tracking-tight">{title}</h2>
          {subtitle && <p className="mt-1 text-[12.5px] leading-relaxed text-[#98a3bd]">{subtitle}</p>}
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
      <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#8e99b4]">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint && <span className="mt-1 block text-[11.5px] text-[#6f7a95]">{hint}</span>}
    </label>
  )
}

export const inputClass =
  'w-full rounded-xl border border-[#8b6cff]/25 bg-[#080c16]/90 px-3.5 py-2.5 text-[14px] font-semibold text-[#eef1fb] outline-none transition placeholder:text-[#55607a] focus:border-[#8b6cff] focus:ring-2 focus:ring-[#8b6cff]/25'

export const buttonPrimary =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-[#8b6cff] px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#7a5cf5] disabled:cursor-not-allowed disabled:opacity-60'

export const buttonGhost =
  'inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-[12.5px] font-bold text-[#a6b0c9] ring-1 ring-white/10 transition hover:bg-white/5 disabled:opacity-50'

export function Alert({ tone, children }: { tone: 'error' | 'ok' | 'info'; children: React.ReactNode }) {
  const tones = {
    error: 'bg-[#ff5c5c]/10 text-[#ffb4b4] ring-[#ff5c5c]/25',
    ok: 'bg-[#34d399]/10 text-[#8ff0c8] ring-[#34d399]/25',
    info: 'bg-[#8b6cff]/10 text-[#c3b4ff] ring-[#8b6cff]/25',
  } as const
  return (
    <p role="status" className={`rounded-xl px-3.5 py-2.5 text-[12.5px] font-semibold ring-1 ${tones[tone]}`}>
      {children}
    </p>
  )
}
