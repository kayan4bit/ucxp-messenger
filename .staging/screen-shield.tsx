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
// • Toggle: settings.privacyCurtain (default ON).
// Honest note: web pages cannot observe the actual OS screenshot
// action — we detect keyboard shortcuts + focus loss and react
// instantly; OS-level captures outside these paths are outside a
// browser's security model.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState } from 'react'
import { useErkama } from '@/lib/store'

const BLUR_MS = 900 // how long the shield stays up after a hotkey strike

export function ScreenShield() {
  const [veiled, setVeiled] = useState(false)
  const [strike, setStrike] = useState(false)
  const enabled = useErkama((s) => s.me?.settings.privacyCurtain !== false)
  const logLocalSystemEvent = useErkama((s) => s.logLocalSystemEvent)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  const clearSoon = useCallback((ms: number) => {
    const t = setTimeout(() => setVeiled(false), ms)
    timers.current.push(t)
  }, [])

  useEffect(() => {
    if (!enabled) return

    // ── Curtain: tab/window focus loss ──
    const onVisibility = () => {
      if (document.hidden) setVeiled(true)
      else setVeiled(false)
    }
    const onBlur = () => setVeiled(true)
    const onFocus = () => setVeiled(false)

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
      clearSoon(BLUR_MS)
      // Try to wipe whatever the OS may have just staged.
      try {
        void navigator.clipboard?.writeText('').catch(() => {})
      } catch {
        /* clipboard guard */
      }
      const stamp = new Date().toLocaleTimeString()
      logLocalSystemEvent(`SCREEN CAPTURE ATTEMPT DETECTED — ${stamp}`)
    }

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    window.addEventListener('keydown', onKey, { capture: true })

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('keydown', onKey, true as unknown as EventListenerOptions)
      for (const t of timers.current) clearTimeout(t)
    }
  }, [enabled, clearSoon, logLocalSystemEvent])

  // The capture-visible strike banner fades out with the veil.
  useEffect(() => {
    if (strike) {
      const t = setTimeout(() => setStrike(false), BLUR_MS + 400)
      return () => clearTimeout(t)
    }
  }, [strike])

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
