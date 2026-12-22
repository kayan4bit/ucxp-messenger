import type { Metadata } from 'next'
import { LegalLayout, LegalSection } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'About — UCXP Messenger',
  description:
    'How UCXP Messenger is built: client-side encryption for personal chats, an isolated teams universe, and PostgreSQL persistence.',
}

export default function AboutPage() {
  return (
    <LegalLayout
      title="About UCXP Messenger"
      updated="20 December 2026"
      intro="UCXP Messenger is a messenger and a team-workspace product built by Kayan Erkama (UCXP PROJECT × GHOST PROJECT). It has two deliberately separate halves: a personal messenger where message content is encrypted on your device, and team workspaces where a single manager governs membership, credentials and retention."
    >
      <LegalSection heading="Architecture">
        <p>
          The application is a Next.js (App Router) server with a PostgreSQL database accessed through
          Prisma. Canonical records — accounts, sessions, conversations, memberships and messages —
          live in Supabase PostgreSQL. No account or message is stored in a container filesystem, so a
          redeploy cannot erase them.
        </p>
        <p>
          Runtime queries use a pooled connection (<code>DATABASE_URL</code>); schema migrations use a
          direct connection (<code>DIRECT_URL</code>). A health probe at <code>/api/health</code>{' '}
          reports whether the application, the database and the expected schema are all ready.
        </p>
      </LegalSection>

      <LegalSection heading="Your data is a folder, not a cloud row">
        <p>
          UCXP has dropped Supabase/PostgreSQL entirely. Accounts, mailboxes, groups and teams now
          live as E2EE-ciphertext JSONC files in per-user and per-team folders under{' '}
          <code>data/</code> on the server machine — <code>data/users/&lt;handle&gt;/</code> for
          identity and mailbox, <code>data/teams/&lt;slug&gt;/</code> for each workspace.
        </p>
        <p>
          Boot hydration rebuilds the working database from the vault after any loss, and a
          git-mirror daemon commits and pushes the whole vault to GitHub. That is what makes the
          storage survive redeploys — and it means the owner can push the vault anywhere and read
          every file in it.
        </p>
      </LegalSection>

      <LegalSection heading="Personal messenger">
        <p>
          Personal accounts are username-only: there is no email column anywhere in the system, and
          sign-in uses a scrypt password hash plus a database-backed session. Message bodies are
          encrypted in the browser before they are sent, and the server stores ciphertext, IVs and
          signatures — never plaintext and never your private keys. The private key vault is sealed
          with a key derived from your password.
        </p>
        <p>
          Because the password is the only way to open that vault, a forgotten password means the
          encryption identity is re-provisioned; older ciphertexts then legitimately can no longer be
          decrypted. See <code>docs/ENCRYPTION.md</code> in the source repository for the design.
        </p>
      </LegalSection>

      <LegalSection heading="Team workspaces">
        <p>
          A team is a separate identity universe. Team logins look like <code>alex@acme</code> and are
          stored in their own tables with their own sessions, channels and messages. A personal account
          cannot read, enumerate or join a team, and a team member cannot reach the personal messenger.
        </p>
        <p>
          Each team has exactly one manager — the account that created it. The database enforces this
          structurally: a unique index permits at most one manager row, a trigger refuses to remove the
          last manager, and every governance operation is additionally checked by the server and by
          restricted database functions.
        </p>
        <p>
          Team messages are encrypted in transit and sealed at rest with the deployment key, but they
          are <strong>not end-to-end encrypted</strong>. That is deliberate: a manager-controlled
          workspace needs retention, audit and removal to be enforceable.
        </p>
      </LegalSection>

      <LegalSection heading="Security honesty">
        <p>
          This project has not received an independent security audit, and it does not claim
          Signal-equivalent security. Encryption, session handling and privacy controls are documented
          and tested in the repository, but documentation is not a guarantee. Do not use it for
          life-critical communication.
        </p>
      </LegalSection>

      <LegalSection heading="Deployment">
        <p>
          The same build runs on Render, Railway, Vercel, Fly.io, Koyeb, Coolify and self-hosted
          Docker. Hosts without a persistent volume run statelessly: no disk mirror and no local
          uploads. Hosts with a volume may opt in to the recovery mirror and disk-backed large uploads.
        </p>
      </LegalSection>
    </LegalLayout>
  )
}
