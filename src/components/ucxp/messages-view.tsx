'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — MESSAGES VIEW (FIGMA "Messages" frame).
// Three columns on desktop: conversation list · E2EE chat pane ·
// conversation details. Mobile: list ↔ chat single-pane, details
// stay desktop-only. All encryption surfaces are the real ones.
//
// LAYOUT CONTRACT (three-pane squish fix):
//  · side columns are RIGID flex-none items sized with an explicit
//    width — never flex-basis-only (basis vs. flex-none shorthand
//    ordering in the generated CSS is fragile; width is not). They
//    can never be compressed by wide chat content.
//  · the chat column is the ONLY flexible item (flex-1 + min-w-0):
//    it absorbs every size change and scrolls internally instead of
//    blowing out the row.
//  · every column wrapper clips its content (overflow-hidden) so a
//    wide unbreakable child can never bleed across a pane seam.
//  · mobile swaps panes exclusively via activeId — list XOR chat,
//    never both stacked. On md+ the chat column always renders and
//    ChatPane itself shows the idle empty state when no conversation
//    is selected, so an empty state can never appear alongside a
//    conversation.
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
      {/* column 1 — conversation list. Mobile: the only visible pane until
          a chat is opened. md+: rigid 300px, xl: 318px (flex-none → the
          roster never gets squeezed by chat content). */}
      <div
        className={`min-h-0 min-w-0 flex-1 overflow-hidden md:w-[300px] md:flex-none xl:w-[318px] ${
          activeId ? 'hidden md:block' : 'block'
        }`}
      >
        <ConversationList onNewChat={onNewChat} onOpenSettings={onOpenSettings} />
      </div>

      <div className="shell-divider hidden w-px shrink-0 md:block" aria-hidden />

      {/* column 2 — the real E2EE chat pane: the ONLY flexible column
          (flex-1 + min-w-0). Mobile: shown only while a chat is open —
          exclusive swap with column 1, never both stacked. On md+ it
          always renders; with no conversation selected ChatPane shows
          the idle empty state inside this column only. */}
      <div
        className={`min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
          activeId ? 'flex' : 'hidden md:flex'
        }`}
      >
        <ChatPane
          embedded
          onBack={() => closeConversation()}
          onOpenVerify={onOpenVerify}
          scopeOpen={scopeOpen}
          onToggleScope={onToggleScope}
          onOpenSettings={onOpenSettings}
        />
      </div>

      {/* column 3 — conversation details (wide screens only): rigid 296px,
          flex-none → chat content can neither compress nor overlap it. */}
      <div className="shell-divider hidden w-px shrink-0 xl:block" aria-hidden />
      <div className="hidden min-h-0 w-[296px] flex-none overflow-hidden xl:block">
        <ConversationDetails
          onOpenSettings={onOpenSettings}
          onOpenPrivacy={onOpenPrivacy}
          onOpenVerify={onOpenVerify}
        />
      </div>
    </div>
  )
}
