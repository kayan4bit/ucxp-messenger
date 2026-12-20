'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — Theme Engine picker panel.
// Embeddable settings panel (not a route): 40 skins grouped by
// family, live preview on click, base light/dark quick-toggle.
// Persists via store.updateSettings({ themeId, theme }) — the
// html[data-theme] token blocks in globals.css do the rest.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Check, Moon, Sun, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useErkama } from '@/lib/store'
import {
  DotRule,
  ErkBadge,
  ErkButton,
  ErkSectionTitle,
  NDotText,
} from '@/components/ucxp/primitives'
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
      title={`[${theme.name}] ${theme.blurb}`}
      className={cn(
        'relative flex min-h-[44px] flex-col gap-2 border p-2.5 text-left transition-all duration-150',
        'focus-visible:outline-none focus-visible:border-erk-red focus-visible:shadow-[0_0_0_1px_var(--erk-red)]',
        active
          ? 'border-erk-red shadow-[0_0_0_1px_var(--erk-red)]'
          : 'border-erk-line hover:bg-erk/5 hover:scale-[1.02] active:scale-[0.99]',
      )}
    >
      {/* swatch trio [bg · surface · fg] + accent tail */}
      <span
        className="flex h-7 w-full overflow-hidden border border-erk-line"
        aria-hidden="true"
      >
        <span className="h-full flex-1" style={{ background: theme.swatch[0] }} />
        <span className="h-full w-3.5" style={{ background: theme.swatch[2] }} />
        <span className="h-full w-3.5" style={{ background: theme.swatch[1] }} />
        <span className="h-full w-2" style={{ background: theme.accent }} />
      </span>

      <span className="flex w-full items-center justify-between gap-1.5">
        <NDotText weight={700} className="truncate text-[10px] tracking-[0.08em] text-erk">
          {theme.name}
        </NDotText>
        <span className="flex shrink-0 items-center gap-1.5">
          {active ? <Check className="size-3.5 text-erk-red" aria-hidden="true" /> : null}
          <span
            className="inline-block h-[5px] w-[5px] border border-erk-line"
            style={{ background: theme.mode === 'dark' ? '#ffffff' : '#000000' }}
            aria-hidden="true"
          />
        </span>
      </span>

      <span className="font-ndot block truncate text-[10px] leading-[12px] tracking-[0.1em] text-erk-dim">
        {theme.blurb}
      </span>

      {active ? (
        <span className="absolute right-1.5 top-1.5">
          <ErkBadge tone="red">[ACTIVE]</ErkBadge>
        </span>
      ) : null}
    </button>
  )
}

/** 40-skin theme picker — self-contained panel for the settings sheet. */
export function ThemePicker({ onclose }: { onclose?: () => void }) {
  const storedThemeId = useErkama((s) => s.me?.settings.themeId)
  const [activeId, setActiveId] = React.useState<string>(
    storedThemeId ?? DEFAULT_THEME_ID,
  )

  React.useEffect(() => {
    if (storedThemeId) setActiveId(storedThemeId)
  }, [storedThemeId])

  const active = getTheme(activeId)

  const select = React.useCallback(
    (t: ThemeDef) => {
      const changed = t.id !== activeId
      // live preview first — token blocks cascade instantly
      applyTheme(t.id)
      setActiveId(t.id)
      if (changed) {
        useErkama
          .getState()
          .updateSettings({ themeId: t.id, theme: t.mode })
        useErkama.getState().pushToast('ok', `THEME APPLIED :: ${t.name}`)
      }
    },
    [activeId],
  )

  return (
    <div className="erk-fade-up hairline bg-erk-surface">
      {/* header — engine title, count, active skin */}
      <div className="flex items-start justify-between gap-3 border-b border-erk-line px-4 py-3">
        <div className="min-w-0">
          <NDotText weight={900} className="block text-[12px] tracking-[0.22em] text-erk-bright">
            [THEME ENGINE::{THEMES.length} SKINS]
          </NDotText>
          <NDotText weight={400} className="mt-1.5 block text-[9px] tracking-[0.18em] text-erk-dim">
            [ACTIVE::{active.name}] · {THEMES.length}/{THEMES.length} LOADED · LIVE PREVIEW
          </NDotText>
        </div>
        {onclose ? (
          <button
            type="button"
            onClick={onclose}
            aria-label="CLOSE THEME PICKER"
            className="font-ndot flex h-7 w-7 shrink-0 items-center justify-center border border-erk-line text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* base mode quick-toggle — paper vs default OLED black */}
      <div className="flex items-center justify-between gap-3 border-b border-erk-line px-4 py-2.5">
        <NDotText weight={700} className="text-[10px] tracking-[0.28em] text-erk-dim">
          [BASE MODE]
        </NDotText>
        <div className="flex items-center gap-2">
          <ErkButton
            size="sm"
            variant={active.mode === 'light' ? 'primary' : 'ghost'}
            aria-pressed={active.mode === 'light'}
            onClick={() => select(getTheme(PAPER_ID))}
          >
            <Sun className="size-3.5" aria-hidden="true" />
            LIGHT
          </ErkButton>
          <ErkButton
            size="sm"
            variant={active.mode === 'dark' ? 'primary' : 'ghost'}
            aria-pressed={active.mode === 'dark'}
            onClick={() => select(getTheme(DEFAULT_THEME_ID))}
          >
            <Moon className="size-3.5" aria-hidden="true" />
            DARK
          </ErkButton>
        </div>
      </div>

      {/* grouped skin grid */}
      <div className="max-h-[70vh] overflow-y-auto erk-scroll px-4 pb-5 pt-4">
        {GROUP_ORDER.map((group) => {
          const list = THEMES.filter((t) => t.group === group)
          if (list.length === 0) return null
          return (
            <section key={group} className="mb-6 last:mb-0" aria-label={group}>
              <ErkSectionTitle
                right={
                  <span className="font-ndot text-[9px] tracking-[0.12em] text-erk-dim">
                    [{String(list.length).padStart(2, '0')}]
                  </span>
                }
              >
                {group}
              </ErkSectionTitle>
              <DotRule className="mb-3" />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {list.map((t) => (
                  <ThemeCard key={t.id} theme={t} active={t.id === activeId} onSelect={select} />
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
