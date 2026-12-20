'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — shared auth-screen chrome.
// SilkGlassTopBar: the Figma-style floating glass navigation pill
// with the ucxp wordmark, plus theme + language controls. Used by
// the greeting gate and the sign-in / create-account screen so
// both first-run surfaces share one material.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Globe, Moon, Sun } from 'lucide-react'
import { useI18n, LANGUAGES } from '@/lib/i18n'
import { applyTheme, getTheme } from '@/lib/themes'

/** Light/dark switch on the auth surfaces — flips between the owner's
 *  two hero skins (NOTHING RED light ↔ SILK NIGHT dark) through the UCXP
 *  theme engine, so data-theme, base class and next-themes all stay
 *  in lock-step. Other themes remain available in Settings. */
export function ThemeToggle() {
  const [mode, setMode] = React.useState<'light' | 'dark' | null>(null)
  React.useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setMode(getTheme(document.documentElement.dataset.theme ?? 'nothing-red-inverse').mode)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [])

  if (mode === null) {
    return <span aria-hidden className="hairline block h-9 w-9" />
  }

  const isDark = mode === 'dark'
  return (
    <button
      type="button"
      aria-label="Toggle theme"
      title="Theme"
      onClick={() => {
        const next = isDark ? 'nothing-red-inverse' : 'silk-night'
        applyTheme(next)
        setMode(getTheme(next).mode)
      }}
      className="hairline grid h-9 w-9 place-items-center rounded-xl text-erk-dim transition-colors hover:text-erk"
    >
      {isDark ? (
        <Sun className="h-4 w-4" strokeWidth={1.5} />
      ) : (
        <Moon className="h-4 w-4" strokeWidth={1.5} />
      )}
    </button>
  )
}

/** Compact language switcher — globe button + native-name menu. */
export function LanguageSwitcher() {
  const { t, lang, setLang } = useI18n()
  const [open, setOpen] = React.useState(false)
  const wrapRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        aria-label={t('settings.language')}
        title={t('settings.language')}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        className="hairline grid h-9 w-9 place-items-center rounded-xl text-erk-dim transition-colors hover:text-erk"
      >
        <Globe className="h-4 w-4" strokeWidth={1.5} />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label={t('settings.language')}
          className="lg-pop absolute right-0 z-20 mt-1.5 w-44 overflow-hidden rounded-2xl border border-erk-line bg-erk-surface py-1 shadow-xl"
        >
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              type="button"
              role="menuitemradio"
              lang={l.code}
              aria-checked={lang === l.code}
              onClick={() => {
                setLang(l.code)
                setOpen(false)
              }}
              className={
                'flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12px] transition-colors ' +
                (lang === l.code
                  ? 'bg-erk-invert text-erk-invert-fg'
                  : 'text-erk hover:bg-erk/10')
              }
            >
              <span>{l.native}</span>
              {lang === l.code ? <span aria-hidden>●</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** ucxp wordmark — lowercase bold + red period, Figma footer style. */
export function Wordmark({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-baseline gap-2 select-none">
      <span
        className={
          (compact ? 'text-lg ' : 'text-xl ') +
          'font-bold tracking-tight text-erk-bright'
        }
      >
        ucxp
      </span>
      <span
        aria-hidden
        className="h-[5px] w-[5px] translate-y-[-2px] rounded-full bg-erk-red shadow-[0_0_8px_rgba(215,25,33,0.8)]"
      />
      {!compact ? (
        <span className="text-[9px] font-semibold tracking-[0.34em] text-erk-dim">
          MESSENGER
        </span>
      ) : null}
    </span>
  )
}

/** Floating glass navigation pill — the Figma "Glass navigation" bar. */
export function SilkGlassTopBar({ right }: { right?: React.ReactNode }) {
  return (
    <header className="relative z-[2] mx-auto flex w-full max-w-5xl items-center justify-between px-4 pt-4 sm:px-6 sm:pt-6">
      <div className="lg-glass-btn flex h-12 items-center gap-3 rounded-full px-5" aria-hidden={false}>
        <Wordmark />
      </div>
      <div
        className="lg-glass-btn flex h-12 items-center gap-1.5 rounded-full px-2.5"
        role="toolbar"
        aria-label="Appearance controls"
      >
        {right}
        <LanguageSwitcher />
        <ThemeToggle />
      </div>
    </header>
  )
}
