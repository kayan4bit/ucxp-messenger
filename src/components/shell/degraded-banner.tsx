'use client'

// ─────────────────────────────────────────────────────────────
// DEGRADED-MODE BANNER
//
// A storage failure used to kill the container, so the host
// answered with an opaque 412 and nobody could tell why. Now the
// app boots and says what is wrong, in the product's own voice.
//
// FILE-FIRST: the /api/health probe now reports both the embedded
// SQLite engine and the JSONC vault. This banner only speaks up when
// one of them is actually failing — and it never claims data is at
// risk, because the vault is the durable copy by construction.
//
// Public routes only: the messenger shell has its own fixed chrome and
// a banner there would fight the nav pills and the notification HUD.
// ─────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { HardDrive, X } from 'lucide-react'

type State = { kind: 'ok' } | { kind: 'unconfigured' } | { kind: 'down' }

const CACHE_KEY = 'ucxp.health'
const CACHE_MS = 60_000

function isPublicRoute(path: string): boolean {
  return (
    path === '/' ||
    path === '/about' ||
    path === '/privacy' ||
    path === '/terms' ||
    path === '/signin' ||
    path === '/signup' ||
    path.startsWith('/team')
  )
}

export function DegradedBanner() {
  const pathname = usePathname() || '/'
  const [state, setState] = useState<State>({ kind: 'ok' })
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    if (!isPublicRoute(pathname)) return
    let cancelled = false

    // Deferred by a tick: flipping local state synchronously inside the
    // effect body triggers the cascading-render warning (react-hooks/
    // set-state-in-effect). The first probe (cache or network) lands one
    // tick later and below the render phase.
    const kick = setTimeout(() => {
      const cached = sessionStorage.getItem(CACHE_KEY)
      if (cached) {
        try {
          const { at, kind } = JSON.parse(cached) as { at: number; kind: State['kind'] }
          if (Date.now() - at < CACHE_MS) {
            if (!cancelled && kind !== 'ok') setState({ kind } as State)
            return
          }
        } catch {
          sessionStorage.removeItem(CACHE_KEY)
        }
      }

      fetch('/api/health', { cache: 'no-store' })
        .then((r) => r.json())
        .then((body: { status?: string; config?: { database?: string } }) => {
          const kind: State['kind'] =
            body?.config?.database === 'unconfigured'
              ? 'unconfigured'
              : body?.status === 'ok'
                ? 'ok'
                : 'down'
          sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), kind }))
          if (!cancelled) setState({ kind })
        })
        .catch(() => {
          /* health unreachable: stay quiet rather than nag on a flaky network */
        })
    }, 0)

    return () => {
      cancelled = true
      clearTimeout(kick)
    }
  }, [pathname])

  if (state.kind === 'ok' || dismissed || !isPublicRoute(pathname)) return null

  const copy =
    state.kind === 'unconfigured'
      ? {
          title: 'Local store not configured',
          body:
            'Accounts and messages are paused until the embedded store initialises for this deployment. The public pages still work.',
        }
      : {
          title: 'Storage not answering',
          body:
            'Sign-in and messaging pause until the local store answers. Nothing is lost — every record lives in the E2EE file vault, mirrored to Postgres.',
        }

  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        left: 16,
        right: 16,
        bottom: 16,
        zIndex: 60,
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        maxWidth: 620,
        margin: '0 auto',
        padding: '12px 14px',
        borderRadius: 14,
        border: '1px solid rgba(180,120,10,.28)',
        background: 'rgba(255,248,235,.97)',
        boxShadow: '0 18px 40px -22px rgba(24,35,47,.55)',
        color: '#6b4a06',
        font: '500 13px/1.45 ui-sans-serif, system-ui, sans-serif',
      }}
    >
      <span
        aria-hidden
        style={{
          display: 'grid',
          placeItems: 'center',
          width: 28,
          height: 28,
          flex: '0 0 28px',
          borderRadius: 9,
          background: 'rgba(180,120,10,.12)',
        }}
      >
        <HardDrive size={15} strokeWidth={2.2} />
      </span>
      <span style={{ flex: 1 }}>
        <strong style={{ display: 'block', fontSize: 13.5, color: '#4a3303' }}>{copy.title}</strong>
        {copy.body}
      </span>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss notice"
        style={{
          flex: '0 0 auto',
          border: 0,
          background: 'transparent',
          color: '#8a6a1f',
          cursor: 'pointer',
          padding: 2,
          lineHeight: 0,
        }}
      >
        <X size={16} strokeWidth={2.2} />
      </button>
    </div>
  )
}
