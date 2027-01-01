import type { Metadata } from 'next'
import { LegalLayout, LegalSection } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'About — UCXP Messenger',
  description:
    'How UCXP Messenger is built: client-side encryption for personal chats, an isolated teams universe, and file-first persistence in an E2EE JSONC vault mirrored to Postgres.',
}

export default function AboutPage() {
  return (
    <LegalLayout
      title="About UCXP Messenger"
      updated="22 December 2026"
      intro="UCXP Messenger is a messenger and a team-workspace product built by Kayan Erkama (UCXP PROJECT × GHOST PROJECT). It has two deliberately separate halves: a personal messenger where message content is encrypted on your device, and team workspaces where a single manager governs membership, credentials and retention."
    >
      <LegalSection heading="Architecture">
        <p>
          The application is a Next.js (App Router) server with no external database. Canonical records
          — accounts, mailboxes, group conversations, teams and messages — live as human-readable JSONC
          files in an on-machine vault under <code>data/</code>: every user gets a folder{' '}
          <code>data/users/&lt;handle&gt;/</code> at sign-up, and every team gets its own{' '}
          <code>data/teams/&lt;slug&gt;/</code>. All message content in those files is E2EE ciphertext
          only.
        </p>
        <p>
          A hosted PostgreSQL database is the primary query and durability store — reachable only
          over TLS, holding the same ciphertext plus operational rows. If it is ever unreachable, an
          embedded SQLite engine bootstraps from the vault so the app keeps answering. A health probe
          at <code>/api/health</code> reports whether the application, the engine and the expected
          tables are all ready.
        </p>
      </LegalSection>

      <LegalSection heading="Your data is a folder, not a cloud row">
        <p>
          Accounts, mailboxes, groups and teams live as E2EE-ciphertext JSONC files in per-user and
          per-team folders under <code>data/</code> on the server machine —{' '}
          <code>data/users/&lt;handle&gt;/</code> for identity and mailbox,{' '}
          <code>data/teams/&lt;slug&gt;/</code> for each workspace.
        </p>
        <p>
          A Postgres bridge daemon mirrors every encrypted vault object to the hosted database in
          both directions — local writes land there within seconds, and a redeployed host restores
          the whole vault from Postgres before the app boots. That is what makes the storage
          survive redeploys — and it means the owner can export the vault anywhere and read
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
          Key distribution is hybrid post-quantum: room and session key wraps combine ECDH P-256 with
          ML-KEM-1024 (NIST FIPS 203), so recorded traffic stays sealed unless both a classical and a
          lattice assumption break. Every envelope is padded to fixed size buckets, and images are
          canvas re-encoded before encryption — EXIF/GPS metadata never leaves your device.
        </p>
        <p>
          A forgotten password has two outcomes, and you pick one in advance: without a recovery kit,
          the encryption identity is re-provisioned and older ciphertexts legitimately can no longer
          be decrypted. With a zero-knowledge recovery kit — a 24-word BIP-39 phrase whose
          PBKDF2-derived fingerprint is all the server ever stores — the password can be reset
          without the server learning the phrase, the old password or the new one. See
          <code>docs/ENCRYPTION.md</code> in the source repository for the design.
        </p>
      </LegalSection>

      <LegalSection heading="Team workspaces">
        <p>
          A team is a separate identity universe. Team logins look like <code>alex@acme</code> and are
          stored in their own vault folder with their own sessions, channels and messages. A personal account
          cannot read, enumerate or join a team, and a team member cannot reach the personal messenger.
        </p>
        <p>
          Each team has exactly one manager — the account that created it. That single seat is enforced
          in the API layer and recorded in the vault's digest-checked membership file: ownership moves
          only through an explicit transfer, and every governance operation is checked by the server
          against that record.
        </p>
        <p>
          Team messages are <strong>end-to-end encrypted</strong>: every channel is sealed under a
          workspace channel key that exists only on member devices, and removing or suspending a member
          rotates to a new key epoch they never receive. The manager controls membership, retention and
          key epochs — and can never read message content.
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
