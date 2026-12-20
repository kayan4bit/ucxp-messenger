'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — END OF LIFE BLOCK (owner-ordered sunset gate).
// The project is sunsetting on 30-11-2026. This screen replaces
// the ENTIRE application on every surface: no exit, no dismissal,
// no acknowledge flow, no reopen control — just the message and
// the project epitaph. Reverting is a single constant flip
// (SUNSET_EOL in src/app/page.tsx).
// ─────────────────────────────────────────────────────────────

import { NDotText, DotRule } from './primitives'

export default function FinalGoodbyeOverlay() {
  return (
    <main
      className="dot-grid-bg flex min-h-dvh flex-col items-center justify-center bg-black px-6 py-12 text-center"
      aria-label="UCXP Messenger — end of life notice"
    >
      <div className="w-full max-w-2xl">
        <p className="font-ndot text-[10px] tracking-[0.5em] text-erk-red erk-blink">
          END OF LIFE
        </p>

        <NDotText
          className="mt-8 block text-[20px] leading-relaxed text-white sm:text-[26px]"
          weight={700}
        >
          WE ARE SUNSETTING UCXP MESSENGER ON 30-11-2026.
        </NDotText>

        <DotRule className="my-10 opacity-50" />

        <p className="font-ndot text-[12px] tracking-[0.35em] text-erk-dim">
          2019–2026. UCXP Project.
        </p>
      </div>
    </main>
  )
}
