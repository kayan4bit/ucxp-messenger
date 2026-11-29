'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — MESSAGES VIEW (FIGMA "Messages" frame).
// Three columns on desktop: conversation list · E2EE chat pane ·
// conversation details. Mobile: list ↔ chat single-pane, details
// stay desktop-only. All encryption surfaces are the real ones.
// ─────────────────────────────────────────────────────────────

import { useErkama } from '@/lib/store'
import ChatPane from './chat-pane'
import ConversationList from './conversation-list'
import ConversationDetails from './conversation-details'

export default function MessagesView({
  onNewChat,
  onOpenSettings,
  onOpenPrivacy,
  onOpenVerify,
  scopeOpen,
  onToggleScope,
}: {
  onNewChat: () => void
  onOpenSettings: () => void
  onOpenPrivacy: () => void
  onOpenVerify: (memberIds: string[]) => void
  scopeOpen: boolean
  onToggleScope: () => void
}) {
  const activeId = useErkama((s) => s.activeId)
  const closeConversation = useErkama((s) => s.closeConversation)

  return (
    <div className="shell-view flex h-full min-h-0 w-full overflow-hidden">
      {/* column 1 — conversation list (mobile: only when no chat is open) */}
      <div
        className={`min-h-0 min-w-0 flex-1 md:flex-none md:basis-[300px] xl:basis-[318px] ${
          activeId ? 'hidden md:block' : 'block'
        }`}
      >
        <ConversationList onNewChat={onNewChat} onOpenSettings={onOpenSettings} />
      </div>

      <div className={`shell-divider hidden w-px shrink-0 md:block ${activeId ? '' : ''}`} aria-hidden />

      {/* column 2 — the real E2EE chat pane (mobile: only when a chat is open) */}
      <div className={`min-h-0 min-w-0 flex-1 md:flex ${activeId ? 'flex' : 'hidden md:flex'} flex-col`}>
        <ChatPane
          embedded
          onBack={() => closeConversation()}
          onOpenVerify={onOpenVerify}
          scopeOpen={scopeOpen}
          onToggleScope={onToggleScope}
          onOpenSettings={onOpenSettings}
        />
      </div>

      {/* column 3 — conversation details (wide screens only) */}
      <div className="shell-divider hidden w-px shrink-0 xl:block" aria-hidden />
      <div className="hidden min-h-0 md:hidden xl:block xl:basis-[296px]">
        <ConversationDetails
          onOpenSettings={onOpenSettings}
          onOpenPrivacy={onOpenPrivacy}
          onOpenVerify={onOpenVerify}
        />
      </div>
    </div>
  )
}
