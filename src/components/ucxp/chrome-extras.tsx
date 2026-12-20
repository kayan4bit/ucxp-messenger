'use client'

// ─────────────────────────────────────────────────────────────
// UCXP CHROME EXTRAS — global connection banner + shortcuts help.
//
// · OfflineBanner — honest connectivity surface: shows when the
//   browser is offline OR the realtime socket is down (each case
//   labelled precisely — no fake "reconnecting" when there is no
//   network at all). Disappears automatically when restored.
// · ShortcutsOverlay — the keyboard cheatsheet (? key / button).
//   Also owns the GLOBAL shortcuts: "?" toggles this sheet, "/"
//   focuses the conversation search, Esc closes topmost surfaces.
// ─────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react'
import { CloudOff, Keyboard, Wifi, X } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'

export function OfflineBanner() {
  const realtimeOk = useErkama((s) => s.realtimeOk)
  // Initial value read lazily — no synchronous setState in the effect.
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )
  const { t } = useI18n()

  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])

  if (online && realtimeOk) return null

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[160] flex justify-center pb-[calc(env(safe-area-inset-bottom)+6px)]"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2 rounded-full border border-amber-600/50 bg-[#221a08]/92 px-3.5 py-1.5 font-ndot text-[9px] tracking-[0.22em] text-amber-300 shadow-lg backdrop-blur">
        {online ? <Wifi size={11} aria-hidden /> : <CloudOff size={11} aria-hidden />}
        <span>
          {online ? t('extras.realtimeDown') : t('extras.offline')}
        </span>
      </div>
    </div>
  )
}

export function useShortcutsAvailable() {
  const [phase, setPhase] = useState<'app' | 'other'>(() => 'other')
  useEffect(() => {
    const unsub = useErkama.subscribe((s) => setPhase(s.phase === 'app' ? 'app' : 'other'))
    return unsub
  }, [])
  return phase === 'app'
}

const SHEETS: Array<{ keys: string; label: string }> = []

export function ShortcutsOverlay() {
  const available = useShortcutsAvailable()
  const [open, setOpen] = useState(false)
  const { t } = useI18n()

  useEffect(() => {
    if (!available) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (e.key === '?' && !typing) {
        e.preventDefault()
        setOpen((v) => !v)
      } else if (e.key === 'Escape' && open) {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [available, open])

  useEffect(() => {
    if (!available) return
  }, [available])

  if (!available) return null

  const rows: Array<[string, string]> = [
    ['?', t('shortcuts.sheet')],
    ['Ctrl / ⌘ + Shift + L', t('shortcuts.panicLock')],
    ['Esc', t('shortcuts.closeSurface')],
    ['Ctrl / ⌘ + K', t('shortcuts.search')],
    ['Enter', t('shortcuts.send')],
    ['Shift + Enter', t('shortcuts.newline')],
    ['↑ (empty field)', t('shortcuts.editLastDraft')],
    ['Scroll / ±', t('shortcuts.imageZoom')],
  ]

  return (
    <>
      <button
        type="button"
        className="fixed bottom-3 start-3 z-[150] flex h-9 w-9 items-center justify-center rounded-full border border-black/10 bg-black/70 text-white/70 backdrop-blur transition-colors hover:bg-black/85"
        onClick={() => setOpen((v) => !v)}
        aria-label={t('shortcuts.sheet')}
        title={t('shortcuts.sheet')}
      >
        <Keyboard size={15} aria-hidden />
      </button>
      {open ? (
        <div
          className="fixed inset-0 z-[280] flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('shortcuts.sheet')}
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl border border-black/8 bg-white p-5 shadow-2xl"
            style={{ background: 'rgba(255,255,255,0.98)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="font-ndot text-[10px] tracking-[0.28em] text-black/60">
                KEYBOARD SHORTCUTS
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-black/50 transition-colors hover:bg-black/5"
                aria-label={t('common.close')}
              >
                <X size={15} aria-hidden />
              </button>
            </div>
            <div className="flex flex-col gap-1.5">
              {rows.map(([k, label]) => (
                <div key={k} className="flex items-center justify-between gap-3 px-1 py-1">
                  <span className="rounded-md border border-black/10 bg-black/4 px-2 py-0.5 font-mono text-[11px] font-semibold text-black/75">
                    {k}
                  </span>
                  <span className="text-[12.5px] text-black/70">{label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}

export const SHEETS_UNUSED = SHEETS
