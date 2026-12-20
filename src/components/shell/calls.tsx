'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Calls view, exact Figma layout:
// left column (title · New call · RECENT lines · info card)
// + right hero card (E2EE badge · avatar · headline · CTA).
// Real WebRTC via useCall.startCall.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Lock, Phone, ShieldCheck, Video } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { useCall } from '@/lib/calls'
import { Avatar, TileAvatar } from './chrome'

export default function CallsView({ onNewChat }: { onNewChat: () => void }) {
  const { t } = useI18n()
  const conversations = useErkama((s) => s.conversations)
  const presence = useErkama((s) => s.presence)
  const me = useErkama((s) => s.me)
  const startCall = useCall((s) => s.startCall)
  const [selectedId, setSelectedId] = React.useState<string | null>(null)

  const rows = React.useMemo(
    () =>
      conversations
        .slice()
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
    [conversations],
  )

  const selected = rows.find((c) => c.id === selectedId) ?? rows[0]
  const selOther =
    selected?.type === 'DIRECT'
      ? selected.members.find((m) => m.id !== me?.id)
      : undefined
  const selTitle =
    selected?.type === 'DIRECT'
      ? selOther?.displayName ?? selected.name ?? ''
      : selected?.name ?? ''

  return (
    <>
      <div className="ucxp-sep" />
      <div className="ucxp-col ucxp-calls-side ucxp-scroll">
        <h1 className="ucxp-calls-title">{t('shell.calls')}</h1>
        <p className="ucxp-calls-sub">{t('shell.callsSub')}</p>

        <button type="button" className="ucxp-newcall" onClick={onNewChat}>
          <ShieldCheck strokeWidth={2.1} />
          {t('shell.newCall')}
        </button>

        <div className="ucxp-eyebrow is-muted ucxp-recent-label">{t('shell.recent')}</div>

        <div className="ucxp-call-rows">
          {rows.length === 0 ? (
            <p style={{ fontSize: 13.5, color: 'var(--muted)', padding: '18px 6px', lineHeight: 1.5 }}>
              {t('shell.noRecent')}
              <br />
              {t('shell.noRecentHint')}
            </p>
          ) : (
            rows.map((c) => {
              const other = c.type === 'DIRECT' ? c.members.find((m) => m.id !== me?.id) : undefined
              const name = c.type === 'DIRECT' ? other?.displayName ?? c.name ?? '' : c.name ?? ''
              const active = selected?.id === c.id
              const online = other ? presence[other.id] === true : false
              const lastT = c.lastMessage ? new Date(c.lastMessage.createdAt) : new Date(c.updatedAt)
              const sameDay = lastT.toDateString() === new Date().toDateString()
              const dateLabel = sameDay
                ? t('time.today')
                : lastT.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
              return (
                <div
                  key={c.id}
                  className={`ucxp-call-row ${active ? 'is-active' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedId(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setSelectedId(c.id)
                  }}
                >
                  {c.type === 'DIRECT' ? (
                    <Avatar user={other} size={52} online={online} />
                  ) : (
                    <TileAvatar kind={c.isPublic ? 'community' : 'group'} size={52} />
                  )}
                  <div className="ucxp-call-row-main">
                    <div className="ucxp-call-row-name">{name || t('shell.unnamedGroup')}</div>
                    <div className="ucxp-call-row-meta">
                      {c.type === 'GROUP'
                        ? t('shell.membersCount', { count: c.members.length })
                        : online
                          ? t('shell.presenceOnline')
                          : t('shell.presenceAway')}
                    </div>
                  </div>
                  <span className="ucxp-call-row-date">{dateLabel}</span>
                  <div className="ucxp-call-row-actions">
                    <button
                      type="button"
                      className="ucxp-call-act"
                      onClick={(e) => {
                        e.stopPropagation()
                        void startCall(c.id, 'audio')
                      }}
                      aria-label={t('shell.startAudio')}
                      title={t('shell.startAudio')}
                    >
                      <Phone strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      className="ucxp-call-act is-video"
                      onClick={(e) => {
                        e.stopPropagation()
                        void startCall(c.id, 'video')
                      }}
                      aria-label={t('shell.startVideo')}
                      title={t('shell.startVideo')}
                    >
                      <Video strokeWidth={2} />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>

        <div className="ucxp-calls-infocard">
          <Lock strokeWidth={2} />
          <div>
            <div className="ucxp-calls-infocard-title">{t('shell.staysYours')}</div>
            <div className="ucxp-calls-infocard-body">{t('shell.staysYoursHint')}</div>
          </div>
        </div>
      </div>

      {/* hero */}
      <div className="ucxp-calls-hero">
        {selected ? (
          <>
            <div className="ucxp-hero-badge">
              <Lock strokeWidth={2.1} />
              {t('shell.callE2eePill')}
            </div>
            {selected.type === 'DIRECT' ? (
              <Avatar user={selOther} size={116} className="ucxp-hero-avatar" />
            ) : (
              <TileAvatar kind="group" size={116} />
            )}
            <h2 className="ucxp-hero-title">
              {t('shell.callHeroLine1')}
              <br />
              {t('shell.callHeroLine2')}
            </h2>
            <p className="ucxp-hero-sub">
              {selected.type === 'DIRECT'
                ? t('shell.callHeroSub', { name: selTitle })
                : t('shell.callHeroSubGroup', { name: selTitle })}
            </p>
            <div className="ucxp-hero-cta">
              <button
                type="button"
                className="ucxp-cta"
                onClick={() => void startCall(selected.id, 'audio')}
              >
                <Phone strokeWidth={2.1} />
                {t('shell.startCall')}
              </button>
              <button
                type="button"
                className="ucxp-ghost-pill"
                onClick={() => void startCall(selected.id, 'video')}
              >
                <Video strokeWidth={2.1} />
                {t('shell.videoCall')}
              </button>
            </div>
            <p className="ucxp-hero-note">{t('shell.callHeroNote')}</p>
          </>
        ) : (
          <>
            <div className="ucxp-hero-badge">
              <Lock strokeWidth={2.1} />
              {t('shell.callE2eePill')}
            </div>
            <h2 className="ucxp-hero-title" style={{ marginTop: 34 }}>
              {t('shell.callHeroEmptyTitle')}
            </h2>
            <p className="ucxp-hero-sub">{t('shell.callHeroEmpty')}</p>
          </>
        )}
      </div>
    </>
  )
}
