'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Messages view: the Figma three-column
// composition inside the glass panel
// [conversations 318px | chat flex | details 304px].
// On <1024px the chat column slides over the list (mobile
// navigation via the back button in the chat header).
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import dynamic from 'next/dynamic'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import ConversationList, { type ListFilter } from './list'
import ConversationDetails from './details'

// The chat pane (composer tools, media pipelines, voice notes) is the
// heaviest piece of the messenger. Load it as its own chunk only when a
// conversation is actually opened.
const ChatPane = dynamic(() => import('./chat'), {
  ssr: false,
  loading: () => (
    <div className="flex flex-1 items-center justify-center p-6 text-[12px] text-erk-dim">
      Opening chat…
    </div>
  ),
})

export default function MessagesView({
  onNewChat,
  onOpenVerify,
  onOpenSearch,
  onOpenPrivacy,
}: {
  onNewChat: () => void
  onOpenVerify: (memberIds: string[]) => void
  onOpenSearch: () => void
  onOpenPrivacy: () => void
}) {
  const { t } = useI18n()
  const activeId = useErkama((s) => s.activeId)
  const realtimeOk = useErkama((s) => s.realtimeOk)
  const [filter, setFilter] = React.useState<ListFilter>('all')

  return (
    <>
      <div className="ucxp-sep" />
      <ConversationList filter={filter} onFilter={setFilter} onNewChat={onNewChat} />
      <div className="ucxp-sep" />
      <div
        className={`ucxp-col ucxp-chat-layer ${activeId ? 'is-open' : ''}`}
        style={{ flex: 1, display: activeId ? 'flex' : 'none' }}
      >
        {activeId ? (
          <ChatPane
            onBack={() => undefined}
            onOpenVerify={onOpenVerify}
            onToggleDetails={undefined}
          />
        ) : null}
      </div>
      {!activeId ? (
        <div className="ucxp-col ucxp-chat-col ucxp-empty-col" style={{ flex: 1 }}>
          <EmptyChat onNewChat={onNewChat} />
        </div>
      ) : null}
      <div className="ucxp-sep" />
      <ConversationDetails
        onOpenVerify={onOpenVerify}
        onOpenPrivacy={onOpenPrivacy}
        onSearchInConversation={onOpenSearch}
      />
      {/* realtime status: ONE source of truth — the footer line + the top
          banner (OfflineBanner). This sr-only line feeds screen readers. */}
      <span className="sr-only" aria-live="polite">
        {realtimeOk ? t('status.online') : t('status.offline')}
      </span>
    </>
  )
}

function EmptyChat({ onNewChat }: { onNewChat: () => void }) {
  const { t } = useI18n()
  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
        textAlign: 'center',
        padding: 30,
      }}
    >
      <span
        className="ucxp-avatar"
        style={{ width: 76, height: 76, background: 'rgba(255,255,255,0.62)' }}
      >
        <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="var(--blue)" strokeWidth="1.7">
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
      </span>
      <h2 style={{ fontSize: 22, fontWeight: 700, color: 'var(--ink)' }}>
        {t('shell.emptyChatTitle')}
      </h2>
      <p style={{ fontSize: 14.5, color: 'var(--muted)', maxWidth: 320, lineHeight: 1.55 }}>
        {t('shell.emptyChatSub')}
      </p>
      {/* PRIMARY CTA — the empty inbox deserves a real button, not a
          hunt-me-down pencil icon (UI audit #4/#17). */}
      <button
        type="button"
        onClick={onNewChat}
        className="ucxp-empty-cta"
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
          <path d="M12 5v14M5 12h14" strokeLinecap="round" />
        </svg>
        {t('chat.newChat')}
      </button>
    </div>
  )
}
