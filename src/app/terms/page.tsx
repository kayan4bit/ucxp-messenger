import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalLayout, LegalSection } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Terms of Service — UCXP Messenger',
  description:
    'Terms for using UCXP Messenger personal accounts and team workspaces, including team manager responsibilities.',
}

export default function TermsPage() {
  return (
    <LegalLayout
      title="Terms of Service"
      updated="27 December 2026"
      intro="By creating an account or using a team workspace you agree to these terms. If you do not agree, do not use the service."
    >
      <LegalSection heading="1. Accounts">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Personal accounts are identified by a username. You are responsible for keeping your password, recovery phrase and devices secure.</li>
          <li>Your key vault is sealed with a key derived from your password. You can create a 24-word recovery phrase from Settings at any time; it seals a backup of your key bundle, and presenting it later lets you rotate your password and keep your keys. If you never create one — or lose BOTH the password and the phrase — the encryption identity is re-provisioned and older ciphertexts are unreadable.</li>
          <li>Keep the recovery phrase offline and private — anyone who obtains it can take over your account. We can never reset a password for you by email: accounts have none.</li>
          <li>One person should not impersonate another, and handles may not be registered to deceive.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="2. Team workspaces and the manager role">
        <p>
          A team workspace is created and governed by a single manager. By creating a workspace you
          accept the following responsibilities:
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>You are the only account that can provision, approve, suspend, reset credentials for or remove team members, and change team settings.</li>
          <li>You are responsible for the credentials you issue, for rotating them, and for removing members who should no longer have access.</li>
          <li>You are responsible for the retention window, default self-destruct timer and channel policy you configure.</li>
          <li>You must have a lawful basis to create accounts for the people you add to the workspace.</li>
          <li>Ownership can be transferred to another active member; you remain responsible for actions taken before the transfer.</li>
        </ul>
        <p>
          Team message content is end-to-end encrypted (the operator stores ciphertext only); message
          lifetime is governed by the manager&apos;s retention setting, as described in the{' '}
          <Link className="text-[#0078fc] underline" href="/privacy">Privacy Policy</Link>.
        </p>
      </LegalSection>

      <LegalSection heading="3. Acceptable use">
        <p>You may not use the service to:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>break the law, infringe rights, or distribute content that is illegal in your jurisdiction;</li>
          <li>attempt to access accounts, teams, conversations or data you are not a member of;</li>
          <li>probe, scan or overload the service, or circumvent rate limits and authentication;</li>
          <li>upload malware, or use the service to harass or threaten anyone.</li>
        </ul>
        <p>
          Accounts and devices may be blocked when abuse is detected. Security controls include rate
          limiting, automatic lockdown after repeated failed sign-ins, and device-level registration
          blocks.
        </p>
      </LegalSection>

      <LegalSection heading="4. Availability and changes">
        <p>
          The service is provided as-is, without warranties. Features may change or be withdrawn.
          Free-tier hosting may sleep or restart instances; data persists because every record lives in
          the E2EE file vault mirrored to Postgres, and with no external database there is no cold start to
          wait out.
        </p>
      </LegalSection>

      <LegalSection heading="5. Security limitations">
        <p>
          The code has been through zero-context security reviews (findings are triaged publicly in the
          repository), but it has not received a formal third-party audit and does not claim
          Signal-equivalent security. Do not rely on it for emergencies or life-critical
          communication. You are responsible for your own device security.
        </p>
      </LegalSection>

      <LegalSection heading="6. Termination">
        <p>
          You may delete your personal account at any time from the app. A team manager may remove
          members and may delete team content. Accounts that violate these terms may be suspended or
          removed.
        </p>
      </LegalSection>

      <LegalSection heading="7. Liability">
        <p>
          To the maximum extent permitted by law, the operator is not liable for indirect or
          consequential loss, loss of data caused by lost credentials, or unauthorised access resulting
          from compromised devices or credentials.
        </p>
      </LegalSection>

      <LegalSection heading="8. Contact">
        <p>
          Questions about these terms should go to the operator of the deployment you are using. The
          source repository is at{' '}
          <Link className="text-[#0078fc] underline" href="https://github.com/kayan4bit/ucxp-messenger">
            github.com/kayan4bit/ucxp-messenger
          </Link>
          .
        </p>
      </LegalSection>
    </LegalLayout>
  )
}
