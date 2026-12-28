'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Federation panel (Matrix federation layer UI)
// Top-level surface: link card when unlinked; when linked shows
// the bridge status header, the room list, directory-search DM
// creation and room joining. Selecting a room swaps in the chat.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { NDotText, ErkButton, ErkInput, ErModal, DotSpinner } from '@/components/ucxp/primitives'
import { useMatrixStore } from '@/lib/matrix-store'
import { MatrixLinkCard, MatrixStatusBadge } from './matrix-link-card'
import { MatrixChat } from './matrix-chat'
import { Lock, Hash, AtSign, RefreshCw, Unlink, Plus, LogIn, X } from 'lucide-react'

export default function FederationPanel() {
  const initialized = useMatrixStore((s) => s.initialized)
  const linked = useMatrixStore((s) => s.linked)
  const status = useMatrixStore((s) => s.status)
  const rooms = useMatrixStore((s) => s.rooms)
  const activeRoomId = useMatrixStore((s) => s.activeRoomId)
  const busy = useMatrixStore((s) => s.busy)
  const error = useMatrixStore((s) => s.error)
  const clearError = useMatrixStore((s) => s.clearError)
  const init = useMatrixStore((s) => s.init)
  const refreshStatus = useMatrixStore((s) => s.refreshStatus)
  const refreshRooms = useMatrixStore((s) => s.refreshRooms)
  const openRoom = useMatrixStore((s) => s.openRoom)
  const unlink = useMatrixStore((s) => s.unlink)
  const joinRoom = useMatrixStore((s) => s.joinRoom)
  const createDm = useMatrixStore((s) => s.createDm)
  const directory = useMatrixStore((s) => s.directory)
  const searchDirectory = useMatrixStore((s) => s.searchDirectory)

  // Boot once — idempotent inside the store.
  React.useEffect(() => {
    void init()
  }, [init])

  // Directory search state (debounced).
  const [dmOpen, setDmOpen] = React.useState(false)
  const [dmQuery, setDmQuery] = React.useState('')
  const [joinValue, setJoinValue] = React.useState('')
  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const onDmQuery = (q: string) => {
    setDmQuery(q)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      void searchDirectory(q)
    }, 350)
  }

  const activeRoom = rooms.find((r) => r.id === activeRoomId) ?? null

  // ── boot ──
  if (!initialized) {
    return (
      <div className="hairline bg-erk-surface flex min-h-[220px] items-center justify-center p-6">
        <DotSpinner className="text-erk-dim" />
      </div>
    )
  }

  // ── unlinked: inline link card ──
  if (!linked) {
    return (
      <section aria-label="Matrix federation">
        {error ? <ErrorBanner text={error} onDismiss={clearError} /> : null}
        <MatrixLinkCard />
      </section>
    )
  }

  // ── linked: header + rooms (+ chat when active) ──
  return (
    <section aria-label="Matrix federation" className="erk-fade-up">
      {error ? <ErrorBanner text={error} onDismiss={clearError} /> : null}

      {/* status header */}
      <div className="hairline bg-erk-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <NDotText className="text-[11px] tracking-[0.28em] text-erk-dim" weight={700}>
            [FEDERATION::MATRIX]
          </NDotText>
          <MatrixStatusBadge />
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <NDotText className="truncate text-[14px] text-erk-bright" weight={900}>
              {status?.matrixUserId ?? '—'}
            </NDotText>
            <div className="text-[10px] text-erk-dim">{status?.homeserverUrl ?? ''}</div>
          </div>
          <div className="flex shrink-0 gap-2">
            <ErkButton
              size="sm"
              variant="ghost"
              loading={busy}
              onClick={() => {
                void refreshStatus()
                void refreshRooms()
              }}
              aria-label="Force sync"
            >
              <RefreshCw size={12} aria-hidden />
              SYNC
            </ErkButton>
            <ErkButton size="sm" variant="danger" loading={busy} onClick={() => void unlink()} aria-label="Unlink Matrix account">
              <Unlink size={12} aria-hidden />
              UNLINK
            </ErkButton>
          </div>
        </div>
      </div>

      <div className={`mt-3 grid gap-3 ${activeRoom ? 'md:grid-cols-[280px_1fr]' : ''}`}>
        {/* room list column */}
        <div className={`min-w-0 ${activeRoom ? 'hidden md:block' : ''}`}>
          <div className="hairline bg-erk-surface p-4">
            {/* actions */}
            <div className="mb-3 flex gap-2">
              <ErkButton
                size="sm"
                variant="primary"
                className="flex-1"
                onClick={() => {
                  setDmQuery('')
                  searchDirectory('')
                  setDmOpen(true)
                }}
              >
                <Plus size={12} aria-hidden />
                NEW MATRIX DM
              </ErkButton>
            </div>
            <div className="mb-3 flex gap-2">
              <input
                value={joinValue}
                onChange={(e) => setJoinValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && joinValue.trim()) {
                    void joinRoom(joinValue.trim())
                    setJoinValue('')
                  }
                }}
                placeholder="!ROOM:SERVER OR #ALIAS:SERVER"
                className="h-8 min-w-0 flex-1 border border-erk-line bg-erk px-2 text-[11px] text-erk-bright placeholder:text-erk-dim focus:border-erk focus:outline-none"
                aria-label="Room id or alias"
                spellCheck={false}
              />
              <ErkButton
                size="sm"
                variant="ghost"
                loading={busy}
                disabled={!joinValue.trim()}
                onClick={() => {
                  void joinRoom(joinValue.trim())
                  setJoinValue('')
                }}
                aria-label="Join room"
              >
                <LogIn size={12} aria-hidden />
                JOIN
              </ErkButton>
            </div>

            <NDotText className="mb-2 block text-[10px] tracking-[0.28em] text-erk-dim" weight={700}>
              [ROOMS::{rooms.length}]
            </NDotText>

            {/* list */}
            <div className="erk-scroll max-h-96 space-y-1 overflow-y-auto pr-1">
              {rooms.length === 0 ? (
                <div className="py-8 text-center">
                  <span className="font-ndot text-[10px] tracking-[0.2em] text-erk-dim">
                    [NO ROOMS — START A DM OR JOIN ONE]
                  </span>
                </div>
              ) : null}
              {rooms.map((r) => (
                <button
                  key={r.id}
                  onClick={() => void openRoom(r.id)}
                  className={`hairline flex w-full items-center gap-2.5 px-2.5 py-2 text-left transition-colors ${
                    activeRoomId === r.id ? 'bg-erk-raised' : 'bg-transparent hover:bg-erk-raised/60'
                  }`}
                  aria-current={activeRoomId === r.id}
                >
                  {r.isDirect ? (
                    <AtSign size={13} className="shrink-0 text-erk-dim" aria-hidden />
                  ) : (
                    <Hash size={13} className="shrink-0 text-erk-dim" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[12px] text-erk-bright">{r.name}</span>
                      {r.isEncrypted ? (
                        <Lock size={9} className="shrink-0 text-erk-dim" aria-label="Encrypted" />
                      ) : null}
                    </span>
                    <span className="block truncate text-[10px] text-erk-dim">
                      {r.lastEvent?.body ?? (r.isEncrypted ? '[ENCRYPTED]' : '')}
                    </span>
                  </span>
                  {r.unread > 0 ? (
                    <span className="bg-erk-red font-ndot shrink-0 px-1 text-[9px] leading-[16px] text-white">
                      {r.unread > 99 ? '99+' : r.unread}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* chat column (mobile: full width; desktop: side) */}
        {activeRoom ? (
          <MatrixChat roomId={activeRoom.id} />
        ) : (
          <div className="hairline bg-erk-surface hidden min-h-[220px] items-center justify-center md:flex">
            <span className="font-ndot text-[10px] tracking-[0.24em] text-erk-dim">
              [SELECT A ROOM TO OPEN THE TIMELINE]
            </span>
          </div>
        )}
      </div>

      {/* directory search modal */}
      <ErModal open={dmOpen} onClose={() => setDmOpen(false)} title="[NEW::MATRIX DM]" width="max-w-sm">
        <div className="erk-fade-up">
          <ErkInput
            label="[SEARCH USERS BY USERNAME]"
            value={dmQuery}
            onChange={(e) => onDmQuery(e.target.value)}
            placeholder="alice or @alice:matrix.org"
            autoFocus
            spellCheck={false}
          />
          <div className="erk-scroll mt-3 max-h-72 space-y-1 overflow-y-auto">
            {directory.length === 0 && dmQuery.trim() ? (
              <div className="py-6 text-center">
                <span className="font-ndot text-[10px] tracking-[0.2em] text-erk-dim">[NO RESULTS]</span>
              </div>
            ) : null}
            {directory.map((u) => (
              <button
                key={u.mxid}
                onClick={() => {
                  setDmOpen(false)
                  void createDm(u.mxid)
                }}
                className="hairline flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-erk-raised"
              >
                <AtSign size={13} className="shrink-0 text-erk-dim" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] text-erk-bright">
                    {u.displayName ?? u.mxid}
                  </span>
                  <span className="block truncate font-ndot text-[9px] tracking-[0.08em] text-erk-dim">
                    {u.mxid}
                  </span>
                </span>
              </button>
            ))}
            {directory.length > 0 ? (
              <p className="pt-2 text-center text-[10px] text-erk-dim">
                PICK A USER TO OPEN AN ENCRYPTED DM
              </p>
            ) : null}
          </div>
        </div>
      </ErModal>
    </section>
  )
}

// ── error banner (toast-ish) ─────────────────────────────────
function ErrorBanner({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  return (
    <div
      className="mb-3 flex items-center justify-between gap-2 border border-erk-red bg-erk-surface px-3 py-2"
      role="alert"
    >
      <span className="font-ndot truncate text-[10px] tracking-[0.12em] text-erk-red">{text}</span>
      <button
        onClick={onDismiss}
        aria-label="Dismiss"
        className="font-ndot flex h-6 w-6 shrink-0 items-center justify-center border border-erk-line text-erk-dim transition-colors hover:text-erk-bright"
      >
        <X size={12} aria-hidden />
      </button>
    </div>
  )
}
