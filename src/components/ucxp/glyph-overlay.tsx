'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Glyph Interface overlay (web simulation).
// Nothing OS back-panel LED strips on the right edge, driven by
// the store's transient glyph state. Purely visual, non-blocking.
// ─────────────────────────────────────────────────────────────

import { useErkama } from '@/lib/store'
import type { GlyphPattern } from '@/lib/contracts'

const HEIGHTS = [120, 180, 90, 220, 90, 140]

/** Stagger (ms) between strips per pattern. */
const STAGGER: Record<GlyphPattern, number> = {
  pulse: 90,
  cylon: 120,
  heartbeat: 60,
  confirm: 90,
}

export default function GlyphOverlay() {
  const glyph = useErkama((s) => s.glyph)
  if (!glyph) return null

  const { pattern, ts } = glyph
  const className = 'glyph-strip glyph-anim-' + pattern

  return (
    <div
      key={`${pattern}-${ts}`}
      className="pointer-events-none fixed inset-0 z-[80]"
      aria-hidden
    >
      {/* subtle radial glow behind the strip cluster */}
      <div
        className="absolute right-0 top-1/2 h-[420px] w-[240px] -translate-y-1/2 opacity-10"
        style={{
          background:
            'radial-gradient(ellipse at right center, var(--erk-shadow), transparent 65%)',
        }}
      />

      <div className="absolute right-5 top-1/2 flex -translate-y-1/2 flex-col items-end gap-1.5">
        {/* pattern label — vertical ndot micro-type */}
        <span className="font-ndot pb-1 text-[8px] tracking-[0.2em] text-erk-dim [writing-mode:vertical-rl]">
          {'[GLYPH::' + pattern.toUpperCase() + ']'}
        </span>

        {HEIGHTS.map((h, i) => (
          <div
            key={i}
            className={className + (i >= 3 ? ' hidden sm:block' : '')}
            style={{
              height: h,
              animationDelay: `${i * STAGGER[pattern]}ms`,
              ...(pattern === 'confirm'
                ? { animationDuration: '0.55s', animationIterationCount: 3 }
                : {}),
            }}
          />
        ))}
      </div>
    </div>
  )
}
