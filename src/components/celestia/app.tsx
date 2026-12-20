'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — app root (client).
// Phase router: boot → auth → app. Kick off the Wire engine
// boot exactly once, then render the matching surface.
// ─────────────────────────────────────────────────────────────

import { useEffect, useRef } from 'react'
import { useApp } from '@/lib/wire/store'
import { BootSplash } from './boot-splash'
import { AuthWindow } from './auth-window'
import { Shell } from './shell'

export function App() {
  const phase = useApp(s => s.phase)
  const bootError = useApp(s => s.bootError)
  const boot = useApp(s => s.boot)
  const bootedOnce = useRef(false)

  useEffect(() => {
    if (bootedOnce.current) return
    bootedOnce.current = true
    void boot()
  }, [boot])

  // Failsafe watchdog: if the boot sequence ever stalls (slow network,
  // dev hot-swap of the store module, or a hung request), re-run it so
  // the app can never sit on the splash forever.
  useEffect(() => {
    if (phase !== 'boot') return
    const t = setTimeout(() => {
      if (useApp.getState().phase === 'boot') void useApp.getState().boot()
    }, 12000)
    return () => clearTimeout(t)
  }, [phase])

  if (phase === 'boot') return <BootSplash error={bootError} />
  if (phase === 'auth') return <AuthWindow />
  return <Shell />
}
