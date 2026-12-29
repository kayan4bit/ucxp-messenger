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
import type { Dict } from './dicts/en'

// ── AUD-PERF: lazy dictionaries ──────────────────────────────
// All 22 locale dicts used to be STATICALLY imported (~1MB of TS source),
// so every route — /chat, /signin, marketing — shipped every language on
// every first load (~150-250KB gz). 'en' stays static (it is the fallback
// every lookup needs synchronously); the other 21 load on demand when a
// non-English preference is adopted. Until a dict lands, t() falls back to
// English (the existing fallback chain), then the provider re-renders once
// the dictionary arrives.
const DICT_LOADERS: Record<Exclude<Lang, 'en'>, () => Promise<{ [k: string]: string }>> = {
  nl: () => import('./dicts/nl').then((m) => m.nl),
  de: () => import('./dicts/de').then((m) => m.de),
  tr: () => import('./dicts/tr').then((m) => m.tr),
  ar: () => import('./dicts/ar').then((m) => m.ar),
  ru: () => import('./dicts/ru').then((m) => m.ru),
  fr: () => import('./dicts/fr').then((m) => m.fr),
  es: () => import('./dicts/es').then((m) => m.es),
  pt: () => import('./dicts/pt').then((m) => m.pt),
  it: () => import('./dicts/it').then((m) => m.it),
  pl: () => import('./dicts/pl').then((m) => m.pl),
  uk: () => import('./dicts/uk').then((m) => m.uk),
  hi: () => import('./dicts/hi').then((m) => m.hi),
  zh: () => import('./dicts/zh').then((m) => m.zh),
  ja: () => import('./dicts/ja').then((m) => m.ja),
  ko: () => import('./dicts/ko').then((m) => m.ko),
  id: () => import('./dicts/id').then((m) => m.id),
  vi: () => import('./dicts/vi').then((m) => m.vi),
  sw: () => import('./dicts/sw').then((m) => m.sw),
  he: () => import('./dicts/he').then((m) => m.he),
  fa: () => import('./dicts/fa').then((m) => m.fa),
  ur: () => import('./dicts/ur').then((m) => m.ur),
}

const dictLoadedListeners = new Set<() => void>()
const pendingDicts = new Map<Lang, Promise<void>>()

/** Kick the (single-flight) dynamic load for a non-English language. */
function ensureDict(lang: Lang): Promise<void> {
  if (lang === 'en') return Promise.resolve()
  const pending = pendingDicts.get(lang)
  if (pending) return pending
  const p = DICT_LOADERS[lang as Exclude<Lang, 'en'>]()
    .then((dict) => {
      LOOKUPS[lang] = { ...dict } as Record<string, string>
      for (const fn of dictLoadedListeners) fn()
    })
    .catch(() => {
      /* load failed — English fallback stays active for this session */
    })
  pendingDicts.set(lang, p)
  return p
}

export type Lang =
  | 'en' | 'nl' | 'de' | 'tr' | 'ar' | 'ru'
  | 'fr' | 'es' | 'pt' | 'it'
  | 'pl' | 'uk' | 'hi' | 'zh'
  | 'ja' | 'ko' | 'id' | 'vi'
  | 'sw' | 'he' | 'fa' | 'ur'

// To add a language (e.g. 'es' Spanish, 'fr' French):
//   1. extend the Lang union above,
//   2. append an entry to LANGUAGES below (dir: 'rtl' only for RTL
//      scripts — 'he', 'fa', 'ur' …),
//   3. create src/lib/i18n/dicts/<code>.ts typed as Dict (the
//      Dict type makes TypeScript fail the build until every key
//      of the English source dictionary is present),
//   4. register the dict loader in DICT_LOADERS below,
//   5. add a settings.<code> native-name key to every dictionary.
export const LANGUAGES: { code: Lang; label: string; native: string; dir: 'ltr' | 'rtl' }[] = [
  { code: 'en', label: 'English', native: 'English', dir: 'ltr' },
  { code: 'nl', label: 'Dutch', native: 'Nederlands', dir: 'ltr' },
  { code: 'de', label: 'German', native: 'Deutsch', dir: 'ltr' },
  { code: 'tr', label: 'Turkish', native: 'Türkçe', dir: 'ltr' },
  { code: 'ar', label: 'Arabic', native: 'العربية', dir: 'rtl' },
  { code: 'ru', label: 'Russian', native: 'Русский', dir: 'ltr' },
  { code: 'fr', label: 'French', native: 'Français', dir: 'ltr' },
  { code: 'es', label: 'Spanish', native: 'Español', dir: 'ltr' },
  { code: 'pt', label: 'Portuguese', native: 'Português', dir: 'ltr' },
  { code: 'it', label: 'Italian', native: 'Italiano', dir: 'ltr' },
  { code: 'pl', label: 'Polish', native: 'Polski', dir: 'ltr' },
  { code: 'uk', label: 'Ukrainian', native: 'Українська', dir: 'ltr' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी', dir: 'ltr' },
  { code: 'zh', label: 'Chinese', native: '中文', dir: 'ltr' },
  { code: 'ja', label: 'Japanese', native: '日本語', dir: 'ltr' },
  { code: 'ko', label: 'Korean', native: '한국어', dir: 'ltr' },
  { code: 'id', label: 'Indonesian', native: 'Bahasa Indonesia', dir: 'ltr' },
  { code: 'vi', label: 'Vietnamese', native: 'Tiếng Việt', dir: 'ltr' },
  { code: 'sw', label: 'Swahili', native: 'Kiswahili', dir: 'ltr' },
  { code: 'he', label: 'Hebrew', native: 'עברית', dir: 'rtl' },
  { code: 'fa', label: 'Persian', native: 'فارسی', dir: 'rtl' },
  { code: 'ur', label: 'Urdu', native: 'اردو', dir: 'rtl' },
]

const STORAGE_KEY = 'ucxp.lang'
/** Fired on window by setLangPref; detail = { lang: Lang }. */
const LANG_EVENT = 'ucxp:lang'

const EN_LOOKUP: Record<string, string> = { ...en }
// Non-English lookups start EMPTY and fill when the lazy dict lands —
// t() falls back to English in the meantime.
const LOOKUPS: Record<Lang, Record<string, string>> = {
  en: EN_LOOKUP,
  nl: {},
  de: {},
  tr: {},
  ar: {},
  ru: {},
  fr: {},
  es: {},
  pt: {},
  it: {},
  pl: {},
  uk: {},
  hi: {},
  zh: {},
  ja: {},
  ko: {},
  id: {},
  vi: {},
  sw: {},
  he: {},
  fa: {},
  ur: {},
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
  // Bumped when a lazy dictionary lands so translated UI replaces the
  // English fallback without a language re-select.
  const [dictVersion, setDictVersion] = useState(0)

  // Adopt the persisted preference (microtask, post-hydration).
  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      const stored = readStoredLang()
      if (stored) {
        currentLang = stored
        setLangState(stored)
        void ensureDict(stored)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Load the dictionary whenever the active language changes, and
  // re-render when ANY dictionary finishes loading.
  useEffect(() => {
    if (lang !== 'en') void ensureDict(lang)
  }, [lang])
  useEffect(() => {
    const onLoad = () => setDictVersion((v) => v + 1)
    dictLoadedListeners.add(onLoad)
    return () => {
      dictLoadedListeners.delete(onLoad)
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
    // dictVersion is a render trigger only — a dict landing means newly
    // available translations, so the t() closure must be rebuilt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, setLang, dictVersion])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n() must be used inside <I18nProvider>')
  return ctx
}
