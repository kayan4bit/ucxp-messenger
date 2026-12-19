import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import './globals.css'

export const metadata: Metadata = {
  title: 'UCXP MESSENGER',
  description:
    'Wire-based end-to-end encrypted messenger. Proteus double-ratchet. OS X fluid Celestia shell.',
  manifest: '/manifest.webmanifest',
  applicationName: 'UCXP MESSENGER',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#eef1fb',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        {children}
      </body>
    </html>
  )
}
