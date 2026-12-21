'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'

type RevealProps = {
  children: ReactNode
  /** Delay in ms before the element settles — stagger a row of cards with this. */
  delay?: number
  className?: string
}

type Phase = 'idle' | 'hidden' | 'shown'

// Entrance animation for long marketing pages: content below the fold starts
// slightly low and transparent, then settles once it scrolls into view.
//
// The server renders `idle`, which is fully visible, so the page still reads
// with JavaScript disabled and nothing flashes for content that is already on
// screen. Only elements that mount off-screen get the hidden phase, and users
// who ask for reduced motion never enter it at all.
export function Reveal({ children, delay = 0, className }: RevealProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<Phase>('idle')

  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (typeof IntersectionObserver === 'undefined') return

    const box = node.getBoundingClientRect()
    if (box.top < window.innerHeight * 0.92) return

    setPhase('hidden')
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          setPhase('shown')
          observer.disconnect()
        }
      },
      { rootMargin: '0px 0px -12% 0px', threshold: 0.12 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const hidden = phase === 'hidden'
  return (
    <div
      ref={ref}
      className={className}
      style={{
        opacity: hidden ? 0 : 1,
        transform: hidden ? 'translate3d(0,14px,0)' : 'none',
        transition: 'opacity .5s ease, transform .5s cubic-bezier(.22,.61,.36,1)',
        transitionDelay: phase === 'shown' ? `${delay}ms` : '0ms',
        willChange: hidden ? 'opacity, transform' : 'auto',
      }}
    >
      {children}
    </div>
  )
}
