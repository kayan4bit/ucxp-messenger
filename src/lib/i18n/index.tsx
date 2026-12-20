'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — i18n engine (zero dependencies).
//
// · I18nProvider/useI18n  → React surface ('use client').
// · getLang()/setLangPref → imperative surface for non-React
//   modules (the zustand store) — same localStorage key, plus a
//   'ucxp:lang' window CustomEvent so stores can re-render on
//   language switches.
// · t(key, vars)          → {{var}} interpolation; falls back to
//   the English dict, then to the key itself.
//
// Persistence: localStorage 'ucxp.lang'. Default: 'en'.
// The stored preference is adopted in a microtask AFTER mount so
// server HTML and first client render match (no hydration
// mismatch). <html lang/dir> are applied on mount and on every
// change.
// ─────────────────────────────────────────────────────────────

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { en } from './dicts/en'
import { nl } from './dicts/nl'
import { de } from './dicts/de'
import { tr } from './dicts/tr'
import { ar } from './dicts/ar'
import { ru } from './dicts/ru'
import type { Dict } from './dicts/en'

export type Lang = 'en' | 'nl' | 'de' | 'tr' | 'ar' | 'ru'

// To add a language (e.g. 'es' Spanish, 'fr' French):
//   1. extend the Lang union above,
//   2. append an entry to LANGUAGES below (dir: 'rtl' only for RTL
//      scripts — 'he', 'fa', 'ur' …),
//   3. create src/lib/i18n/dicts/<code>.ts typed as Dict (the
//      Dict type makes TypeScript fail the build until every key
//      of the English source dictionary is present),
//   4. register the dict in DICTS/LOOKUPS below,
//   5. add a settings.<code> native-name key to every dictionary.
export const LANGUAGES: { code: Lang; label: string; native: string; dir: 'ltr' | 'rtl' }[] = [
  { code: 'en', label: 'English', native: 'English', dir: 'ltr' },
  { code: 'nl', label: 'Dutch', native: 'Nederlands', dir: 'ltr' },
  { code: 'de', label: 'German', native: 'Deutsch', dir: 'ltr' },
  { code: 'tr', label: 'Turkish', native: 'Türkçe', dir: 'ltr' },
  { code: 'ar', label: 'Arabic', native: 'العربية', dir: 'rtl' },
  { code: 'ru', label: 'Russian', native: 'Русский', dir: 'ltr' },
]

const STORAGE_KEY = 'ucxp.lang'
/** Fired on window by setLangPref; detail = { lang: Lang }. */
const LANG_EVENT = 'ucxp:lang'

const DICTS: Record<Lang, Dict> = { en, nl, de, tr, ar, ru }

// t() is fully dynamic (string keys), so lookups go through plain
// string-indexed records. The typed dicts above remain the
// compile-time contract; these are just runtime views of them.
const EN_LOOKUP: Record<string, string> = { ...en }
const LOOKUPS: Record<Lang, Record<string, string>> = {
  en: EN_LOOKUP,
  nl: { ...nl },
  de: { ...de },
  tr: { ...tr },
  ar: { ...ar },
  ru: { ...ru },
}

function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && value in LOOKUPS
}

function dirFor(lang: Lang): 'ltr' | 'rtl' {
  return LANGUAGES.find((l) => l.code === lang)?.dir ?? 'ltr'
}

// ── imperative surface (for the zustand store & other modules) ──

let currentLang: Lang = 'en'
let hydrated = false

function readStoredLang(): Lang | null {
  if (typeof window === 'undefined') return null
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return isLang(stored) ? stored : null
  } catch {
    return null
  }
}

/** Lazy one-time hydration of the module-level preference. */
function hydrateCurrentLang(): void {
  if (hydrated || typeof window === 'undefined') return
  hydrated = true
  const stored = readStoredLang()
  if (stored) currentLang = stored
}

/** Current language — imperative read for non-React modules. */
export function getLang(): Lang {
  hydrateCurrentLang()
  return currentLang
}

/**
 * Imperative write for non-React modules: persists 'ucxp.lang',
 * applies <html lang/dir> and dispatches the 'ucxp:lang' window
 * CustomEvent (detail: { lang }) so stores can listen.
 */
export function setLangPref(lang: Lang): void {
  currentLang = lang
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, lang)
  } catch {
    /* storage unavailable — preference lives in memory only */
  }
  document.documentElement.lang = lang
  document.documentElement.dir = dirFor(lang)
  window.dispatchEvent(new CustomEvent(LANG_EVENT, { detail: { lang } }))
}

// ── translation core ───────────────────────────────────────

function translate(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  const raw = LOOKUPS[lang][key] ?? EN_LOOKUP[key] ?? key
  if (!vars) return raw
  return raw.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (match, name: string) => {
    const value = vars[name]
    return value === undefined ? match : String(value)
  })
}

// ── React surface ──────────────────────────────────────────

export interface I18nContextValue {
  lang: Lang
  setLang: (lang: Lang) => void
  t: (key: string, vars?: Record<string, string | number>) => string
  dir: 'ltr' | 'rtl'
  isRTL: boolean
}

const I18nContext = createContext<I18nContextValue | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  // REQUIRED default: 'en' — the stored preference is adopted after
  // mount (microtask) so SSR markup and first client render match.
  const [lang, setLangState] = useState<Lang>('en')

  // Adopt the persisted preference (microtask, post-hydration).
  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      const stored = readStoredLang()
      if (stored) {
        currentLang = stored
        setLangState(stored)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Apply lang + dir to <html> on mount AND on every change.
  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = dirFor(lang)
  }, [lang])

  // Follow imperative setLangPref() calls (stores switching language).
  useEffect(() => {
    const onLangEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ lang: Lang }>).detail
      if (detail && isLang(detail.lang)) setLangState(detail.lang)
    }
    window.addEventListener(LANG_EVENT, onLangEvent)
    return () => window.removeEventListener(LANG_EVENT, onLangEvent)
  }, [])

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    setLangPref(next) // persist + apply <html> attrs + notify listeners
  }, [])

  const value = useMemo<I18nContextValue>(() => {
    const dir = dirFor(lang)
    return {
      lang,
      setLang,
      t: (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars),
      dir,
      isRTL: dir === 'rtl',
    }
  }, [lang, setLang])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n() must be used inside <I18nProvider>')
  return ctx
}
