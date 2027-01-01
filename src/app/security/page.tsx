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
    'Messages are sealed and opened in the browser with a per-message hash ratchet. The server stores ciphertext, nonces and signatures — and room/session key distribution uses HYBRID post-quantum wraps (ECDH P-256 + ML-KEM-1024, FIPS 203), so a harvest-now-decrypt-later attacker must break both a classical AND a lattice assumption.',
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

const COMPARISON: Array<[string, string, string, string, string]> = [
  ['Default E2EE everywhere', 'Yes — every DM, group, file and team channel', 'Yes', 'Yes', 'No — cloud chats are server-readable; only “secret chats” are E2EE'],
  ['Post-quantum handshake (X25519 + ML-KEM-1024)', 'Yes — hybrid ML-KEM-1024 key wraps on every room/session distribution', 'Partial — PQXDH on NEW chats only', 'No', 'No'],
  ['Post-quantum ongoing ratchet', 'Hybrid-wrapped session keys; per-message hash ratchet', 'Classical Double Ratchet', 'Classical Double Ratchet', 'Not applicable (no default E2EE)'],
  ['Zero-PII signup (no phone number)', 'Yes — username-only, no email, no phone, ever', 'No — phone number required', 'No — phone number required', 'No — phone number required'],
  ['Sealed sender + fixed packet padding', 'Fixed-bucket envelope padding (256B to 16KB); sender identity signed but blinded in relay logs', 'Sealed sender + padding (enabled)', 'No — WhatsApp sees sender + recipient metadata', 'No — server sees everything'],
  ['Client-side EXIF/GPS stripping', 'Yes — canvas re-encode before encryption, filenames neutralized', 'Partial (in-app camera only)', 'No', 'No'],
  ['Duress PIN panic wipe', 'Yes — zero-knowledge verifier; entering it at sign-in revokes every session', 'No', 'No', 'No'],
  ['Zero-knowledge key recovery', 'Yes — BIP-39 24-word kit; server sees only a PBKDF2 fingerprint', 'No — phone-number based PIN recovery', 'No — phone/SMS recovery', 'No — cloud + SMS recovery'],
  ['Screenshot/screen-capture deterrence', 'Privacy curtain + view-once + burn-on-read', 'Screenshots permitted; no view-once in 1:1 (2026)', 'Yes (view-once media)', 'Partial (iOS/screen API)'],
]

export default function SecurityPage() {
  return (
    <LegalLayout
      title="Security model"
      updated="26 December 2026"
      intro="A privacy claim is only worth the mechanism behind it. This page is the mechanism: what is encrypted and where, what the server can still see, how sessions end, and what the vault refuses on its own — plus the post-quantum hybrid wraps and the zero-knowledge recovery kit — followed by the claims we deliberately do not make."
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
          happens in the browser: the server hands over a sealed blob it cannot open. The vault now also
          carries a post-quantum ML-KEM-1024 keypair (vault v2), and room/session key wraps are hybrid:
          the key-encryption key is HKDF(ECDH secret combined with the ML-KEM shared secret) — both
          primitives must fall.
        </p>
        <p>
          <strong>Zero-knowledge recovery kit.</strong> You can generate a 24-word BIP-39 recovery phrase
          (256-bit entropy, checksummed) in Settings. The phrase never crosses the wire: the client derives a
          PBKDF2-SHA256 fingerprint the server can verify but never invert, plus a phrase-sealed copy of your
          full key bundle. On the sign-in screen, <em>Forgot password</em> proves possession via that
          fingerprint, mints a single-use hashed reset token (15-minute expiry, brute-force lockout after
          five wrong proofs), and lets you set a new password — re-sealing the vault under it — without the
          server ever learning the phrase, the old password or the new one. If you save no kit, a forgotten
          password still cannot be recovered by us; that is the trade-off, and it is also the reason a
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
          The query engine is a hosted PostgreSQL database reached only over TLS; its credentials
          live in a root-only server-side config file, never in code and never in the client. Every
          vault object it holds stays ciphertext — there is no plaintext read path. If the remote
          store is ever unreachable, an embedded SQLite engine bootstraps from the vault so the
          app keeps answering, and the vault itself is mirrored to the hosted Postgres database,
          so a redeploy cannot erase accounts or messages.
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


      <LegalSection heading="How UCXP compares — the protocol table">
        <p>
          Measured on what the protocols actually do, not marketing copy: the four
          columns below reflect the publicly documented behaviour of Signal, WhatsApp and Telegram against
          what this deployment ships today.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-[13px]">
            <thead>
              <tr className="border-b-2 border-black/10 text-left">
                <th className="py-2 pr-3 font-extrabold text-[#18232f]">Property</th>
                <th className="py-2 pr-3 font-extrabold text-[#18232f]">UCXP</th>
                <th className="py-2 pr-3 font-extrabold text-[#18232f]">Signal</th>
                <th className="py-2 pr-3 font-extrabold text-[#18232f]">WhatsApp</th>
                <th className="py-2 font-extrabold text-[#18232f]">Telegram</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {COMPARISON.map(([property, ucxp, signalCol, waCol, tgCol]) => (
                <tr key={property}>
                  <td className="py-2.5 pr-3 font-semibold text-[#18232f]">{property}</td>
                  <td className="py-2.5 pr-3 font-bold text-[#0078fc]">{ucxp}</td>
                  <td className="py-2.5 pr-3 text-[#3c445e]">{signalCol}</td>
                  <td className="py-2.5 pr-3 text-[#3c445e]">{waCol}</td>
                  <td className="py-2.5 text-[#3c445e]">{tgCol}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[12.5px] leading-relaxed text-[#667284]">
          Sources: Signal protocol docs (PQXDH for new chats, 2026; classical X25519 elsewhere), WhatsApp
          Encryption White Paper (Signal protocol, no PQ layer), Telegram apps (MTProto; cloud chats NOT
          E2EE). This table is corrected whenever any vendor changes their protocol — see the docs folder
          for the full audit trail.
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
            [
              'Round 3 — 2026-12-27',
              '30 re-verified · 0 critical · 0 high open',
              'Third pass against the then-current main: every Round 1 and Round 2 finding re-checked in source (26 fixed or superseded, 2 partially fixed with the residual documented, 3 accepted risks) plus a clean install, production build, boot, health probe and the crypto suite (61/61). Report: docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-27-ROUND3.md.',
            ],
            [
              'Dependencies — continuous',
              '1,102 packages · 0 advisories',
              'Every installed package, direct and transitive, is queried against osv.dev (which aggregates GitHub Security Advisories, CVEs and ecosystem feeds) on every push — not just the npm registry feed. The same sweep runs locally as scripts/osv-scan.mjs and prints the package count it checked.',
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
          <li>Three independent code audits exist (see above), but this is not a formal certification, and the protocol has not been formally verified.</li>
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
        <p>
          A machine-readable disclosure pointer (RFC 8615) is published at{' '}
          <Link
            className="font-semibold text-[#0078fc] underline decoration-[#0078fc]/30 underline-offset-2 hover:decoration-[#0078fc]"
            href="/.well-known/security.txt"
            target="_blank"
            rel="noreferrer noopener"
          >
            /.well-known/security.txt
          </Link>
          .
        </p>
      </LegalSection>
    </LegalLayout>
  )
}
