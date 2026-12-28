'use client'

// ─────────────────────────────────────────────────────────────
// UCXP WALK-BY GUARD UI — the bystander shield surface.
//
// Renders:
//   • the veil overlay when a bystander is detected: frosted
//     lockdown with a sweeping scanline, pulsing shield and — when
//     the lone-face re-lock is running — a LIVE COUNTDOWN RING
//     showing exactly when the user's seat re-locks (so being
//     blocked never feels like a dead end),
//   • a small always-visible status chip while the guard watches
//     (camera use must be discoverable, never hidden) with a
//     breathing camera pulse,
//   • wiring to settings.walkByGuard (opt-in, default OFF — the
//     camera is only ever opened by an explicit user action).
// The component owns NO detection logic — all of it lives in
// lib/privacy/walk-by-guard.ts (detection-only, on-device).
// ─────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react'
import { Camera, CameraOff, ShieldAlert, Video } from 'lucide-react'
import { walkByGuard, type GuardStatus } from '@/lib/privacy/walk-by-guard'
import { useErkama } from '@/lib/store'

export function WalkByGuardLayer() {
  const enabled = useErkama((s) => s.me?.settings.walkByGuard === true)
  const logLocalSystemEvent = useErkama((s) => s.logLocalSystemEvent)
  const [status, setStatus] = useState<GuardStatus>({ state: 'idle', detail: '', faces: 0 })
  const [veiled, setVeiled] = useState(false)
  const [relockLeft, setRelockLeft] = useState<number | null>(null)

  useEffect(() => {
    if (!enabled) {
      // Toggle flipped OFF (or logged out) — stop the camera immediately.
      // No state reset needed: the component renders null when disabled.
      if (walkByGuard.isRunning()) {
        walkByGuard.stop('GUARD DISABLED')
        logLocalSystemEvent('WALK-BY GUARD OFF')
      }
      return
    }

    let lastVeil = false
    let lastState: string = 'idle'
    const unsub = walkByGuard.onState((s) => {
      setStatus(s)
      const nowVeiled = s.state === 'veiled'
      if (nowVeiled !== lastVeil) {
        lastVeil = nowVeiled
        setVeiled(nowVeiled)
        if (!nowVeiled) setRelockLeft(null)
        logLocalSystemEvent(
          nowVeiled ? `WALK-BY GUARD — ${s.detail}` : 'WALK-BY GUARD — FRAME CLEAR AGAIN',
        )
      }
      // Fail-visible: errors get logged with their honest reason.
      if (s.state === 'error' && s.state !== lastState) {
        logLocalSystemEvent(`WALK-BY GUARD ERROR — ${s.detail}`)
      }
      lastState = s.state
    })

    if (!walkByGuard.isRunning()) {
      logLocalSystemEvent('WALK-BY GUARD ARMED — WATCHING FOR BYSTANDERS')
      void walkByGuard.start()
    }
    return () => {
      unsub()
    }
  }, [enabled, logLocalSystemEvent])

  // Live re-lock countdown: while veiled, poll the guard's remaining
  // probation at a smooth 12 fps (the logic itself still runs at its
  // own low-power cadence — this only reads a number).
  useEffect(() => {
    if (!veiled) return
    let raf = 0
    const tick = () => {
      setRelockLeft(walkByGuard.relockInMs())
      raf = window.setTimeout(tick, 84)
    }
    tick()
    return () => {
      window.clearTimeout(raf)
    }
  }, [veiled])

  // Unmount / logout: the camera must never survive the component.
  useEffect(() => {
    return () => {
      walkByGuard.stop('SESSION CLOSED')
    }
  }, [])

  if (!enabled) return null

  const countdownSec = relockLeft !== null ? (relockLeft / 1000).toFixed(1) : null
  // Ring progress: 0 (just veiled) → 1 (seat re-locked). Uses the 4 s
  // standard probation as the visual scale so the shrink is linear.
  const ringProgress =
    relockLeft !== null ? Math.max(0, Math.min(1, 1 - relockLeft / 4000)) : 0
  const ringCircumference = 2 * Math.PI * 26

  return (
    <>
      {/* ── Status chip: camera in use — discoverable, never hidden ── */}
      <div
        className={`fixed bottom-3 end-3 z-[150] flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-ndot text-[9px] tracking-[0.18em] backdrop-blur transition-all duration-300 ${
          status.state === 'veiled'
            ? 'erk-chip-alert scale-105'
            : status.state === 'watching'
              ? 'erk-chip-breathe'
              : ''
        }`}
        style={{
          borderColor:
            status.state === 'veiled'
              ? 'var(--erk-red, #D71921)'
              : 'rgba(255,255,255,0.25)',
          background: 'rgba(10,10,12,0.72)',
          color: status.state === 'veiled' ? '#FF5A5F' : 'rgba(255,255,255,0.75)',
        }}
        role="status"
        title={
          status.state === 'error' && status.detail
            ? `Walk-by guard error: ${status.detail}`
            : status.state === 'veiled' && status.detail
              ? status.detail
              : 'Walk-by guard is watching for bystanders (on-device detection only)'
        }
        aria-label={
          status.state === 'veiled'
            ? 'Walk-by guard: bystander detected, screen veiled'
            : status.state === 'watching'
              ? 'Walk-by guard watching'
              : status.state === 'starting'
                ? 'Walk-by guard starting'
                : status.state === 'error'
                  ? `Walk-by guard error: ${status.detail}`
                  : 'Walk-by guard idle'
        }
      >
        {status.state === 'veiled' ? (
          <ShieldAlert size={12} className="erk-icon-pulse" aria-hidden />
        ) : status.state === 'error' ? (
          <CameraOff size={12} aria-hidden />
        ) : (
          <Camera size={12} className={status.state === 'watching' ? 'erk-icon-pulse' : ''} aria-hidden />
        )}
        <span>
          {status.state === 'veiled'
            ? 'BYSTANDER — VEILED'
            : status.state === 'watching'
              ? `GUARD ON · ${status.faces} FACE${status.faces === 1 ? '' : 'S'}`
              : status.state === 'starting'
                ? 'GUARD STARTING…'
                : status.state === 'error'
                  ? 'GUARD ERROR'
                  : status.state === 'stopped'
                    ? 'GUARD OFF'
                    : 'GUARD IDLE'}
        </span>
      </div>

      {/* ── The veil — lockdown surface ── */}
      {veiled ? (
        <div className="erk-veil-in pointer-events-none fixed inset-0 z-[200] overflow-hidden">
          {/* frosted base */}
          <div className="absolute inset-0 backdrop-blur-[16px] bg-black/60" />
          {/* sweeping scanline — security sweep */}
          <div className="erk-veil-scan absolute inset-x-0 h-[2px]" />
          {/* soft red vignette pulses at the edges */}
          <div className="erk-veil-vignette absolute inset-0" />

          <div className="erk-fade-up absolute inset-x-0 top-[38%] flex flex-col items-center gap-3">
            {/* countdown ring around the shield icon while the seat re-locks */}
            <div className="relative flex h-16 w-16 items-center justify-center">
              {relockLeft !== null ? (
                <svg
                  className="absolute inset-0 h-full w-full -rotate-90"
                  viewBox="0 0 64 64"
                  aria-hidden
                >
                  <circle
                    cx="32"
                    cy="32"
                    r="26"
                    fill="none"
                    stroke="rgba(255,90,95,0.18)"
                    strokeWidth="3"
                  />
                  <circle
                    cx="32"
                    cy="32"
                    r="26"
                    fill="none"
                    stroke="#FF5A5F"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringCircumference * (1 - ringProgress)}
                    style={{ transition: 'stroke-dashoffset 120ms linear' }}
                  />
                </svg>
              ) : null}
              <Video size={22} className="text-erk-red erk-icon-pulse" aria-hidden />
            </div>

            <div className="font-ndot erk-veil-title text-[11px] tracking-[0.3em] text-erk-red">
              WALK-BY GUARD
            </div>
            <div className="text-[12px] text-white/80">{status.detail}</div>
            <div className="text-[10px] text-white/50">
              CONTENT VEILED UNTIL THE FRAME IS CLEAR
            </div>
            {countdownSec !== null ? (
              <div className="font-ndot mt-1 rounded-full border border-[#FF5A5F]/40 bg-[#FF5A5F]/10 px-3 py-1 text-[11px] tracking-[0.12em] text-[#FF8A8E]">
                IF THIS IS JUST YOU — SEAT RE-LOCKS IN{' '}
                <span className="text-[#FFB3B5] tabular-nums">{countdownSec}s</span>
              </div>
            ) : (
              <div className="text-[10px] text-white/40">
                IF THIS IS JUST YOU, STAY IN FRAME — YOUR SEAT RE-LOCKS IN A FEW SECONDS
              </div>
            )}
            <div className="text-[10px] text-white/40">
              TIP — SIMPLY START TYPING: YOUR SEAT RE-LOCKS INSTANTLY
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
