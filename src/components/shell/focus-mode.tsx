'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — FOCUS MODE
// A new, immersive reading mode: hides the conversation list and
// the details column so the open thread gets the whole stage.
// Toggle with the floating button or Ctrl/Cmd+Shift+F. The choice
// is remembered on this device and never leaves it.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'

const KEY = 'ucxp.focusMode'
const ATTR = 'data-ucxp-focus'

function readStored(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function FocusModeToggle() {
  const [on, setOn] = React.useState(false)

  React.useEffect(() => {
    const stored = readStored()
    setOn(stored)
    document.documentElement.setAttribute(ATTR, stored ? 'true' : 'false')
  }, [])

  const apply = React.useCallback((next: boolean) => {
    setOn(next)
    document.documentElement.setAttribute(ATTR, next ? 'true' : 'false')
    try {
      window.localStorage.setItem(KEY, next ? '1' : '0')
    } catch {
      /* private mode — the toggle still works for this session */
    }
  }, [])

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey) return
      if (e.key.toLowerCase() !== 'f') return
      e.preventDefault()
      apply(!readStored())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [apply])

  return (
    <button
      type="button"
      className="ucxp-focus-toggle"
      aria-pressed={on}
      aria-label={on ? 'Exit focus mode' : 'Focus mode'}
      title={on ? 'Exit focus mode (Ctrl+Shift+F)' : 'Focus mode (Ctrl+Shift+F)'}
      onClick={() => apply(!on)}
    >
      {on ? (
        // collapse icon
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M9 21H3v-6M15 3h6v6M3 15l6-6M21 9l-6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        // expand icon
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  )
}
