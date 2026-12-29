'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — LIST & THREAD STATES (new, 2026-12-30 polish wave)
//
// The conversation list's empty/no-match states used to be bare inline
// <p> tags, and there were NO skeleton loaders anywhere — the roster
// opened blank then popped in. This file is the single polished home
// for those states:
//
//   <ListSkeleton />   5 shimmer rows shown while conversations load
//   <ListEmpty />      icon + title + sub-line for genuinely empty lists
//
// Both are pure presentational components: token colors only, so they
// render correctly across all 40 skins (light and dark).
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { MessageCircle, SearchX } from 'lucide-react'

/** Five glass skeleton rows — matches the real row's shape (avatar, two
 *  text lines, chevron) so the list never "jumps" when data lands. */
export function ListSkeleton() {
  return (
    <div aria-hidden style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 6px' }}>
      {Array.from({ length: 5 }).map((_, i) => (
        <div
          key={i}
          className="erk-shimmer"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '10px 10px',
            borderRadius: 16,
            background: 'var(--card)',
            opacity: 1 - i * 0.13,
          }}
        >
          <span
            className="animate-pulse"
            style={{ width: 44, height: 44, borderRadius: 999, background: 'var(--tile)', flexShrink: 0 }}
          />
          <span style={{ display: 'flex', flexDirection: 'column', gap: 7, flex: 1, minWidth: 0 }}>
            <span className="animate-pulse" style={{ width: '38%', height: 12, borderRadius: 6, background: 'var(--tile)' }} />
            <span className="animate-pulse" style={{ width: '72%', height: 10, borderRadius: 5, background: 'var(--tile)' }} />
          </span>
        </div>
      ))}
    </div>
  )
}

/** Polished empty state — icon plate + title + sub-line. Replaces the
 *  bare <p> the list used to render. */
export function ListEmpty({
  title,
  sub,
  variant = 'empty',
}: {
  title: string
  sub?: string
  variant?: 'empty' | 'no-match'
}) {
  const Icon = variant === 'no-match' ? SearchX : MessageCircle
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 8,
        padding: '38px 18px 30px',
        textAlign: 'center',
      }}
    >
      <span
        aria-hidden
        style={{
          width: 52,
          height: 52,
          borderRadius: 999,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'color-mix(in srgb, var(--blue) 10%, transparent)',
          color: 'var(--blue)',
          marginBottom: 2,
        }}
      >
        <Icon strokeWidth={1.9} style={{ width: 24, height: 24 }} />
      </span>
      <p style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: 'var(--ink)' }}>{title}</p>
      {sub ? (
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: 'var(--muted)', maxWidth: 260 }}>
          {sub}
        </p>
      ) : null}
    </div>
  )
}
