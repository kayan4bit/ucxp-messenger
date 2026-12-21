'use client'

import { useEffect, useRef } from 'react'

// A 2px reading-progress bar pinned under the public header. Writes to a CSS
// custom property from a rAF-throttled scroll handler so the browser only
// composites one transform per frame — no React re-render per scroll event.
export function ScrollProgress() {
  const bar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let frame = 0
    const paint = () => {
      frame = 0
      const doc = document.documentElement
      const scrollable = doc.scrollHeight - doc.clientHeight
      const ratio = scrollable > 0 ? Math.min(1, Math.max(0, doc.scrollTop / scrollable)) : 0
      bar.current?.style.setProperty('--ucxp-progress', ratio.toFixed(4))
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(paint)
    }
    paint()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [])

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px] bg-transparent"
    >
      <div
        ref={bar}
        className="h-full origin-left bg-[linear-gradient(90deg,#0078fc,#7c5cff)]"
        style={{ transform: 'scaleX(var(--ucxp-progress,0))' }}
      />
    </div>
  )
}
