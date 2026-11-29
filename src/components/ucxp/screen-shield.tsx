'use client'

// ─────────────────────────────────────────────────────────────
// UCXP — PRIVACY SCREEN SHIELD.
// • Privacy curtain: instantly blurs the entire chat interface when
//   the tab/window loses focus (blur / visibilitychange) so
//   shoulder-surfers and app switchers see nothing.
// • Screenshot deterrence: detects screenshot keyboard shortcuts
//   (PrintScreen, Cmd+Shift+3/4/5, Win+Shift+S, Ctrl+P), blanks the
//   viewport for a beat, attempts to clear the clipboard, and logs a
//   real-time capture alert into the chat (local system event).
// • Toggle: settings.privacyCurtain (default ON — privacy-first).
// BUGFIX (investor report): the veil must NEVER lift while the tab
// is still unfocused. Previously a hotkey strike's 900ms timer could
// clear the veil mid-blur, making the shield look like it "switches
// off immediately". The veil now persists until focus is restored.
// Extra layer: the document title is masked while veiled so the
// browser tab strip / taskbar preview leaks nothing.
// Honest note: web pages cannot observe the actual OS screenshot
// action — we detect keyboard shortcuts + focus loss and react
// instantly; OS-level captures outside these paths are outside a
// browser's security model.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState } from 'react'
import { useErkama } from '@/lib/store'

const BLUR_MS = 900 // how long the strike banner stays after a hotkey strike
const MASKED_TITLE = '●●●●●● — UCXP'

export function ScreenShield() {
  const [veiled, setVeiled] = useState(false)
  const [strike, setStrike] = useState(false)
  const enabled = useErkama((s) => s.me?.settings.privacyCurtain !== false)
  const logLocalSystemEvent = useErkama((s) => s.logLocalSystemEvent)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  /** True while the window is unfocused — the veil may never lift in this state. */
  const unfocusedRef = useRef(false)
  const titleRef = useRef<string>('')

  /** Lift the veil ONLY if the window currently has focus. */
  const liftIfFocused = useCallback(() => {
    if (!unfocusedRef.current) setVeiled(false)
  }, [])

  useEffect(() => {
    if (!enabled) {
      unfocusedRef.current = false
      // Async reset — avoids a synchronous cascading render in the effect body.
      const t = setTimeout(() => setVeiled(false), 0)
      timers.current.push(t)
      return
    }

    // ── Curtain: tab/window focus loss ──
    const onVisibility = () => {
      unfocusedRef.current = document.hidden
      if (document.hidden) setVeiled(true)
      else liftIfFocused()
    }
    const onBlur = () => {
      unfocusedRef.current = true
      setVeiled(true)
    }
    const onFocus = () => {
      unfocusedRef.current = false
      liftIfFocused()
    }

    // ── Screenshot hotkey deterrence ──
    const onKey = (e: KeyboardEvent) => {
      const k = e.key
      const platform = (navigator.platform || '').toLowerCase()
      const isMac = platform.includes('mac') || platform.includes('iphone') || platform.includes('ipad')
      const isPrintScreen = k === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44
      const isMacShot = isMac && e.metaKey && e.shiftKey && ['3', '4', '5', '6'].includes(k)
      const isWinSnip = !isMac && e.shiftKey && (e.metaKey || k === 'S') && (k === 'S' || k === 's') && !e.ctrlKey
      const isCtrlP = e.ctrlKey && (k === 'p' || k === 'P')
      if (!isPrintScreen && !isMacShot && !isWinSnip && !isCtrlP) return

      e.preventDefault()
      setVeiled(true)
      setStrike(true)
      // NOTE: the strike banner is timed, and the veil lifts with it ONLY
      // when the window is focused — if the tab is unfocused, the focus
      // handlers keep the veil up (this was the "switches off instantly"
      // regression: an old timed lift could clear mid-unfocus).
      const t = setTimeout(() => {
        setStrike(false)
        // Lift the veil too — but ONLY if the window has focus. If the tab
        // is unfocused, the curtain stays (focus handlers own it then).
        liftIfFocused()
      }, BLUR_MS + 400)
      timers.current.push(t)
      // Try to wipe whatever the OS may have just staged.
      try {
        void navigator.clipboard?.writeText('').catch(() => {})
      } catch {
        /* clipboard guard */
      }
      const stamp = new Date().toLocaleTimeString()
      logLocalSystemEvent(`SCREEN CAPTURE ATTEMPT DETECTED — ${stamp}`)
    }

    // ── Title masking while veiled (tab strip / taskbar privacy) ──
    if (!titleRef.current) titleRef.current = document.title
    const applyTitle = () => {
      document.title = veiled ? MASKED_TITLE : titleRef.current || MASKED_TITLE
    }

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    window.addEventListener('keydown', onKey, { capture: true })
    applyTitle()

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('keydown', onKey, true as unknown as EventListenerOptions)
      for (const t of timers.current) clearTimeout(t)
      document.title = titleRef.current || 'UCXP MESSENGER'
    }
  }, [enabled, liftIfFocused, logLocalSystemEvent, veiled])

  if (!enabled) return null

  return (
    <>
      {veiled ? (
        <div
          className="pointer-events-none fixed inset-0 z-[200] backdrop-blur-[14px] bg-black/55 transition-[backdrop-filter] duration-75"
          aria-hidden
        />
      ) : null}
      {strike ? (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-[201] flex justify-center pt-[calc(env(safe-area-inset-top)+10px)]">
          <div className="erk-fade-up font-ndot flex items-center gap-2 border border-erk-red/60 bg-[#140708]/95 px-4 py-2 text-[9px] tracking-[0.25em] text-erk-red">
            <span className="erk-blink inline-block h-[7px] w-[7px] bg-erk-red" aria-hidden />
            SCREEN SHIELD :: CAPTURE ATTEMPT LOGGED
          </div>
        </div>
      ) : null}
    </>
  )
}
