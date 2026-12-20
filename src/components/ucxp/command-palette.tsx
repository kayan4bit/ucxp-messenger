'use client'

// ─────────────────────────────────────────────────────────────
// UCXP COMMAND PALETTE — the all-in-one power launcher.
//
// Hotkey: Ctrl/Cmd + K from anywhere in the app (the message
// search keeps its dedicated modal; the palette adds ACTIONS).
// Fuzzy-filtered command list with full keyboard navigation
// (↑/↓ to move, Enter to run, Esc to close). Commands cover
// navigation, messaging, privacy, security and diagnostics —
// including the SELF-HEAL battery and owner console.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'

export interface Command {
  id: string
  label: string
  hint?: string
  keywords?: string
  danger?: boolean
  run: () => void
}

export function CommandPalette({
  open,
  onClose,
  commands,
}: {
  open: boolean
  onClose: () => void
  commands: Command[]
}) {
  const [q, setQ] = React.useState('')
  const [idx, setIdx] = React.useState(0)
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const listRef = React.useRef<HTMLDivElement | null>(null)

  const filtered = React.useMemo(() => {
    if (!q.trim()) return commands
    const needle = q.trim().toLowerCase()
    return commands.filter((c) =>
      (c.label + ' ' + (c.hint ?? '') + ' ' + (c.keywords ?? '')).toLowerCase().includes(needle),
    )
  }, [q, commands])

  React.useEffect(() => {
    if (open) {
      setQ('')
      setIdx(0)
      setTimeout(() => inputRef.current?.focus(), 40)
    }
  }, [open])

  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setIdx((i) => Math.min(i + 1, filtered.length - 1))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setIdx((i) => Math.max(i - 1, 0))
      } else if (e.key === 'Enter' && filtered[idx]) {
        e.preventDefault()
        filtered[idx].run()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, filtered, idx, onClose])

  // keep the highlighted row in view while arrowing
  React.useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-cmd-idx="${idx}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [idx])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-[200] flex items-start justify-center bg-black/30 pt-[12vh] backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className="w-[min(560px,92vw)] overflow-hidden rounded-2xl border border-black/10 bg-white shadow-[0_24px_70px_rgba(16,24,40,0.28)]">
        <div className="flex items-center gap-3 border-b border-black/8 px-4">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="var(--blue)" strokeWidth="2" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setIdx(0)
            }}
            placeholder="Type a command…"
            className="h-12 flex-1 bg-transparent text-[14px] text-[#18232f] outline-none placeholder:text-[#94a0b2]"
            aria-label="Command search"
          />
          <kbd className="rounded-md border border-black/10 bg-black/[0.03] px-1.5 py-0.5 text-[10px] font-semibold text-[#667284]">
            ESC
          </kbd>
        </div>
        <div ref={listRef} className="ucxp-scroll max-h-[340px] overflow-y-auto p-1.5" role="listbox">
          {filtered.length === 0 ? (
            <p className="px-4 py-6 text-center text-[13px] text-[#667284]">No commands match.</p>
          ) : (
            filtered.map((c, i) => (
              <button
                key={c.id}
                type="button"
                data-cmd-idx={i}
                role="option"
                aria-selected={i === idx}
                onClick={() => {
                  c.run()
                  onClose()
                }}
                onMouseEnter={() => setIdx(i)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors ${
                  i === idx ? 'bg-[rgba(0,120,252,0.08)]' : 'hover:bg-black/[0.03]'
                }`}
              >
                <span className={`text-[13.5px] font-semibold ${c.danger ? 'text-[#c0392b]' : 'text-[#18232f]'}`}>
                  {c.label}
                </span>
                <span className="flex items-center gap-2">
                  {c.hint ? (
                    <span className="text-[11.5px] text-[#94a0b2]">{c.hint}</span>
                  ) : null}
                  {i === idx ? (
                    <kbd className="rounded-md border border-black/10 bg-black/[0.03] px-1.5 py-0.5 text-[10px] font-semibold text-[#667284]">
                      ↵
                    </kbd>
                  ) : null}
                </span>
              </button>
            ))
          )}
        </div>
        <div className="flex items-center justify-between border-t border-black/8 px-4 py-2 text-[10.5px] text-[#94a0b2]">
          <span>↑↓ navigate · ↵ run · esc close</span>
          <span>UCXP COMMAND PALETTE</span>
        </div>
      </div>
    </div>
  )
}
