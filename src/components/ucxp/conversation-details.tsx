'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — conversation details rail (FIGMA right column).
// Live presence, the E2EE trust card, shared-media counts straight
// from the decrypted thread store, and real quick actions.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Bell, ChevronRight, Images, ShieldCheck, Users } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { ErAvatar } from './primitives'

export default function ConversationDetails({
  onOpenSettings,
  onOpenPrivacy,
  onOpenVerify,
}: {
  onOpenSettings: () => void
  onOpenPrivacy: () => void
  onOpenVerify: (memberIds: string[]) => void
}) {
  const activeId = useErkama((s) => s.activeId)
  const conversations = useErkama((s) => s.conversations)
  const threads = useErkama((s) => s.threads)
  const presence = useErkama((s) => s.presence)
  const me = useErkama((s) => s.me)
  const { t } = useI18n()

  const conv = conversations.find((c) => c.id === activeId) ?? null
  const meId = me?.id ?? null

  const counts = React.useMemo(() => {
    const thread = activeId ? threads[activeId] : null
    let photos = 0
    let voices = 0
    if (thread) {
      for (const m of thread.messages) {
        if (m.kind === 'IMAGE') photos++
        if (m.kind === 'FILE') {
          const pt = thread.plaintext[m.id]
          if (typeof pt === 'string' && pt.includes('"t":"voice"')) voices++
        }
      }
    }
    return { photos, voices }
  }, [threads, activeId])

  if (!conv) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <ShieldCheck size={22} className="text-erk-dim/40" aria-hidden />
        <p className="max-w-[200px] text-[12px] leading-snug text-erk-dim/70">
          {t('shell.detailsEmpty')}
        </p>
      </div>
    )
  }

  const other = conv.type === 'DIRECT' ? (conv.members.find((m) => m.id !== meId) ?? conv.members[0]) : null
  const title = conv.type === 'DIRECT' ? (other?.displayName ?? t('sidebar.direct')) : (conv.name ?? t('sidebar.group'))
  const accent = conv.type === 'DIRECT' ? (other?.accent ?? '#D71921') : (me?.accent ?? '#D71921')
  const avatar = conv.type === 'DIRECT' ? (other?.avatar ?? null) : null
  const online = other ? !!presence[other.id] : false

  return (
    <div className="erk-scroll flex h-full min-h-0 flex-col gap-4 overflow-y-auto px-5 py-5">
      {/* header */}
      <h2 className="shrink-0 text-[15px] font-bold text-erk-bright">{t('shell.details')}</h2>

      {/* identity */}
      <div className="flex shrink-0 flex-col items-center gap-2.5 pt-1 text-center">
        <ErAvatar name={title} accent={accent} avatar={avatar} size={92} />
        <div>
          <div className="text-[19px] font-extrabold leading-tight text-erk-bright">{title}</div>
          <div className="mt-1 text-[12px] font-medium text-erk-dim">
            {conv.type === 'GROUP' ? (
              <span className="inline-flex items-center gap-1.5">
                <Users size={13} aria-hidden />
                {t('shell.membersCount', { count: conv.members.length })}
              </span>
            ) : online ? (
              <span className="text-erk-accent">{t('shell.presenceOnline')}</span>
            ) : (
              t('shell.presenceAway')
            )}
          </div>
        </div>
      </div>

      {/* E2EE trust card */}
      <div className="shell-card shrink-0 p-4">
        <div className="flex items-start gap-3">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
            style={{ background: 'color-mix(in srgb, var(--erk-accent-override) 14%, transparent)', color: 'var(--erk-accent-override)' }}
            aria-hidden
          >
            <ShieldCheck size={16} strokeWidth={2} />
          </span>
          <div className="min-w-0">
            <div className="text-[13px] font-bold leading-tight text-erk-bright">
              {t('shell.betweenYouTwo')}
            </div>
            <div className="mt-1 text-[11.5px] leading-snug text-erk-dim">
              {t('shell.betweenYouTwoHint')}
            </div>
          </div>
        </div>
      </div>

      {/* shared with you — real counts from the decrypted thread */}
      {counts.photos > 0 || counts.voices > 0 ? (
        <div className="shrink-0">
          <div className="shell-eyebrow mb-2.5">{t('shell.shared')}</div>
          <div className="shell-card flex items-center gap-3 p-3.5">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-erk/10 text-erk"
              aria-hidden
            >
              <Images size={16} strokeWidth={1.9} />
            </span>
            <span className="text-[12.5px] font-semibold text-erk-fg">
              {t('shell.mediaCount', { photos: counts.photos, voices: counts.voices })}
            </span>
          </div>
        </div>
      ) : null}

      {/* quick actions — all real */}
      <div className="flex shrink-0 flex-col gap-1">
        <button type="button" className="shell-quick outline-none focus-visible:ring-2 focus-visible:ring-erk/50" onClick={onOpenSettings}>
          <Bell size={15} strokeWidth={1.9} className="shrink-0 text-erk-dim" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-left">{t('shell.quickNotif')}</span>
          <ChevronRight size={15} className="shrink-0 text-erk-dim" aria-hidden />
        </button>
        <button
          type="button"
          className="shell-quick outline-none focus-visible:ring-2 focus-visible:ring-erk/50"
          onClick={() => onOpenVerify(conv.members.map((m) => m.id))}
        >
          <ShieldCheck size={15} strokeWidth={1.9} className="shrink-0 text-erk-dim" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-left">{t('shell.quickVerify')}</span>
          <ChevronRight size={15} className="shrink-0 text-erk-dim" aria-hidden />
        </button>
        <button type="button" className="shell-quick outline-none focus-visible:ring-2 focus-visible:ring-erk/50" onClick={onOpenPrivacy}>
          <ShieldCheck size={15} strokeWidth={1.9} className="shrink-0 text-erk-dim" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-left">{t('shell.quickPrivacy')}</span>
          <ChevronRight size={15} className="shrink-0 text-erk-dim" aria-hidden />
        </button>
      </div>
    </div>
  )
}
