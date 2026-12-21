import Link from 'next/link'
import { SiteFooter, SiteHeader } from '@/components/marketing/site-chrome'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — 404 on the unified light design system, so a
// dead link never makes the visitor feel they changed product.
// ─────────────────────────────────────────────────────────────

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f9fc] text-[#18232f]">
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-5 py-24 text-center">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Route unknown</p>
        <h1 className="mt-3 text-5xl font-black tracking-tight">404</h1>
        <p className="mt-4 max-w-md text-[15px] leading-relaxed text-[#3c445e]">
          This page does not exist — and UCXP never guesses content into existence. If you followed a
          link here, it is stale or mistyped.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link href="/" className="rounded-xl bg-[#0078fc] px-5 py-3 text-sm font-bold text-white hover:bg-[#0068dc]">
            Back to the landing page
          </Link>
          <Link href="/chat" className="rounded-xl border border-black/10 bg-white px-5 py-3 text-sm font-bold text-[#18232f] hover:border-[#0078fc]/40">
            Open the messenger
          </Link>
          <Link href="/team/signin" className="rounded-xl border border-black/10 bg-white px-5 py-3 text-sm font-bold text-[#18232f] hover:border-[#0078fc]/40">
            Team sign in
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
