'use client'

// ─────────────────────────────────────────────────────────────
// PUBLIC LANDING PAGE
//
// GPU-only motion: every effect is a transform/opacity change driven
// by a single rAF-throttled scroll listener plus a pointer listener on
// the hero. Nothing reads layout during the animation frame except one
// cached bounding box, and everything is disabled when the visitor asks
// for reduced motion.
// ─────────────────────────────────────────────────────────────

import Link from 'next/link'
import { GallerySection } from '@/components/marketing/gallery-section'
import { useEffect, useRef, useState } from 'react'
import ThemesShowcase from '@/components/marketing/themes-showcase'
import { SiteFooter, SiteHeader } from '@/components/marketing/site-chrome'
import { LiveNetworkStrip } from '@/components/marketing/live-network'
import s from '@/components/marketing/landing.module.css'

/** Stroke icons — always render, unlike emoji glyphs in headless/older fonts. */
function Mark({ name }: { name: 'clock' | 'shield' | 'chat' | 'eye' | 'waves' | 'box' }) {
  const paths: Record<string, string> = {
    clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
    shield: 'M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6l7-3Z',
    chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12Z',
    eye: 'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Zm10 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
    waves: 'M3 12h3l2-5 3 10 3-8 2 3h5',
    box: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 0v18M4 7.5l8 4.5 8-4.5',
  }
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-6 w-6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}

interface SessionInfo {
  username: string | null
  displayName: string
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const apply = () => setReduced(mq.matches)
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [])
  return reduced
}

function CtaButton({
  href,
  children,
  tone = 'primary',
}: {
  href: string
  children: React.ReactNode
  tone?: 'primary' | 'ghost' | 'team'
}) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0078fc] focus-visible:ring-offset-2'
  const tones: Record<string, string> = {
    primary: 'bg-[#18232f] text-white hover:bg-[#243447] shadow-[0_14px_30px_-16px_rgba(20,45,90,0.8)]',
    ghost: 'bg-white/80 text-[#18232f] ring-1 ring-black/10 hover:bg-white',
    team: 'bg-[#0078fc] text-white hover:bg-[#0068dc] shadow-[0_14px_30px_-14px_rgba(0,120,252,0.9)]',
  }
  return (
    <Link href={href} className={`${base} ${tones[tone]}`}>
      {children}
    </Link>
  )
}

/** Server-computed Blood Forge stats from the build-time CI manifest. */
export type BloodStats = { components: number; tests: number; compiler: string }

export default function Landing({ bloodStats }: { bloodStats?: BloodStats }) {
  const reduced = useReducedMotion()
  const [session, setSession] = useState<SessionInfo | null>(null)
  const pageRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const phoneRef = useRef<HTMLDivElement | null>(null)

  // Session probe: the landing stays public; a signed-in visitor gets a
  // direct route back into the messenger.
  useEffect(() => {
    let alive = true
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) return null
        const data = (await res.json().catch(() => null)) as
          | { user?: { username?: string | null; displayName?: string } }
          | null
        if (!data?.user) return null
        return { username: data.user.username ?? null, displayName: data.user.displayName ?? '' }
      })
      .then((info) => {
        if (alive && info) setSession(info)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  // Reveal-on-scroll (one observer, unobserved after first reveal).
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          entry.target.classList.add(s.revealIn)
          observer.unobserve(entry.target)
        }
      },
      { rootMargin: '0px 0px -12% 0px', threshold: 0.12 },
    )
    const nodes = pageRef.current?.querySelectorAll<HTMLElement>('[data-reveal]') ?? []
    nodes.forEach((node) => observer.observe(node))
    return () => observer.disconnect()
  }, [])

  // Scroll + pointer driven 3D transforms.
  useEffect(() => {
    if (reduced) return
    let frame = 0
    let pointerX = 0
    let pointerY = 0

    const paint = () => {
      frame = 0
      const scrollY = window.scrollY
      const phone = phoneRef.current
      if (phone) {
        const p = Math.min(1, Math.max(0, scrollY / 900))
        const rotX = 14 - p * 22 + pointerY * 6
        const rotY = -12 + p * 18 + pointerX * 8
        phone.style.transform = `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translateZ(${(p * -40).toFixed(1)}px)`
      }
      const layers = pageRef.current?.querySelectorAll<HTMLElement>('[data-depth]') ?? []
      layers.forEach((el) => {
        const depth = Number(el.dataset.depth ?? '0.06')
        el.style.transform = `translate3d(0, ${(scrollY * depth).toFixed(1)}px, 0)`
      })
    }

    const onScroll = () => {
      if (frame) return
      frame = window.requestAnimationFrame(paint)
    }
    const onPointer = (event: PointerEvent) => {
      const rect = stageRef.current?.getBoundingClientRect()
      if (!rect) return
      pointerX = (event.clientX - rect.left) / rect.width - 0.5
      pointerY = (event.clientY - rect.top) / rect.height - 0.5
      onScroll()
    }

    paint()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pointermove', onPointer, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('pointermove', onPointer)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [reduced])

  return (
    <div ref={pageRef} className={s.page}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#18232f] focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-white"
      >
        Skip to content
      </a>
      <SiteHeader />

      {session && (
        <div className="mx-auto mb-2 w-full max-w-6xl px-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#0078fc]/20 bg-white/80 px-5 py-3.5 text-[13px] font-semibold text-[#3c445e] shadow-sm">
            <span>
              Signed in as{' '}
              <span className="font-extrabold text-[#18232f]">
                {session.username ? `@${session.username}` : session.displayName}
              </span>
            </span>
            <Link
              href="/signin"
              className="shrink-0 rounded-xl bg-[#0078fc] px-4 py-2 text-[13px] font-bold text-white hover:bg-[#0068dc]"
            >
              Continue to your chats →
            </Link>
          </div>
        </div>
      )}

      <main id="main" className="flex-1">
        {/* ── HERO ─────────────────────────────────────────── */}
        <section ref={stageRef} className={`${s.stage} relative mx-auto w-full max-w-6xl px-5 pb-16 pt-6 sm:pt-10`}>
          <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_0.95fr]">
            <div>
              <p className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1.5 rounded-full bg-white/80 px-3.5 py-2 text-[9.5px] font-bold uppercase tracking-[0.12em] text-[#0078fc] ring-1 ring-[#0078fc]/20 sm:gap-x-2.5 sm:text-[11px] sm:tracking-[0.16em]">
                <span className="inline-flex whitespace-nowrap items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#0078fc]" aria-hidden="true" />
                  Post-quantum E2EE
                </span>
                <span className="inline-flex whitespace-nowrap items-center gap-2">
                  <span className="text-[#0078fc]/40" aria-hidden="true">·</span>
                  File-first vault
                </span>
                <span className="inline-flex whitespace-nowrap items-center gap-2">
                  <span className="text-[#0078fc]/40" aria-hidden="true">·</span>
                  Zero-trust messaging
                </span>
                <span className="inline-flex whitespace-nowrap items-center gap-2">
                  <span className="text-[#0078fc]/40" aria-hidden="true">·</span>
                  <Link href="/blood" className="text-[#d71921]">Our app is written in Blood ◈</Link>
                </span>
                {bloodStats && bloodStats.components > 0 && (
                  <span className="inline-flex whitespace-nowrap items-center gap-2">
                    <span className="text-[#0078fc]/40" aria-hidden="true">·</span>
                    <Link
                      href="/blood/components"
                      className="text-[#d71921]"
                      title={bloodStats.compiler}
                    >
                      {bloodStats.components} components · {bloodStats.tests} tests ✓ compiled
                    </Link>
                  </span>
                )}
              </p>
              <h1 className="mt-5 text-[40px] font-black leading-[1.08] tracking-[-0.03em] text-[#18232f] sm:text-[56px]">
                Private chats.
                <br />
                <span className="text-[#0078fc]">Isolated teams.</span>
              </h1>
              <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-[#3c445e] sm:text-base">
                UCXP Messenger keeps personal conversations end-to-end encrypted on your device, and
                runs team workspaces as a completely separate identity universe —{' '}
                <code className="rounded bg-white/70 px-1.5 py-0.5 text-[13px] font-bold text-[#18232f]">
                  alex@acme
                </code>{' '}
                — governed by a single team manager.
              </p>

              <div className="mt-7 flex max-w-md flex-wrap items-center gap-3">
                <CtaButton href="/signup">Sign up — it&apos;s free</CtaButton>
                <CtaButton href="/signin" tone="ghost">
                  Sign in
                </CtaButton>
              </div>
              <p className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] font-semibold text-[#64748b]">
                <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#94a0b2]">Teams</span>
                <Link href="/team/signup" className="font-bold text-[#0078fc] underline-offset-4 hover:underline">
                  Create a workspace →
                </Link>
                <span className="text-[#94a0b2]" aria-hidden="true">·</span>
                <Link href="/team/signin" className="underline-offset-4 hover:text-[#18232f] hover:underline">
                  Workspace sign in
                </Link>
              </p>

              <dl className="mt-10 grid max-w-lg grid-cols-3 gap-4 border-t border-black/5 pt-6">
                {[
                  ['PQ + E2EE', 'every DM'],
                  ['1 manager', 'per workspace'],
                  ['0 disk', 'dependencies'],
                ].map(([big, small]) => (
                  <div key={big}>
                    <dt className="text-base font-extrabold tracking-tight text-[#18232f] sm:text-lg">{big}</dt>
                    <dd className="mt-0.5 text-[9.5px] font-bold uppercase leading-tight tracking-[0.08em] text-[#64748b] sm:text-[11px] sm:tracking-[0.12em]">
                      {small}
                    </dd>
                  </div>
                ))}
              </dl>

              {/* LIVE NETWORK — aggregate, public traction signals (investor view). */}
              <LiveNetworkStrip />
            </div>

            <div className="relative flex justify-center lg:justify-end">
              <div
                className={s.glow}
                style={{ width: 280, height: 280, background: '#0078fc', top: -24, right: 14 }}
                aria-hidden="true"
              />
              <div
                className={s.glow}
                style={{ width: 180, height: 180, background: '#7c5cff', bottom: -8, left: 6, opacity: 0.32 }}
                aria-hidden="true"
              />

              <div ref={phoneRef} className={`${s.heroPhone} ${s.tilt}`}>
                <div className={s.phoneNotch} aria-hidden="true" />
                <div className={s.phoneScreen}>
                  <div className={s.mockRow}>
                    <div className={s.mockAvatar} aria-hidden="true" />
                    <div className="flex-1 space-y-1.5">
                      <div className={s.mockLine} style={{ width: '58%' }} />
                      <div className={s.mockLine} style={{ width: '38%', opacity: 0.6 }} />
                    </div>
                    <span className="text-[9px] font-black text-[#0078fc]">E2EE</span>
                  </div>
                  <div className="flex-1" aria-hidden="true" />
                  <div className={s.mockBubbleIn}>Keys never leave this device.</div>
                  <div className={s.mockBubbleOut}>Then the relay only sees ciphertext.</div>
                  <div className={s.mockRow}>
                    <div className={s.mockAvatar} style={{ background: 'linear-gradient(140deg,#d71921,#ff8a8a)' }} aria-hidden="true" />
                    <div className="flex-1 space-y-1.5">
                      <div className={s.mockLine} style={{ width: '66%' }} />
                      <div className={s.mockLine} style={{ width: '44%', opacity: 0.6 }} />
                    </div>
                    <span className="text-[9px] font-black text-[#248068]">READ</span>
                  </div>
                  <div className={s.mockBubbleIn}>Deleting it now. Same keys tomorrow?</div>
                  <div className={s.mockBubbleOut}>Always — keys never rotate on theme change.</div>
                  <div className={s.mockComposer}>
                    <span>Message · burns in 1 hour</span>
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-[#0078fc] text-[9px] font-black text-white">
                      ↑
                    </span>
                  </div>
                </div>

                <div
                  data-depth="0.06"
                  className={`${s.floatCard} ${s.parallaxLayer}`}
                  style={{ top: 14, left: -118 }}
                >
                  <span className="mr-1.5 text-[#248068]">●</span> E2EE on device
                </div>
                <div
                  data-depth="0.16"
                  className={`${s.floatCard} ${s.parallaxLayer}`}
                  style={{ bottom: 52, left: -92 }}
                >
                  <span className="mr-1.5 text-[#d71921]">◆</span> alex@acme
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* PRODUCTION: the demo-video section is retired — the live product
            at /signup is the demo. Removing it also drops a 3.7 MB asset from
            the marketing page's critical path. */}

        <GallerySection />

        {/* ── FEATURES ─────────────────────────────────────── */}
        <section id="features" className="mx-auto w-full max-w-6xl px-5 py-16">
          <div data-reveal className={s.reveal}>
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">The messenger</p>
            <h2 className="mt-2 max-w-2xl text-3xl font-extrabold tracking-tight text-[#18232f] sm:text-4xl">
              Privacy features that are actually wired up
            </h2>
          </div>

          <div className="mt-9 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                title: 'Post-quantum sessions (PQXDH)',
                body: 'Every direct chat now opens with a hybrid ML-KEM-1024 + ECDH handshake — a future quantum computer would have to break BOTH the lattice and the curve to unlock a recorded session. Downgrade-stripping is rejected by signed transcripts.',
                icon: 'shield' as const,
              },
              {
                title: 'Disappearing messages',
                body: 'Per-message TTL from 5 seconds to 24 hours. The server stores the expiry and purges it — the timer cannot be extended by the client.',
                icon: 'clock' as const,
              },
              {
                title: 'Session & device control',
                body: 'Every sign-in is a revocable session. See the device class, last use and expiry, then kill one device or all of them in a click.',
                icon: 'shield' as const,
              },
              {
                title: 'Replies & reactions',
                body: 'Quoted replies stay inside the conversation, and reactions travel as sealed envelopes — the relay never learns which emoji you sent.',
                icon: 'chat' as const,
              },
              {
                title: 'Read receipts you control',
                body: 'Turn receipts off and the server stops acknowledging reads to peers while still tracking your own unread state correctly.',
                icon: 'eye' as const,
              },
              {
                title: 'Typing only where allowed',
                body: 'Typing indicators are per-conversation signals, gated by your privacy settings and never broadcast on public channels.',
                icon: 'waves' as const,
              },
              {
                title: 'Encrypted export',
                body: 'Download your own chat backup as a client-encrypted archive. Only your password opens it — the server never holds the key.',
                icon: 'box' as const,
              },
              {
                title: 'Recovery phrase, not reset email',
                body: 'Create a 24-word BIP-39 phrase in Settings; it seals your key bundle in the browser. Zero-knowledge proof-of-possession later rotates your password without the server ever seeing the phrase, your keys, or your plaintext.',
                icon: 'box' as const,
              },
            ].map((feature, index) => (
              <div key={feature.title} data-reveal className={`${s.card3d} ${s.reveal}`}>
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#0078fc]/10 text-[#0078fc]">
                  <Mark name={feature.icon} />
                </span>
                <h3 className="mt-3 text-[15px] font-extrabold tracking-tight text-[#18232f]">
                  {feature.title}
                </h3>
                <p className="mt-2 text-[13px] leading-relaxed text-[#667284]">{feature.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ── THEMES ───────────────────────────────────────── */}
        <section id="themes" className="mx-auto w-full max-w-6xl px-5 py-16">
          <div data-reveal className={`${s.reveal} flex flex-wrap items-end justify-between gap-6`}>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Appearance</p>
              <h2 className="mt-2 max-w-2xl text-3xl font-extrabold tracking-tight text-[#18232f] sm:text-4xl">
                A skin for every mood. Same ciphertext underneath.
              </h2>
              <p className="mt-3 max-w-xl text-[14.5px] leading-relaxed text-[#3c445e]">
                Every skin is a real token set from the in-app picker — OLED blacks, AMOLED colour,
                paper-light and a few specials. Pick one below and the preview repaints with its actual
                background, surface and accent values. Themes are appearance only: they never touch
                keys, sessions or message encryption.
              </p>
            </div>
            <div className="hidden shrink-0 items-center gap-2 rounded-2xl bg-white/70 px-4 py-3 ring-1 ring-black/5 sm:flex">
              <span className="h-2 w-2 rounded-full bg-[#248068]" aria-hidden="true" />
              <span className="text-[11px] font-black uppercase tracking-[0.12em] text-[#3c445e]">
                Live registry preview
              </span>
            </div>
          </div>

          <div data-reveal className={`${s.reveal} mt-9`}>
            <ThemesShowcase />
          </div>
        </section>

        {/* ── TEAMS ────────────────────────────────────────── */}
        <section id="teams" className="relative overflow-hidden border-y border-black/5 bg-white/55 py-16">
          <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 lg:grid-cols-2">
            <div data-reveal className={s.reveal}>
              <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Teams</p>
              <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-[#18232f] sm:text-4xl">
                One workspace. One manager. Zero crossover.
              </h2>
              <p className="mt-4 text-[15px] leading-relaxed text-[#3c445e]">
                Team accounts are a separate universe: their own members, sessions, channels and
                messages. A consumer account cannot read, enumerate or join a team — and a team member
                cannot reach the consumer messenger.
              </p>
              <ul className="mt-6 space-y-3 text-[14px] text-[#3c445e]">
                {[
                  ['username@team logins', 'a dedicated sign-in and sign-up flow, separate from personal accounts.'],
                  ['Single-manager authority', 'only the workspace creator can provision, approve, suspend, reset or remove members.'],
                  ['Enforced twice', 'the Next.js API checks the manager role, and the vault’s digest-checked membership files refuse non-managers independently.'],
                  ['Manager-set retention', 'workspace retention and default self-destruct timers apply to every new message.'],
                ].map(([title, body]) => (
                  <li key={title} className="flex gap-3">
                    <span className="mt-1 grid h-5 w-5 flex-none place-items-center rounded-full bg-[#0078fc]/12 text-[11px] font-black text-[#0078fc]">
                      ✓
                    </span>
                    <span>
                      <strong className="font-extrabold text-[#18232f]">{title}</strong> — {body}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-7 flex flex-wrap gap-3">
                <CtaButton href="/team/signup" tone="team">
                  Create a workspace
                </CtaButton>
                <CtaButton href="/team/signin" tone="ghost">
                  Sign in for Teams
                </CtaButton>
              </div>
            </div>

            <div data-reveal className={`${s.reveal} ${s.tilt}`}>
              <div className={s.consoleMock}>
                <div className={s.consoleHead} aria-hidden="true">
                  <span className={s.consoleDot} />
                  <span className={s.consoleDot} />
                  <span className={s.consoleDot} />
                </div>
                <div className={s.consoleMuted}>{'// team manager console — acme'}</div>
                <div>
                  <span className={s.consoleOk}>✔</span> alex@acme <span className={s.consoleMuted}>MANAGER · active</span>
                </div>
                <div>
                  <span className={s.consoleOk}>✔</span> sam@acme <span className={s.consoleMuted}>MEMBER · active</span>
                </div>
                <div>
                  <span className={s.consoleWarn}>…</span> robin@acme <span className={s.consoleMuted}>MEMBER · invited</span>
                </div>
                <div className={s.consoleMuted}>──────────────────────────────</div>
                <div>
                  <span className={s.consoleOk}>→</span> provision member · approve · suspend
                </div>
                <div>
                  <span className={s.consoleOk}>→</span> reset credential · revoke sessions
                </div>
                <div>
                  <span className={s.consoleOk}>→</span> retention 30d · default TTL 1h
                </div>
                <div className={s.consoleMuted}>
                  non-manager attempts → 403 (API) · insufficient_privilege (RLS)
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── PRIVACY ──────────────────────────────────────── */}
        <section id="privacy" className="mx-auto w-full max-w-6xl px-5 py-16">
          <div data-reveal className={s.reveal}>
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Data boundaries</p>
            <h2 className="mt-2 max-w-2xl text-3xl font-extrabold tracking-tight text-[#18232f] sm:text-4xl">
              What the server can and cannot see
            </h2>
          </div>
          <div className="mt-9 grid gap-5 lg:grid-cols-3">
            {[
              {
                heading: 'Personal chats',
                tone: '#248068',
                lines: [
                  'Ciphertext, IVs, signatures, timestamps and membership.',
                  'Sealed key vaults and password hashes (scrypt).',
                  'Never plaintext, never your private keys.',
                ],
              },
              {
                heading: 'Team workspaces',
                tone: '#0078fc',
                lines: [
                  'Messages are sealed at rest with the deployment key.',
                  'Not end-to-end encrypted — the manager governs retention.',
                  'No consumer account data is ever joined to a team.',
                ],
              },
              {
                heading: 'What we refuse to store',
                tone: '#d71921',
                lines: [
                  'No IP addresses, no geolocation, no raw user agents.',
                  'No email addresses — accounts are username-only.',
                  'No public realtime channels; no cross-tenant queries.',
                ],
              },
            ].map((column, index) => (
              <div key={column.heading} data-reveal className={`${s.card3d} ${s.reveal}`}>
                <span
                  className="inline-block h-2 w-10 rounded-full"
                  style={{ background: column.tone }}
                  aria-hidden="true"
                />
                <h3 className="mt-3 text-[15px] font-extrabold text-[#18232f]">{column.heading}</h3>
                <ul className="mt-2 space-y-2 text-[13px] leading-relaxed text-[#667284]">
                  {column.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-6 text-[12px] font-semibold text-[#94a0b2]">
            Read the full <Link className="text-[#0078fc] underline" href="/privacy">Privacy Policy</Link> and{' '}
            <Link className="text-[#0078fc] underline" href="/terms">Terms of Service</Link>.
          </p>
        </section>

        {/* ── RELIABILITY ──────────────────────────────────── */}
        <section id="reliability" className="border-t border-black/5 bg-white/55 py-16">
          <div className="mx-auto w-full max-w-6xl px-5">
            <div data-reveal className={s.reveal}>
              <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Operations</p>
              <h2 className="mt-2 max-w-2xl text-3xl font-extrabold tracking-tight text-[#18232f] sm:text-4xl">
                Your accounts survive every redeploy
              </h2>
              <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#3c445e]">
                Every account, mailbox, group and team is sealed ciphertext in remote Postgres, with
                an encrypted on-machine vault mirror rebuilt on boot — never trapped in a container
                filesystem. A health probe proves all of it, every minute.
              </p>
            </div>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ['The vault is the source of truth', 'Every account and message is sealed ciphertext in Postgres with a vault mirror.'],
                ['Per-user, per-team folders', 'Each signup gets data/users/<handle>/; each team gets data/teams/<slug>/.'],
                ['Redeploys erase nothing', 'Boot hydration rebuilds the engine from the vault.'],
                ['One health probe', '/api/health checks the engine, schema and the vault.'],
              ].map(([title, body], index) => (
                <div key={title} data-reveal className={`${s.card3d} ${s.reveal}`}>
                  <h3 className="text-[14px] font-extrabold text-[#18232f]">{title}</h3>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#667284]">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── FAQ ──────────────────────────────────────────── */}

        {/* ── FINAL CTA ────────────────────────────────────── */}
        <section id="faq" className="mx-auto w-full max-w-4xl px-5 py-16">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Straight answers</p>
          <h2 className="mt-3 text-3xl font-black tracking-tight">Frequently asked questions</h2>
          <div className="mt-8 space-y-3">
            {[
              [
                'Can the server read my messages?',
                'No. Personal message bodies are encrypted in your browser before they leave it; the server stores ciphertext, an IV and a signature. It does see metadata — who talks to whom and when — and we say so plainly instead of pretending otherwise.',
              ],
              [
                'What happens if I forget my password?',
                'Your key vault is sealed with a key derived from your password — but Settings lets you seal a backup with an independent 24-word BIP-39 recovery phrase at any time. Enter the phrase on the reset screen and the server verifies a one-way fingerprint (never the phrase itself), rotates your password, and re-seals your vault — your keys and history stay yours. Lose both the password and the phrase and the old ciphertexts legitimately no longer decrypt: that is the cost of a system with no plaintext copies.',
              ],
              [
                'Are messages safe from future quantum computers?',
                'Direct sessions are opened with PQXDH — a hybrid handshake that mixes a classical ECDH secret with an ML-KEM-1024 (NIST FIPS 203) lattice secret, then ratchets forward from that root. An adversary recording traffic today must break BOTH assumptions to decrypt later; stripping the quantum half is rejected by signed transcripts. Post-quantum does not make you untraceable — it makes recorded ciphertext useless to a machine that does not exist yet.',
              ],
              [
                'Is a team workspace end-to-end encrypted?',
                'Yes — every team channel is sealed with a workspace channel key that only member devices hold. The server stores ciphertext only; removing or suspending a member rotates to a new key they never receive; the manager manages membership and key epochs but can never read message content. The full design (per-member key pairs sealed under passwords, ECIES key wraps, epoch rotation) is documented in docs/TEAMS-E2EE.md in the repository.',
              ],
              [
                'How do team and personal accounts stay separate?',
                'They live in separate vault folders, separate session cookies and separate code paths — a team member is never a row joined to personal conversations. A consumer session cannot touch team endpoints, and the API layer denies direct access to every store.',
              ],
              [
                'What if the server goes down?',
                'Canonical records live in the E2EE file vault, mirrored to Postgres — not on a container disk. Sleeping, restarting or redeploying the app loses nothing; the public /api/health probe reports engine, schema and vault readiness at all times.',
              ],
              [
                'Has the code been independently audited?',
                'Yes — twice, by zero-context independent auditors (2026-12-26): round 1 surfaced 21 findings, round 2 (after the Teams-E2EE and edit/password features) surfaced 9 more. Every high/medium finding was fixed the same day and triaged publicly in the repository (docs/audit/). We still do not claim Signal-equivalent guarantees — read the reports yourself, they are in the repo.',
              ],
            ].map(([q, a]) => (
              <details key={q} className="group rounded-2xl border border-black/5 bg-white px-5 py-4 shadow-sm [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[14.5px] font-extrabold text-[#18232f]">
                  {q}
                  <span
                    aria-hidden="true"
                    className="text-[#0078fc] transition-transform duration-200 group-open:rotate-45"
                  >
                    +
                  </span>
                </summary>
                <p className="mt-2.5 text-[13.5px] leading-relaxed text-[#3c445e]">{a}</p>
              </details>
            ))}
          </div>
          <p className="mt-8 border-t border-black/5 pt-6 text-[13px] font-semibold text-[#667284]">
            Want the full argument? Read{' '}
            <Link href="/why" className="font-bold text-[#0078fc] underline">
              why UCXP stands out
            </Link>
            .
          </p>
        </section>

        <section className="mx-auto w-full max-w-6xl px-5 py-16">
          <div className="relative overflow-hidden rounded-3xl bg-[#18232f] px-6 py-12 text-center shadow-[0_40px_80px_-40px_rgba(20,45,90,0.9)] sm:px-12">
            <div
              className={s.glow}
              style={{ width: 380, height: 380, background: '#0078fc', top: -160, left: -80, opacity: 0.35 }}
              aria-hidden="true"
            />
            <h2 className="relative text-3xl font-black tracking-tight text-white sm:text-4xl">
              Start with the messenger, or bring your team
            </h2>
            <p className="relative mx-auto mt-3 max-w-xl text-[14px] leading-relaxed text-white/70">
              Personal accounts are username-only. Team workspaces are managed by one designated
              manager with full control over members, credentials and retention.
            </p>
            <div className="relative mt-7 flex flex-wrap justify-center gap-3">
              <Link
                href="/signup"
                className="rounded-xl bg-white px-5 py-3 text-sm font-bold text-[#18232f] transition hover:bg-white/90"
              >
                Create a personal account
              </Link>
              <Link
                href="/team/signup"
                className="rounded-xl bg-[#0078fc] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#0068dc]"
              >
                Create a team workspace
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
