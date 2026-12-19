'use client'

import { motion } from 'framer-motion'
import { Shield } from 'lucide-react'

const SPRING = { type: 'spring', stiffness: 260, damping: 26 } as const

export default function BootSplash() {
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden">
      {/* Drifting aurora blobs. */}
      <div aria-hidden className="aurora-blob left-[6%] top-[10%] size-72 bg-[#c9b8ff]/70" />
      <div
        aria-hidden
        className="aurora-blob right-[8%] top-[16%] size-80 bg-[#ffd2e0]/60"
        style={{ animationDelay: '-9s' }}
      />
      <div
        aria-hidden
        className="aurora-blob bottom-[4%] left-[38%] size-96 bg-[#c8f3e0]/55"
        style={{ animationDelay: '-18s' }}
      />

      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING}
        className="relative z-10 flex flex-col items-center gap-5"
      >
        <h1 className="wordmark-shimmer select-none text-6xl font-bold tracking-[0.16em] sm:text-7xl">
          UCXP
        </h1>
        <p className="select-none text-[10px] font-medium tracking-[0.5em] text-muted-foreground">
          MESSENGER
        </p>
        <div className="glass flex items-center gap-2 rounded-full px-4 py-2 text-[11px] font-semibold tracking-[0.22em] text-primary">
          <Shield className="size-3.5" aria-hidden />
          PROTEUS E2EE
        </div>
      </motion.div>
    </div>
  )
}
