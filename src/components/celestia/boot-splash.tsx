'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Celestia boot splash.
// macOS-style launch sequence: aurora glow, liquid logo, engine
// init steps (Wire cryptobox boot) trickle in as they resolve.
// ─────────────────────────────────────────────────────────────

import { motion } from 'framer-motion'

export function BootSplash({ error }: { error?: string | null }) {
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-8 bg-background">
      {/* aurora field */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div className="animate-aurora-drift absolute -top-32 -left-32 size-[480px] rounded-full bg-[#c9b8ff]/50 blur-[120px]" />
        <div className="animate-aurora-drift absolute top-1/3 -right-24 size-[420px] rounded-full bg-[#ffcfe0]/50 blur-[120px] [animation-delay:-10s]" />
        <div className="animate-aurora-drift absolute -bottom-32 left-1/4 size-[380px] rounded-full bg-[#ffe6bd]/50 blur-[120px] [animation-delay:-20s]" />
      </div>

      <motion.div
        initial={{ scale: 0.8, opacity: 0, filter: 'blur(8px)' }}
        animate={{ scale: 1, opacity: 1, filter: 'blur(0px)' }}
        transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        className="relative flex size-24 items-center justify-center rounded-3xl bg-linear-to-br from-[#b7a5ff] via-[#cfb6ff] to-[#ffb6d5] shadow-[0_20px_60px_-15px_rgba(150,120,255,0.55)]"
      >
        <svg viewBox="0 0 48 48" className="size-12" aria-hidden>
          <path
            d="M10 12c6 10 10 14 14 24M38 12c-6 10-10 14-14 24"
            stroke="white"
            strokeWidth="5"
            strokeLinecap="round"
            fill="none"
          />
        </svg>
      </motion.div>

      <div className="relative text-center">
        <h1 className="text-xl font-semibold tracking-[0.22em] text-foreground/80">UCXP MESSENGER</h1>
        <p className="mt-2 text-[11px] font-medium tracking-[0.3em] text-foreground/40">
          {error ? 'ENGINE ERROR' : 'WIRE ENGINE · BOOTING'}
        </p>
        {error ? (
          <p className="mx-auto mt-3 max-w-xs rounded-xl bg-red-50 px-4 py-2 text-xs text-red-600">{error}</p>
        ) : (
          <div className="mt-5 flex items-center justify-center gap-1.5" aria-hidden>
            <span className="animate-typing-dot size-1.5 rounded-full bg-foreground/40" />
            <span className="animate-typing-dot size-1.5 rounded-full bg-foreground/40 [animation-delay:0.2s]" />
            <span className="animate-typing-dot size-1.5 rounded-full bg-foreground/40 [animation-delay:0.4s]" />
          </div>
        )}
      </div>
    </div>
  )
}
