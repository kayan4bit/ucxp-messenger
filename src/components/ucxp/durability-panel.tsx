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
        (ok ? 'border-emerald-500/60 text-erk-ok' : 'border-erk-red/70 text-erk-red')
      }
    >
      {`[${label}${ok ? '' : ' FAILED'}]`}
    </span>
  )
}

function StepRow({ s, i }: { s: DurabilitySelfTestStep; i: number }) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-1.5">
      <span className="font-ndot text-[9px] tracking-[0.12em] text-erk-dim">
        {String(i + 1).padStart(2, '0')} · {s.step.toUpperCase()}
      </span>
      <span
        className={
          'font-ndot text-[9px] tracking-[0.12em] ' + (s.pass ? 'text-erk-ok' : 'text-erk-red')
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
  const [exportPw, setExportPw] = useState('')
  const [exportTotp, setExportTotp] = useState('')
  const [exportBusy, setExportBusy] = useState(false)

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

  const downloadExport = async () => {
    if (!exportPw) {
      setError('PASSWORD REQUIRED TO EXPORT RECOVERY FILE')
      return
    }
    setExportBusy(true)
    setError(null)
    try {
      const blob = await api.durabilityExport({ password: exportPw, totp: exportTotp.trim() || undefined })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `ucxp-recovery-${format(new Date(), 'yyyyMMdd-HHmm')}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      setExportPw('')
      setExportTotp('')
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'EXPORT FAILED')
    } finally {
      setExportBusy(false)
    }
  }

  const s = status

  return (
    <div>
      <ErkSectionTitle>ACCOUNT DURABILITY</ErkSectionTitle>
      <div className="hairline bg-erk/8 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-ndot border border-emerald-500/60 px-1.5 py-0.5 text-[8px] tracking-[0.14em] text-erk-ok">
            [PERMANENT ACCOUNT]
          </span>
          {s ? (
            <>
              <Chip ok={s.hasLedger} label="LEDGER SEALED" />
              <Chip ok={s.chainOk} label="CHAIN INTACT" />
              <Chip ok={s.diskSnapshot && s.diskDigestOk} label="SNAPSHOT VERIFIED" />
            </>
          ) : (
            <span className="font-ndot text-[9px] tracking-[0.12em] text-erk-dim">
              READING LEDGER…
            </span>
          )}
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-erk-dim">
          The moment this account was created, a REGISTER signal was sealed into an append-only,
          hash-chained ledger and mirrored to a server-side snapshot. Even after an update,
          migration or removal, the boot reconcile replays the signal and your account returns —
          username, password, keys and settings all intact. Built for whole schools.
        </p>

        {s ? (
          <div className="mt-3 grid grid-cols-1 gap-1 font-ndot text-[9px] tracking-[0.12em] text-erk-dim sm:grid-cols-3">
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

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="ucxp-field">
            <span className="ucxp-field-label">PASSWORD (RECOVERY FILE EXPORT)</span>
            <input
              className="ucxp-input"
              type="password"
              autoComplete="current-password"
              value={exportPw}
              onChange={(e) => setExportPw(e.target.value)}
              placeholder="CURRENT PASSWORD"
              disabled={exportBusy}
            />
          </label>
          <label className="ucxp-field">
            <span className="ucxp-field-label">TOTP CODE (IF 2FA IS ON)</span>
            <input
              className="ucxp-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={exportTotp}
              onChange={(e) => setExportTotp(e.target.value)}
              placeholder="6-DIGIT CODE"
              disabled={exportBusy}
            />
          </label>
        </div>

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
          <ErkButton
            size="sm"
            variant="ghost"
            loading={exportBusy}
            onClick={() => void downloadExport()}
            aria-label="Download personal account recovery file"
          >
            <Download size={12} aria-hidden="true" /> RECOVERY FILE
          </ErkButton>
        </div>

        {error ? (
          <p className="font-ndot mt-2 text-[9px] tracking-[0.12em] text-erk-red">[{error}]</p>
        ) : null}

        {s?.selfTest ? (
          <div className="mt-3 border border-erk-line">
            <div className="flex items-center justify-between border-b border-erk-line px-3 py-2">
              <span className="font-ndot flex items-center gap-1.5 text-[9px] tracking-[0.14em] text-erk-dim">
                <Fingerprint size={11} aria-hidden="true" /> DURABILITY SELF-TEST
              </span>
              <ErkBadge tone={s.selfTest.ok ? 'white' : 'red'}>
                {s.selfTest.ok ? '[PIPELINE VERIFIED]' : '[PIPELINE FAILED]'}
              </ErkBadge>
            </div>
            <div className="divide-y divide-erk-line">
              {s.selfTest.steps.map((st, i) => (
                <StepRow key={st.step + i} s={st} i={i} />
              ))}
            </div>
            {s.selfTest.error ? (
              <p className="font-ndot px-3 py-2 text-[9px] tracking-[0.12em] text-erk-red">
                [{s.selfTest.error}]
              </p>
            ) : null}
            <p className="font-ndot border-t border-erk-line px-3 py-2 text-[8px] leading-relaxed tracking-[0.12em] text-erk-dim/70">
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
