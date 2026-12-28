'use client'

// ─────────────────────────────────────────────────────────────
// ACCOUNT DURABILITY panel — the visible face of the registration
// "database signal". Shows the live ledger state (chain integrity,
// disk mirror) and exposes sync / verify / self-test / export.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from 'react'
import { format } from 'date-fns'
import { Download, FileCheck2, RefreshCw, ShieldCheck, Fingerprint } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import type { DurabilityStatusExtended, DurabilitySelfTestStep } from '@/lib/contracts'
import { ErkBadge, ErkButton, ErkSectionTitle } from '@/components/ucxp/primitives'

function Chip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={
        'font-ndot border px-1.5 py-0.5 text-[8px] tracking-[0.14em] ' +
        (ok ? 'border-emerald-500/60 text-emerald-400' : 'border-erk-red/70 text-erk-red')
      }
    >
      {`[${label}${ok ? '' : ' FAILED'}]`}
    </span>
  )
}

function StepRow({ s, i }: { s: DurabilitySelfTestStep; i: number }) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-1.5">
      <span className="font-ndot text-[9px] tracking-[0.12em] text-white/70">
        {String(i + 1).padStart(2, '0')} · {s.step.toUpperCase()}
      </span>
      <span
        className={
          'font-ndot text-[9px] tracking-[0.12em] ' + (s.pass ? 'text-emerald-400' : 'text-erk-red')
        }
      >
        [{s.pass ? 'PASS' : 'FAIL'}]
      </span>
    </div>
  )
}

export function DurabilityPanel() {
  const [status, setStatus] = useState<DurabilityStatusExtended | null>(null)
  const [busy, setBusy] = useState<'sync' | 'verify' | 'selftest' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setStatus(await api.durabilityStatus())
      setError(null)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'STATUS UNAVAILABLE')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const act = async (action: 'sync' | 'verify' | 'selftest') => {
    setBusy(action)
    setError(null)
    try {
      setStatus(await api.durabilityAction(action))
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'ACTION FAILED')
    } finally {
      setBusy(null)
    }
  }

  const s = status

  return (
    <div>
      <ErkSectionTitle>ACCOUNT DURABILITY</ErkSectionTitle>
      <div className="hairline bg-white/[0.03] p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-ndot border border-emerald-500/60 px-1.5 py-0.5 text-[8px] tracking-[0.14em] text-emerald-400">
            [PERMANENT ACCOUNT]
          </span>
          {s ? (
            <>
              <Chip ok={s.hasLedger} label="LEDGER SEALED" />
              <Chip ok={s.chainOk} label="CHAIN INTACT" />
              <Chip ok={s.diskSnapshot && s.diskDigestOk} label="SNAPSHOT VERIFIED" />
            </>
          ) : (
            <span className="font-ndot text-[9px] tracking-[0.12em] text-white/40">
              READING LEDGER…
            </span>
          )}
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-white/50">
          The moment this account was created, a REGISTER signal was sealed into an append-only,
          hash-chained ledger and mirrored to a server-side snapshot. Even after an update,
          migration or removal, the boot reconcile replays the signal and your account returns —
          username, password, keys and settings all intact. Built for whole schools.
        </p>

        {s ? (
          <div className="mt-3 grid grid-cols-1 gap-1 font-ndot text-[9px] tracking-[0.12em] text-white/40 sm:grid-cols-3">
            <span>SIGNALS: {s.entries}</span>
            <span>
              OPENED:{' '}
              {s.firstSignalAt ? format(new Date(s.firstSignalAt), 'dd MMM yyyy') : 'PENDING'}
            </span>
            <span>
              LAST SIGNAL:{' '}
              {s.lastSignalAt ? format(new Date(s.lastSignalAt), 'dd MMM HH:mm') : 'PENDING'}
            </span>
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap gap-2">
          <ErkButton
            size="sm"
            variant="ghost"
            loading={busy === 'sync'}
            onClick={() => void act('sync')}
          >
            <RefreshCw size={12} aria-hidden="true" /> SYNC NOW
          </ErkButton>
          <ErkButton
            size="sm"
            variant="ghost"
            loading={busy === 'verify'}
            onClick={() => void act('verify')}
          >
            <FileCheck2 size={12} aria-hidden="true" /> VERIFY CHAIN
          </ErkButton>
          <ErkButton
            size="sm"
            variant="ghost"
            loading={busy === 'selftest'}
            onClick={() => void act('selftest')}
          >
            <ShieldCheck size={12} aria-hidden="true" /> RUN SELF-TEST
          </ErkButton>
          <a
            href={api.durabilityExportUrl}
            download
            aria-label="Download personal account recovery file"
            className="font-ndot inline-flex h-7 items-center gap-1.5 border border-white/25 px-2.5 text-[9px] tracking-[0.12em] text-white/70 transition-colors hover:border-white/60 hover:text-white"
          >
            <Download size={12} aria-hidden="true" /> RECOVERY FILE
          </a>
        </div>

        {error ? (
          <p className="font-ndot mt-2 text-[9px] tracking-[0.12em] text-erk-red">[{error}]</p>
        ) : null}

        {s?.selfTest ? (
          <div className="mt-3 border border-white/10">
            <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
              <span className="font-ndot flex items-center gap-1.5 text-[9px] tracking-[0.14em] text-white/70">
                <Fingerprint size={11} aria-hidden="true" /> DURABILITY SELF-TEST
              </span>
              <ErkBadge tone={s.selfTest.ok ? 'white' : 'red'}>
                {s.selfTest.ok ? '[PIPELINE VERIFIED]' : '[PIPELINE FAILED]'}
              </ErkBadge>
            </div>
            <div className="divide-y divide-white/5">
              {s.selfTest.steps.map((st, i) => (
                <StepRow key={st.step + i} s={st} i={i} />
              ))}
            </div>
            {s.selfTest.error ? (
              <p className="font-ndot px-3 py-2 text-[9px] tracking-[0.12em] text-erk-red">
                [{s.selfTest.error}]
              </p>
            ) : null}
            <p className="font-ndot border-t border-white/10 px-3 py-2 text-[8px] leading-relaxed tracking-[0.12em] text-white/35">
              LIVE PROOF: SNAPSHOT → LEDGER SIGNAL → SIMULATED WIPE → RESTORE → CREDENTIAL
              EQUALITY → TEST ARTIFACT PURGED. ONLY A TEST ACCOUNT IS USED AND IT IS DELETED
              IMMEDIATELY.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  )
}
