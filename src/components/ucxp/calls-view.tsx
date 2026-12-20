'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — CALLS VIEW (FIGMA "Calls" frame).
// Recent people on the left with REAL encrypted audio/video
// buttons; the hero panel starts an actual WebRTC E2EE call
// through the useCall engine (the global CallOverlay takes over).
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Lock, Phone, Plus, Video } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useCall } from '@/lib/calls'
import { useI18n } from '@/lib/i18n'
import { ErAvatar } from './primitives'

export default function CallsView({ onNewChat }: { onNewChat: () => void }) {
  const conversations = useErkama((s) => s.conversations)
  const convLoading = useErkama((s) => s.convLoading)
  const activeId = useErkama((s) => s.activeId)
  const me = useErkama((s) => s.me)
  const openConversation = useErkama((s) => s.openConversation)
  const startCall = useCall((s) => s.startCall)
  const callPhase = useCall((s) => s.phase)
  const { t } = useI18n()

  const meId = me?.id ?? null
  // direct conversations only — 1:1 encrypted calls
  const direct = React.useMemo(
    () => conversations.filter((c) => c.type === 'DIRECT'),
    [conversations],
  )
  // hero = currently open conversation, else the most recent direct one
  const hero = direct.find((c) => c.id === activeId) ?? direct[0] ?? null
  const heroOther = hero ? (hero.members.find((m) => m.id !== meId) ?? hero.members[0]) : null
  const busy = callPhase !== 'idle'

  const launch = (conversationId: string, kind: 'audio' | 'video') => {
    if (busy) return
    void startCall(conversationId, kind)
  }

  return (
    <div className="shell-view flex h-full min-h-0 w-full overflow-hidden">
      {/* ── left column — recent people ── */}
      <div className="flex min-h-0 w-full flex-col md:w-[300px] md:shrink-0">
        <div className="px-5 pb-3 pt-5 max-md:hidden">
          <h1 className="text-[24px] font-extrabold tracking-tight text-erk-bright">{t('shell.calls')}</h1>
          <p className="mt-1 text-[12.5px] text-erk-dim">{t('shell.callsSub')}</p>
        </div>
        <div className="px-4 pb-2.5 max-md:hidden">
          <button
            type="button"
            onClick={onNewChat}
            className="shell-card flex w-full items-center gap-3 p-3.5 text-left outline-none transition-transform hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-erk/50"
          >
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
              style={{ background: 'color-mix(in srgb, var(--erk-accent-override) 14%, transparent)', color: 'var(--erk-accent-override)' }}
              aria-hidden
            >
              <Plus size={16} strokeWidth={2.2} />
            </span>
            <span className="text-[13.5px] font-bold text-erk-bright">{t('shell.newCall')}</span>
          </button>
        </div>

        <div className="shell-eyebrow px-5 pb-2 pt-3 max-md:hidden">{t('shell.recent')}</div>
        <div className="erk-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {conversations.length === 0 && convLoading ? (
            <div className="space-y-2 px-1 pt-1" aria-hidden>
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-14 animate-pulse rounded-2xl bg-erk/8" />
              ))}
            </div>
          ) : direct.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center max-md:pt-16">
              <Phone size={24} className="text-erk-dim/50" aria-hidden />
              <p className="text-[13px] font-semibold text-erk-dim">{t('shell.noRecent')}</p>
              <p className="max-w-[220px] text-[12px] leading-snug text-erk-dim/70">{t('shell.noRecentHint')}</p>
              <button type="button" onClick={onNewChat} className="shell-chip mt-1 bg-erk-accent text-white" data-active="true">
                {t('sidebar.newChat')}
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {direct.map((c) => {
                const other = c.members.find((m) => m.id !== meId) ?? c.members[0]
                const name = other?.displayName ?? t('sidebar.direct')
                return (
                  <div key={c.id} className="shell-row items-center" data-active={c.id === activeId}>
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none"
                      onClick={() => void openConversation(c.id)}
                      title={t('sidebar.chats')}
                    >
                      <ErAvatar name={name} accent={other?.accent ?? '#D71921'} avatar={other?.avatar ?? null} size={44} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-semibold text-erk-fg">{name}</span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-erk-dim">
                          {t('shell.callRowHint', { name })}
                        </span>
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => launch(c.id, 'audio')}
                        disabled={busy}
                        title={t('shell.startAudio')}
                        aria-label={`${t('shell.startAudio')} — ${name}`}
                        className="shell-icon-btn h-9 w-9 outline-none focus-visible:ring-2 focus-visible:ring-erk/60"
                      >
                        <Phone size={15} strokeWidth={1.9} aria-hidden />
                      </button>
                      <button
                        type="button"
                        onClick={() => launch(c.id, 'video')}
                        disabled={busy}
                        title={t('shell.startVideo')}
                        aria-label={`${t('shell.startVideo')} — ${name}`}
                        className="shell-icon-btn h-9 w-9 outline-none focus-visible:ring-2 focus-visible:ring-erk/60"
                      >
                        <Video size={15} strokeWidth={1.9} aria-hidden />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* trust card */}
        <div className="shrink-0 px-4 pb-4 max-md:hidden">
          <div className="shell-card p-4">
            <div className="text-[13px] font-bold text-erk-bright">{t('shell.staysYours')}</div>
            <div className="mt-1 text-[11.5px] leading-snug text-erk-dim">{t('shell.staysYoursHint')}</div>
          </div>
        </div>
      </div>

      {/* ── hero panel — start a real encrypted call ── */}
      <div className="shell-divider hidden w-px shrink-0 md:block" aria-hidden />
      <div className="hidden min-h-0 flex-1 md:block">
        {/* SQUISH FIX: the hero used justify-center with no overflow — on short
            windows the 132px avatar + CTAs clipped at BOTH ends. A flex
            scroll column + m-auto child centers when there is room and
            collapses to a normal scroll from the top when there isn't. */}
        {hero && heroOther ? (
          <div className="erk-scroll flex h-full min-h-0 flex-col overflow-y-auto">
            <div className="m-auto flex w-full flex-col items-center gap-5 px-8 py-8 text-center">
            <div className="shell-card inline-flex items-center gap-2 rounded-full px-4 py-1.5">
              <Lock size={12} strokeWidth={2.2} aria-hidden />
              <span className="shell-eyebrow !tracking-[0.18em]">{t('shell.callE2eePill')}</span>
            </div>
            <div className="pt-2">
              <ErAvatar name={heroOther.displayName} accent={heroOther.accent} avatar={heroOther.avatar} size={132} />
            </div>
            <div>
              <div className="text-[34px] font-extrabold leading-tight tracking-tight text-erk-bright">
                {heroOther.displayName}
              </div>
              <div className="mt-2 text-[14px] text-erk-dim">
                {t('shell.callHeroSub', { name: heroOther.displayName })}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => launch(hero.id, 'audio')}
                disabled={busy}
                className="shell-send h-[52px] w-auto gap-2.5 rounded-full px-7 text-[14px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-erk/60"
              >
                <Phone size={17} strokeWidth={2.1} aria-hidden />
                {t('shell.startCall')}
              </button>
              <button
                type="button"
                onClick={() => launch(hero.id, 'video')}
                disabled={busy}
                className="shell-icon-btn h-[52px] w-auto gap-2.5 rounded-full px-6 text-[14px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-erk/60"
              >
                <Video size={17} strokeWidth={1.9} aria-hidden />
                {t('shell.videoCall')}
              </button>
            </div>
            <div className="shell-eyebrow pt-1">{t('shell.callHeroNote')}</div>
            </div>
          </div>
        ) : (
          <div className="erk-scroll flex h-full min-h-0 flex-col overflow-y-auto">
            <div className="m-auto flex w-full flex-col items-center gap-3 px-8 py-8 text-center">
              <Phone size={26} className="text-erk-dim/40" aria-hidden />
              <p className="max-w-[260px] text-[13px] leading-snug text-erk-dim/70">{t('shell.callHeroEmpty')}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
