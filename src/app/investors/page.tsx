import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalLayout, LegalSection } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Investors — UCXP Messenger',
  description:
    'What UCXP Messenger is, what is already built and verified, how it is deployed, and what remains before it is a business.',
}

const SHIPPED = [
  ['Personal messenger', 'Client-side encrypted DMs, self-destructing messages, reactions, reply threads, session revocation, encrypted export.'],
  ['Teams universe', 'Isolated username@team workspaces with a single manager console, credentials, retention and security settings.'],
  ['Two identity regimes', 'A personal account never resolves inside a team, and a team member never resolves in the consumer surface.'],
  ['File-first persistence', 'Every account and message lives in an E2EE JSONC vault mirrored to a hosted Postgres database — a redeploy cannot erase them.'],
  ['Digest-checked vault files', 'Every vault file is verified by digest — tampered files are ignored rather than trusted.'],
  ['Six languages, PWA', 'English, Nederlands, Deutsch, Türkçe, العربية, Русский, installable, offline shell.'],
]

const NOT_YET = [
  ['No independent security audit', 'The crypto is implemented and tested against its own spec. Nobody external has reviewed it.'],
  ['No revenue', 'There is no billing, no pricing page and no paying customer.'],
  ['No usage telemetry', 'The product collects no analytics, so there are no growth numbers to show.'],
  ['Single-instance deployment', 'Horizontal scale-out is designed for but not exercised.'],
]

export default function InvestorsPage() {
  return (
    <LegalLayout
      title="Investor briefing"
      updated="22 December 2026"
      intro="A short, honest account of what exists, what it costs to run, and what would have to be true for UCXP Messenger to become a business. Nothing here is a projection dressed as a result."
    >
      <section className="grid gap-3 sm:grid-cols-3">
        {[
          ['Two products', 'one codebase', 'Personal messenger and team workspaces, deliberately separate.'],
          ['Zero-ops deploy', 'one blueprint', 'Render blueprint boots, hydrates the query engine from the vault, self-checks.'],
          ['No server plaintext', 'personal DMs', 'Message bodies are sealed on the device — the vault only ever holds ciphertext.'],
        ].map(([big, small, note]) => (
          <div key={big} className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
            <p className="text-[15px] font-extrabold text-[#18232f]">{big}</p>
            <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#0078fc]">{small}</p>
            <p className="mt-2 text-[13px] leading-relaxed text-[#3c445e]">{note}</p>
          </div>
        ))}
      </section>

      <LegalSection heading="What is already built and verified">
        <ul className="space-y-3">
          {SHIPPED.map(([title, body]) => (
            <li key={title} className="rounded-xl bg-white p-4 ring-1 ring-black/5">
              <p className="text-[14px] font-bold text-[#18232f]">{title}</p>
              <p className="mt-1 text-[13px] leading-relaxed text-[#3c445e]">{body}</p>
            </li>
          ))}
        </ul>
        <p className="text-[13px] text-[#3c445e]">
          Live readiness is public at <Link className="font-semibold text-[#0078fc]" href="/status">/status</Link>;
          the security mechanisms and their limits are at{' '}
          <Link className="font-semibold text-[#0078fc]" href="/security">/security</Link>.
        </p>
      </LegalSection>

      <LegalSection heading="What is not true yet">
        <ul className="space-y-2">
          {NOT_YET.map(([title, body]) => (
            <li key={title} className="rounded-xl bg-[#fff8e8] p-4 ring-1 ring-[#f0c060]/40">
              <p className="text-[14px] font-bold text-[#7a4b00]">{title}</p>
              <p className="mt-1 text-[13px] leading-relaxed text-[#7a5a20]">{body}</p>
            </li>
          ))}
        </ul>
      </LegalSection>

      <LegalSection heading="Why the architecture is the moat">
        <p>
          A messenger is easy to demo and hard to operate. The hard parts show up in month three:
          accounts that survive a redeploy, a team boundary that holds when someone guesses a URL, a
          manager who can revoke a device without a support ticket, and a query engine that rebuilds
          itself from the vault after any loss. Those are built here, and each one has a test that fails
          when it regresses.
        </p>
        <p>
          The same build runs on Render, Railway, Vercel, Fly.io, Koyeb, Coolify, Docker and a
          single-port Space — the product can follow a customer into whatever environment their
          compliance team already approved instead of asking them to move.
        </p>
      </LegalSection>

      <LegalSection heading="Unit economics, as far as they are known">
        <p>
          The stack is deliberately cheap: one Next.js process, one hosted Postgres instance on
          the free tier, zero heavyweight external services — no message broker, no search cluster,
          no per-seat third-party auth, and the vault stores E2EE JSONC files so storage costs stay
          flat. A single small instance serves the current build. The honest caveat is that no load
          test has been run, so cost at scale is a model, not a measurement.
        </p>
      </LegalSection>

      <LegalSection heading="What the next round would buy">
        <ol className="list-decimal space-y-2 pl-5 text-[14px] leading-relaxed text-[#3c445e]">
          <li>An external security review of the crypto and the digest-checked vault, published in full.</li>
          <li>Billing and a self-serve team plan — the manager console is the natural paywall.</li>
          <li>Load testing and horizontal scale-out with a shared realtime layer.</li>
          <li>Mobile shells (iOS/Android) over the same API, not a rewrite.</li>
        </ol>
      </LegalSection>

      <LegalSection heading="Contact">
        <p>
          This project is built in the open. The source, the vault, the tests and the deployment
          configuration are all in the repository; the fastest way to evaluate it is to read{' '}
          <Link className="font-semibold text-[#0078fc]" href="/security">/security</Link> and then deploy
          the blueprint.
        </p>
      </LegalSection>
    </LegalLayout>
  )
}
