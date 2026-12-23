import type { Metadata } from 'next'
import Landing from '@/components/marketing/landing'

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

export default function Home() {
  return <Landing />
}
