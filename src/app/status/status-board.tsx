'use client'

// ─────────────────────────────────────────────────────────────
// LIVE STATUS BOARD — the public face of /api/health.
//
// The point of this page is to stop "the build went green" from being
// mistaken for "the database answers". Every row is a check the
// readiness probe actually performs, and unknown renders as unknown:
// nothing is ever shown as healthy because we failed to ask.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState } from 'react'

interface HealthPayload {
  status?: string
  checks?: Record<string, string>
  config?: Record<string, string>
  storage?: Record<string, string>
  time?: string
}

interface PersistencePayload {
  connector?: string
  configured?: boolean
  secretFilePresent?: boolean
  scriptPresent?: boolean
  driverPresent?: boolean
  daemon?: 'no-lock' | 'alive' | 'dead' | 'unknown'
  lastStatus?: { objects?: number; pushed?: number; at?: string; connected?: boolean } | null
  vaultUserFolders?: number | null
}

type Tone = 'ok' | 'warn' | 'bad' | 'idle'

interface Row {
  id: string
  label: string
  what: string
  value: string
  tone: Tone
}

const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-[#0f7a52]',
  warn: 'text-[#9a6400]',
  bad: 'text-[#b42318]',
  idle: 'text-[#94a0b2]',
}

const TONE_DOT: Record<Tone, string> = {
  ok: 'bg-[#13a870]',
  warn: 'bg-[#e3a008]',
  bad: 'bg-[#d13b2f]',
  idle: 'bg-[#c3ccd9]',
}

function toneFor(value: string | undefined): Tone {
  if (!value) return 'idle'
  if (value === 'ok' || value === 'configured' || value === 'inline') return 'ok'
  if (value === 'disabled') return 'warn'
  return 'bad'
}

function rowsFrom(payload: HealthPayload | null): Row[] {
  if (!payload) {
    return [
      { id: 'app', label: 'Application process', what: 'The Next.js server answered this request.', value: 'unknown', tone: 'idle' },
      { id: 'database', label: 'Database engine', what: 'A real query round-trips to the configured store.', value: 'unknown', tone: 'idle' },
      { id: 'schema', label: 'Schema bootstrap', what: 'The tables this build expects are present.', value: 'unknown', tone: 'idle' },
      { id: 'vault', label: 'File vault (data/)', what: 'The durable copy of every account, mailbox and team.', value: 'unknown', tone: 'idle' },
    ]
  }
  const checks = payload.checks ?? {}
  const config = payload.config ?? {}
  const storage = payload.storage ?? {}
  const vaultState = checks.vault === 'ok' ? (storage.vault ?? 'writable') : (storage.vault ?? 'error')
  return [
    {
      id: 'app',
      label: 'Application process',
      what: 'The Next.js server answered this request.',
      value: checks.app ?? 'unknown',
      tone: toneFor(checks.app),
    },
    {
      id: 'database',
      label: config.engine === 'postgresql-remote' ? 'PostgreSQL database' : 'Embedded SQLite engine',
      what:
        config.engine === 'postgresql-remote'
          ? 'A real query round-trips to the hosted PostgreSQL store — the durable database behind every account and message.'
          : 'A real query round-trips to the local database file — no external database service exists.',
      value: checks.database ?? 'unknown',
      tone: toneFor(checks.database),
    },
    {
      id: 'schema',
      label: 'Schema bootstrap',
      what: 'The tables this build expects exist, so writes cannot fail on a missing column.',
      value: checks.schema ?? 'unknown',
      tone: toneFor(checks.schema),
    },
    {
      id: 'vault',
      label: 'File vault (data/)',
      what:
        vaultState === 'writable'
          ? 'The durable copy of every account, mailbox and team — E2EE JSONC files, mirrored to the hosted Postgres database, so a redeploy erases nothing.'
          : vaultState === 'disabled'
            ? 'Vault mirroring is switched off on this deployment (UCXP_DISK_MIRROR=0): storage does not survive redeploys.'
            : vaultState === 'read-only'
              ? 'The vault directory is not writable — new accounts and messages cannot be persisted to disk.'
              : 'The vault directory is missing — boot hydration cannot rebuild the database from files.',
      value: vaultState,
      tone: vaultState === 'writable' ? 'ok' : vaultState === 'disabled' ? 'warn' : 'bad',
    },
    {
      id: 'atrest',
      label: 'Seal key (UCXP_AT_REST_KEY)',
      what:
        config.atRestKey === 'ephemeral-disk'
          ? 'The key is generated into the container filesystem. On a host without a persistent disk, everything sealed with it becomes unreadable after a redeploy.'
          : 'Sealed values (TOTP secrets, vault snapshots) use a key supplied by the environment, so a redeploy cannot orphan them.',
      value: config.atRestKey === 'ephemeral-disk' ? 'ephemeral-disk' : (config.atRestKey ?? 'unknown'),
      tone: config.atRestKey === 'ephemeral-disk' ? 'warn' : toneFor(config.atRestKey),
    },
    {
      id: 'uploads',
      label: 'Attachment storage',
      what:
        storage.uploads === 'inline'
          ? 'Uploads are held encrypted in the local store, so no container disk holds your files.'
          : 'Attachment strategy reported by the deployment.',
      value: storage.uploads ?? 'unknown',
      tone: toneFor(storage.uploads),
    },
  ]
}

function pgRows(pg: PersistencePayload | null): Row[] {
  if (!pg) {
    return [
      {
        id: 'pgmirror',
        label: 'Durable Postgres mirror',
        what: 'Encrypted vault objects mirror to the hosted Postgres database so accounts survive redeploys.',
        value: 'unknown',
        tone: 'idle',
      },
    ]
  }
  const alive = pg.configured && pg.daemon === 'alive'
  const daemon = pg.daemon ?? 'unknown'
  const what = !pg.configured
    ? 'The Postgres durability connector is not configured on this deployment — the vault lives only on the local disk.'
    : alive
      ? `The bridge daemon is running and mirroring every encrypted vault object to Postgres${pg.lastStatus?.objects ? ` (${pg.lastStatus.objects} objects last pass)` : ''} — a redeploy restores accounts before the app boots.`
      : daemon === 'dead'
        ? 'The mirror daemon is configured but not running — new signups are NOT reaching Postgres until it restarts.'
        : 'The Postgres connector is configured; the daemon has not taken its first pass yet.'
  return [
    {
      id: 'pgmirror',
      label: 'Durable Postgres mirror',
      what,
      value: alive ? 'mirroring' : pg.configured ? daemon : 'not configured',
      tone: alive ? 'ok' : pg.configured ? 'warn' : 'idle',
    },
    {
      id: 'pgobjects',
      label: 'Vault objects in Postgres',
      what:
        pg.lastStatus?.objects != null
          ? `Number of encrypted vault objects (never plaintext) stored remotely. Accounts on this host: ${pg.vaultUserFolders ?? 'unknown'}.`
          : 'The bridge has not reported a pass yet.',
      value: pg.lastStatus?.objects != null ? String(pg.lastStatus.objects) : 'pending',
      tone: pg.lastStatus?.objects != null ? 'ok' : 'idle',
    },
  ]
}

export function StatusBoard() {
  const [payload, setPayload] = useState<HealthPayload | null>(null)
  const [pg, setPg] = useState<PersistencePayload | null>(null)
  const [unreachable, setUnreachable] = useState(false)
  const [checkedAt, setCheckedAt] = useState<Date | null>(null)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const [res, pgRes] = await Promise.all([
        fetch('/api/health', { cache: 'no-store', credentials: 'same-origin' }),
        fetch('/api/internal/persistence-status', { cache: 'no-store', credentials: 'same-origin' }).catch(() => null),
      ])
      // A non-200 is still a verdict: the probe answered, and the answer was "not ready".
      const body = (await res.json().catch(() => null)) as HealthPayload | null
      const pgBody = pgRes?.ok
        ? ((await pgRes.json().catch(() => null)) as PersistencePayload | null)
        : null
      if (!alive.current) return
      setPayload(body ?? { status: res.ok ? 'ok' : 'error' })
      setPg(pgBody)
      setUnreachable(false)
    } catch {
      if (!alive.current) return
      setUnreachable(true)
      setPayload(null)
    } finally {
      if (alive.current) {
        setBusy(false)
        setCheckedAt(new Date())
      }
    }
  }, [])

  useEffect(() => {
    alive.current = true
    // Deferred by a tick: the first probe flips local state, and doing that
    // synchronously inside the effect body is the render-phase update React
    // warns about (react-hooks/set-state-in-effect).
    const kick = setTimeout(() => void load(), 0)
    const timer = setInterval(() => void load(), 30_000)
    return () => {
      alive.current = false
      clearTimeout(kick)
      clearInterval(timer)
    }
  }, [load])

  const rows = [...rowsFrom(payload), ...pgRows(pg)]
  const firstBad = rows.find((r) => r.tone === 'bad')
  const anyWarn = rows.some((r) => r.tone === 'warn')
  const overall: Tone = unreachable
    ? 'bad'
    : !payload
      ? 'idle'
      : firstBad
        ? 'bad'
        : anyWarn
          ? 'warn'
          : 'ok'
  const headline = unreachable
    ? 'Probe unreachable'
    : !payload
      ? 'Checking…'
      : firstBad
        ? 'Degraded'
        : anyWarn
          ? 'Operational with warnings'
          : 'All checks operational'

  return (
    <section className="mt-8 rounded-3xl border border-black/5 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className={`h-3 w-3 flex-none rounded-full ${TONE_DOT[overall]}`}
          />
          <div>
            <p className={`text-lg font-extrabold tracking-tight ${TONE_TEXT[overall]}`} aria-live="polite">
              {headline}
            </p>
            <p className="text-[12.5px] font-semibold text-[#94a0b2]">
              {checkedAt
                ? `Checked ${checkedAt.toLocaleTimeString('en-US', { hour12: false })} · refreshes every 30s`
                : 'Contacting the readiness probe…'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <a
            href="/api/health"
            className="rounded-xl px-3 py-2 text-[13px] font-bold text-[#3c445e] ring-1 ring-black/10 hover:bg-black/5"
          >
            Raw JSON
          </a>
          <button
            type="button"
            onClick={() => void load()}
            disabled={busy}
            className="rounded-xl bg-[#18232f] px-4 py-2 text-[13px] font-bold text-white transition hover:bg-[#243447] disabled:opacity-60"
          >
            {busy ? 'Checking…' : 'Check now'}
          </button>
        </div>
      </div>

      <ul className="mt-6 divide-y divide-black/5">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-start gap-3 py-3.5 sm:flex-nowrap">
            <span aria-hidden="true" className={`mt-1.5 h-2 w-2 flex-none rounded-full ${TONE_DOT[row.tone]}`} />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-bold text-[#18232f]">{row.label}</span>
              <span className="mt-0.5 block text-[13px] leading-relaxed text-[#667284]">{row.what}</span>
            </span>
            <span
              className={`flex-none rounded-full bg-black/[0.04] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.12em] ${TONE_TEXT[row.tone]}`}
            >
              {row.value}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
