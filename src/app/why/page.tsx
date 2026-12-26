import type { Metadata } from 'next'
import Link from 'next/link'
import { SiteFooter, SiteHeader } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Why UCXP Messenger stands out — UCXP Messenger',
  description:
    'The concrete architectural differences: client-side encryption with a password-sealed vault, no email or phone number in the data model, one-manager team workspaces as a separate identity universe, and authority enforced in the API layer and the vault’s digest-checked files.',
}

const comparison: Array<{ capability: string; ucxp: string; typical: string; teamTools: string }> = [
  {
    capability: 'Message content encryption',
    ucxp: 'End-to-end in the browser — the server stores ciphertext, IVs and signatures only',
    typical: 'Encrypted in transit and at rest, but the provider can read content',
    teamTools: 'Often server-readable for moderation and search',
  },
  {
    capability: 'Account identifier',
    ucxp: 'A username only — there is no email or phone column anywhere in the schema',
    typical: 'Email and/or phone number required and verified',
    teamTools: 'Corporate directory identity required',
  },
  {
    capability: 'Key vault',
    ucxp: 'Sealed with a key derived from your password; unsealing happens on your device',
    typical: 'Keys stored server-side, protected by the provider’s own controls',
    teamTools: 'Managed keys with admin recovery',
  },
  {
    capability: 'Team governance',
    ucxp: 'Exactly one manager per workspace, enforced twice (API layer + the vault’s digest-checked membership files)',
    typical: 'Roles exist but ownership transfer rules vary',
    teamTools: 'Multi-admin workspaces with directory sync',
  },
  {
    capability: 'Team ↔ consumer isolation',
    ucxp: 'Separate tables, separate session cookie, separate auth universe — a join across the two is structurally impossible',
    typical: 'One user table; workspaces are rows in the same database',
    teamTools: 'Same account can straddle personal and work spaces',
  },
  {
    capability: 'Direct database access',
    ucxp: 'No exposed database exists — requests are checked in the API layer against the digest-checked vault files, and the browser never talks to storage',
    typical: 'API gateways guard the database; policies differ per table',
    teamTools: 'Depends on the vendor’s tenancy model',
  },
  {
    capability: 'Persistence model',
    ucxp: 'Canonical records in the E2EE file vault mirrored to Postgres — a redeploy cannot erase accounts or chats',
    typical: 'Varies; container filesystems and caches often hold state',
    teamTools: 'Vendor-managed storage',
  },
  {
    capability: 'Message deletion',
    ucxp: 'Sender retraction hard-deletes the row and its media server-side, then mirrors the purge',
    typical: 'Soft delete; copies may persist in backups',
    teamTools: 'Retention windows set by administrators',
  },
]

const serverSees: Array<[string, string]> = [
  ['Your username and display name', 'Can — required to route messages to you'],
  ['Your password', 'Never — only a scrypt hash; the plaintext never leaves your device'],
  ['Your private keys', 'Never — the vault is sealed client-side with a key derived from your password'],
  ['Message and call content', 'Never — the server relays opaque ciphertext'],
  ['Who talks to whom, and when', 'Can — message metadata (sender, timestamps, size) is visible to the server'],
  ['Team member activity in channels', 'Can — team metadata (membership, timestamps) is visible; message content is E2EE ciphertext'],
]

function Cell({ value, tone }: { value: string; tone?: 'good' | 'warn' }) {
  return (
    <td className={`px-4 py-3 align-top text-[13px] leading-relaxed ${tone === 'good' ? 'font-semibold text-[#18232f]' : tone === 'warn' ? 'text-[#667284]' : 'text-[#3c445e]'}`}>
      {value}
    </td>
  )
}

export default function WhyPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f9fc] text-[#18232f]">
      <SiteHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-5 pb-20">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">The differentiator</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
          Why UCXP Messenger stands out
        </h1>
        <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#3c445e]">
          Most messengers encrypt the pipe. UCXP encrypts the content on your device, keeps your
          identity to a bare username, and runs team workspaces as a structurally separate universe
          with exactly one manager. Below is the honest list — including what the server{' '}
          <em>can</em> still see, because a privacy product that hides its trade-offs is not private.
        </p>

        {/* ── headline facts ── */}
        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['No email', 'No email or phone column exists in the entire database schema.'],
            ['1 manager', 'Every team workspace has exactly one manager — enforced in the API layer against the vault’s digest-checked membership record.'],
            ['Deny by default', 'The API layer refuses anonymous and cross-team reads by default, and vault files that fail their digest check are ignored.'],
            ['Password-sealed vault', 'Your E2EE keys live in a vault sealed with a key derived from your password, unsealed only on your device.'],
          ].map(([big, small]) => (
            <div key={big} className="rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
              <p className="text-lg font-black tracking-tight text-[#0078fc]">{big}</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[#3c445e]">{small}</p>
            </div>
          ))}
        </div>

        {/* ── comparison table ── */}
        <h2 className="mt-14 text-xl font-extrabold tracking-tight">Side by side</h2>
        <p className="mt-1.5 text-[13.5px] text-[#667284]">
          Claims about other products describe common defaults, not every deployment.
        </p>
        <div className="mt-5 overflow-x-auto rounded-2xl border border-black/5 bg-white shadow-sm">
          <table className="w-full min-w-[720px] border-collapse text-left">
            <thead>
              <tr className="border-b border-black/10 bg-[#f7f9fc]">
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#94a0b2]">Capability</th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#0078fc]">UCXP Messenger</th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#94a0b2]">Typical messenger</th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#94a0b2]">Typical team chat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/10">
              {comparison.map((row) => (
                <tr key={row.capability} className="align-top">
                  <Cell value={row.capability} tone="good" />
                  <Cell value={row.ucxp} tone="good" />
                  <Cell value={row.typical} tone="warn" />
                  <Cell value={row.teamTools} tone="warn" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ── what the server sees ── */}
        <h2 className="mt-14 text-xl font-extrabold tracking-tight">What the server can and cannot see</h2>
        <p className="mt-1.5 text-[13.5px] text-[#667284]">
          The zero-trust boundary is message content, not metadata. We say so because your threat
          model should decide, not our marketing.
        </p>
        <div className="mt-5 overflow-hidden rounded-2xl border border-black/5 bg-white shadow-sm">
          <ul className="divide-y divide-black/10">
            {serverSees.map(([item, verdict]) => (
              <li key={item} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <span className="text-[13.5px] font-semibold text-[#18232f]">{item}</span>
                <span className={`text-[12.5px] font-bold sm:max-w-[46%] sm:text-right ${verdict.startsWith('Never') ? 'text-[#12b76a]' : 'text-[#667284]'}`}>
                  {verdict}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* ── encryption checklist ── */}
        <h2 className="mt-14 text-xl font-extrabold tracking-tight">The encryption model, in checkmarks</h2>
        <ul className="mt-5 grid gap-3 sm:grid-cols-2">
          {[
            ['X3DH key agreement', 'New conversations derive a shared secret from prekeys neither side has shared before.'],
            ['Per-conversation ratchet', 'A fresh symmetric key per message step; a stolen key does not decrypt yesterday.'],
            ['Authenticated ciphertexts', 'Every message carries a signature the recipient verifies before rendering.'],
            ['Key transparency', 'Each account publishes its public keys so contacts can verify they were not swapped.'],
            ['Sealed at rest', 'Team message bodies and TOTP secrets are sealed with the deployment key in the vault.'],
            ['Sender-only retraction', 'Deleting for everyone hard-deletes the row and its media, server-side.'],
          ].map(([title, body]) => (
            <li key={title} className="rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="text-[#12b76a]">
                <path d="M3 8.5l3.2 3.2L13 5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <p className="mt-1.5 text-[14px] font-extrabold text-[#18232f]">{title}</p>
              <p className="mt-1 text-[13px] leading-relaxed text-[#3c445e]">{body}</p>
            </li>
          ))}
        </ul>

        {/* ── post-quantum + zero-knowledge upgrades ── */}
        <div className="mt-14 rounded-2xl border border-[#0078fc]/20 bg-[#f2f7ff] p-5">
          <h2 className="text-lg font-extrabold tracking-tight text-[#18232f]">Beyond the usual protocol: post-quantum hybrid + zero-knowledge recovery</h2>
          <ul className="mt-3 space-y-2 text-[13.5px] leading-relaxed text-[#3c445e]">
            <li>• <strong>Hybrid PQXDH-style key agreement</strong> — room and session key wraps combine ECDH P-256 with ML-KEM-1024 (NIST FIPS 203). An adversary who records traffic today must break BOTH a classical and a lattice assumption tomorrow.</li>
            <li>• <strong>Per-message ratchet with fixed-bucket padding</strong> — every message gets an ephemeral key from a one-way hash chain, and every envelope is padded to a fixed size (256B → 16KB buckets) so packet-size analysis sees noise, not conversation shape.</li>
            <li>• <strong>Client-side EXIF stripping</strong> — images are canvas re-encoded before encryption: GPS, camera model, timestamps and device fingerprints never leave your device. Filenames are neutralized too.</li>
            <li>• <strong>Zero-knowledge recovery kit</strong> — a 24-word BIP-39 phrase that resets your password while the server holds only a PBKDF2 fingerprint it can verify but never invert.</li>
            <li>• <strong>Duress PIN</strong> — arm a panic PIN; entering it on any sign-in screen revokes every session instantly, everywhere.</li>
          </ul>
          <p className="mt-3 text-[13px] leading-relaxed text-[#667284]">
            The full technical comparison against Signal, WhatsApp and Telegram — measured on the deployed protocols —
            is on the <Link className="font-semibold text-[#0078fc] underline decoration-[#0078fc]/30 underline-offset-2" href="/security">security page</Link>.
          </p>
        </div>

        {/* ── honesty block ── */}
        <div className="mt-14 rounded-2xl border border-[#d71921]/20 bg-[#fff6f6] p-5">
          <h2 className="text-lg font-extrabold tracking-tight text-[#18232f]">What UCXP is not</h2>
          <ul className="mt-3 space-y-2 text-[13.5px] leading-relaxed text-[#3c445e]">
            <li>• Two independent zero-context security audits exist (published verbatim in docs/audit/), but this is not a formal certification, and the protocol has not been formally verified.</li>
            <li>• Metadata is visible to the server: who talks to whom, when, and how much. Envelope sizes are padded to fixed buckets (256B–16KB) to blunt traffic analysis, but the social graph itself remains visible to the host.</li>
            <li>• Team channels are end-to-end encrypted with manager-governed key epochs — the manager provisions members and controls rotation, but never reads message content.</li>
            <li>• Without a recovery kit, a forgotten password means the vault cannot be reopened — the zero-knowledge BIP-39 kit (24 words, server sees only a PBKDF2 fingerprint) is the only reset path.</li>
          </ul>
        </div>

        <div className="mt-10 flex flex-wrap gap-3">
          <Link href="/chat" className="rounded-xl bg-[#0078fc] px-5 py-3 text-sm font-bold text-white hover:bg-[#0068dc]">
            Try the messenger →
          </Link>
          <Link href="/team/signup" className="rounded-xl border border-black/10 bg-white px-5 py-3 text-sm font-bold text-[#18232f] hover:border-[#0078fc]/40">
            Create a team workspace
          </Link>
          <Link href="/about" className="rounded-xl border border-black/10 bg-white px-5 py-3 text-sm font-bold text-[#18232f] hover:border-[#0078fc]/40">
            Read the architecture
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
