import type { Metadata } from 'next'
import { AppRoot } from '@/components/shell/app-root'

// ─────────────────────────────────────────────────────────────
// /settings — the standalone Settings page.
//
// Mounts the full messenger shell with the settings sheet already
// open, so every setting (profile, privacy toggles, notifications,
// sounds, security, sessions, data export, danger zone) is reachable
// from a real URL — bookmarkable, shareable with support, and with
// clean metadata. Anonymous visitors are bounced to /signin by the
// proxy (same cookie-presence contract as /chat); a signed-in user
// lands straight inside their own settings.
// ─────────────────────────────────────────────────────────────

export const metadata: Metadata = {
  title: 'Settings — UCXP Messenger',
  description:
    'Profile, privacy, notifications, sounds, security, sessions and data export for your UCXP Messenger account.',
  robots: { index: false, follow: false },
}

export default function SettingsPage() {
  return <AppRoot initialSettingsOpen />
}
