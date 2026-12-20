'use client'

// ─────────────────────────────────────────────────────────────
// THEMES SHOWCASE
//
// Renders the REAL skin registry (src/lib/themes.ts) — every swatch,
// name and blurb below is read from the same data the in-app picker
// uses, so this section cannot drift from the product. Selecting a
// skin repaints the preview mock with that skin's own bg / fg /
// surface / accent values.
// ─────────────────────────────────────────────────────────────

import { useMemo, useState } from 'react'
import { GROUP_ORDER, THEMES, type ThemeDef } from '@/lib/themes'
import s from '@/components/marketing/themes.module.css'

function ThemeChip({
  theme,
  active,
  onSelect,
}: {
  theme: ThemeDef
  active: boolean
  onSelect: () => void
}) {
  const [bg, fg, surface] = theme.swatch
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className={`${s.chip} ${active ? s.chipActive : ''}`}
      style={{ background: bg, color: fg, boxShadow: active ? `0 0 0 2px ${theme.accent}` : undefined }}
    >
      <span className={s.chipTop}>
        <span className={s.chipName}>{theme.name}</span>
        <span className={s.chipDot} style={{ background: theme.accent }} aria-hidden="true" />
      </span>
      <span className={s.chipSwatches} aria-hidden="true">
        <span style={{ background: surface }} />
        <span style={{ background: theme.accent }} />
      </span>
      <span className={s.chipBlurb}>{theme.blurb}</span>
    </button>
  )
}

export default function ThemesShowcase() {
  const groups = useMemo(
    () => GROUP_ORDER.filter((group) => THEMES.some((theme) => theme.group === group)),
    [],
  )
  const [group, setGroup] = useState<(typeof GROUP_ORDER)[number]>(groups[0])
  const [selectedId, setSelectedId] = useState<string>(
    THEMES.find((theme) => theme.id === 'silk-night')?.id ?? THEMES[0].id,
  )

  const visible = THEMES.filter((theme) => theme.group === group)
  const selected = THEMES.find((theme) => theme.id === selectedId) ?? THEMES[0]
  const [bg, fg, surface] = selected.swatch

  return (
    <div className={s.wrap}>
      <div className={s.grid}>
        <div>
          <div className={s.tabs} role="tablist" aria-label="Theme groups">
            {groups.map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={group === name}
                onClick={() => setGroup(name)}
                className={`${s.tab} ${group === name ? s.tabActive : ''}`}
              >
                {name}
              </button>
            ))}
          </div>

          <div className={s.chips} role="tabpanel">
            {visible.map((theme) => (
              <ThemeChip
                key={theme.id}
                theme={theme}
                active={theme.id === selected.id}
                onSelect={() => setSelectedId(theme.id)}
              />
            ))}
          </div>

          <p className={s.counter}>
            <strong>{THEMES.length}</strong> skins ·{' '}
            {groups.map((name) => `${THEMES.filter((t) => t.group === name).length} ${name.toLowerCase()}`).join(' · ')}
          </p>
        </div>

        {/* Live preview painted with the selected skin's own tokens. */}
        <div className={s.previewColumn}>
          <div
            className={s.preview}
            style={{ background: bg, color: fg, boxShadow: `0 40px 90px -50px ${selected.accent}` }}
          >
            <div className={s.previewBar}>
              <span className={s.previewAvatar} style={{ background: selected.accent }} aria-hidden="true" />
              <div>
                <p className={s.previewName}>Ada Okafor</p>
                <p className={s.previewMeta} style={{ color: selected.accent }}>
                  ONLINE · E2EE
                </p>
              </div>
              <span className={s.previewBadge} style={{ borderColor: selected.accent, color: selected.accent }}>
                {selected.mode}
              </span>
            </div>

            <div className={s.previewThread}>
              <span className={s.divider} aria-hidden="true">
                <span className={s.dividerLabel}>Today</span>
              </span>
              <p className={s.bubbleIn} style={{ background: surface }}>
                Keys stay on the device. The relay only ever sees ciphertext.
              </p>
              <p className={s.bubbleOut} style={{ background: selected.accent, color: '#fff' }}>
                Then this skin is pure preference — not security.
              </p>
              <p className={s.bubbleIn} style={{ background: surface, opacity: 0.75 }}>
                Correct. Same crypto, another coat of paint.
              </p>
              <span className={s.typing} style={{ background: surface, color: fg }} aria-label="Ada is typing">
                <i />
                <i />
                <i />
              </span>
            </div>

            <div className={s.previewComposer} style={{ background: surface }}>
              <span style={{ opacity: 0.55 }}>Message · burns in 1h</span>
              <span className={s.previewSend} style={{ background: selected.accent }} aria-hidden="true" />
            </div>
          </div>
          <p className={s.previewCaption}>
            {selected.name} — {selected.blurb}
          </p>
        </div>
      </div>
    </div>
  )
}
