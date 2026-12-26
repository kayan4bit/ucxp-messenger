import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalLayout, LegalSection } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Security model — UCXP Messenger',
  description:
    'How UCXP Messenger protects accounts and messages: client-side end-to-end encryption for consumer DMs, password-sealed key vaults, scrypt hashing, revocable sessions, digest-checked vault files (tampered files are ignored), and one manager per workspace enforced in the API and the vault.',
}

const regimes: Array<[string, string, string]> = [
  [
    'Consumer DMs',
    'End-to-end encrypted',
    'Messages are sealed and opened in the browser. The server stores ciphertext, nonces and signatures, so content is unreadable to it.',
  ],
  [
    'Team channels',
    'End-to-end encrypted (epoch keys)',
    'Every workspace channel is sealed under a channel key that exists only on member devices; the server stores ciphertext only. Removing or suspending a member rotates to a new key epoch they never receive. The manager provisions members and controls key epochs — but can never read message content.',
  ],
  [
    'Calls',
    'Peer-to-peer media',
    'Call signalling passes through the server; media is negotiated between devices. Signalling metadata is visible to the server.',
  ],
]

const browserHardening: Array<[string, string]> = [
  ['Content-Security-Policy', 'default-src \'self\'; no third-party script, frame or connect origin is allowed. Inline styles and a WASM evaluation allowance are the only relaxations the build needs.'],
  ['frame-ancestors \'none\' · X-Frame-Options DENY', 'The app cannot be framed, so click-jacking is a rendering impossibility rather than a pattern to detect.'],
  ['Referrer-Policy no-referrer', 'Links leaving UCXP never leak where the user came from.'],
  ['Strict-Transport-Security', 'Two years, subdomains included.'],
  ['Permissions-Policy', 'Camera and microphone only for this origin; geolocation, payment, USB, serial, Bluetooth and idle detection are all denied.'],
]

export default function SecurityPage() {
  return (
    <LegalLayout
      title="Security model"
      updated="26 December 2026"
      intro="A privacy claim is only worth the mechanism behind it. This page is the mechanism: what is encrypted and where, what the server can still see, how sessions end, and what the vault refuses on its own — followed by the claims we deliberately do not make."
    >
      <LegalSection heading="Two encryption regimes, named honestly">
        <div className="space-y-3">
          {regimes.map(([where, what, detail]) => (
            <div key={where} className="rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="text-[14px] font-extrabold text-[#18232f]">{where}</p>
                <p className="rounded-full bg-[#0078fc]/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.1em] text-[#0078fc]">
                  {what}
                </p>
              </div>
              <p className="mt-2 text-[13.5px] leading-relaxed text-[#3c445e]">{detail}</p>
            </div>
          ))}
        </div>
        <p>
          Both regimes are end-to-end encrypted — with different key designs, named honestly. A personal
          conversation uses per-pair session ratchets with no administrator at all. A workspace has exactly
          one manager who provisions members and controls key epochs, so removal and suspension are enforced
          by ROTATING the channel key (the removed member&apos;s device key becomes useless) rather than by
          the server reading anything. In both regimes the server stores ciphertext only.
        </p>
      </LegalSection>

      <LegalSection heading="Your password, and the vault it unlocks">
        <p>
          Passwords are stored as <strong>scrypt</strong> hashes with N=2<sup>15</sup>, r=8, p=1, encoded as{' '}
          <code className="rounded bg-black/5 px-1.5 py-0.5 text-[12.5px]">scrypt2$N$r$p$salt$hash</code> so the
          parameters travel with the hash and can be raised later. Older rows written with the previous cost
          still verify and are upgraded on the next successful sign-in, so hardening never locks anyone out.
          The plaintext password never leaves your device.
        </p>
        <p>
          Your messaging keys live in a vault that is sealed with a key derived from that password. Unsealing
          happens in the browser: the server hands over a sealed blob it cannot open. If you forget the
          password, the vault cannot be recovered by us — that is the trade-off, and it is also the reason a
          stolen database copy does not hand over your conversations.
        </p>
      </LegalSection>

      <LegalSection heading="Sessions end when you say so">
        <p>
          A session is an opaque random token in an HttpOnly cookie — never a JWT carrying your identity, so
          it can be revoked server-side the moment you ask. Personal sessions last 12 hours, or 30 days with
          &ldquo;remember me&rdquo;; team sessions last 12 hours, or 14 days with the same box ticked.
        </p>
        <p>
          The settings surface lists every session with the current one flagged, lets you revoke one device,
          or revoke everything except the device you are holding. Revocation is a database state change, so it
          takes effect on the next request rather than at the next token refresh.
        </p>
      </LegalSection>

      <LegalSection heading="What the server can still see">
        <p>
          Message content is out of reach for consumer DMs, but metadata is not: who talks to whom, when,
          how often, message size, and the ciphertext itself. Team activity is visible to that workspace&rsquo;s
          single manager by design. We will not pretend otherwise, because a messenger that only mentions the
          parts it wins is not being straight with you.
        </p>
      </LegalSection>

      <LegalSection heading="The vault defends itself">
        <p>
          Every file in the vault is digest-checked, and the default is distrust: a file that fails its
          digest is treated as tampered and ignored, so a forged record cannot impersonate a membership
          or a message. Access is enforced in the API layer, which reads the membership record from the
          vault — never from the request body — before deciding what a session may touch.
        </p>
        <p>
          Personal and team data do not share a folder. They have separate vault folders, separate session
          cookies and separate identities, so a cross-universe read is not a missing policy — it is a path
          that does not exist. Within teams, exactly one manager per workspace is enforced in the API and
          recorded in the vault membership file — ownership moves only through an explicit transfer.
        </p>
        <p>
          The query engine is an embedded SQLite file under{' '}
          <code className="rounded bg-black/5 px-1.5 py-0.5 text-[12.5px]">db/</code> — there is no external
          database service, no connection string and nothing exposed to the network. Boot hydration rebuilds
          the engine from the vault if it is ever lost, and the vault itself is mirrored to a hosted Postgres
          database, so a redeploy cannot erase accounts or messages.
        </p>
      </LegalSection>

      <LegalSection heading="Browser hardening">
        <div className="divide-y divide-black/5 overflow-hidden rounded-2xl border border-black/5 bg-white shadow-sm">
          {browserHardening.map(([header, effect]) => (
            <div key={header} className="px-4 py-3">
              <p className="font-mono text-[12px] font-bold text-[#18232f]">{header}</p>
              <p className="mt-1 text-[13px] leading-relaxed text-[#3c445e]">{effect}</p>
            </div>
          ))}
        </div>
        <p>
          UCXP runs no analytics of its own: no content, contact, location or behavioural telemetry is
          collected by this project. The hosting layer beneath it may keep its own access logs, and those are
          governed by that provider.
        </p>
      </LegalSection>

      <LegalSection heading="Independent audits">
        <div className="space-y-3">
          {[
            [
              'Round 1 — 2026-12-26',
              '21 findings · high/medium fixed same day',
              'Zero-context independent auditor over the vault, auth, relay and team surfaces. All 21 findings and the maintainer triage are published verbatim in docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26.md.',
            ],
            [
              'Round 2 — 2026-12-26',
              '9 findings · 7 fixed, 2 documented tradeoffs',
              'Second zero-context auditor over the new message-edit, password-change and team key-rotation code. The one High (vault re-seal on password change) was fixed and re-verified end-to-end the same day. Reports: docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26-ROUND2.md (+ FULL for the unabridged output).',
            ],
          ].map(([title, badge, detail]) => (
            <div key={title} className="rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="text-[14px] font-extrabold text-[#18232f]">{title}</p>
                <p className="rounded-full bg-[#0078fc]/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.1em] text-[#0078fc]">
                  {badge}
                </p>
              </div>
              <p className="mt-2 text-[13.5px] leading-relaxed text-[#3c445e]">{detail}</p>
            </div>
          ))}
        </div>
      </LegalSection>

      <LegalSection heading="What we do not claim">
        <ul className="list-disc space-y-2 pl-5">
          <li>Two independent code audits exist (see above), but this is not a formal certification, and the protocol has not been formally verified.</li>
          <li>This is not Signal-equivalent security.</li>
          <li>There is no warrant canary and no claim about jurisdiction; the deployment ships reproducible-build instructions (docs/REPRODUCIBLE-BUILDS.md) instead.</li>
          <li>Features described here are only as good as the tests that exercise them; the suites are listed in the repository README.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="Reporting a vulnerability">
        <p>
          Report security issues privately through GitHub&rsquo;s advisory flow on{' '}
          <Link
            className="font-semibold text-[#0078fc] underline decoration-[#0078fc]/30 underline-offset-2 hover:decoration-[#0078fc]"
            href="https://github.com/kayan4bit/ucxp-messenger/security/advisories/new"
            rel="noreferrer noopener"
            target="_blank"
          >
            kayan4bit/ucxp-messenger
          </Link>
          . Please include the affected route or table, the conditions, and what an attacker gains. Do not open
          a public issue for an unpatched vulnerability, and do not test against other people&rsquo;s accounts or
          data.
        </p>
        <p>
          The current operational state of the deployment — app process, file vault, query engine — is published at{' '}
          <Link className="font-semibold text-[#0078fc] underline decoration-[#0078fc]/30 underline-offset-2 hover:decoration-[#0078fc]" href="/status">
            /status
          </Link>
          .
        </p>
      </LegalSection>
    </LegalLayout>
  )
}
