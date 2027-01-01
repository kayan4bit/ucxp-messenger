import type { Metadata, Viewport } from 'next'
import { headers } from 'next/headers'
import { DegradedBanner } from '@/components/shell/degraded-banner'
import { SiteThemeSync } from '@/components/shell/site-theme-sync'
import './globals.css'
// POLISH LAYER (new file): additive glass / bubble / composer refinement
// plus the immersive Focus Mode. Loaded after globals so it only overrides.
import './polish.css'
// NOTHING OS DOT-MATRIX PASS: loaded last so it refines the Nothing OS
// site theme without touching the other skins.
import './nothing-dots.css'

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
  themeColor: '#ffffff',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // Mobile keyboards resize the CONTENT, never the viewport — keeps the
  // composer and call overlay laid out correctly while typing.
  interactiveWidget: 'resizes-content',
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  // CSP NONCE (2026-12-30): minted by src/middleware.ts — stamped on the
  // inline theme bootstrap so 'strict-dynamic' policies let it run while
  // any injected inline script is blocked.
  const nonce = (await headers()).get('x-nonce') ?? undefined
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* THEME ENGINE — pre-paint restore (no flash). Owner directive
            2026-12-31: the FIRST OS theme (NOTHING OS) is the DEFAULT for
            every page EXCEPT the messenger itself — there the user's own
            ucxp.theme skin applies (NOTHING OS in the messenger is opt-in,
            "unless user does it"). Messenger routes: /chat (+ legacy /app
            alias). The [data-theme] token blocks in globals.css do the rest.
            Runs before first paint. */}
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `try{var p=location.pathname;var isMsg=/^\\/(chat|app)(\\/|$)/.test(p);var t=isMsg?(localStorage.getItem('ucxp.theme')||'nothing-os'):(localStorage.getItem('ucxp.siteTheme')||'nothing-os');var m=isMsg?(localStorage.getItem('ucxp.theme-mode')||'dark'):(localStorage.getItem('ucxp.siteThemeMode')||'dark');document.documentElement.dataset.theme=t;document.documentElement.classList.remove('light','dark');document.documentElement.classList.add(m)}catch(e){}`,
          }}
        />
        {/* Route-aware theme sync — the bootstrap above only runs on full
            page loads; this keeps the right theme when the router soft-
            navigates between messenger and non-messenger surfaces. */}
        <SiteThemeSync />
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
              background: '#ffffff',
              color: '#18232f',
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
