'use client'

// ─────────────────────────────────────────────────────────────
// UCXP — ACCOUNT BANNED gate.
// Rendered when the persisted account status is BANNED (server-side
// ban enforcement after 6/6 on-device safety verification + the
// server's secondary validation). Shows the stored valid reason and
// a hard sign-out. Banned devices are also blocked from re-registering.
// ─────────────────────────────────────────────────────────────

import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { ShieldAlert, LogOut } from 'lucide-react'

function DotMatrixLogo({ size = 8, cell = 5, accent = true }: { size?: number; cell?: number; accent?: boolean }) {
  return (
    <div
      className="grid gap-[3px]"
      style={{ gridTemplateColumns: `repeat(${size}, ${cell}px)` }}
      aria-hidden
    >
      {Array.from({ length: size * size }).map((_, i) => {
        const r = Math.floor(i / size)
        const c = i % size
        const filled = c <= 1 ? true : c <= size - 2 ? r === 0 || r === Math.floor(size / 2) || r === size - 1 : false
        const isAccent = accent && filled && r === Math.floor(size / 2) && c === size - 2
        return (
          <span
            key={i}
            className="rounded-[1px]"
            style={{
              width: cell,
              height: cell,
              background: isAccent ? '#D71921' : filled ? '#FFFFFF' : 'transparent',
              opacity: filled ? (isAccent ? 1 : 0.92) : 0.08,
              boxShadow: isAccent ? '0 0 6px rgba(215,25,33,0.9)' : undefined,
            }}
          />
        )
      })}
    </div>
  )
}

export default function BannedScreen() {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  // BUG SWEEP R3-F11: guard-triggered bans set the ROOT bannedReason only
  // (me stays populated), so reading me?.bannedReason alone showed the
  // generic fallback for every guard ban. Prefer the root field.
  const rootReason = useErkama((s) => s.bannedReason)
  const logout = useErkama((s) => s.logout)
  const reason = rootReason ?? me?.bannedReason ?? ''

  return (
    <div className="dot-grid-bg flex min-h-dvh flex-col items-center justify-center gap-6 bg-black px-6">
      <DotMatrixLogo size={9} cell={6} accent={false} />
      <div className="flex items-center gap-3">
        <ShieldAlert className="h-7 w-7 text-erk-red" aria-hidden />
        <span className="font-ndot text-2xl tracking-[0.3em] text-erk-red">{t('banned.title')}</span>
      </div>
      <div className="erk-fade-up w-full max-w-md border border-erk-red/40 bg-[#120607] p-5">
        <div className="font-ndot mb-2 text-[9px] tracking-[0.25em] text-erk-dim">
          {t('banned.reason').toUpperCase()}
        </div>
        <p className="text-[13px] leading-relaxed text-white/85">
          {reason || 'SEVERE POLICY VIOLATION'}
        </p>
      </div>
      <p className="max-w-md text-center text-[11px] leading-relaxed text-white/40">
        {t('banned.support')}
      </p>
      <button
        type="button"
        onClick={() => void logout()}
        className="font-ndot flex items-center gap-2 border border-white/30 px-5 py-3 text-[10px] tracking-[0.25em] text-white/80 transition-colors hover:border-white/60 hover:text-white"
      >
        <LogOut size={14} aria-hidden />
        {t('banned.logout').toUpperCase()}
      </button>
    </div>
  )
}
