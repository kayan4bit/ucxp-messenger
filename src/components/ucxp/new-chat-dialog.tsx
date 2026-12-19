'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Plus, Search, X } from 'lucide-react'
import { useApp } from '@/lib/wire/store'
import type { PublicUserDTO } from '@/lib/wire/types'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

interface NewChatDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called after a conversation was created (used to close mobile nav). */
  onCreated?: () => void
}

export default function NewChatDialog({ open, onOpenChange, onCreated }: NewChatDialogProps) {
  const setActionError = useApp(s => s.setActionError)

  function handleOpenChange(next: boolean) {
    if (next) setActionError(null)
    onOpenChange(next)
  }

  // The body component lives inside DialogContent, which Radix unmounts
  // when the dialog closes — so its local state resets on every open.
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-md">
        <DialogTitle>New chat</DialogTitle>
        <DialogDescription>
          Find people by name or username. Click a person to chat, or select several to build a
          group.
        </DialogDescription>
        <NewChatBody close={() => handleOpenChange(false)} onCreated={onCreated} />
      </DialogContent>
    </Dialog>
  )
}

interface NewChatBodyProps {
  close: () => void
  onCreated?: () => void
}

function NewChatBody({ close, onCreated }: NewChatBodyProps) {
  const me = useApp(s => s.me)
  const searchResults = useApp(s => s.searchResults)
  const searching = useApp(s => s.searching)
  const searchUsers = useApp(s => s.searchUsers)
  const createConversation = useApp(s => s.createConversation)
  const actionError = useApp(s => s.actionError)

  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<PublicUserDTO[]>([])
  const [groupName, setGroupName] = useState('')
  const [busy, setBusy] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Debounced user search (300ms).
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      void searchUsers(query)
    }, 300)
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [query, searchUsers])

  const results = searchResults.filter(u => u.id !== me?.id)
  const selectedIds = new Set(selected.map(u => u.id))

  function toggleSelected(user: PublicUserDTO) {
    setSelected(prev =>
      prev.some(u => u.id === user.id) ? prev.filter(u => u.id !== user.id) : [...prev, user],
    )
  }

  async function startDirect(user: PublicUserDTO) {
    if (busy) return
    setBusy(true)
    const id = await createConversation([user.id])
    if (id) {
      close()
      onCreated?.()
    } else {
      setBusy(false)
    }
  }

  async function handleCreate() {
    if (busy || selected.length === 0) return
    setBusy(true)
    const name = selected.length >= 2 ? groupName.trim() || null : null
    const id = await createConversation(selected.map(u => u.id), name)
    if (id) {
      close()
      onCreated?.()
    } else {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search people"
          aria-label="Search people"
          className="pl-9"
          autoFocus
        />
      </div>

      {/* Selected chips (group building). */}
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Selected people">
          {selected.map(u => (
            <span
              key={u.id}
              className="glass-inset flex items-center gap-1.5 rounded-full py-1 pl-1 pr-2 text-xs font-medium"
            >
              <Avatar userId={u.id} name={u.displayName} className="size-6" />
              {u.displayName}
              <button
                type="button"
                aria-label={`Remove ${u.displayName}`}
                onClick={() => toggleSelected(u)}
                className="flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors duration-200 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Results. */}
      <div className="flex flex-col gap-1" aria-label="Search results">
        {results.map(user => {
          const isSelected = selectedIds.has(user.id)
          return (
            <div
              key={user.id}
              className="flex items-center gap-2 rounded-2xl transition-colors duration-200 hover:bg-white/70"
            >
              <button
                type="button"
                onClick={() => void startDirect(user)}
                disabled={busy}
                aria-label={`Chat with ${user.displayName}`}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <Avatar userId={user.id} name={user.displayName} className="size-10" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-foreground/90">
                    {user.displayName}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    @{user.username}
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => toggleSelected(user)}
                disabled={busy}
                aria-pressed={isSelected}
                aria-label={
                  isSelected ? `Deselect ${user.displayName}` : `Add ${user.displayName} to group`
                }
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-full transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50',
                  isSelected
                    ? 'bg-primary text-primary-foreground shadow-[0_4px_14px_rgb(124_92_255/0.35)]'
                    : 'glass-inset text-primary hover:bg-white/80',
                )}
              >
                {isSelected ? <Check className="size-4" /> : <Plus className="size-4" />}
              </button>
            </div>
          )
        })}

        {results.length === 0 && (
          <p className="rounded-2xl px-4 py-6 text-center text-sm text-muted-foreground">
            {query.trim() ? (searching ? 'Searching\u2026' : 'No people found') : 'Type to search for people'}
          </p>
        )}
      </div>

      {/* Group name + create. */}
      {selected.length >= 2 && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="group-name">Group name</Label>
          <Input
            id="group-name"
            value={groupName}
            onChange={e => setGroupName(e.target.value)}
            placeholder="Optional group name"
            maxLength={64}
            disabled={busy}
          />
        </div>
      )}

      {actionError && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
        >
          {actionError}
        </p>
      )}

      <Button
        onClick={() => void handleCreate()}
        disabled={busy || selected.length === 0}
        aria-busy={busy}
        className="h-11 w-full"
      >
        {selected.length >= 2 ? `Create group (${selected.length})` : 'Start chat'}
      </Button>
    </>
  )
}
