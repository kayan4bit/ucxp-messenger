'use client'

// ─────────────────────────────────────────────────────────────
// TEAM ROUTES LAYOUT — the Teams pages render through the app's
// i18n engine (t('team.*') keys across 22 languages). The i18n
// context is client-scoped, so the provider mounts here instead
// of being repeated in every team page.
// ─────────────────────────────────────────────────────────────

import { I18nProvider } from '@/lib/i18n'

export default function TeamLayout({ children }: { children: React.ReactNode }) {
  return <I18nProvider>{children}</I18nProvider>
}
