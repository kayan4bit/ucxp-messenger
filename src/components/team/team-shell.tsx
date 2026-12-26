'use client'

// ─────────────────────────────────────────────────────────────
// UCXP TEAMS — shared shell + primitives.
//
// Design language: "quiet premium". A near-black canvas, one restrained
// violet accent, hairline rings, deep soft shadows, glass surfaces and
// generous spacing — closer to a native macOS management console than a
// web dashboard. Every export keeps its contract: the console, chat,
// sign-in and sign-up pages build on these primitives unchanged.
// ─────────────────────────────────────────────────────────────

import Link from 'next/link'
import { clearTeamCrypto, forgetTeamPassword } from '@/lib/team-crypto-client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { LogOut } from 'lucide-react'
import type { TeamDTO, TeamMemberDTO } from '@/lib/team-contracts'
import { teamApi } from '@/lib/team-api'
import { useI18n } from '@/lib/i18n'

const ACCENT = '#8f74ff'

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
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const isManager = member.role === 'MANAGER'

  const signOut = async () => {
    setBusy(true)
    try {
      await teamApi.signout()
    } catch {
      /* the cookie is cleared server-side; ignore network errors */
    } finally {
      // E2EE: ALWAYS drop every key from memory and the handed-over
      // password — even when the signout request itself failed. Leaving
      // plaintext key material behind on a dead session is the one
      // unforgivable state here, so this runs no matter what.
      clearTeamCrypto()
      forgetTeamPassword()
    }
    router.replace('/team/signin')
  }

  const navItem = (href: string, id: 'console' | 'chat', label: string) => (
    <Link
      href={href}
      aria-current={active === id ? 'page' : undefined}
      className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-all duration-200 ${
        active === id
          ? 'bg-white/[0.10] text-white shadow-[0_1px_0_rgba(255,255,255,0.08)_inset,0_4px_14px_-6px_rgba(0,0,0,0.7)]'
          : 'text-white/45 hover:text-white/80'
      }`}
    >
      {label}
    </Link>
  )

  return (
    <div
      className="min-h-dvh text-white/90"
      data-surface="team"
      style={{
        background:
          'radial-gradient(820px 480px at 12% -4%, rgba(143,116,255,0.14), transparent 60%), radial-gradient(700px 420px at 96% 2%, rgba(143,116,255,0.05), transparent 55%), linear-gradient(180deg,#07070c 0%,#050508 55%,#040407 100%)',
      }}
    >
      <header className="sticky top-0 z-20 border-b border-white/[0.06] bg-[#060609]/70 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-3 px-6 py-3.5">
          <Link href="/" className="group flex items-center gap-2.5" aria-label={t('team.ucxpHome')}>
            <span
              className="grid h-8 w-8 place-items-center rounded-[10px] text-[13px] font-black text-white"
              style={{
                background: `linear-gradient(160deg,${ACCENT} 0%,#5b3ce8 100%)`,
                boxShadow: `0 8px 20px -10px rgba(143,116,255,0.8), inset 0 1px 0 rgba(255,255,255,0.25)`,
              }}
              aria-hidden="true"
            >
              u
            </span>
            <span className="text-[15px] font-bold tracking-tight text-white/95">ucxp</span>
            <span className="hidden text-[11px] font-semibold uppercase tracking-[0.18em] text-white/30 sm:block">
              {t('team.teams')}
            </span>
          </Link>

          <div className="hidden items-center gap-1.5 rounded-full bg-white/[0.04] px-3 py-1 ring-1 ring-white/[0.06] sm:flex">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: ACCENT, boxShadow: `0 0 8px ${ACCENT}` }} />
            <span className="text-[12px] font-semibold text-white/70">
              {team.name}
              <span className="ml-1.5 text-white/30">{team.slug}</span>
            </span>
          </div>

          <nav className="ml-auto flex items-center gap-0.5" aria-label={t('team.navAria')}>
            {navItem('/team/chat', 'chat', t('team.navChat'))}
            {isManager && navItem('/team/console', 'console', t('team.navConsole'))}
            <span className="mx-1 hidden h-4 w-px bg-white/[0.08] sm:block" />
            <span className="hidden items-center gap-1.5 pr-1 text-[12px] font-medium text-white/35 sm:flex">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: isManager ? ACCENT : 'rgba(255,255,255,0.25)' }}
              />
              {member.handle}
              {isManager && <span className="ml-0.5 text-white/25">· {t('team.managerTag')}</span>}
            </span>
            <button
              type="button"
              onClick={signOut}
              disabled={busy}
              title={busy ? t('team.signingOut') : t('team.signOut')}
              className="grid h-8 w-8 place-items-center rounded-full text-white/45 ring-1 ring-white/[0.08] transition-all duration-200 hover:bg-white/[0.06] hover:text-white/85 disabled:opacity-40"
            >
              <LogOut className="h-[15px] w-[15px]" strokeWidth={2.2} />
              <span className="sr-only">{busy ? t('team.signingOut') : t('team.signOut')}</span>
            </button>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl px-6 py-8">{children}</main>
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
    <section className="rounded-[22px] bg-[#0d0d14]/90 p-6 shadow-[0_24px_70px_-40px_rgba(0,0,0,0.95)] ring-1 ring-white/[0.06] transition-shadow duration-300">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-bold tracking-[-0.01em] text-white/95">{title}</h2>
          {subtitle && <p className="mt-1 text-[12.5px] leading-relaxed text-white/40">{subtitle}</p>}
        </div>
        {actions}
      </div>
      <div className="mt-5">{children}</div>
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
      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/35">{label}</span>
      <div className="mt-2">{children}</div>
      {hint && <span className="mt-1.5 block text-[11.5px] text-white/25">{hint}</span>}
    </label>
  )
}

export const inputClass =
  'w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5 text-[14px] font-medium text-white/95 outline-none transition-all duration-200 placeholder:text-white/25 hover:border-white/[0.14] focus:border-[#8f74ff]/60 focus:bg-white/[0.05] focus:ring-4 focus:ring-[#8f74ff]/[0.12]'

export const buttonPrimary =
  'inline-flex items-center justify-center gap-2 rounded-xl px-4.5 py-2.5 text-[13px] font-semibold text-white transition-all duration-200 hover:brightness-110 hover:shadow-[0_10px_26px_-10px_rgba(143,116,255,0.65)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none [background:linear-gradient(180deg,#9a80ff_0%,#6d4aff_100%)] [box-shadow:0_6px_18px_-8px_rgba(143,116,255,0.55),inset_0_1px_0_rgba(255,255,255,0.22)]'

export const buttonGhost =
  'inline-flex items-center justify-center gap-2 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold text-white/55 ring-1 ring-white/[0.08] transition-all duration-200 hover:bg-white/[0.06] hover:text-white/90 active:scale-[0.97] disabled:opacity-40'

export function Alert({ tone, children }: { tone: 'error' | 'ok' | 'info'; children: React.ReactNode }) {
  const tones = {
    error: 'bg-[#ff5c5c]/[0.08] text-[#ffb4b4] ring-[#ff5c5c]/25',
    ok: 'bg-[#34d399]/[0.08] text-[#8ff0c8] ring-[#34d399]/25',
    info: 'bg-[#8f74ff]/[0.08] text-[#c9bcff] ring-[#8f74ff]/25',
  } as const
  return (
    <p
      role="status"
      className={`rounded-xl px-3.5 py-2.5 text-[12.5px] font-medium leading-relaxed ring-1 ${tones[tone]}`}
    >
      {children}
    </p>
  )
}
