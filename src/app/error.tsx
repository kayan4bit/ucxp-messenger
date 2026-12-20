'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — route-segment error boundary (App Router).
// Renders INSIDE the root layout, so globals.css + the erk tokens
// are available. RELOAD hard-reloads the document; TRY AGAIN
// re-mounts the failed segment via reset().
// ─────────────────────────────────────────────────────────────

export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="dot-grid-bg flex min-h-dvh flex-col items-center justify-center gap-6 bg-[#0B0B0C] px-6 text-center">
      <span className="font-ndot text-[9px] tracking-[0.3em] text-white/40">
        [SYS::FAULT::SEGMENT]
      </span>
      <h1 className="font-ndot text-xl font-black tracking-[0.3em] text-white">
        SOMETHING BROKE
      </h1>
      <pre className="max-w-lg overflow-x-auto border border-erk-red/40 bg-[#140708] px-4 py-3 text-left font-mono text-[11px] leading-relaxed text-erk-red">
        {error?.message || 'UNKNOWN RUNTIME FAULT'}
      </pre>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="font-ndot border border-white/30 px-4 py-2 text-[9px] tracking-[0.25em] text-white/80 transition-colors hover:border-white/60 hover:text-white"
        >
          RELOAD
        </button>
        <button
          type="button"
          onClick={reset}
          className="font-ndot border border-erk-red/60 bg-erk-red/10 px-4 py-2 text-[9px] tracking-[0.25em] text-erk-red transition-colors hover:bg-erk-red/20"
        >
          TRY AGAIN
        </button>
      </div>
    </div>
  )
}
