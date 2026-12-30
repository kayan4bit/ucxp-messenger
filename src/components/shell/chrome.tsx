'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — shell chrome.
// Wallpaper + top bar (wordmark · pill nav · demo pill · avatar)
// + glass panel + footer strip, exactly as specified by the
// Figma frames. Shared atoms (Avatar, Toggle, Segmented,
// Slider) used across every view.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import {
  Bookmark,
  ChevronRight,
  MessageCircle,
  Phone,
  ShieldCheck,
  Diamond,
  Users,
} from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import type { PublicUser } from '@/lib/contracts'

export type ShellView = 'messages' | 'calls' | 'privacy'

/* ═══════════════════════ wallpaper ═══════════════════════ */

export function Wallpaper() {
  return (
    <div className="ucxp-wallpaper" aria-hidden>
      {/* preload + subtle drift — same exact asset from the design */}
      <img src="/wallpaper.jpg" alt="" draggable={false} />
    </div>
  )
}

/* ═══════════════════════ top bar ═══════════════════════ */

export function TopBar({
  view,
  onView,
  me,
  onAvatar,
}: {
  view: ShellView
  onView: (v: ShellView) => void
  me: (PublicUser & { accent?: string }) | null
  onAvatar: () => void
}) {
  const { t } = useI18n()
  const items: Array<{ id: ShellView; label: string; icon: React.ReactNode }> = [
    { id: 'messages', label: t('shell.messages'), icon: <MessageCircle strokeWidth={2.1} /> },
    { id: 'calls', label: t('shell.calls'), icon: <Phone strokeWidth={2.1} /> },
    { id: 'privacy', label: t('shell.privacy'), icon: <ShieldCheck strokeWidth={2.1} /> },
  ]
  return (
    <header className="ucxp-bar">
      <button
        type="button"
        className="ucxp-wordmark"
        onClick={() => onView('messages')}
        aria-label="UCXP Messenger"
      >
        <span className="ucxp-wordmark-main">ucxp</span>
        <span className="ucxp-wordmark-sub">Messenger</span>
      </button>

      <nav className="ucxp-nav" aria-label={t('shell.nav')}>
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            className={`ucxp-nav-item ${view === it.id ? 'is-active' : ''}`}
            onClick={() => onView(it.id)}
            aria-current={view === it.id ? 'page' : undefined}
          >
            <span className="ucxp-nav-ic">{it.icon}</span>
            {it.label}
          </button>
        ))}
      </nav>

      <div className="ucxp-bar-right">
        <button
          type="button"
          onClick={onAvatar}
          aria-label={t('settings.title')}
          style={{ display: 'flex', borderRadius: 999, overflow: 'hidden', cursor: 'pointer', border: 0, padding: 0, background: 'none' }}
        >
          <Avatar user={me} size={44} />
        </button>
      </div>
    </header>
  )
}

/* mobile tab bar (under 1024px — the Figma nav, compacted) */
export function TabBar({
  view,
  onView,
}: {
  view: ShellView
  onView: (v: ShellView) => void
}) {
  const { t } = useI18n()
  const items: Array<{ id: ShellView; label: string; icon: React.ReactNode }> = [
    { id: 'messages', label: t('shell.messages'), icon: <MessageCircle strokeWidth={2.1} /> },
    { id: 'calls', label: t('shell.calls'), icon: <Phone strokeWidth={2.1} /> },
    { id: 'privacy', label: t('shell.privacy'), icon: <ShieldCheck strokeWidth={2.1} /> },
  ]
  return (
    <nav className="ucxp-tabbar" aria-label={t('shell.nav')}>
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          className={`ucxp-tabbar-item ${view === it.id ? 'is-active' : ''}`}
          onClick={() => onView(it.id)}
        >
          {it.icon}
          {it.label}
        </button>
      ))}
    </nav>
  )
}

/* ═══════════════════════ footer ═══════════════════════ */

export function Footer({
  left,
  onBrand,
}: {
  left: React.ReactNode
  onBrand?: () => void
}) {
  const { t } = useI18n()
  return (
    <footer className="ucxp-foot">
      <div className="min-w-0 truncate">{left}</div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" className="ucxp-foot-brand" onClick={onBrand}>
          UCXP Messenger
        </button>
        <span className="ucxp-dot">/</span>
        {/* WRITTEN IN BLOOD — the product surface runs the Blood language
            (blood-lang.org); the playground link opens it live in-browser. */}
        <a
          className="ucxp-foot-brand"
          href="/blood"
          style={{ color: '#ff3b3b', textDecoration: 'none' }}
          title="OUR APP IS WRITTEN IN BLOOD — run it live in the playground"
        >
          WRITTEN IN BLOOD ◈
        </a>
        <span className="ucxp-dot">/</span>
        <span>{t('shell.footerRight')}</span>
      </div>
    </footer>
  )
}

/* ═══════════════════════ avatar ═══════════════════════ */

function tintFor(accent: string | null | undefined): string {
  if (!accent) return 'linear-gradient(160deg, #e8f1fb, #cfe0f4)'
  const a = accent.toLowerCase()
  return `linear-gradient(160deg, ${a}2e, ${a}5c)`
}

export function Avatar({
  user,
  size = 44,
  online,
  className = '',
}: {
  user: Pick<PublicUser, 'displayName' | 'avatar' | 'accent'> | null | undefined
  size?: number
  online?: boolean
  className?: string
}) {
  const name = user?.displayName?.trim() || '?'
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('')
  return (
    <span
      className={`ucxp-avatar ${className}`}
      style={{
        width: size,
        height: size,
        background: user?.avatar ? undefined : tintFor(user?.accent),
        fontSize: Math.max(11, Math.round(size * 0.36)),
      }}
      role="img"
      aria-label={name}
    >
      {user?.avatar ? (
         
        <img src={user.avatar} alt="" draggable={false} />
      ) : (
        initials
      )}
      {online ? <span className="ucxp-online-dot" /> : null}
    </span>
  )
}

/** Rounded-square tile for groups / system rows (exact design: #DDE9F7
 *  with the blue line-icon). */
export function TileAvatar({
  kind,
  size = 44,
}: {
  kind: 'group' | 'saved' | 'system' | 'community'
  size?: number
}) {
  const icon =
    kind === 'group' ? (
      <Users strokeWidth={2} />
    ) : kind === 'saved' ? (
      <Bookmark strokeWidth={2} />
    ) : kind === 'community' ? (
      <Diamond strokeWidth={2} />
    ) : (
      <ShieldCheck strokeWidth={2} />
    )
  return (
    <span className="ucxp-avatar ucxp-avatar-tile" style={{ width: size, height: size }}>
      {icon}
    </span>
  )
}

/* ── GROUP COMPOSITE AVATAR (WhatsApp-style) ── 2×2 grid of initial-tiles
 * for up to 4 members: 1 = single, 2 = two halves, 3 = one top + two
 * bottom, 4 = quadrant. Each tile is tinted by that member's accent and
 * shows their initials; the round container is clipped to a circle. */
function initialsOf(name: string | null | undefined): string {
  const n = (name ?? '').trim()
  if (!n) return '?'
  return n
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('')
}

export function GroupAvatar({
  members,
  size = 44,
  className = '',
}: {
  members: Array<Pick<PublicUser, 'displayName' | 'accent'>>
  size?: number
  className?: string
}) {
  const tiles = members.slice(0, 4)
  const count = tiles.length
  // grid template per member count (3 = first tile spans the top row)
  const gridStyle: React.CSSProperties =
    count <= 1
      ? { gridTemplateColumns: '1fr', gridTemplateRows: '1fr' }
      : count === 2
        ? { gridTemplateColumns: '1fr 1fr', gridTemplateRows: '1fr' }
        : { gridTemplateColumns: '1fr 1fr', gridTemplateRows: '1fr 1fr' }
  // bigger type for composites with fewer tiles
  const fontScale = count <= 1 ? 0.36 : count === 2 ? 0.3 : 0.24
  const fontSize = Math.max(9, Math.round(size * fontScale))
  if (count === 0) {
    return (
      <span
        className={`ucxp-group-avatar ${className}`}
        style={{ ...gridStyle, width: size, height: size }}
        aria-hidden
      >
        <span className="ucxp-ga-tile" style={{ fontSize, background: 'var(--tile)' }}>
          ?
        </span>
      </span>
    )
  }
  return (
    <span
      className={`ucxp-group-avatar ${className}`}
      style={{ ...gridStyle, width: size, height: size, fontSize }}
      role="img"
      aria-label={members.map((m) => m.displayName).join(', ')}
    >
      {tiles.map((m, i) => (
        <span
          key={m.displayName + i}
          className="ucxp-ga-tile"
          style={{
            fontSize,
            background: tintFor(m.accent),
            ...(count === 3 && i === 0 ? { gridColumn: '1 / span 2' } : null),
          }}
        >
          {initialsOf(m.displayName)}
        </span>
      ))}
    </span>
  )
}

/* ═══════════════════════ controls ═══════════════════════ */

export function Toggle({
  on,
  onChange,
  disabled,
  label,
}: {
  on: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={`ucxp-toggle ${on ? 'is-on' : ''}`}
      onClick={() => onChange(!on)}
    />
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T
  options: Array<{ id: T; label: string }>
  onChange: (v: T) => void
  ariaLabel: string
}) {
  return (
    <div className="ucxp-seg" role="tablist" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          className={`ucxp-seg-item ${value === o.id ? 'is-active' : ''}`}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Slider({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  ariaLabel,
}: {
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (v: number) => void
  ariaLabel: string
}) {
  const pct = ((value - min) / (max - min)) * 100
  const ref = React.useRef<HTMLDivElement>(null)
  const dragging = React.useRef(false)

  const setFromClientX = React.useCallback(
    (clientX: number) => {
      const el = ref.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
      const raw = min + ratio * (max - min)
      onChange(Math.round(raw / step) * step)
    },
    [min, max, step, onChange],
  )

  React.useEffect(() => {
    const move = (e: PointerEvent) => {
      if (dragging.current) setFromClientX(e.clientX)
    }
    const up = () => {
      dragging.current = false
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [setFromClientX])

  return (
    <div
      ref={ref}
      className="ucxp-slider"
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onPointerDown={(e) => {
        dragging.current = true
        setFromClientX(e.clientX)
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown')
          onChange(Math.max(min, value - step))
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp')
          onChange(Math.min(max, value + step))
      }}
    >
      <span className="ucxp-slider-track" />
      <span className="ucxp-slider-fill" style={{ width: `${pct}%` }} />
      <span className="ucxp-slider-knob" style={{ left: `${pct}%` }} />
    </div>
  )
}

export { ChevronRight }
