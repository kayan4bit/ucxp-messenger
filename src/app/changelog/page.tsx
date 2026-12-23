import type { Metadata } from 'next'
import { LegalLayout, LegalSection } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Changelog — UCXP Messenger',
  description: 'Every meaningful change to UCXP Messenger, newest first, with the reason it exists.',
}

type Entry = { date: string; title: string; items: string[] }

const ENTRIES: Entry[] = [
  {
    date: '22 December 2026',
    title: 'File-first storage: Supabase dropped, the E2EE JSONC vault',
    items: [
      'PostgreSQL removed entirely — there is no external database service anymore. Canonical storage is file-first: every account, mailbox, group conversation and team lives as a human-readable JSONC file under data/ on the server, and all message content in those files is E2EE ciphertext only.',
      'Per-user and per-team folders: every new user gets data/users/<handle>/ at sign-up, and every team gets its own data/teams/<slug>/.',
      'The vault is mirrored to a hosted Postgres database, so storage survives redeploys by construction — a redeploy cannot erase accounts or chats.',
      'An embedded SQLite file under db/ is the local query engine, and boot hydration rebuilds the database from the vault if it is ever lost.',
    ],
  },
  {
    date: '22 December 2026',
    title: 'The deploy finally ships: Prisma made self-contained',
    items: [
      'Root cause of the recurring “there was a problem deploying the code” found with a diagnostic deployment: the generated Prisma client required its runtime by a bare specifier that only resolves when the bundle sits inside a checkout — on a deploy host the package root is the filesystem root, the instrumentation hook failed to load, and every request answered 500.',
      'The build now vendors @prisma/client into the generated client and rewrites the bare requires to relative paths (scripts/stage-prisma-runtime.mjs, wired after prune-standalone) — the standalone bundle depends on nothing outside its own directory.',
      'Start scripts never abort on a read-only /app: the writable location is $DATA_DIR and directory creation is best-effort.',
      'Diagnosis notes recorded in docs/ZAI-DEPLOY-DIAGNOSIS.md, including the finding that site-to-site HTTPS inside the platform is blocked.',
    ],
  },
  {
    date: '22 December 2026',
    title: 'The settings page, the build story, and a cleaner boot',
    items: [
      'New /settings route: the full settings surface (profile, privacy, notifications, sounds, security, sessions, data export, danger zone) now lives at a real URL, mounting the messenger shell with the sheet already open. Anonymous visitors are bounced to /signin by the same cookie-presence contract as /chat.',
      'New /story page: the build narrative told entirely from the repository — the real timeline, the deploy forensics, and the verification contract, with every number sourced from the commit history.',
      'Migrated middleware to the Next.js 16 proxy convention (same matcher, same redirect) — the deprecation warning is gone from the boot log.',
      'Fixed a genuine use-before-declaration in the face editor (the canvas mount ran from a binding declared below the call site).',
      'Advisory React Compiler-era lint rules are downgraded to warnings — visible, not failing — while the codebase migrates at its own pace.',
    ],
  },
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
      updated="22 December 2026"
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
