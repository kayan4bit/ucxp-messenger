import Link from 'next/link'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — 404. Quiet NDot-style surface, link home.
// ─────────────────────────────────────────────────────────────

export default function NotFound() {
  return (
    <div className="dot-grid-bg flex min-h-dvh flex-col items-center justify-center gap-5 bg-erk-bg px-6 text-center">
      <span className="font-ndot text-[9px] tracking-[0.3em] text-erk-dim">[SYS::ROUTE::UNKNOWN]</span>
      <h1 className="font-ndot text-xl font-black tracking-[0.3em] text-erk-bright">
        404 — NOTHING HERE
      </h1>
      <Link
        href="/"
        className="font-ndot border border-erk-line px-4 py-2 text-[9px] tracking-[0.25em] text-erk-dim transition-colors hover:border-erk-red/60 hover:text-erk-red"
      >
        RETURN TO MESSENGER
      </Link>
    </div>
  )
}
