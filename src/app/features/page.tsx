import type { Metadata } from 'next'
import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  DatabaseBackup,
  EyeOff,
  FolderLock,
  Radio,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { Reveal } from '@/components/marketing/reveal'
import { SiteFooter, SiteHeader } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Features — UCXP Messenger',
  description:
    'Everything UCXP Messenger ships — the file-first JSONC vault, end-to-end encryption, the realtime relay, isolated team workspaces, privacy tooling and durable storage that survives redeploys.',
}

interface FeatureDef {
  readonly index: string
  readonly title: string
  readonly icon: LucideIcon
  readonly body: string
  /** Vault/source paths rendered as code chips under the body copy. */
  readonly paths?: readonly string[]
  readonly points: readonly string[]
}

const headlineFacts: ReadonlyArray<readonly [string, string]> = [
  [
    'data/ vault',
    'Accounts, mailboxes and teams live as JSONC files on the machine — not rows in a cloud database.',
  ],
  [
    'AES-256-GCM',
    'Message content is ciphertext end to end; the relay never sees plaintext.',
  ],
  [
    'SHA-256',
    'Every vault file carries a digest, so tampering is provable at hydration.',
  ],
  [
    'Postgres-mirrored',
    'The whole encrypted vault is mirrored to the hosted database, so storage survives redeploys.',
  ],
]

const features: readonly FeatureDef[] = [
  {
    index: '01',
    title: 'File-first vault',
    icon: FolderLock,
    body: 'Every account is a folder on the machine, not a row in a cloud database. Every team is its own separate folder. The files are human-readable JSONC — you can open one and read it — and the vault is the source of truth: there is no cloud database holding your chats.',
    paths: [
      'data/users/<handle>/identity.jsonc',
      'data/users/<handle>/mailbox.jsonc',
      'data/teams/<slug>/',
    ],
    points: [
      'SHA-256 digest over every file’s canonical content — tampering is provable on hydration',
      'Atomic writes (temp file + rename) — a crash never leaves a half-written vault',
      'Boot hydration rebuilds the database from the vault after any loss',
      'No plaintext cloud database — storage survives redeploys because the encrypted vault is mirrored to Postgres',
    ],
  },
  {
    index: '02',
    title: 'End-to-end encryption',
    icon: ShieldCheck,
    body: 'Direct conversations derive an X3DH-style prekey session root and step a hash ratchet per message (see src/lib/e2ee/). Message content is AES-256-GCM ciphertext end to end, and the server NEVER sees plaintext message content — it relays opaque envelopes only. Room and session key wraps are HYBRID post-quantum: ECDH P-256 combined with ML-KEM-1024 (NIST FIPS 203), so harvest-now-decrypt-later fails unless BOTH a classical and a lattice assumption break. Your private key vault is sealed client-side with a key derived from your password (scrypt) and carries the ML-KEM private half (vault v2).',
    paths: ['src/lib/e2ee/core.ts', 'src/lib/e2ee/vault.ts', 'src/lib/e2ee/pq.ts', 'src/lib/recovery.ts', 'src/lib/e2ee/media.ts'],
    points: [
      'Fresh random 12-byte IV per message; AAD binds every ciphertext to its conversation',
      'Fixed-bucket envelope padding (256B to 16KB) — packet-size traffic analysis sees noise, not conversation shape',
      'Client-side EXIF/GPS stripping: images are canvas re-encoded before encryption; filenames are neutralized',
      'The server stores ciphertext, IVs and signatures — never plaintext, never private keys',
      'Zero-knowledge recovery kit: a 24-word BIP-39 phrase resets your password while the server holds only a PBKDF2 fingerprint it can verify but never invert',
      'Duress PIN: arming a panic PIN means entering it on any sign-in screen revokes every session instantly',
    ],
  },
  {
    index: '03',
    title: 'Realtime',
    icon: Radio,
    body: 'A socket.io relay drives the live layer — presence, typing indicators, calls and push notifications — while the messages themselves stay opaque ciphertext in transit.',
    points: [
      'Presence and typing indicators broadcast in realtime (ghost mode strips you from every broadcast)',
      'Calls run as WebRTC-style overlay flows: ring, connect and hang up without leaving the chat',
      'Web push notifications for messages, rings and call events',
    ],
  },
  {
    index: '04',
    title: 'Teams',
    icon: Users,
    body: 'A team is a separate identity universe. Members sign in as @member@slug handles with their own sessions, channels and conversations — a personal account cannot read, enumerate or join a team, and a team member cannot reach the personal messenger.',
    paths: [
      'data/teams/<slug>/team.jsonc',
      'data/teams/<slug>/members.jsonc',
      'data/teams/<slug>/conversations.jsonc',
    ],
    points: [
      'Exactly one manager per workspace — enforced by a unique index, a trigger and server-side checks',
      'Member approval, credential management and the manager console govern the workspace',
      'Channels with retention/TTL policies, enforced server-side',
    ],
  },
  {
    index: '05',
    title: 'Privacy tooling',
    icon: EyeOff,
    body: 'On-device privacy tools that assume someone may be looking over your shoulder or probing the network — they run in your browser, not in a datacenter.',
    points: [
      'IP shield and walk-by guard: the front camera watches for bystanders, not you',
      'Screen shield blurs chat content when the window loses focus',
      'Face/PII anonymizers and metadata stripping for images, video and calls',
      'Key transparency ledger — a hash-chained, auditable key directory — plus ghost mode',
    ],
  },
  {
    index: '06',
    title: 'Durability',
    icon: DatabaseBackup,
    body: 'Durability is structural: every account signal lands in a hash-chained account ledger, and the hosted PostgreSQL store carries the full from-empty schema DDL embedded in the application — with an embedded SQLite engine as the boot-and-fallback layer so it can rebuild anywhere.',
    points: [
      'External key mirror relays sealed, ciphertext-only account snapshots off the host',
      'Postgres vault bridge two-way mirrors data/ — local writes land remotely in seconds (npm run vault:sync)',
      'Boot restore pulls the whole encrypted vault from Postgres before the app starts; embedded SQLite rebuilds the engine from the vault if the remote store is unreachable',
      'Deletions relay as tombstones with no payload',
    ],
  },
]

function CodeChip({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-[#f7f9fc] px-1.5 py-0.5 text-[12px] font-bold text-[#18232f]">
      {children}
    </code>
  )
}

function FeatureCard({ feature }: { feature: FeatureDef }) {
  const Icon = feature.icon
  return (
    <div className="rounded-2xl border border-black/5 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex items-center gap-3">
        <span
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#0078fc]/10 text-[#0078fc]"
          aria-hidden="true"
        >
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-[#d71921]">
            {feature.index}
          </p>
          <h2 className="text-lg font-extrabold tracking-tight text-[#18232f]">
            {feature.title}
          </h2>
        </div>
      </div>
      <p className="mt-3 text-[14px] leading-relaxed text-[#3c445e]">{feature.body}</p>
      {feature.paths ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {feature.paths.map((path) => (
            <CodeChip key={path}>{path}</CodeChip>
          ))}
        </div>
      ) : null}
      <ul className="mt-3 space-y-1.5 text-[13px] leading-relaxed text-[#667284]">
        {feature.points.map((point) => (
          <li key={point} className="flex gap-2">
            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[#0078fc]/60" aria-hidden="true" />
            <span>{point}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function FeaturesPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f9fc] text-[#18232f]">
      <SiteHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-5 pb-20">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">
          Product architecture
        </p>
        <h1 className="mt-3 text-3xl font-black tracking-tight text-[#18232f] sm:text-4xl">
          Everything that ships, honestly.
        </h1>
        <p className="mt-3 text-[13px] font-semibold text-[#667284]">
          Every feature — and where your data actually lives.
        </p>
        <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#3c445e]">
          UCXP is a zero-trust messenger with a file-first storage engine: nothing you say is
          readable by the server, and everything that defines your account lives in a folder you
          can open, back up and push to git. Below is what ships, honestly — including where each
          piece lives in the source tree.
        </p>

        {/* ── headline facts ── */}
        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {headlineFacts.map(([big, small]) => (
            <div key={big} className="flex h-full flex-col rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
              <p className="text-lg font-black tracking-tight text-[#0078fc]">{big}</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[#3c445e]">{small}</p>
            </div>
          ))}
        </div>

        {/* ── feature sections ── */}
        <div className="mt-10 space-y-5">
          {features.map((feature, i) => (
            <Reveal key={feature.index} delay={i * 40}>
              <FeatureCard feature={feature} />
            </Reveal>
          ))}
        </div>

        {/* ── CTA band ── */}
        <Reveal>
          <div className="mt-12 rounded-2xl border border-black/5 bg-white p-6 shadow-sm sm:p-8">
            <h2 className="text-xl font-extrabold tracking-tight">
              Ship your chats in a folder you own
            </h2>
            <p className="mt-2 max-w-xl text-[14px] leading-relaxed text-[#3c445e]">
              Create a personal account for end-to-end encrypted DMs, or open a team workspace with
              its own identity universe and exactly one manager.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link
                href="/signup"
                className="rounded-xl bg-[#0078fc] px-5 py-3 text-sm font-bold text-white hover:bg-[#0068dc]"
              >
                Sign up — personal →
              </Link>
              <Link
                href="/team/signup"
                className="rounded-xl border border-black/10 bg-white px-5 py-3 text-sm font-bold text-[#18232f] hover:border-[#0078fc]/40"
              >
                Create a team workspace
              </Link>
            </div>
          </div>
        </Reveal>
      </main>
      <SiteFooter />
    </div>
  )
}
