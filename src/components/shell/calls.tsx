'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Calls view, exact Figma layout:
// left column (title · New call · RECENT lines · info card)
// + right hero card (E2EE badge · avatar · headline · CTA).
// Real WebRTC via useCall.startCall.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { ArrowDownLeft, ArrowUpRight, Lock, Phone, PhoneMissed, ShieldCheck, Video } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { useCall } from '@/lib/calls'
import {
  clearCallLog,
  getCallLogSnapshot,
  subscribeCallLog,
  outcomeTone,
  type CallLogEntry,
} from '@/lib/call-log'
import { Avatar, TileAvatar } from './chrome'

const OUTCOME_LABEL: Record<CallLogEntry['outcome'], string> = {
  completed: 'ended',
  missed: 'missed',
  declined: 'declined',
  cancelled: 'cancelled',
  busy: 'busy',
  'no-answer': 'no answer',
}

function formatWhen(ts: number): string {
  const d = new Date(ts)
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

function formatDuration(sec: number): string {
  if (sec <= 0) return ''
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** Device-local call history (RECENT CALLS) — cleared with one tap. */
function RecentCalls() {
  const { t } = useI18n()
  const snapshot = React.useSyncExternalStore(
    subscribeCallLog,
    getCallLogSnapshot,
    () => [],
  )
  const entries = React.useMemo(
    () => [...snapshot].sort((a, b) => b.startedAt - a.startedAt),
    [snapshot],
  )

  if (entries.length === 0) return null

  return (
    <div className="mt-1">
      <div className="ucxp-eyebrow is-muted ucxp-recent-label">{t('shell.recentCalls')}</div>
      <div className="ucxp-call-rows">
        {entries.slice(0, 10).map((e) => {
          const tone = outcomeTone(e.outcome)
          const missed = tone === 'missed'
          return (
            <div key={e.id} className="ucxp-call-row" data-scope={e.scope}>
              <span
                className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full"
                style={{
                  background: missed ? 'rgba(215,25,33,0.12)' : 'rgba(127,127,127,0.12)',
                  color: missed ? '#D71921' : 'var(--muted, #9a9a9a)',
                }}
                aria-hidden
              >
                {missed ? (
                  <PhoneMissed size={16} strokeWidth={2} />
                ) : e.direction === 'out' ? (
                  <ArrowUpRight size={16} strokeWidth={2} />
                ) : (
                  <ArrowDownLeft size={16} strokeWidth={2} />
                )}
              </span>
              <div className="ucxp-call-row-main">
                <div className="ucxp-call-row-name">
                  {e.title || 'CALL'}
                  <span
                    style={{
                      marginLeft: 8,
                      fontSize: 10,
                      fontWeight: 800,
                      letterSpacing: '0.14em',
                      textTransform: 'uppercase',
                      opacity: 0.55,
                    }}
                  >
                    {e.scope === 'team' ? 'team' : ''}
                  </span>
                </div>
                <div className="ucxp-call-row-meta">
                  {e.kind === 'video' ? 'video · ' : 'voice · '}
                  {OUTCOME_LABEL[e.outcome]}
                  {formatDuration(e.durationSec) ? ` · ${formatDuration(e.durationSec)}` : ''}
                </div>
              </div>
              <span className="ucxp-call-row-date">{formatWhen(e.startedAt)}</span>
            </div>
          )
        })}
        <button
          type="button"
          onClick={() => clearCallLog()}
          className="ucxp-ghost-pill"
          style={{ margin: '8px 6px 0', alignSelf: 'flex-start', fontSize: 12 }}
          title="Clear the device-local call log"
        >
          {t('shell.clearCallLog')}
        </button>
      </div>
    </div>
  )
}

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

        {/* DEVICE-LOCAL CALL LOG — completed/missed/declined history */}
        <RecentCalls />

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
