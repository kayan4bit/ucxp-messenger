'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Matrix room chat (decrypted timeline + composer)
// Bubbles render REAL Megolm-decrypted plaintext delivered by the
// bridge over SSE. Own messages invert; failed decryption renders
// the red [UNABLE TO DECRYPT] marker; optimistic sends show
// [SENDING] at half opacity until the homeserver echoes them.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { NDotText, ErkButton, DotSpinner } from '@/components/ucxp/primitives'
import { useMatrixStore } from '@/lib/matrix-store'
import type { MatrixMessageDTO } from '@/lib/contracts'
import { MatrixVerifyModal } from './matrix-verify'
import { ArrowLeft, Lock, Users, ShieldCheck, LogOut, Send } from 'lucide-react'

/**
 * Stable empty timeline — zustand v5 selectors must return cached snapshots;
 * a fresh `[]` literal per call makes React's useSyncExternalStore throw
 * "The result of getSnapshot should be cached to avoid an infinite loop"
 * the moment a room is opened before its messages land in the store.
 */
const EMPTY_MESSAGES: readonly MatrixMessageDTO[] = []

function fmtTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export function MatrixChat({ roomId }: { roomId: string }) {
  const room = useMatrixStore((s) => s.rooms.find((r) => r.id === roomId) ?? null)
  const messages = useMatrixStore((s) => s.messages[roomId] ?? EMPTY_MESSAGES)
  const myId = useMatrixStore((s) => s.status?.matrixUserId ?? null)
  const busy = useMatrixStore((s) => s.busy)
  const send = useMatrixStore((s) => s.send)
  const closeRoom = useMatrixStore((s) => s.closeRoom)
  const leaveRoom = useMatrixStore((s) => s.leaveRoom)
  const requestVerify = useMatrixStore((s) => s.requestVerify)
  const verifyState = useMatrixStore((s) => s.verify[roomId] ?? null)

  const [draft, setDraft] = React.useState('')
  const [verifyOpen, setVerifyOpen] = React.useState(false)
  const bottomRef = React.useRef<HTMLDivElement | null>(null)

  // Stick to the bottom as messages arrive.
  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  const canVerify = !!room?.isEncrypted && !!room?.isDirect
  const isOwn = (senderId: string) => senderId === 'me' || (myId !== null && senderId === myId)

  const doSend = () => {
    const body = draft.trim()
    if (!body) return
    setDraft('')
    void send(roomId, body)
  }

  return (
    <div className="hairline flex min-h-0 flex-1 flex-col bg-erk-surface erk-fade-up" aria-label={`Matrix room ${room?.name ?? roomId}`}>
      {/* header */}
      <div className="hairline-b flex items-center gap-2 px-3 py-2">
        <button
          onClick={closeRoom}
          aria-label="Back to room list"
          className="font-ndot flex h-8 w-8 shrink-0 items-center justify-center border border-erk-line text-erk-dim transition-colors hover:bg-erk-raised hover:text-erk-bright md:hidden"
        >
          <ArrowLeft size={14} aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <NDotText className="truncate text-[13px] text-erk-bright" weight={900}>
              {room?.name ?? 'ROOM'}
            </NDotText>
            {room?.isEncrypted ? (
              <span className="font-ndot whitespace-nowrap px-1 text-[8px] tracking-[0.14em] text-erk-dim">
                [OLM::MEGOLM]
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-[10px] text-erk-dim">
            <Users size={10} aria-hidden />
            <span>{room?.memberCount ?? 0} MEMBERS</span>
          </div>
        </div>
        {canVerify ? (
          <ErkButton
            size="sm"
            variant="ghost"
            loading={busy && verifyOpen}
            onClick={() => {
              setVerifyOpen(true)
              void requestVerify(roomId)
            }}
            aria-label="Verify device"
          >
            <ShieldCheck size={12} aria-hidden />
            VERIFY
          </ErkButton>
        ) : null}
        <ErkButton size="sm" variant="danger" loading={busy} onClick={() => void leaveRoom(roomId)}>
          <LogOut size={12} aria-hidden />
          LEAVE
        </ErkButton>
      </div>

      {/* timeline */}
      <div className="erk-scroll min-h-0 flex-1 space-y-2 overflow-y-auto p-3 md:max-h-[520px]">
        {messages.length === 0 ? (
          <div className="flex h-32 items-center justify-center">
            <span className="font-ndot text-[10px] tracking-[0.24em] text-erk-dim">
              {room?.isEncrypted ? '[ENCRYPTED ROOM — NO MESSAGES YET]' : '[NO MESSAGES YET]'}
            </span>
          </div>
        ) : null}
        {messages.map((m) => {
          const own = isOwn(m.senderId)
          return (
            <div key={m.eventId} className={`flex ${own ? 'justify-end' : 'justify-start'}`}>
              <div className="max-w-[85%] sm:max-w-[70%]">
                {!own ? (
                  <NDotText className="mb-0.5 block text-[9px] tracking-[0.14em] text-erk-dim" weight={400}>
                    {m.senderName}
                  </NDotText>
                ) : null}
                <div
                  className={`px-3 py-2 ${
                    own
                      ? 'bg-erk-invert text-erk-invert-fg'
                      : 'border border-erk-line bg-erk-raised text-erk'
                  } ${m.pending ? 'opacity-50' : ''} erk-fade-up`}
                >
                  <p className="whitespace-pre-wrap break-words text-[13px] leading-snug">
                    {m.failed ? (
                      <span className="font-ndot text-[11px] tracking-[0.1em] text-erk-red">
                        [UNABLE TO DECRYPT]
                      </span>
                    ) : (
                      m.body
                    )}
                  </p>
                  <div
                    className={`mt-1 flex items-center gap-1.5 ${
                      own ? 'text-erk-invert-fg/60' : 'text-erk-dim'
                    }`}
                  >
                    <span className="font-ndot text-[9px]">{fmtTime(m.ts)}</span>
                    {m.encrypted && !m.failed ? (
                      <span className="font-ndot text-[8px] tracking-[0.12em]">[E2EE]</span>
                    ) : null}
                    {m.pending ? (
                      <span className="font-ndot text-[8px] tracking-[0.12em]">[SENDING]</span>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
        <div ref={bottomRef} />
      </div>

      {/* composer */}
      <div className="hairline-t flex items-center gap-2 p-3">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              doSend()
            }
          }}
          placeholder={room?.isEncrypted ? 'ENCRYPTED MESSAGE…' : 'MESSAGE…'}
          className="h-10 min-w-0 flex-1 border border-erk-line bg-erk px-3 text-[13px] text-erk-bright placeholder:text-erk-dim focus:border-erk focus:outline-none"
          aria-label="Message body"
          disabled={busy}
        />
        <ErkButton variant="primary" size="md" loading={busy} disabled={!draft.trim()} onClick={doSend} aria-label="Send message">
          <Send size={13} aria-hidden />
          SEND
        </ErkButton>
      </div>

      {/* SAS verification modal */}
      <MatrixVerifyModal open={verifyOpen} roomId={roomId} onClose={() => setVerifyOpen(false)} />
    </div>
  )
}
