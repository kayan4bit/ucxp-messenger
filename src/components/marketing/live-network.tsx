'use client'

// ─────────────────────────────────────────────────────────────
// LIVE NETWORK — public, aggregate-only traction signals for the
// marketing site (investor round).
//
//   • /api/stats   → { registered, online } — counts only, never a
//                    list; enumeration is impossible by design.
//   • /api/health  → { status, checks } — the same readiness probe
//                    the hosting platforms use.
//
// Nothing here is fabricated: before the first successful poll the
// strip renders placeholders instead of invented numbers, and any
// fetch failure degrades to a muted "—" rather than a stale lie.
// ─────────────────────────────────────────────────────────────

import Link from 'next/link'
import { useEffect, useState } from 'react'

interface StatsPayload {
  registered?: number
  online?: number
}

interface HealthPayload {
  status?: string
  checks?: { app?: string; database?: string; schema?: string }
}

function usePoll<T>(url: string, intervalMs: number): T | null {
  const [data, setData] = useState<T | null>(null)
  useEffect(() => {
    let alive = true
    const tick = () => {
      fetch(url, { credentials: 'same-origin', cache: 'no-store' })
        .then(async (res) => (res.ok ? ((await res.json()) as T) : null))
        .then((payload) => {
          if (alive) setData(payload)
        })
        .catch(() => undefined)
    }
    tick()
    const timer = setInterval(tick, intervalMs)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [url, intervalMs])
  return data
}

const fmt = (n: number | undefined) => (typeof n === 'number' && n >= 0 ? n.toLocaleString('en-US') : '—')

/** Hero strip: registered accounts · live now · systems operational. */
export function LiveNetworkStrip() {
  const stats = usePoll<StatsPayload>('/api/stats', 30_000)
  const health = usePoll<HealthPayload>('/api/health', 60_000)
  const operational =
    health?.status === 'ok' &&
    health?.checks?.app === 'ok' &&
    health?.checks?.database === 'ok' &&
    health?.checks?.schema === 'ok'

  return (
    <div
      data-testid="live-network"
      className="mt-6 inline-flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border border-black/5 bg-white/80 px-4 py-2.5 text-[12.5px] font-semibold text-[#3c445e] shadow-sm ring-1 ring-black/5"
    >
      <span className="inline-flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-[#0078fc]" aria-hidden="true" />
        <strong className="font-extrabold tabular-nums text-[#18232f]">{fmt(stats?.registered)}</strong>
        accounts registered
      </span>
      <span aria-hidden="true" className="text-[#c3cddd]">
        ·
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span
          className={`h-1.5 w-1.5 rounded-full ${typeof stats?.online === 'number' && stats.online > 0 ? 'animate-pulse bg-[#12b76a]' : 'bg-[#c3cddd]'}`}
          aria-hidden="true"
        />
        <strong className="font-extrabold tabular-nums text-[#18232f]">{fmt(stats?.online)}</strong>
        live now
      </span>
      <span aria-hidden="true" className="text-[#c3cddd]">
        ·
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span
          className={`h-1.5 w-1.5 rounded-full ${operational ? 'bg-[#12b76a]' : health ? 'bg-[#d71921]' : 'bg-[#c3cddd]'}`}
          aria-hidden="true"
        />
        {health ? (
          operational ? (
            <span className="font-bold text-[#18232f]">All systems operational</span>
          ) : (
            <span className="font-bold text-[#d71921]">Degraded — some systems unhealthy</span>
          )
        ) : (
          <span className="text-[#667284]">Checking status…</span>
        )}
      </span>
    </div>
  )
}

/** Compact footer variant: uptime probe only. */
export function OperationalPill() {
  const health = usePoll<HealthPayload>('/api/health', 60_000)
  const operational =
    health?.status === 'ok' &&
    health?.checks?.app === 'ok' &&
    health?.checks?.database === 'ok' &&
    health?.checks?.schema === 'ok'
  return (
    <Link
      href="/status"
      data-testid="operational-pill"
      title="Open the system status page"
      className="mt-3 inline-flex items-center gap-2 rounded-full border border-black/5 bg-white/80 px-3 py-1.5 text-[11.5px] font-bold text-[#3c445e] hover:border-[#0078fc]/40"
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${operational ? 'bg-[#12b76a]' : health ? 'bg-[#d71921]' : 'bg-[#c3cddd]'}`}
        aria-hidden="true"
      />
      {health ? (operational ? 'All systems operational' : 'Degraded') : 'Status…'}
      <span aria-hidden="true" className="text-[#94a0b2]">→</span>
    </Link>
  )
}
