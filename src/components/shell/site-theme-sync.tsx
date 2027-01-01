'use client'

// ─────────────────────────────────────────────────────────────
// SITE THEME SYNC — keeps the owner-directive theme contract alive
// across client-side navigation:
//   • messenger routes (/chat, legacy /app alias) → the user's own
//     skin (localStorage 'ucxp.theme', default NOTHING OS so the
//     dot-matrix look is the first thing a visitor sees).
//   • every other page → the FIRST OS theme (localStorage
//     'ucxp.siteTheme', default NOTHING OS — flat monochrome, no
//     liquid glass) unless the user explicitly overrode it.
// The pre-paint bootstrap in src/app/layout.tsx covers full page
// loads; this component covers soft navigations between surfaces.
// ─────────────────────────────────────────────────────────────
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

const MESSENGER = /^\/(chat|app)(\/|$)/

export function SiteThemeSync() {
  const pathname = usePathname() ?? '/'
  useEffect(() => {
    try {
      const root = document.documentElement
      if (MESSENGER.test(pathname)) {
        const t = localStorage.getItem('ucxp.theme') || 'nothing-os'
        const m = localStorage.getItem('ucxp.theme-mode') || 'dark'
        root.dataset.theme = t
        root.classList.remove('light', 'dark')
        root.classList.add(m)
      } else {
        const t = localStorage.getItem('ucxp.siteTheme') || 'nothing-os'
        const m = localStorage.getItem('ucxp.siteThemeMode') || 'dark'
        root.dataset.theme = t
        root.classList.remove('light', 'dark')
        root.classList.add(m)
      }
    } catch {
      /* private mode / storage disabled — keep whatever painted */
    }
  }, [pathname])
  return null
}
