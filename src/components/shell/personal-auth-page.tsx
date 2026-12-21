'use client'

// ─────────────────────────────────────────────────────────────
// PERSONAL AUTH PAGE — /signin and /signup.
//
// The consumer door is its own route so the landing page can send
// people straight at it, and so the two identities (personal vs
// username@team) never share a URL. The form itself is the same
// component the /chat gate renders, so behaviour cannot drift.
// ─────────────────────────────────────────────────────────────

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { I18nProvider } from '@/lib/i18n'
import { useErkama } from '@/lib/store'
import { SignIn } from '@/components/shell/gates'

function RedirectWhenSignedIn() {
  const router = useRouter()
  const me = useErkama((s) => s.me)
  const phase = useErkama((s) => s.phase)

  useEffect(() => {
    if (me && phase !== 'boot' && phase !== 'banned') router.replace('/chat')
  }, [me, phase, router])

  return null
}

export function PersonalAuthPage({ mode }: { mode: 'signin' | 'register' }) {
  return (
    <I18nProvider>
      <RedirectWhenSignedIn />
      <SignIn initialMode={mode} />
    </I18nProvider>
  )
}
