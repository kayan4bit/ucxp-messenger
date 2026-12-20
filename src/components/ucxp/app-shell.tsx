'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — FIGMA APP SHELL (owner's frame design:
// "UCXP · Messages / Privacy / Calls").
// Top glass bar — wordmark · center pill nav · avatar — one
// floating glass view panel per screen, slim status footer.
// Purely chrome: every E2EE surface renders inside via children.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { MessageSquare, Phone, ShieldCheck } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { ErAvatar } from './primitives'

export type ShellView = 'messages' | 'calls' | 'privacy'

export function AppShell({
  view,
  onView,
  onOpenSettings,
  onOpenOwnerConsole,
  children,
}: {
  view: ShellView
  onView: (v: ShellView) => void
  onOpenSettings: () => void
  onOpenOwnerConsole: () => void
  children: React.ReactNode
}) {
  const me = useErkama((s) => s.me)
  const { t } = useI18n()

  const tabs = [
    { id: 'messages' as const, label: t('shell.messages'), icon: <MessageSquare size={16} strokeWidth={1.9} aria-hidden /> },
    { id: 'calls' as const, label: t('shell.calls'), icon: <Phone size={16} strokeWidth={1.9} aria-hidden /> },
    { id: 'privacy' as const, label: t('shell.privacy'), icon: <ShieldCheck size={16} strokeWidth={1.9} aria-hidden /> },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── top glass bar ─────────────────────────────────── */}
      <header className="shell-topbar relative z-20 flex h-[64px] shrink-0 items-center gap-2 px-3 md:h-[68px] md:gap-4 md:px-6">
        {/* brand */}
        <button
          type="button"
          onClick={() => onView('messages')}
          className="flex shrink-0 items-baseline gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-erk/50"
          aria-label="UCXP Messenger"
        >
          <span className="shell-wordmark text-[24px] leading-none md:text-[27px]">ucxp</span>
          <span className="shell-wordmark-caption hidden text-[9px] leading-none sm:inline">MESSENGER</span>
        </button>

        <div className="min-w-0 flex-1" />

        {/* center pill nav — icons only on small screens */}
        <nav
          className="shell-nav absolute left-1/2 -translate-x-1/2 max-md:static max-md:left-auto max-md:translate-x-0"
          aria-label={t('shell.nav')}
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onView(tab.id)}
              data-active={view === tab.id}
              aria-current={view === tab.id ? 'page' : undefined}
              className="shell-nav-item max-md:px-3.5"
            >
              {tab.icon}
              <span className="max-md:hidden">{tab.label}</span>
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1" />

        {/* right chrome — owner console + account avatar */}
        <div className="flex shrink-0 items-center gap-2">
          {me?.username === 'ucxp' ? (
            <button
              type="button"
              onClick={onOpenOwnerConsole}
              title="Owner console — AI audit + ban control"
              aria-label="Owner console"
              className="shell-round h-9 px-3 text-[10px] font-bold tracking-[0.18em]"
            >
              OWNER
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenSettings}
            title={t('common.settings')}
            aria-label={t('common.settings')}
            className="shell-round h-10 w-10 overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-erk/60"
          >
            {me ? (
              <ErAvatar name={me.displayName} accent={me.accent} avatar={me.avatar} size={40} />
            ) : (
              <span className="text-[11px] font-bold">·</span>
            )}
          </button>
        </div>
      </header>

      {/* ── the floating view panel ───────────────────────── */}
      <main className="relative z-[1] min-h-0 min-w-0 flex-1 px-2.5 pb-1 md:px-5 md:pb-2.5">
        {children}
      </main>
    </div>
  )
}
