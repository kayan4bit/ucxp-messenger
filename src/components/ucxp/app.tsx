'use client'

import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useApp } from '@/lib/wire/store'
import AuthPanel from './auth-panel'
import BootSplash from './boot-splash'
import Shell from './shell'

export default function UCXPApp() {
  const phase = useApp(s => s.phase)
  const booted = useRef(false)

  useEffect(() => {
    if (booted.current) return
    booted.current = true
    void useApp.getState().boot()
    // PWA: register the installable-webapp service worker.
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    }
  }, [])

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex h-dvh w-full flex-col overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={phase}
            className="h-full w-full"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: 'easeOut' }}
          >
            {phase === 'boot' ? (
              <BootSplash />
            ) : phase === 'auth' ? (
              <AuthPanel />
            ) : (
              <div className="h-full w-full p-0 sm:p-4 md:p-6 lg:p-8">
                <Shell />
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </TooltipProvider>
  )
}
