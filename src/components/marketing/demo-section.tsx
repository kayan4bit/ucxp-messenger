'use client'

// ─────────────────────────────────────────────────────────────
// DEMO — a real recording of the product, not a mockup.
//
// The clip is encoded from an actual browser session (landing →
// personal door → team door → manager console → chat) and ships
// with the site at /demo/ucxp-demo.mp4. It autoplays muted only
// when motion is allowed; otherwise it waits for a click.
// ─────────────────────────────────────────────────────────────

import { useEffect, useRef } from 'react'

export function DemoSection() {
  const ref = useRef<HTMLVideoElement | null>(null)

  // Autoplay is decided on the client and applied to the element directly:
  // the server renders the accessible, user-controlled player, and motion
  // is only added when the visitor has not asked for less of it.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    el.removeAttribute('controls')
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) void el.play().catch(() => {})
        else el.pause()
      },
      { threshold: 0.35 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <section id="demo" className="mx-auto w-full max-w-6xl px-5 py-16 sm:py-24">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="text-[12px] font-bold uppercase tracking-[0.22em] text-[#0078fc]">
            Live demo
          </span>
          <h2 className="mt-3 max-w-xl text-[clamp(26px,3.4vw,40px)] font-extrabold leading-[1.05] tracking-[-0.03em] text-[#18232f]">
            The whole product, recorded — not mocked up.
          </h2>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-[#5a6478]">
            A real browser session: the 3D landing page, the personal door, the separate team door,
            a manager creating a workspace, and an encrypted message being sent.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href="/demo/ucxp-demo.mp4"
            className="rounded-xl bg-[#18232f] px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#243447]"
          >
            Download the clip
          </a>
          <a
            href="#screens"
            className="rounded-xl px-4 py-2.5 text-[13px] font-bold text-[#3c445e] ring-1 ring-black/10 transition hover:bg-black/5"
          >
            See every screen
          </a>
        </div>
      </div>

      <div className="mt-8 [perspective:1600px]">
        <div className="overflow-hidden rounded-[26px] bg-[#0b1020] p-2 ring-1 ring-black/10 shadow-[0_60px_120px_-60px_rgba(20,45,90,0.75)] transition-transform duration-500 will-change-transform hover:[transform:rotateX(0deg)] motion-safe:[transform:rotateX(3deg)]">
          <video
            ref={ref}
            className="block w-full rounded-[18px] bg-black"
            poster="/demo/ucxp-demo-poster.jpg"
            src="/demo/ucxp-demo.mp4"
            muted
            loop
            playsInline
            controls
            preload="metadata"
            aria-label="Screen recording of UCXP Messenger: landing page, sign-in doors, team manager console and chat"
          />
        </div>
      </div>
    </section>
  )
}
