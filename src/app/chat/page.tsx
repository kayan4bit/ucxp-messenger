'use client'

// /chat — the messenger. All of the app logic lives in the shared
// AppRoot so /settings can mount the same shell (with the settings
// sheet already open) without duplicating a single line.

import { AppRoot } from '@/components/shell/app-root'

export default function ChatPage() {
  return <AppRoot />
}
