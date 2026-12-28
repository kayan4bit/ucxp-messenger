'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Security Monitor sheet.
// Live shield state (auto-lockdown), breach intelligence
// (real HaveIBeenPwned public catalog), own audit trail.
// Every value is fetched from the API — zero mock data.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from 'react'
import { format, formatDistanceToNow } from 'date-fns'
import { Database, KeyRound, RefreshCw, Search, ShieldCheck, X } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useErkama } from '@/lib/store'
import type {
  BreachCheckResponse,
  BreachInfoDTO,
  SecurityEventDTO,
  SecurityEventKind,
  SecurityMonitorDTO,
} from '@/lib/contracts'
import {
  DotRule,
  DotSpinner,
  ErkBadge,
  ErkButton,
  ErkSectionTitle,
  NDotText,
} from '@/components/ucxp/primitives'
import { cn } from '@/lib/utils'

const pwnFmt = new Intl.NumberFormat('en-US')

// ── event kind presentation ──────────────────────────────────

const KIND_META: Record<SecurityEventKind, { label: string; cls: string }> = {
  LOGIN_OK: { label: 'LOGIN OK', cls: 'bg-erk-invert text-erk-invert-fg' },
  LOGIN_FAIL: { label: 'LOGIN FAIL', cls: 'border border-erk-line bg-erk/5 text-[#ffb454]' },
  LOCKDOWN: { label: 'LOCKDOWN', cls: 'erk-blink bg-erk-red text-white' },
  UNLOCK: { label: 'UNLOCK', cls: 'bg-erk/5 text-erk-dim' },
  KEY_ROTATION: { label: 'ROTATION', cls: 'bg-erk-invert text-erk-invert-fg' },
  KEY_BACKUP: { label: 'BACKUP', cls: 'bg-erk-invert text-erk-invert-fg' },
  KEY_BACKUP_RESTORE: { label: 'RESTORE', cls: 'bg-erk/5 text-erk-dim' },
  ACCOUNT_DELETION: { label: 'DELETE', cls: 'bg-erk-red/20 text-erk-red' },
  SESSIONS_PURGED: { label: 'PURGE', cls: 'bg-erk/5 text-erk-dim' },
  BREACH_CHECK: { label: 'BREACH', cls: 'bg-erk/5 text-erk-dim' },
}

function EventKindChip({ kind, blink = true }: { kind: SecurityEventKind; blink?: boolean }) {
  const meta = KIND_META[kind] ?? { label: kind, cls: 'bg-erk/5 text-erk-dim' }
  const cls = blink ? meta.cls : meta.cls.replace('erk-blink', '').trim()
  return (
    <span
      className={cn(
        'font-ndot inline-flex shrink-0 items-center whitespace-nowrap px-1.5 py-[1px] text-[9px] leading-[14px] tracking-[0.12em]',
        cls,
      )}
    >
      {meta.label}
    </span>
  )
}

function BreachRow({ b }: { b: BreachInfoDTO }) {
  return (
    <div className="hairline p-3">
      <div className="flex items-start justify-between gap-2">
        <NDotText className="min-w-0 break-words text-[11px]" weight={700}>
          {b.name}
        </NDotText>
        {b.verified ? (
          <ErkBadge tone="white">VERIFIED</ErkBadge>
        ) : (
          <ErkBadge tone="dim">UNVERIFIED</ErkBadge>
        )}
      </div>
      <div className="font-ndot mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] tracking-[0.14em] text-erk-dim">
        {b.domain ? <span>[{b.domain.toUpperCase()}]</span> : null}
        {b.breachDate ? <span>BREACHED {b.breachDate}</span> : null}
        <span className="text-erk">{pwnFmt.format(b.pwnCount)} PWNED</span>
      </div>
      {b.dataClasses.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {b.dataClasses.slice(0, 6).map((dc) => (
            <ErkBadge key={dc} tone="outline">
              {dc.toUpperCase()}
            </ErkBadge>
          ))}
          {b.dataClasses.length > 6 ? (
            <ErkBadge tone="dim">+{b.dataClasses.length - 6} MORE</ErkBadge>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

// ── sheet ───────────────────────────────────────────────────

export function SecurityMonitor({
  open,
  onClose,
  onOpenKeyShield,
}: {
  open: boolean
  onClose: () => void
  /** Integrator wires this to open the KeyShield console. */
  onOpenKeyShield?: () => void
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[95]" role="dialog" aria-modal="true" aria-label="Security monitor">
      <div className="absolute inset-0 bg-erk-bg/60 backdrop-blur-[1px]" onMouseDown={onClose} aria-hidden="true" />
      <aside className="erk-fade-up absolute inset-y-0 right-0 flex w-full flex-col border-l border-erk-line bg-erk-bg sm:w-[440px]">
        <header className="hairline-b flex h-14 shrink-0 items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="erk-blink inline-block h-[6px] w-[6px] shrink-0 bg-erk-red" aria-hidden="true" />
            <NDotText className="truncate text-[12px] tracking-[0.22em]" weight={900}>
              [SECURITY MONITOR]
            </NDotText>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close security monitor"
              className="flex h-11 w-11 items-center justify-center border border-erk-line text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </header>
        <MonitorBody onOpenKeyShield={onOpenKeyShield} onClose={onClose} />
      </aside>
    </div>
  )
}

// ── body (mount-keyed — all state resets on every open) ─────

function MonitorBody({
  onOpenKeyShield,
  onClose,
}: {
  onOpenKeyShield?: () => void
  onClose: () => void
}) {
  const me = useErkama((s) => s.me)
  const pushToast = useErkama((s) => s.pushToast)

  const [mon, setMon] = useState<SecurityMonitorDTO | null>(null)
  const [events, setEvents] = useState<SecurityEventDTO[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  // breach intelligence
  const [catalog, setCatalog] = useState<{
    breaches: BreachInfoDTO[]
    catalogSize: number
    source: string
  } | null>(null)
  const [q, setQ] = useState('')
  const [checking, setChecking] = useState(false)
  const [check, setCheck] = useState<BreachCheckResponse | null>(null)

  // key transparency — auditable key-directory chain for the own account
  const [kt, setKt] = useState<{
    entries: Array<{ seq: number; hash: string; createdAt: string }>
    chainOk: boolean
    headHash: string | null
  } | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    setErr(null)
    try {
      const [m, ev] = await Promise.all([api.securityMonitor(), api.securityEvents(100)])
      setMon(m)
      setEvents(ev)
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'MONITOR OFFLINE — RETRY'
      setErr(msg)
      pushToast('error', msg)
    } finally {
      setLoading(false)
    }
  }, [pushToast])

  useEffect(() => {
    void reload()
  }, [reload])

  // Verify the own key-transparency chain on open.
  useEffect(() => {
    if (!me?.id) return
    let alive = true
    api
      .keyTransparency(me.id)
      .then((res) => {
        if (alive) setKt({ entries: res.entries, chainOk: res.chainOk, headHash: res.headHash })
      })
      .catch(() => {
        if (alive) setKt(null)
      })
    return () => {
      alive = false
    }
  }, [me?.id])

  // catalog browser — initial load + debounced search
  useEffect(() => {
    let alive = true
    const t = setTimeout(() => {
      void (async () => {
        try {
          const res = await api.breachCatalog(q.trim() || undefined)
          if (alive) setCatalog(res)
        } catch (e) {
          if (alive && e instanceof ApiError) pushToast('error', e.message)
        }
      })()
    }, q ? 350 : 0)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, pushToast])

  const runDomainCheck = async () => {
    const email = me?.email
    if (!email || !email.includes('@')) {
      pushToast('error', 'ACCOUNT EMAIL UNAVAILABLE IN THIS CONTEXT')
      return
    }
    const domain = email.split('@')[1] ?? ''
    setChecking(true)
    try {
      setCheck(await api.breachCheck(domain))
    } catch (e) {
      pushToast('error', e instanceof ApiError ? e.message : 'BREACH CHECK FAILED')
    } finally {
      setChecking(false)
    }
  }

  const ipShieldOn = me?.settings?.ipShield !== false
  const lockedMinutes = mon?.lockedUntil
    ? Math.max(1, Math.ceil((new Date(mon.lockedUntil).getTime() - Date.now()) / 60000))
    : 0
  const witnessed = events?.length ?? mon?.lastEvents.length ?? 0

  const legendCounts = new Map<SecurityEventKind, number>()
  for (const e of events ?? []) {
    legendCounts.set(e.kind, (legendCounts.get(e.kind) ?? 0) + 1)
  }

  return (
    <div className="erk-scroll flex-1 space-y-4 overflow-y-auto p-4">
      {/* ── SHIELD STATE ── */}
      {loading && !mon ? (
        <div className="hairline flex items-center gap-2 p-4 text-erk-dim">
          <DotSpinner />
          <NDotText className="text-[10px] tracking-[0.2em]">[MONITOR::SYNCING]</NDotText>
        </div>
      ) : null}

      {err ? (
        <div className="hairline border-erk-red/60 p-4">
          <NDotText className="text-[10px] tracking-[0.18em] text-erk-red">[MONITOR OFFLINE]</NDotText>
          <p className="mt-1 text-[12px] leading-snug text-erk-dim">{err}</p>
          <ErkButton className="mt-3" size="sm" onClick={() => void reload()}>
            <RefreshCw size={12} aria-hidden="true" /> RETRY
          </ErkButton>
        </div>
      ) : null}

      {mon ? (
        <section className="hairline p-4" aria-label="Shield state">
          <div className="flex items-center justify-between gap-2">
            <NDotText className="flex items-center gap-2 text-[11px]" weight={700}>
              <ShieldCheck size={14} aria-hidden="true" /> SHIELD STATE
            </NDotText>
            {mon.locked ? (
              <ErkBadge tone="red">LOCKED — {lockedMinutes} MIN</ErkBadge>
            ) : (
              <ErkBadge tone="white">ACTIVE</ErkBadge>
            )}
          </div>

          <div className="mt-3 flex items-center justify-between gap-3">
            <NDotText className="text-[9px] tracking-[0.18em] text-erk-dim">FAILED LOGINS</NDotText>
            <div className="flex flex-1 items-center gap-2">
              <div className="flex flex-1 gap-1" role="img" aria-label={`${mon.failedLoginCount} of 5 failed logins`}>
                {[0, 1, 2, 3, 4].map((i) => (
                  <span
                    key={i}
                    className={cn(
                      'h-[10px] flex-1',
                      i < mon.failedLoginCount ? 'bg-erk-red' : 'bg-erk/10',
                    )}
                  />
                ))}
              </div>
              <NDotText className={cn('text-[9px]', mon.failedLoginCount > 0 ? 'text-erk-red' : 'text-erk-dim')}>
                {Math.min(mon.failedLoginCount, 5)}/5
              </NDotText>
            </div>
          </div>

          <div className="font-ndot mt-3 flex flex-wrap items-center gap-2 text-[9px] tracking-[0.14em] text-erk-dim">
            <span>ACTIVE SESSIONS</span>
            <span className="text-erk">{mon.activeSessions}</span>
            <ErkBadge tone={ipShieldOn ? 'white' : 'red'}>[IP-SHIELD::{ipShieldOn ? 'ON' : 'OFF'}]</ErkBadge>
          </div>
          <p className="mt-2 text-[11px] leading-snug text-erk-dim">
            NO IP LOGGING — SURVEILLANCE-PROOF BY DESIGN
          </p>
        </section>
      ) : null}

      {/* ── AUTO-SHUTDOWN ── */}
      {mon ? (
        <section className="hairline p-4" aria-label="Auto shutdown">
          <div className="flex items-center justify-between gap-2">
            <NDotText className="text-[11px]" weight={700}>
              [AUTO-LOCKDOWN]
            </NDotText>
            <ErkBadge tone="outline">5 FAILS → SHUTDOWN</ErkBadge>
          </div>
          <p className="mt-2 text-[12px] leading-snug text-erk-dim">
            5 FAILED LOGINS → ALL SESSIONS REVOKED + 15-MINUTE LOCK. NO MANUAL OVERRIDE — THE
            SHUTDOWN IS AUTOMATIC.
          </p>
          <NDotText className="mt-2 block text-[9px] tracking-[0.16em] text-erk-dim">
            THIS PANEL WITNESSED {witnessed} EVENTS
          </NDotText>
        </section>
      ) : null}

      {/* ── KEY BACKUP ── */}
      {mon ? (
        <section className="hairline p-4" aria-label="Key backup">
          <div className="flex items-center justify-between gap-2">
            <NDotText className="flex items-center gap-2 text-[11px]" weight={700}>
              <KeyRound size={14} aria-hidden="true" /> KEY BACKUP
            </NDotText>
            {mon.keyBackupAt ? (
              <ErkBadge tone="white">[KEY-SHIELD::ARMED]</ErkBadge>
            ) : (
              <ErkBadge tone="red">[KEY-SHIELD::UNARMED]</ErkBadge>
            )}
          </div>
          {mon.keyBackupAt ? (
            <>
              <p className="font-ndot mt-2 text-[10px] tracking-[0.14em] text-erk">
                SEALED {format(new Date(mon.keyBackupAt), 'yyyy-MM-dd HH:mm')}
              </p>
              <p className="mt-1 text-[11px] leading-snug text-erk-dim">
                {mon.keyBackupHint ? `HINT :: ${mon.keyBackupHint}` : 'NO HINT STORED'}
              </p>
            </>
          ) : (
            <>
              <p className="mt-2 text-[12px] leading-snug text-erk-dim">
                CREATE A PASSPHRASE BACKUP — WITHOUT IT, LOST KEYS ARE UNRECOVERABLE BY DESIGN.
              </p>
              <ErkButton
                className="mt-3"
                size="lg"
                variant="primary"
                disabled={!onOpenKeyShield}
                onClick={() => onOpenKeyShield?.()}
              >
                <KeyRound size={13} aria-hidden="true" /> OPEN KEY-SHIELD
              </ErkButton>
            </>
          )}
        </section>
      ) : null}

      <DotRule />

      {/* ── BREACH INTELLIGENCE ── */}
      <section aria-label="Breach intelligence">
        <ErkSectionTitle
          right={
            catalog ? (
              <ErkBadge tone="dim">[HIBP::PUBLIC CATALOG] {catalog.catalogSize} BREACHES</ErkBadge>
            ) : (
              <DotSpinner />
            )
          }
        >
          BREACH INTELLIGENCE
        </ErkSectionTitle>

        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-erk-dim" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="SEARCH CATALOG"
              aria-label="Search breach catalog"
              className="h-11 w-full border border-erk-line bg-erk-bg pl-9 pr-3 text-[13px] text-erk-fg placeholder:text-erk-dim focus:border-erk-bright focus:outline-none"
            />
          </div>
          <ErkButton size="lg" loading={checking} onClick={() => void runDomainCheck()}>
            <Database size={13} aria-hidden="true" /> CHECK MY EMAIL DOMAIN
          </ErkButton>
        </div>

        {check ? (
          <div className="mt-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <ErkBadge tone="outline">[DOMAIN::{check.domain.toUpperCase()}]</ErkBadge>
              <button
                type="button"
                onClick={() => setCheck(null)}
                className="font-ndot text-[9px] tracking-[0.14em] text-erk-dim hover:text-erk"
              >
                CLEAR
              </button>
            </div>
            {check.breaches.length > 0 ? (
              <div className="space-y-1.5">
                {check.breaches.map((b) => (
                  <BreachRow key={`${b.name}-${b.breachDate}`} b={b} />
                ))}
              </div>
            ) : (
              <div className="hairline flex items-center gap-2 p-3">
                <ErkBadge tone="white">DOMAIN CLEAN</ErkBadge>
                <span className="text-[12px] text-erk-dim">NO KNOWN BREACHES FOR THIS DOMAIN</span>
              </div>
            )}
            <p className="font-ndot mt-1 text-[9px] tracking-[0.14em] text-erk-dim">
              CHECKED {format(new Date(check.checkedAt), 'yyyy-MM-dd HH:mm')}
            </p>
          </div>
        ) : null}

        <div className="mt-3 max-h-96 overflow-y-auto erk-scroll">
          {catalog ? (
            catalog.breaches.length > 0 ? (
              <div className="space-y-1.5">
                {catalog.breaches.map((b) => (
                  <div key={`${b.name}-${b.breachDate}`} className="hairline flex items-center gap-3 p-2.5">
                    <div className="min-w-0 flex-1">
                      <NDotText className="block truncate text-[11px]" weight={700}>
                        {b.name}
                      </NDotText>
                      <span className="font-ndot mt-0.5 block truncate text-[9px] tracking-[0.14em] text-erk-dim">
                        {(b.domain || 'NO DOMAIN').toUpperCase()} · {b.breachDate || 'UNKNOWN DATE'}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {b.verified ? <ErkBadge tone="white">VERIFIED</ErkBadge> : null}
                      <NDotText className="text-[9px] text-erk-dim">
                        {pwnFmt.format(b.pwnCount)}
                      </NDotText>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="hairline p-3 text-erk-dim">
                <NDotText className="text-[10px] tracking-[0.18em]">[NO CATALOG MATCHES]</NDotText>
              </div>
            )
          ) : (
            <div className="hairline flex items-center gap-2 p-3 text-erk-dim">
              <DotSpinner />
              <NDotText className="text-[10px] tracking-[0.18em]">[CATALOG::SYNCING]</NDotText>
            </div>
          )}
        </div>
        <p className="font-ndot mt-1.5 text-[9px] tracking-[0.12em] text-erk-dim">
          SOURCE :: {catalog?.source ?? 'HAVEIBEEPWNED-PUBLIC-CATALOG'} — 24H CACHED, NO ACCOUNT DATA SENT
        </p>
      </section>

      <DotRule />

      {/* ── KEY TRANSPARENCY (auditable key directory) ── */}
      <section aria-label="Key transparency">
        <ErkSectionTitle>KEY TRANSPARENCY</ErkSectionTitle>
        <div className="hairline bg-erk-surface p-3">
          {kt ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {kt.chainOk ? (
                  <ErkBadge tone="white">[CHAIN::INTACT]</ErkBadge>
                ) : (
                  <ErkBadge tone="red" className="erk-blink">[CHAIN::BROKEN]</ErkBadge>
                )}
                <ErkBadge tone="dim">{kt.entries.length} KEY VERSION{kt.entries.length === 1 ? '' : 'S'}</ErkBadge>
                {kt.headHash ? (
                  <span className="truncate font-mono text-[10px] text-erk-dim" title={kt.headHash}>
                    HEAD {kt.headHash.slice(0, 16).toUpperCase()}
                  </span>
                ) : null}
              </div>
              <p className="mt-2 text-[11px] leading-snug text-erk-dim">
                Append-only hash chain of every identity key version this
                account ever published. Any client can recompute it — silent
                server-side key swaps are provable, not just suspicious.
              </p>
            </>
          ) : (
            <p className="font-ndot text-[10px] tracking-[0.14em] text-erk-dim">
              [KT::NO ENTRIES YET — PUBLISHED AT NEXT IDENTITY EVENT]
            </p>
          )}
        </div>
      </section>

      <DotRule />

      {/* ── EVENT LOG ── */}
      <section aria-label="Security event log">
        <ErkSectionTitle
          right={
            <button
              type="button"
              onClick={() => void reload()}
              className="font-ndot flex items-center gap-1 text-[9px] tracking-[0.14em] text-erk-dim hover:text-erk"
            >
              <RefreshCw size={11} aria-hidden="true" /> REFRESH
            </button>
          }
        >
          EVENT LOG
        </ErkSectionTitle>

        <div className="max-h-96 overflow-y-auto erk-scroll">
          {loading && !events ? (
            <div className="hairline flex items-center gap-2 p-3 text-erk-dim">
              <DotSpinner />
              <NDotText className="text-[10px] tracking-[0.18em]">[EVENTS::SYNCING]</NDotText>
            </div>
          ) : events && events.length > 0 ? (
            <div className="space-y-1">
              {events.map((e) => (
                <div key={e.id} className="hairline flex items-start gap-2.5 p-2.5">
                  <EventKindChip kind={e.kind} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] leading-snug text-erk-fg">
                      {e.detail ?? 'NO DETAIL RECORDED'}
                    </p>
                    <NDotText className="mt-0.5 block text-[9px] tracking-[0.12em] text-erk-dim">
                      {formatDistanceToNow(new Date(e.createdAt), { addSuffix: true, includeSeconds: true })}
                    </NDotText>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="hairline p-3 text-erk-dim">
              <NDotText className="text-[10px] tracking-[0.18em]">[NO EVENTS ON RECORD]</NDotText>
            </div>
          )}
        </div>

        {/* kind legend */}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(Object.keys(KIND_META) as SecurityEventKind[]).map((k) => (
            <span key={k} className="inline-flex items-center gap-1">
              <EventKindChip kind={k} blink={false} />
              {legendCounts.get(k) ? (
                <span className="font-ndot text-[9px] text-erk-dim">×{legendCounts.get(k)}</span>
              ) : null}
            </span>
          ))}
        </div>
      </section>

      <div className="flex justify-center pb-1">
        <ErkButton size="sm" variant="dark" onClick={onClose}>
          CLOSE MONITOR
        </ErkButton>
      </div>
    </div>
  )
}
