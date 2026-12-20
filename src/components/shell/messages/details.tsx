'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — conversation details (right column), exact
// Figma layout: big avatar, name, status line, "Just between
// you two" E2EE card, SHARED WITH YOU gallery, quick actions.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Bell, ChevronRight, Lock, Search, ShieldCheck } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { Avatar, TileAvatar } from '../chrome'

export default function ConversationDetails({
  onOpenVerify,
  onOpenPrivacy,
  onSearchInConversation,
}: {
  onOpenVerify: (memberIds: string[]) => void
  onOpenPrivacy: () => void
  onSearchInConversation: () => void
}) {
  const { t } = useI18n()
  const activeId = useErkama((s) => s.activeId)
  const conversations = useErkama((s) => s.conversations)
  const threads = useErkama((s) => s.threads)
  const users = useErkama((s) => s.users)
  const presence = useErkama((s) => s.presence)
  const verified = useErkama((s) => s.verified)
  const me = useErkama((s) => s.me)

  const conv = activeId ? conversations.find((c) => c.id === activeId) : undefined
  if (!conv) {
    // A conversation is being opened (search / deep link / roster lag) —
    // show an opening skeleton, never the "pick a conversation" copy.
    if (activeId) {
      return (
        <aside
          className="ucxp-col ucxp-details-col ucxp-scroll"
          aria-label={t('shell.details')}
          aria-busy="true"
        >
          <h2 className="ucxp-details-title">{t('shell.details')}</h2>
          <div
            style={{
              marginTop: 22,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 16,
            }}
          >
            <span
              className="ucxp-avatar animate-pulse"
              style={{ width: 116, height: 116, background: 'rgba(255,255,255,0.55)' }}
            />
            <span
              className="animate-pulse"
              style={{ width: 132, height: 15, borderRadius: 8, background: 'rgba(120,130,150,0.16)' }}
            />
          </div>
        </aside>
      )
    }
    return (
      <aside className="ucxp-col ucxp-details-col ucxp-scroll" aria-label={t('shell.details')}>
        <h2 className="ucxp-details-title">{t('shell.details')}</h2>
        <p style={{ fontSize: 14, color: 'var(--muted)', marginTop: 16, lineHeight: 1.5 }}>
          {t('shell.detailsEmpty')}
        </p>
      </aside>
    )
  }

  const isGroup = conv.type === 'GROUP'
  const other = isGroup ? undefined : conv.members.find((m) => m.id !== me?.id)
  const title = isGroup ? conv.name ?? '' : other?.displayName ?? conv.name ?? ''
  const online = other ? presence[other.id] === true : false
  const isVerified = other ? !!verified[other.id] : false
  const memberIds = conv.members.filter((m) => m.id !== me?.id).map((m) => m.id)

  // real shared media from the decrypted thread
  const thread = threads[conv.id]
  const mediaIds: string[] = []
  let voiceCount = 0
  for (const m of thread?.messages ?? []) {
    if (m.kind === 'IMAGE') mediaIds.push(m.id)
    if (m.kind === 'FILE') {
      try {
        const p = JSON.parse(thread.plaintext[m.id] ?? '')
        if (p?.t === 'voice') voiceCount++
      } catch {
        /* not json */
      }
    }
  }

  return (
    <aside className="ucxp-col ucxp-details-col ucxp-scroll" aria-label={t('shell.details')}>
      <h2 className="ucxp-details-title">{t('shell.details')}</h2>

      <div className="ucxp-details-hero">
        {isGroup ? (
          <TileAvatar kind="group" size={116} />
        ) : (
          <Avatar user={other} size={116} online={online} />
        )}
        <div className="ucxp-details-name">{title || t('shell.unnamedGroup')}</div>
        {isGroup ? (
          <div className="ucxp-details-bio">
            {t('shell.membersCount', { count: conv.members.length })}
          </div>
        ) : other?.bio ? (
          <div className="ucxp-details-bio">{other.bio}</div>
        ) : null}
      </div>

      <div className="ucxp-e2ee-card">
        <div className="ucxp-e2ee-card-head">
          <ShieldCheck strokeWidth={2} />
          <span className="ucxp-e2ee-card-title">
            {isGroup ? t('shell.justBetweenGroup') : t('shell.betweenYouTwo')}
          </span>
        </div>
        <p className="ucxp-e2ee-card-body">
          {isGroup ? t('shell.betweenYouTwoHintGroup') : t('shell.betweenYouTwoHint')}
        </p>
        {isVerified ? (
          <p className="ucxp-e2ee-card-body" style={{ color: 'var(--green)', fontWeight: 600 }}>
            <Lock strokeWidth={2} style={{ width: 12, height: 12, display: 'inline', verticalAlign: -1, marginRight: 4 }} />
            {t('shell.identityVerified')}
          </p>
        ) : null}
      </div>

      {mediaIds.length > 0 || voiceCount > 0 ? (
        <>
          <div className="ucxp-eyebrow is-muted ucxp-shared-label">
            {t('shell.shared')}
          </div>
          {mediaIds.length > 0 ? (
            <div className="ucxp-shared-grid">
              {mediaIds.slice(0, 4).map((id) => (
                <SharedThumb key={id} msgId={id} />
              ))}
            </div>
          ) : null}
          <div className="ucxp-shared-caption">
            {t('shell.mediaCount', { photos: mediaIds.length, voices: voiceCount })}
          </div>
        </>
      ) : null}

      <div className="ucxp-details-menu">
        <button type="button" className="ucxp-details-menu-item">
          <Bell strokeWidth={2} />
          {t('shell.quickNotif')}
          <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
        </button>
        <button type="button" className="ucxp-details-menu-item" onClick={onSearchInConversation}>
          <Search strokeWidth={2} />
          {t('shell.quickSearch')}
          <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
        </button>
        <button type="button" className="ucxp-details-menu-item" onClick={onOpenPrivacy}>
          <ShieldCheck strokeWidth={2} />
          {t('shell.quickPrivacy')}
          <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
        </button>
        <button type="button" className="ucxp-details-menu-item" onClick={() => onOpenVerify(memberIds)}>
          <Lock strokeWidth={2} />
          {t('shell.quickVerify')}
          <ChevronRight strokeWidth={2.2} className="ucxp-chev" />
        </button>
      </div>
    </aside>
  )
}

function SharedThumb({ msgId }: { msgId: string }) {
  const loadMediaUrl = useErkama((s) => s.loadMediaUrl)
  const [url, setUrl] = React.useState<string | null>(null)
  React.useEffect(() => {
    let dead = false
    void (async () => {
      const got = await loadMediaUrl(msgId)
      if (!dead) setUrl(got)
    })()
    return () => {
      dead = true
    }
  }, [msgId, loadMediaUrl])
  return (
    <span className="ucxp-shared-item">
      {url ? (
         
        <img src={url} alt="" draggable={false} />
      ) : null}
    </span>
  )
}
