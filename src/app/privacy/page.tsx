import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalLayout, LegalSection } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Privacy Policy — UCXP Messenger',
  description:
    'What UCXP Messenger stores, what it refuses to store, where data lives, and how to export or delete it.',
}

export default function PrivacyPage() {
  return (
    <LegalLayout
      title="Privacy Policy"
      updated="27 December 2026"
      intro="This policy describes exactly what UCXP Messenger stores, where it is stored, and what it deliberately does not collect. It reflects the code in this repository rather than an aspiration."
    >
      <LegalSection heading="1. What we store for a personal account">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Your username, display name, optional bio, optional avatar image and accent colour.</li>
          <li>A scrypt password hash. The plaintext password is never stored or transmitted to us.</li>
          <li>Your public identity and signing keys, your public post-quantum key (ML-KEM-1024), plus a sealed (password-encrypted) private key vault that also contains the private PQ key.</li>
          <li>A one-way recovery fingerprint (a salted, 600k-iteration hash of your 24-word recovery phrase) and a sealed recovery wrap of your key bundle. We can verify the phrase without being able to reconstruct it.</li>
          <li>Session rows containing a hashed session token, a coarse device class (for example FIREFOX/LINUX) and timestamps.</li>
          <li>Conversation membership, message ciphertext, IVs, signatures, timestamps and expiry times.</li>
          <li>Privacy settings, block lists, and an internal security-event log (no IP addresses).</li>
        </ul>
      </LegalSection>

      <LegalSection heading="2. What we do not collect">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>No email is required. Accounts are username-only by design; an optional private sign-in alias may be set, but recovery works through your 24-word kit.</li>
          <li>No IP addresses, geolocation or raw browser user-agent strings in application records.</li>
          <li>No plaintext message content and no private encryption keys for personal chats.</li>
          <li>No advertising identifiers and no third-party analytics trackers.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="3. Team workspaces">
        <p>
          Team workspaces are separate from personal accounts. For a team we store the workspace name
          and domain, member handles (<code>username@team</code>), member display names, scrypt password
          hashes, member status, team sessions, channels, membership and messages.
        </p>
        <p>
          Team message bodies are <strong>end-to-end encrypted</strong>: sealed under a workspace
          channel key that exists only on member devices; we store ciphertext only. The manager configures
          retention (how long ciphertext is kept) and controls key epochs, but cannot read content.
          Metadata the server does keep for teams: member handles and display names, channel membership,
          message sender/timestamp/size, and encrypted member blobs mirrored to Postgres.
        </p>
        <p>
          Team data is never joined to personal-account data. A personal account cannot read, search or
          enumerate a team, and a team member cannot reach the personal messenger.
        </p>
      </LegalSection>

      <LegalSection heading="4. Where data lives">
        <p>
          Application records are stored in the operator's deployment vault (E2EE JSONC files)
          with a hosted PostgreSQL database as the primary query engine, and the encrypted vault
          objects are mirrored to that hosted Postgres instance for redeploy survival. Hosting
          providers process requests and may keep standard access logs under their own policies.
          Large file uploads are disabled on hosts without a persistent volume; small encrypted
          media is stored inside the database.
        </p>
      </LegalSection>

      <LegalSection heading="5. Retention">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Personal messages persist until you delete them, their self-destruct timer expires, or the conversation is removed.</li>
          <li>Team messages follow the retention window and default self-destruct timer the team manager configures.</li>
          <li>Deleting your account erases your profile, sessions, group memberships, wrapped keys and your own messages and media. In direct chats the other person keeps their copy of the conversation. A deletion tombstone is written so the account cannot be resurrected.</li>
          <li>Key-transparency chain entries and ban records are retained because they contain no plaintext content and are required for integrity and abuse enforcement.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="6. Your rights">
        <p>
          You can export your own account data and encrypted backup from the app, and you can delete
          your account from the app (owner accounts must be transferred first). Team members can rotate
          their own password; a team manager can suspend, reset or remove a member.
        </p>
      </LegalSection>

      <LegalSection heading="7. Children">
        <p>
          The service is not directed at children under the age required by local law to consent to
          data processing. Operators deploying this software are responsible for their own compliance.
        </p>
      </LegalSection>

      <LegalSection heading="8. Changes and contact">
        <p>
          Material changes to this policy will be published on this page with a new date. For questions,
          contact the operator of the deployment you are using — the source repository is at{' '}
          <Link className="text-[#0078fc] underline" href="https://github.com/kayan4bit/ucxp-messenger">
            github.com/kayan4bit/ucxp-messenger
          </Link>
          .
        </p>
      </LegalSection>
    </LegalLayout>
  )
}
