import type { Metadata, Viewport } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'UCXP MESSENGER BY KAYAN ERKAMA — Zero-Trust E2EE Chat',
  description:
    'UCXP MESSENGER: a zero-trust, end-to-end encrypted messenger. Made by the UCXP PROJECT and GHOST PROJECT — Kayan Erkama.',
  applicationName: 'UCXP MESSENGER',
  authors: [{ name: 'UCXP PROJECT × GHOST PROJECT — Kayan Erkama' }],
  keywords: ['E2EE', 'messenger', 'encryption', 'UCXP', 'ERKAMA'],
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'UCXP',
  },
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
  },
}

export const viewport: Viewport = {
  themeColor: '#a9c6e8',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // Mobile keyboards resize the CONTENT, never the viewport — keeps the
  // composer and call overlay laid out correctly while typing.
  interactiveWidget: 'resizes-content',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* Inter — the design's typeface (400..800) */}
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
        {/* THEME ENGINE — pre-paint restore (no flash). The theme id
            lives in localStorage['ucxp.theme']; the [data-theme] token
            blocks in globals.css do the rest. Runs before first paint. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('ucxp.theme');if(t){document.documentElement.dataset.theme=t;var m=localStorage.getItem('ucxp.theme-mode')||'light';document.documentElement.classList.remove('light','dark');document.documentElement.classList.add(m)}}catch(e){}`,
          }}
        />
      </head>
      <body className="antialiased">
        {/* C3-F2 — no-JS surface: the messenger is 100% client-side (E2EE
            lives in the browser), so without JS there is nothing to show. */}
        <noscript>
          <div
            style={{
              minHeight: '100dvh',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              background: '#a9c6e8',
              color: '#18232f',
              textAlign: 'center',
              padding: 24,
              fontFamily: 'Inter, system-ui, sans-serif',
            }}
          >
            <span style={{ fontSize: 30, fontWeight: 800, letterSpacing: '-0.02em' }}>ucxp</span>
            <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: '0.28em' }}>
              UCXP MESSENGER REQUIRES JAVASCRIPT — ENABLE IT TO CONTINUE.
            </span>
          </div>
        </noscript>
        {children}
      </body>
    </html>
  )
}
