import Link from 'next/link'
import { OperationalPill } from '@/components/marketing/live-network'
import { Reveal } from '@/components/marketing/reveal'
import { ScrollProgress } from '@/components/marketing/scroll-progress'

// ─────────────────────────────────────────────────────────────
// PUBLIC SITE CHROME — shared by the landing page and the legal
// pages. No hooks, so it can be rendered from server components.
// ─────────────────────────────────────────────────────────────

export function SiteHeader() {
  return (
    /* AUD-DEADUI B3-4: the marketing header used to scroll away on a 700-line
       page — it is now sticky with a frosted backdrop so the nav is always
       reachable (z-index above the content, below modals). */
    <header
      className="sticky top-0 z-40 w-full border-b backdrop-blur-xl"
      style={{
        borderColor: 'rgba(24,35,47,0.06)',
        background: 'color-mix(in srgb, #ffffff 78%, transparent)',
      }}
    >
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-4">
        <HeaderInner />
      </div>
    </header>
  )
}

function HeaderInner() {
  return (
    <>
      <ScrollProgress />
      <Link href="/" className="group flex items-center gap-2.5" aria-label="UCXP Messenger home">
        <span
          className="grid h-9 w-9 place-items-center rounded-xl text-[15px] font-black text-white"
          style={{ background: 'linear-gradient(140deg,#18232f,#0078fc)' }}
          aria-hidden="true"
        >
          u
        </span>
        <span className="text-[17px] font-extrabold tracking-tight text-[#18232f]">
          ucxp<span className="text-[#0078fc]">.</span>
        </span>
      </Link>

      {/* Responsive tiers: 5 links at md, 7 at xl — never crowded. The
          remaining pages (Themes showcase, Why UCXP, Vault explorer,
          Investors) stay reachable from the footer. */}
      <nav aria-label="Primary" className="hidden items-center gap-0.5 md:flex">
        <Link href="/#features" className="whitespace-nowrap rounded-lg px-2.5 py-2 text-sm font-semibold text-[#3c445e] hover:bg-black/5">
          Product
        </Link>
        <Link href="/team" className="whitespace-nowrap rounded-lg px-2.5 py-2 text-sm font-semibold text-[#3c445e] hover:bg-black/5">
          Teams
        </Link>
        <Link href="/features" className="whitespace-nowrap rounded-lg px-2.5 py-2 text-sm font-semibold text-[#3c445e] hover:bg-black/5">
          Features
        </Link>
        <Link href="/#privacy" className="whitespace-nowrap rounded-lg px-2.5 py-2 text-sm font-semibold text-[#3c445e] hover:bg-black/5">
          Privacy
        </Link>
        <Link href="/about" className="whitespace-nowrap rounded-lg px-2.5 py-2 text-sm font-semibold text-[#3c445e] hover:bg-black/5">
          About
        </Link>
        <Link href="/#themes" className="hidden whitespace-nowrap rounded-lg px-2.5 py-2 text-sm font-semibold text-[#3c445e] hover:bg-black/5 lg:block">
          Themes
        </Link>
        <Link href="/investors" className="hidden whitespace-nowrap rounded-lg px-2.5 py-2 text-sm font-semibold text-[#3c445e] hover:bg-black/5 xl:block">
          Investors
        </Link>
      </nav>

      <div className="flex items-center gap-2">
        <Link
          href="/team/signin"
          className="hidden whitespace-nowrap rounded-xl px-3 py-2 text-sm font-bold text-[#3c445e] ring-1 ring-black/10 hover:bg-black/5 sm:block"
        >
          Sign in for Teams
        </Link>
        <Link
          href="/signin"
          className="whitespace-nowrap rounded-xl bg-[#18232f] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#243447]"
        >
          Sign in
        </Link>
      </div>
    </>
  )
}

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-black/5 bg-white/60">
      <div className="mx-auto grid w-full max-w-6xl gap-8 px-5 py-10 sm:grid-cols-2 lg:grid-cols-5">
        <div className="sm:col-span-2 lg:col-span-1">
          <p className="text-sm font-extrabold tracking-tight text-[#18232f]">ucxp.</p>
          <p className="mt-2 max-w-xs text-[13px] leading-relaxed text-[#667284]">
            A zero-trust messenger and an isolated team workspace, with a redeploy-proof file vault.
            Built by Kayan Erkama.
          </p>
          <OperationalPill />
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#94a0b2]">Messenger</p>
          <ul className="mt-3 space-y-2 text-[13px] font-semibold text-[#3c445e]">
            <li><Link className="hover:text-[#0078fc]" href="/signin">Sign in</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/signup">Create an account</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/#features">Features</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/#themes">Themes</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/why">Why UCXP</Link></li>
          </ul>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#94a0b2]">Teams</p>
          <ul className="mt-3 space-y-2 text-[13px] font-semibold text-[#3c445e]">
            <li><Link className="hover:text-[#0078fc]" href="/team/signup">Create a workspace</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/team/signin">Sign in for Teams</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/#teams">Single-manager model</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/team/console">Manager console</Link></li>
          </ul>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#94a0b2]">Company</p>
          <ul className="mt-3 space-y-2 text-[13px] font-semibold text-[#3c445e]">
            <li><Link className="hover:text-[#0078fc]" href="/about">About</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/story">Build story</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/press">Press &amp; brand</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/investors">Investors</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/changelog">Changelog</Link></li>
          </ul>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#94a0b2]">Legal &amp; ops</p>
          <ul className="mt-3 space-y-2 text-[13px] font-semibold text-[#3c445e]">
            <li><Link className="hover:text-[#0078fc]" href="/privacy">Privacy Policy</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/terms">Terms of Service</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/security">Security model</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/status">System status</Link></li>
            <li><Link className="hover:text-[#0078fc]" href="/vault">Vault explorer</Link></li>
          </ul>
        </div>
      </div>
      <div className="mx-auto w-full max-w-6xl border-t border-black/5 px-5 py-5 text-[12px] text-[#94a0b2]">
        © {new Date().getFullYear()} UCXP PROJECT — Kayan Erkama. UCXP Messenger has not received an
        independent security audit and does not claim Signal-equivalent security.
      </div>
    </footer>
  )
}

export function LegalLayout({
  title,
  updated,
  intro,
  children,
}: {
  title: string
  updated: string
  intro: string
  children: React.ReactNode
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f9fc] text-[#18232f]">
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl flex-1 px-5 pb-20">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Legal &amp; information</p>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h1>
        <p className="mt-2 text-[13px] font-semibold text-[#94a0b2]">Last updated {updated}</p>
        <p className="mt-6 text-[15px] leading-relaxed text-[#3c445e]">{intro}</p>
        <Reveal className="mt-8 space-y-7">{children}</Reveal>
      </main>
      <SiteFooter />
    </div>
  )
}

export function LegalSection({ heading, children }: { heading: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-[17px] font-extrabold tracking-tight text-[#18232f]">{heading}</h2>
      <div className="mt-2 space-y-3 text-[14px] leading-relaxed text-[#3c445e]">{children}</div>
    </section>
  )
}
