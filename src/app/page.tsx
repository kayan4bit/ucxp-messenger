import type { Metadata } from 'next'
import Landing from '@/components/marketing/landing'
import verified from '@/lib/blood/verified.json'

export const metadata: Metadata = {
  title: 'UCXP Messenger — private chats and isolated team workspaces',
  description:
    'End-to-end encrypted personal messaging and fully isolated username@team workspaces with single-manager governance, stored in an E2EE file vault mirrored to a hosted Postgres database.',
  alternates: { canonical: '/' },
  openGraph: {
    title: 'UCXP Messenger',
    description:
      'Private chats, isolated team workspaces, single-manager control. Built by Kayan Erkama.',
    type: 'website',
  },
}

// ─────────────────────────────────────────────────────────────
// BLOOD FORGE STATS — read from the build-time CI manifest
// (emitted by scripts/verify-blood-components.mjs after a real
// compiler run). `playground:*` entries are sample programs, not
// forge components — excluded here, same rule as the forge page
// itself. This is static data bundled at build time: zero runtime
// cost, no client JS, no user input (XSS-safe by construction).
// ─────────────────────────────────────────────────────────────
const forgeEntries = Object.entries(verified.components).filter(
  ([id]) => !id.startsWith('playground:'),
)

const bloodStats = {
  components: forgeEntries.filter(([, c]) => c.ok).length,
  tests: forgeEntries.reduce((acc, [, c]) => acc + c.tests, 0),
  compiler: verified.compiler,
}

export default function Home() {
  return <Landing bloodStats={bloodStats} />
}
