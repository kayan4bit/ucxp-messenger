'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — new chat dialog (Spotlight-style).
// Search the directory, start a direct chat or create a group.
// ─────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Search, Users, User, X, Check } from 'lucide-react'
import { useApp } from '@/lib/wire/store'
import { convAccent, initialsOf } from './helpers'

interface NewChatDialogProps {
  open: boolean
  onClose: () => void
}

export function NewChatDialog({ open, onClose }: NewChatDialogProps) {
  const searchUsers = useApp(s => s.searchUsers)
  const searchResults = useApp(s => s.searchResults)
  const searching = useApp(s => s.searching)
  const createConversation = useApp(s => s.createConversation)
  const me = useApp(s => s.me)

  const [query, setQuery] = useState('')
  const [groupMode, setGroupMode] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setGroupMode(false)
      setGroupName('')
      setSelected({})
      useApp.getState().setActionError(null)
    }
  }, [open])

  useEffect(() => {
    const t = setTimeout(() => {
      if (query.trim()) void searchUsers(query.trim())
    }, 250)
    return () => clearTimeout(t)
  }, [query, searchUsers])

  if (!open) return null

  const selectedIds = Object.entries(selected)
    .filter(([, on]) => on)
    .map(([id]) => id)

  async function create(ids?: string[]) {
    if (busy) return
    const targetIds = ids ?? selectedIds
    if (targetIds.length === 0) return
    setBusy(true)
    try {
      if (groupMode && targetIds.length >= 1) {
        await createConversation(targetIds, groupName.trim() || null)
      } else if (!groupMode && targetIds.length === 1) {
        await createConversation(targetIds)
      }
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/25 px-4 pt-[12vh] backdrop-blur-sm" onClick={onClose} role="dialog" aria-modal="true" aria-label="New conversation">
      <motion.div
        initial={{ opacity: 0, y: -14, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-white/50 bg-white/85 shadow-[0_30px_80px_-20px_rgba(120,90,200,0.4)] backdrop-blur-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* titlebar */}
        <div className="relative flex h-11 items-center border-b border-white/40 bg-white/40 px-4">
          <span className="text-xs font-semibold tracking-[0.14em] text-foreground/60">NEW CONVERSATION</span>
          <button type="button" aria-label="Close" onClick={onClose} className="absolute right-3 flex size-6 items-center justify-center rounded-full text-foreground/40 hover:bg-black/5">
            <X className="size-3.5" />
          </button>
        </div>

        <div className="p-4">
          {/* search field */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-foreground/35" />
            <input
              autoFocus
              aria-label="Search people"
              placeholder="Find people by username or name…"
              value={query}
              onChange={e => setQuery(e.target.value)}
              className="h-10 w-full rounded-xl border border-foreground/10 bg-white/80 pl-9 pr-3 text-sm text-foreground placeholder:text-foreground/35 focus:border-[#b7a5ff] focus:outline-none focus:ring-2 focus:ring-[#b7a5ff]/25"
            />
          </div>

          {/* mode toggle */}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => setGroupMode(false)}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${!groupMode ? 'bg-[#a58bff] text-white' : 'bg-white/60 text-foreground/55 hover:bg-white/90'}`}
            >
              <User className="size-3.5" /> Direct
            </button>
            <button
              type="button"
              onClick={() => setGroupMode(true)}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${groupMode ? 'bg-[#a58bff] text-white' : 'bg-white/60 text-foreground/55 hover:bg-white/90'}`}
            >
              <Users className="size-3.5" /> Group
            </button>
          </div>

          {/* group name */}
          {groupMode && (
            <input
              aria-label="Group name"
              placeholder="Group name (optional)"
              value={groupName}
              onChange={e => setGroupName(e.target.value)}
              className="mt-2 h-10 w-full rounded-xl border border-foreground/10 bg-white/80 px-3 text-sm text-foreground placeholder:text-foreground/35 focus:border-[#b7a5ff] focus:outline-none focus:ring-2 focus:ring-[#b7a5ff]/25"
            />
          )}

          {/* results */}
          <div className="mt-3 max-h-56 space-y-1 overflow-y-auto" role="listbox" aria-label="People">
            {searching && <p className="py-4 text-center text-xs text-foreground/40">Searching…</p>}
            {!searching && query.trim() && searchResults.length === 0 && (
              <p className="py-4 text-center text-xs text-foreground/40">No people found for “{query}”</p>
            )}
            {!query.trim() && (
              <p className="py-6 text-center text-xs leading-relaxed text-foreground/40">
                Search by username to find people on this server.
              </p>
            )}
            {searchResults
              .filter(u => u.id !== me?.id)
              .map(u => (
                <button
                  key={u.id}
                  type="button"
                  role="option"
                  aria-selected={!!selected[u.id]}
                  onClick={() => {
                    if (groupMode) {
                      setSelected(sel => ({ ...sel, [u.id]: !sel[u.id] }))
                    } else {
                      void create([u.id])
                    }
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-white/80"
                >
                  <div className={`flex size-9 items-center justify-center rounded-full text-[11px] font-bold text-white ${convAccent(u.id)}`} aria-hidden>
                    {initialsOf(u.displayName || u.username)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground">{u.displayName}</p>
                    <p className="truncate text-xs text-foreground/45">@{u.username}</p>
                  </div>
                  {groupMode && selected[u.id] && (
                    <span className="flex size-5 items-center justify-center rounded-full bg-[#a58bff] text-white">
                      <Check className="size-3" />
                    </span>
                  )}
                </button>
              ))}
          </div>

          {/* group create */}
          {groupMode && (
            <button
              type="button"
              disabled={selectedIds.length === 0 || busy}
              onClick={() => void create()}
              className="mt-3 flex h-10 w-full items-center justify-center rounded-xl bg-linear-to-r from-[#a58bff] to-[#c99be0] text-sm font-semibold text-white shadow-[0_6px_16px_-4px_rgba(150,120,255,0.6)] transition-all hover:brightness-105 active:scale-[0.98] disabled:opacity-50"
            >
              {busy ? 'Creating…' : `Create group${selectedIds.length ? ` · ${selectedIds.length + 1} members` : ''}`}
            </button>
          )}
        </div>
      </motion.div>
    </div>
  )
}
