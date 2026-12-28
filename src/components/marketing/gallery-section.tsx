'use client'

// ─────────────────────────────────────────────────────────────
// GALLERY — every real screen, captured from the running app.
//
// These are the same files committed under docs/screenshots, so
// what the marketing page shows and what the repository ships
// cannot drift apart. Tiles lift on hover; reduced motion keeps
// them flat.
// ─────────────────────────────────────────────────────────────

import { useState } from 'react'

const SHOTS = [
  { src: '/screens/landing.jpg', title: 'Landing', note: '3D hero, depth parallax, live session state' },
  { src: '/screens/signin-personal.jpg', title: 'Personal door', note: 'Light, blue, username + password' },
  { src: '/screens/signin-team.jpg', title: 'Team door', note: 'Ink and violet, username@team' },
  { src: '/screens/team-console.jpg', title: 'Manager console', note: 'Single manager provisions every member' },
  { src: '/screens/team-chat.jpg', title: 'Team chat', note: '#general, manager-scoped, self-destruct pill' },
  { src: '/screens/chat-empty.jpg', title: 'Personal messenger', note: 'Empty state that explains the product' },
  { src: '/screens/mobile.jpg', title: 'Mobile', note: '390px, same app, no layout breaks' },
] as const

export function GallerySection() {
  const [active, setActive] = useState<string | null>(null)

  return (
    <section id="screens" className="border-y border-black/5 bg-white/55 py-16">
      <div className="mx-auto w-full max-w-6xl px-5">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <span className="text-[12px] font-bold uppercase tracking-[0.22em] text-[#0078fc]">
              Screens
            </span>
            <h2 className="mt-3 text-[clamp(26px,3.4vw,38px)] font-extrabold leading-[1.05] tracking-[-0.03em] text-[#18232f]">
              Every screen, as it actually renders.
            </h2>
          </div>
          <p className="max-w-sm text-[14px] leading-relaxed text-[#5a6478]">
            Captured from the live build at 1280×800 and 390×844. The two doors are deliberately
            different products — nobody should type a personal password into a team form.
          </p>
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {SHOTS.map((shot) => (
            <figure key={shot.src} className="group">
              <button
                type="button"
                onClick={() => setActive(shot.src)}
                className="block w-full overflow-hidden rounded-2xl bg-white text-left ring-1 ring-black/8 shadow-[0_24px_50px_-40px_rgba(20,45,90,0.8)] transition duration-300 motion-safe:hover:-translate-y-1 motion-safe:hover:shadow-[0_34px_60px_-38px_rgba(20,45,90,0.9)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0078fc]"
              >
                <img
                  src={shot.src}
                  alt={`${shot.title} — UCXP Messenger`}
                  loading="lazy"
                  width={1280}
                  height={800}
                  className="aspect-[16/10] w-full object-cover object-top transition duration-500 group-hover:scale-[1.02]"
                />
              </button>
              <figcaption className="mt-2.5 px-1">
                <span className="block text-[13.5px] font-extrabold tracking-tight text-[#18232f]">
                  {shot.title}
                </span>
                <span className="mt-0.5 block text-[12px] leading-snug text-[#7a8497]">{shot.note}</span>
              </figcaption>
            </figure>
          ))}
          {/* CTA tile — balances the grid (8 tiles = 3+3+2 / 4+4) and gives
              the gallery an action instead of a ragged last row. */}
          <figure>
            <a
              href="/signup"
              className="flex aspect-[16/10] w-full flex-col items-start justify-between rounded-2xl p-5 ring-1 ring-[#0078fc]/25 transition duration-300 motion-safe:hover:-translate-y-1 motion-safe:hover:shadow-[0_34px_60px_-38px_rgba(0,120,252,0.55)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0078fc]"
              style={{ background: 'linear-gradient(150deg,#18232f 0%,#0d2c56 55%,#0a3f7a 100%)' }}
            >
              <span className="text-[10.5px] font-black uppercase tracking-[0.18em] text-[#7db4ff]">
                Live build
              </span>
              <span className="text-left">
                <span className="block text-[19px] font-extrabold leading-tight tracking-tight text-white">
                  This one runs in your browser.
                </span>
                <span className="mt-1.5 block text-[12.5px] leading-relaxed text-white/60">
                  Create an account and open a real E2EE conversation — no app install.
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#0078fc] px-3.5 py-2 text-[12.5px] font-bold text-white">
                See it live →
              </span>
            </a>
          </figure>
        </div>
      </div>

      {active ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Screenshot"
          className="fixed inset-0 z-50 grid place-items-center bg-[#0b1020]/80 p-4 backdrop-blur-sm"
          onClick={() => setActive(null)}
        >
          <img
            src={active}
            alt="UCXP Messenger screenshot"
            className="max-h-[88dvh] w-auto rounded-2xl ring-1 ring-white/20"
          />
        </div>
      ) : null}
    </section>
  )
}
