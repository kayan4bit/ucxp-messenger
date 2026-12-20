import type { Metadata, Viewport } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'UCXP Messenger — End-to-End Encrypted Chat',
  description:
    'UCXP MESSENGER: a Wire-based E2EE messenger for personal chats and teams. Proteus ratchet, calling, photos, voice notes, GIFs, reactions and edits.',
  applicationName: 'UCXP Messenger',
  icons: { icon: '/icon.svg' },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f4f1fb',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">{children}</body>
    </html>
  )
}
