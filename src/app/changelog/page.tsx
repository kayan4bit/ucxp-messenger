import type { Metadata } from 'next'
import { LegalLayout, LegalSection } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Changelog — UCXP Messenger',
  description: 'Every meaningful change to UCXP Messenger, newest first, with the reason it exists.',
}

type Entry = { date: string; title: string; items: string[] }

const ENTRIES: Entry[] = [
  {
    date: '21 December 2026',
    title: 'Zero-touch deployment and a public operations surface',
    items: [
      'Render blueprint provisions PostgreSQL, injects both connection URLs, generates the seal key, and applies the versioned migrations on first boot. No manual step.',
      'Boot preflight runs `prisma migrate deploy` only when UCXP_AUTO_MIGRATE=1 — idempotent, never `db push`.',
      'New /status page renders the live readiness probe; new /security page states the mechanisms and the limits.',
      'The durability reconcile no longer reads from a disk mirror the host refuses to write.',
      'Unmatched /api/* paths answer JSON 404 instead of an HTML document.',
    ],
  },
  {
    date: '20 December 2026',
    title: 'Teams, RLS and the Postgres move',
    items: [
      'Prisma switched from SQLite to PostgreSQL with five versioned migrations.',
      'Isolated team workspaces: username@team handles, one manager per team, manager console, retention and security settings.',
      'Row-level security on every exposed table; anon and authenticated denied by default.',
      'Least-privilege column grants so TeamMember.passwordHash is not selectable by clients.',
    ],
  },
  {
    date: '19 December 2026',
    title: 'Privacy messenger features',
    items: [
      'Self-destructing messages with per-conversation TTL.',
      'Reply threads, reactions, toggleable read receipts, private-channel typing indicators.',
      'Active session management with one-click revocation.',
      'Client-side encrypted export/backup.',
    ],
  },
]

export default function ChangelogPage() {
  return (
    <LegalLayout
      title="Changelog"
      updated="21 December 2026"
      intro="A changelog is only useful if it says why. Each entry below names the change and the problem it removed."
    >
      {ENTRIES.map((entry) => (
        <LegalSection key={entry.date} heading={`${entry.date} — ${entry.title}`}>
          <ul className="list-disc space-y-2 pl-5 text-[14px] leading-relaxed text-[#3c445e]">
            {entry.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </LegalSection>
      ))}
      <p className="text-[13px] text-[#94a0b2]">
        The full history, including every migration, lives in the repository.
      </p>
    </LegalLayout>
  )
}
