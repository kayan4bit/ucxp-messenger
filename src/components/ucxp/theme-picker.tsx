'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Theme Engine picker (REBUILT, unified design).
// Previous version used the legacy `erk-*` design system which
// had zero CSS backing — it rendered as raw unstyled HTML floating
// over the app (the "theme locker freak-out" bug). This one uses
// the real ucxp-* design language, presents as a proper modal
// (own scrim + stacking, never nested inside another modal's
// overflow:hidden card), and every swatch previews the ACTUAL
// theme tokens because the [data-theme] blocks are now real.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Check, Moon, Sun, X } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import {
  DEFAULT_THEME_ID,
  GROUP_ORDER,
  THEMES,
  applyTheme,
  getTheme,
  type ThemeDef,
} from '@/lib/themes'

const PAPER_ID = 'paper'

function ThemeCard({
  theme,
  active,
  onSelect,
}: {
  theme: ThemeDef
  active: boolean
  onSelect: (t: ThemeDef) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(theme)}
      aria-pressed={active}
      title={`${theme.name} — ${theme.blurb}`}
      className="ucxp-theme-card"
      data-active={active ? 'true' : 'false'}
      data-mode={theme.mode}
    >
      {/* live swatch: exact bg / surface / fg / accent of the skin */}
      <span className="ucxp-theme-swatch" aria-hidden="true">
        <span className="ucxp-theme-swatch-bg" style={{ background: theme.swatch[0] }} />
        <span className="ucxp-theme-swatch-fg" style={{ background: theme.swatch[1] }} />
        <span className="ucxp-theme-swatch-surface" style={{ background: theme.swatch[2] }} />
        <span className="ucxp-theme-swatch-accent" style={{ background: theme.accent }} />
        {/* mini chat preview inside the swatch */}
        <span className="ucxp-theme-bubbles" aria-hidden="true">
          <i style={{ background: theme.swatch[2], opacity: 0.9 }} />
          <i style={{ background: theme.accent, opacity: 0.28 }} />
        </span>
        {active ? (
          <span className="ucxp-theme-check">
            <Check strokeWidth={3} />
          </span>
        ) : null}
      </span>
      <span className="ucxp-theme-name">{theme.name}</span>
      <span className="ucxp-theme-blurb">{theme.blurb}</span>
    </button>
  )
}

/** 40-skin theme picker — a proper modal in the unified design. */
export function ThemePicker({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const storedThemeId = useErkama((s) => s.me?.settings.themeId)
  const [activeId, setActiveId] = React.useState<string>(storedThemeId ?? DEFAULT_THEME_ID)

  React.useEffect(() => {
    if (storedThemeId) setActiveId(storedThemeId)
  }, [storedThemeId])

  const active = getTheme(activeId)

  const select = React.useCallback(
    (t: ThemeDef) => {
      const changed = t.id !== activeId
      applyTheme(t.id) // live preview — [data-theme] token blocks cascade instantly
      setActiveId(t.id)
      if (changed) {
        useErkama.getState().updateSettings({ themeId: t.id, theme: t.mode })
        useErkama.getState().pushToast('ok', `Theme applied — ${t.name}`)
      }
    },
    [activeId],
  )

  // Escape closes the sheet.
  React.useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const counts = React.useMemo(() => {
    const m = new Map<string, number>()
    for (const th of THEMES) m.set(th.group, (m.get(th.group) ?? 0) + 1)
    return m
  }, [])

  return (
    <div
      className="ucxp-modal-root"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="ucxp-modal ucxp-theme-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.themes')}
      >
        <div className="ucxp-modal-head">
          <div className="min-w-0">
            <h2 className="ucxp-modal-title">Themes</h2>
            <p className="ucxp-theme-sub">
              {THEMES.length} skins · live preview ·{' '}
              <span data-mode={active.mode}>{active.name}</span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="ucxp-theme-quick" role="group" aria-label="Base mode">
              <button
                type="button"
                aria-pressed={active.mode === 'light'}
                data-pressed={active.mode === 'light'}
                onClick={() => select(getTheme(PAPER_ID))}
                title="Light base (Paper)"
              >
                <Sun className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-pressed={active.mode === 'dark'}
                data-pressed={active.mode === 'dark'}
                onClick={() => select(getTheme(DEFAULT_THEME_ID))}
                title="Dark base (Silk Night)"
              >
                <Moon className="size-4" aria-hidden="true" />
              </button>
            </span>
            <button type="button" className="ucxp-modal-close" onClick={onClose} aria-label="Close themes">
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="ucxp-modal-body ucxp-scroll">
          {GROUP_ORDER.map((group) => {
            const list = THEMES.filter((t) => t.group === group)
            if (list.length === 0) return null
            return (
              <section key={group} className="ucxp-theme-group" aria-label={group}>
                <div className="ucxp-theme-group-head">
                  <span className="ucxp-theme-group-title">{group}</span>
                  <span className="ucxp-theme-group-count">{counts.get(group) ?? 0}</span>
                </div>
                <div className="ucxp-theme-grid">
                  {list.map((th) => (
                    <ThemeCard key={th.id} theme={th} active={th.id === activeId} onSelect={select} />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
