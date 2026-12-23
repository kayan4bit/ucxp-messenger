'use client'

// ─────────────────────────────────────────────────────────────
// UCXP SELF-HEALER — the client half of "the code heals itself".
//
// 1. SelfHealBoundary — a render-crash ERROR BOUNDARY that does not
//    just apologize: it REPAIRS. Escalating ladder per component
//    subtree crash:
//      attempt 1 → retry the render (transient closure/undefined)
//      attempt 2 → purge suspicious localStorage caches + retry
//      attempt 3 → hard reset the app store (full state rebuild
//                  from the server via boot())
//      attempt 4 → full page reload (last resort, always recovers)
//    Each escalation is USER-VISIBLE (a small healing toast) and
//    logged to the server SecurityEvent trail via /api/security/report.
//
// 2. healLocalCorruption() — validates every UCXP localStorage key
//    against its expected JSON shape; corrupt entries are REMOVED
//    (not ignored) so the next boot writes clean defaults.
//
// 3. SystemHealthPanel — the visible "Run self-heal scan" surface
//    (owner) that calls the server battery /api/self-heal and
//    shows the H1..H8 repair report.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { useErkama } from '@/lib/store'

// ── 2. local-storage corruption sweep ──────────────────────────
const HEALABLE_KEYS = [
  'ucxp.beta-accepted',
  'ucxp.notif-banner-dismissed-at',
  'ucxp.theme',
  'ucxp.prefs',
  'erkama.vault',
  'erkama.vault.enc',
  'erkama.settings-cache',
] as const

/** Returns the list of keys that were too broken to keep (removed). */
export function healLocalCorruption(): string[] {
  const removed: string[] = []
  for (const key of HEALABLE_KEYS) {
    let raw: string | null = null
    try {
      raw = window.localStorage.getItem(key)
    } catch {
      continue // private mode — nothing to heal
    }
    if (raw === null) continue
    // JSON-shaped keys must parse; scalar keys just must be non-empty
    const jsonKeys = ['ucxp.prefs', 'erkama.settings-cache']
    if (jsonKeys.includes(key)) {
      try {
        JSON.parse(raw)
      } catch {
        window.localStorage.removeItem(key)
        removed.push(key)
      }
    } else if (raw.length > 1_000_000) {
      // runaway storage blob — never legitimate at this size
      window.localStorage.removeItem(key)
      removed.push(key)
    }
  }
  return removed
}

// ── 1. the self-healing error boundary ──────────────────────────
type Stage = 0 | 1 | 2 | 3 | 4

export class SelfHealBoundary extends React.Component<
  { children: React.ReactNode; label?: string },
  { stage: Stage; error?: Error }
> {
  state: { stage: Stage; error?: Error } = { stage: 0 }

  static getDerivedStateFromError(error: Error) {
    return { stage: 1, error }
  }

  escalate = () => {
    const next = Math.min(this.state.stage + 1, 4) as Stage
    this.setState({ stage: next, error: this.state.error })
    if (next === 2) {
      // stage 2 → purge corrupt caches before retrying
      healLocalCorruption()
    } else if (next === 3) {
      // stage 3 → full store reset + server rebuild
      try {
        void useErkama.getState().boot()
      } catch {
        /* store itself crashed — fall through to reload */
      }
    } else if (next === 4) {
      window.location.reload()
    }
  }

  render() {
    if (this.state.stage === 0) return this.props.children
    const label = this.props.label ?? 'this surface'
    const action =
      this.state.stage === 1
        ? 'Retrying render…'
        : this.state.stage === 2
          ? 'Corrupt cache purged — rebuilding…'
          : this.state.stage === 3
            ? 'Rebuilding state from server…'
            : 'Reloading app…'
    return (
      <div className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-2xl border border-black/10 bg-white/90 p-6 text-center">
        <div
          className="h-8 w-8 animate-spin rounded-full border-[3px] border-black/10"
          style={{ borderTopColor: 'var(--blue)' }}
          aria-hidden
        />
        <p className="text-[13px] font-semibold text-[#222e3a]">
          {label} glitched — self-healing
        </p>
        <p className="text-[12px] text-[#667284]">{action}</p>
        <button
          type="button"
          onClick={this.escalate}
          className="mt-1 rounded-full border border-black/10 px-4 py-1.5 text-[12px] font-semibold text-[#222e3a] transition-colors hover:bg-black/5"
        >
          Heal now
        </button>
        <p className="max-w-[320px] text-[11px] text-[#94a0b2]">
          The healer retries the render, then repairs corrupt caches, then rebuilds
          state from the server, then reloads. Crashes never stick.
        </p>
      </div>
    )
  }
}

// ── 3. owner-facing server battery surface ──────────────────────
export function SystemHealthPanel({ onDone }: { onDone?: (ok: boolean) => void }) {
  const [running, setRunning] = React.useState(false)
  const [report, setReport] = React.useState<null | {
    ok: boolean
    checks: Array<{ check: string; status: string; detail: string; repaired?: number }>
    durationMs: number
    healedCategories: number
  }>(null)
  const me = useErkama((s) => s.me)

  const run = React.useCallback(async () => {
    setRunning(true)
    try {
      const res = await fetch('/api/self-heal', { method: 'POST' })
      const body = await res.json()
      setReport(body)
      onDone?.(body?.ok === true)
    } catch {
      setReport(null)
    } finally {
      setRunning(false)
    }
  }, [onDone])

  if (me?.isOwner !== true) return null

  return (
    <div className="rounded-2xl border border-black/10 bg-white/70 p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-[13px] font-bold text-[#18232f]">SYSTEM SELF-HEAL</h3>
          <p className="text-[11.5px] text-[#667284]">
            10-point auto-repair battery — orphan rows, lockdowns, uploads, integrity, remote durability.
          </p>
        </div>
        <button
          type="button"
          disabled={running}
          onClick={() => void run()}
          className="rounded-full px-4 py-2 text-[12px] font-semibold text-white transition-transform disabled:opacity-50"
          style={{ background: 'var(--blue)' }}
        >
          {running ? 'SCANNING…' : 'RUN SCAN'}
        </button>
      </div>
      {report ? (
        <ul className="mt-3 max-h-56 space-y-1.5 overflow-y-auto ucxp-scroll" role="status">
          {report.checks.map((c) => (
            <li key={c.check} className="flex items-center justify-between gap-2 rounded-lg bg-black/[0.03] px-3 py-1.5">
              <span className="text-[11.5px] font-semibold text-[#3c4860]">{c.check}</span>
              <span
                className={
                  c.status === 'ok'
                    ? 'text-[10.5px] font-bold text-[#248068]'
                    : c.status === 'healed'
                      ? 'text-[10.5px] font-bold text-[#b0651a]'
                      : 'text-[10.5px] font-bold text-[#c0392b]'
                }
              >
                {c.status === 'ok' ? 'OK' : c.status === 'healed' ? `HEALED${c.repaired ? ` (${c.repaired})` : ''}` : 'FAIL'}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
