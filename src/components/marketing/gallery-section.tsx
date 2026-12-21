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
  { src: '/screens/chat.jpg', title: 'Chat', note: 'Member-scoped, encrypted, ephemeral' },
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
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={shot.src}
                  alt={`${shot.title} — UCXP Messenger`}
                  loading="lazy"
                  width={1280}
                  height={800}
                  className="aspect-[16/10] w-full object-cover object-top transition duration-500 group-hover:scale-[1.02]"
                />
              </button>
              <figcaption className="mt-2.5 flex items-baseline justify-between gap-3 px-1">
                <span className="text-[13.5px] font-extrabold tracking-tight text-[#18232f]">
                  {shot.title}
                </span>
                <span className="text-right text-[12px] font-semibold text-[#7a8497]">{shot.note}</span>
              </figcaption>
            </figure>
          ))}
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
          {/* eslint-disable-next-line @next/next/no-img-element */}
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
