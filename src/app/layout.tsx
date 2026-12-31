import type { Metadata, Viewport } from 'next'
import { DegradedBanner } from '@/components/shell/degraded-banner'
import './globals.css'
import './nothing-os.css'

export const metadata: Metadata = {
  // Hosts differ (Space, Render, Railway, self-hosted), and canonical/OG URLs
  // must follow the host that is actually serving. UCXP_PUBLIC_ORIGIN wins.
  metadataBase: new URL(process.env.UCXP_PUBLIC_ORIGIN || 'https://ucxpmessenger-67kj.zai-ai.site'),
  title: 'UCXP MESSENGER BY KAYAN ERKAMA — Zero-Trust E2EE Chat',
  description:
    'UCXP MESSENGER: a zero-trust, end-to-end encrypted messenger. Made by the UCXP PROJECT and GHOST PROJECT — Kayan Erkama.',
  applicationName: 'UCXP MESSENGER',
  authors: [{ name: 'UCXP PROJECT × GHOST PROJECT — Kayan Erkama' }],
  keywords: ['E2EE', 'messenger', 'encryption', 'UCXP', 'ERKAMA'],
  manifest: '/manifest.webmanifest',
  openGraph: {
    type: 'website',
    siteName: 'UCXP Messenger',
    title: 'UCXP Messenger — private chats, isolated teams',
    description:
      'Client-side end-to-end encryption, a password-sealed key vault, no email or phone in the data model, and one-manager team workspaces as a separate identity universe.',
    url: '/',
    images: [{ url: '/icons/icon-512.png', width: 512, height: 512, alt: 'UCXP Messenger' }],
  },
  twitter: {
    card: 'summary',
    title: 'UCXP Messenger — private chats, isolated teams',
    description:
      'Client-side end-to-end encryption, a password-sealed key vault, no email or phone in the data model, and one-manager team workspaces.',
  },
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
  themeColor: '#000000',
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
        {/* Default Nothing OS fonts start loading with the HTML, so the
            dot-matrix title paints without waiting for CSS discovery. */}
        <link rel="preload" href="/fonts/doto-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/space-mono-400.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        {/* THEME ENGINE — pre-paint restore (no flash). The theme id
            lives in localStorage['ucxp.theme']; the [data-theme] token
            blocks in globals.css do the rest. Runs before first paint. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('ucxp.theme');if(!t||!/^[a-z0-9-]{1,32}$/.test(t))t='nothing';var m=localStorage.getItem('ucxp.theme-mode');if(m!=='light'&&m!=='dark')m=t==='nothing'?'dark':'dark';document.documentElement.dataset.theme=t;document.documentElement.classList.remove(m==='light'?'dark':'light');document.documentElement.classList.add(m);document.documentElement.style.colorScheme=m}catch(e){document.documentElement.dataset.theme='nothing';document.documentElement.classList.remove('light');document.documentElement.classList.add('dark');document.documentElement.style.colorScheme='dark'}`,
          }}
        />
      </head>
      <body className="antialiased nothing-os">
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
              background: '#000000',
              color: '#f4f4f1',
              textAlign: 'center',
              padding: 24,
              fontFamily: 'ui-sans-serif, system-ui, sans-serif',
            }}
          >
            <span style={{ fontSize: 30, fontWeight: 800, letterSpacing: '-0.02em' }}>ucxp</span>
            <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: '0.28em' }}>
              UCXP MESSENGER REQUIRES JAVASCRIPT — ENABLE IT TO CONTINUE.
            </span>
          </div>
        </noscript>
        <DegradedBanner />
        {children}
      </body>
    </html>
  )
}
