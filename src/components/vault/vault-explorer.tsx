'use client'

// ─────────────────────────────────────────────────────────────
// VAULT EXPLORER — the live, investor-facing proof that UCXP is
// FILE-FIRST. It polls GET /api/owner/vault (owner-only) every
// 5 seconds and renders the real data/ tree from THIS machine:
//
//   users/<handle>/{identity,mailbox}.jsonc
//   teams/<slug>/{team,members,conversations}.jsonc
//   groups/<conversationId>.jsonc
//
// Sign a user up in another tab and the folder appears here within
// seconds, flagged NEW for ~15s. The `preview:` lines are real
// ciphertext lifted off disk — nothing is staged for this page.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Folder, HardDrive, Lock, RefreshCw } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

// ── contracts (mirrors the GET /api/owner/vault response) ──

interface VaultFile {
  name: string
  bytes: number
  modified: string
}

interface VaultEntry {
  id: string
  files: VaultFile[]
  preview: string | null
}

interface VaultResponse {
  vaultRoot: string
  stats: { users: number; teams: number; groups: number; files: number; bytes: number }
  rootFiles: VaultFile[]
  users: VaultEntry[]
  teams: VaultEntry[]
  groups: VaultEntry[]
  generatedAt: string
}

// loading → first fetch in flight · ready → live data · forbidden → owner
// gate (401/403) · error → network/server failure, keep retrying.
type Phase = 'loading' | 'ready' | 'forbidden' | 'error'

const POLL_MS = 5_000
const NEW_FOR_MS = 15_000
const PREVIEW_MAX_CHARS = 64

// One tree row: prefix glyphs + name, meta right-aligned. The prefix span
// carries `whitespace-pre` so the multi-space tree indents never collapse.
const ROW = 'flex items-baseline gap-1 whitespace-nowrap py-0.5'

// ── pure helpers ──

function humanBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—'
  if (n < 1024) return `${n} B`
  const units: readonly string[] = ['KB', 'MB', 'GB']
  let value = n / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(1)} ${units[unit]}`
}

function relativeTime(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const seconds = Math.floor((Date.now() - t) / 1000)
  if (seconds < 5) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

/** Ciphertext quotes are clipped to ~64 visible chars — enough to prove
 *  opacity, short enough to keep the tree readable. */
function clipPreview(text: string): string {
  const t = text.trim()
  return t.length > PREVIEW_MAX_CHARS ? `${t.slice(0, PREVIEW_MAX_CHARS)}…` : t
}

function isVaultResponse(v: unknown): v is VaultResponse {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  if (typeof o.vaultRoot !== 'string') return false
  const s = o.stats
  if (typeof s !== 'object' || s === null) return false
  const stats = s as Record<string, unknown>
  return (
    typeof stats.users === 'number' &&
    typeof stats.teams === 'number' &&
    typeof stats.groups === 'number' &&
    typeof stats.files === 'number' &&
    typeof stats.bytes === 'number' &&
    Array.isArray(o.rootFiles) &&
    Array.isArray(o.users) &&
    Array.isArray(o.teams) &&
    Array.isArray(o.groups)
  )
}

// ── static explainer copy ──

interface Explainer {
  icon: LucideIcon
  title: string
  body: ReactNode
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-[#f7f9fc] px-1.5 py-0.5 text-[12px] font-bold text-[#18232f]">
      {children}
    </code>
  )
}

const EXPLAINERS: readonly Explainer[] = [
  {
    icon: Folder,
    title: 'Every signup is a folder',
    body: (
      <>
        Each new user gets <Code>data/users/&lt;handle&gt;/</Code> — visible on this machine within
        seconds of the signup.
      </>
    ),
  },
  {
    icon: Lock,
    title: 'Ciphertext only',
    body: (
      <>
        The <Code>preview:</Code> lines above are real file contents read off disk. Message bodies
        never touch disk as plaintext.
      </>
    ),
  },
  {
    icon: HardDrive,
    title: 'Redeploy-proof',
    body: (
      <>
        The vault is mirrored to Postgres, and the query engine rebuilds itself from these files on boot —
        a redeploy erases nothing.
      </>
    ),
  },
]

// ── terminal header bar (shared by the live tree and the skeleton) ──

function TerminalHeader() {
  return (
    <div className="flex items-center gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-3">
      <div className="flex items-center gap-1.5" aria-hidden="true">
        <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f56]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#ffbd2e]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#27c93f]" />
      </div>
      <p className="ml-1 font-mono text-[12px] font-bold text-[#8fa1b3]">
        data/ — file-first vault — this machine
      </p>
      <p className="ml-auto hidden font-mono text-[11px] font-semibold text-[#5b6b7d] lg:block">
        GET /api/owner/vault · owner-only
      </p>
    </div>
  )
}

// ── the tree ──

interface SectionDef {
  key: 'user' | 'team' | 'group'
  label: string
  entries: readonly VaultEntry[]
  nameClass: string
  emptyHint: string
}

function VaultTree({ data, freshKeys }: { data: VaultResponse; freshKeys: ReadonlySet<string> }) {
  const sections: readonly SectionDef[] = [
    {
      key: 'user',
      label: 'users/',
      entries: data.users,
      nameClass: 'text-[#7ee2a8]',
      emptyHint: 'no folders yet — sign a user up and one appears here',
    },
    {
      key: 'team',
      label: 'teams/',
      entries: data.teams,
      nameClass: 'text-[#6db3ff]',
      emptyHint: 'no team folders yet — create a workspace and one appears here',
    },
    {
      key: 'group',
      label: 'groups/',
      entries: data.groups,
      nameClass: 'text-[#9fb0c3]',
      emptyHint: 'no group files yet — start a group conversation and one appears here',
    },
  ]

  return (
    <div
      className="overflow-x-auto p-4 sm:p-6"
      tabIndex={0}
      aria-label="data/ vault directory tree"
    >
      <ul className="min-w-max font-mono text-[12px] leading-[1.75] sm:text-[12.5px]">
        {/* root */}
        <li className={ROW}>
          <span className="font-bold text-[#e8f0fa]">{data.vaultRoot}</span>
          <span className="ml-auto pl-4 text-[#5b6b7d]">
            {data.stats.files} files · {humanBytes(data.stats.bytes)}
          </span>
        </li>

        {/* root-level files: index.jsonc, README.jsonc … */}
        {data.rootFiles.map((file) => (
          <li key={`root:${file.name}`} className={ROW}>
            <span className="select-none whitespace-pre text-[#33465c]">├─</span>
            <span className="text-[#c9d5e3]">{file.name}</span>
            <span className="ml-auto pl-4 text-[#5b6b7d]">{humanBytes(file.bytes)}</span>
          </li>
        ))}

        {/* sections: users/, teams/, groups/ */}
        {sections.map((section, si) => {
          const lastSection = si === sections.length - 1
          const headerPrefix = lastSection ? '└─' : '├─'
          const childIndent = lastSection ? '  ' : '│ '
          const sectionBytes = section.entries.reduce(
            (acc, e) => acc + e.files.reduce((a, f) => a + f.bytes, 0),
            0,
          )
          return (
            <li key={section.key}>
              <div className={ROW}>
                <span className="select-none whitespace-pre text-[#33465c]">{headerPrefix}</span>
                <span className={`font-bold ${section.nameClass}`}>{section.label}</span>
                <span className="text-[#5b6b7d]">({section.entries.length})</span>
                {section.entries.length > 0 ? (
                  <span className="ml-auto pl-4 text-[#5b6b7d]">{humanBytes(sectionBytes)}</span>
                ) : null}
              </div>
              <ul>
                {section.entries.length === 0 ? (
                  <li className={ROW}>
                    <span className="select-none whitespace-pre text-[#33465c]">{childIndent}</span>
                    <span className="italic text-[#5b6b7d]">{section.emptyHint}</span>
                  </li>
                ) : (
                  section.entries.map((entry, ei) => {
                    const lastEntry = ei === section.entries.length - 1
                    const entryPrefix = `${childIndent}${lastEntry ? '└─' : '├─'}`
                    const fileIndent = `${childIndent}${lastEntry ? '  ' : '│ '}`
                    // Flat group files live directly under groups/ as one row.
                    const flat =
                      section.key === 'group' &&
                      entry.files.length === 1 &&
                      entry.files[0]?.name === `${entry.id}.jsonc`
                    // preview: line sits under the entry's files (or under
                    // the flat group row itself).
                    const previewIndent = flat ? `${childIndent}  ` : `${fileIndent}  `
                    const isNew = freshKeys.has(`${section.key}:${entry.id}`)
                    return (
                      <li key={entry.id} className="relative">
                        {/* NEW-FOLDER highlight: pulsing wash over the whole
                            folder block for ~15s — the live-signup money shot. */}
                        {isNew ? (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-y-1 left-0 right-0 animate-pulse rounded-md bg-[#0078fc]/10"
                          />
                        ) : null}
                        <div className={`${ROW}${isNew ? ' shadow-[inset_2px_0_0_0_#0078fc]' : ''}`}>
                          <span className="select-none whitespace-pre text-[#33465c]">
                            {entryPrefix}
                          </span>
                          <span className={`font-bold ${section.nameClass}`}>
                            {flat ? `${entry.id}.jsonc` : `${entry.id}/`}
                          </span>
                          {isNew ? (
                            <span className="rounded bg-[#0078fc] px-1.5 py-px text-[9px] font-black uppercase tracking-[0.14em] text-white">
                              new
                            </span>
                          ) : null}
                          <span className="ml-auto pl-4 text-[#5b6b7d]">
                            {flat
                              ? `${humanBytes(entry.files[0]?.bytes ?? 0)} · ${relativeTime(entry.files[0]?.modified ?? '')}`
                              : `${entry.files.length} ${entry.files.length === 1 ? 'file' : 'files'}`}
                          </span>
                        </div>
                        <ul>
                          {!flat
                            ? entry.files.map((file, fi) => {
                                const lastFile = fi === entry.files.length - 1
                                const filePrefix = `${fileIndent}${lastFile ? '└─' : '├─'}`
                                return (
                                  <li key={file.name} className={ROW}>
                                    <span className="select-none whitespace-pre text-[#33465c]">
                                      {filePrefix}
                                    </span>
                                    <span className="text-[#c9d5e3]">{file.name}</span>
                                    <span className="ml-auto pl-4 text-[#5b6b7d]">
                                      {humanBytes(file.bytes)} · {relativeTime(file.modified)}
                                    </span>
                                  </li>
                                )
                              })
                            : null}
                          {entry.preview ? (
                            <li className={ROW}>
                              <span className="select-none whitespace-pre text-[#33465c]">
                                {previewIndent}
                              </span>
                              <span className="text-[#5b6b7d]">preview:</span>
                              <span className="overflow-hidden text-ellipsis text-[#7f93a8]/90">
                                {clipPreview(entry.preview)}
                              </span>
                            </li>
                          ) : null}
                        </ul>
                      </li>
                    )
                  })
                )}
              </ul>
            </li>
          )
        })}

        {/* prompt cursor — the terminal is real and listening */}
        <li className={ROW} aria-hidden="true">
          <span className="select-none whitespace-pre text-[#33465c]">$</span>
          <span className="animate-pulse text-[#7ee2a8]">█</span>
        </li>
      </ul>
    </div>
  )
}

// ── stats strip ──

function StatsStrip({ data }: { data: VaultResponse }) {
  const stats: ReadonlyArray<readonly [string, string]> = [
    ['Users', data.stats.users.toLocaleString('en-US')],
    ['Teams', data.stats.teams.toLocaleString('en-US')],
    ['Groups', data.stats.groups.toLocaleString('en-US')],
    ['Files on disk', data.stats.files.toLocaleString('en-US')],
    ['Bytes on disk', humanBytes(data.stats.bytes)],
  ]
  return (
    <section
      aria-live="polite"
      aria-label="Vault statistics"
      className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
    >
      {stats.map(([label, value]) => (
        <div key={label} className="rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
          <p className="text-2xl font-black tracking-tight text-[#18232f]">{value}</p>
          <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#667284]">
            {label}
          </p>
        </div>
      ))}
    </section>
  )
}

// ── first-paint skeleton ──

function VaultSkeleton() {
  return (
    <div aria-label="Loading the vault snapshot">
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
            <div className="h-7 w-14 animate-pulse rounded bg-black/5" />
            <div className="mt-2.5 h-2.5 w-20 animate-pulse rounded bg-black/5" />
          </div>
        ))}
      </div>
      <div className="mt-4 overflow-hidden rounded-2xl bg-[#0d1620] shadow-sm">
        <TerminalHeader />
        <div className="p-4 sm:p-6">
          <ul className="space-y-2">
            {Array.from({ length: 12 }, (_, i) => (
              <li
                key={i}
                className="h-3 animate-pulse rounded bg-white/[0.07]"
                style={{ width: `${34 + ((i * 31) % 58)}%` }}
              />
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

// ── explainer cards ──

function ExplainerCards() {
  return (
    <div className="mt-6 grid gap-3 sm:grid-cols-3">
      {EXPLAINERS.map((card) => {
        const Icon = card.icon
        return (
          <div
            key={card.title}
            className="rounded-2xl border border-black/5 bg-white p-5 shadow-sm"
          >
            <div className="flex items-center gap-3">
              <span
                className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#0078fc]/10 text-[#0078fc]"
                aria-hidden="true"
              >
                <Icon className="h-5 w-5" />
              </span>
              <h3 className="text-[15px] font-extrabold tracking-tight text-[#18232f]">
                {card.title}
              </h3>
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-[#3c445e]">{card.body}</p>
          </div>
        )
      })}
    </div>
  )
}

// ── main component ──

export function VaultExplorer() {
  const [data, setData] = useState<VaultResponse | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [busy, setBusy] = useState(false)
  const [syncedAt, setSyncedAt] = useState<Date | null>(null)
  // id → epoch-ms until which the row keeps its NEW highlight.
  const [newUntil, setNewUntil] = useState<Record<string, number>>({})
  const aliveRef = useRef(true)
  // ids known from the previous successful snapshot (null = none yet).
  const knownRef = useRef<Set<string> | null>(null)

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/owner/vault', { cache: 'no-store', credentials: 'same-origin' })
      // 401 (no session) and 403 (not the owner) are both the owner gate.
      if (res.status === 401 || res.status === 403) {
        if (!aliveRef.current) return
        setPhase('forbidden')
        setData(null)
        return
      }
      const body: unknown = await res.json().catch(() => null)
      if (!res.ok || !isVaultResponse(body)) {
        if (!aliveRef.current) return
        setPhase('error')
        return
      }

      // NEW-folder detection: diff user+team ids against the previous
      // snapshot; the first snapshot only seeds the baseline.
      const nextKnown = new Set<string>()
      for (const u of body.users) nextKnown.add(`user:${u.id}`)
      for (const t of body.teams) nextKnown.add(`team:${t.id}`)
      const prev = knownRef.current
      if (prev) {
        const now = Date.now()
        const fresh: Record<string, number> = {}
        for (const key of nextKnown) {
          if (!prev.has(key)) fresh[key] = now + NEW_FOR_MS
        }
        if (Object.keys(fresh).length > 0 && aliveRef.current) {
          setNewUntil((p) => ({ ...p, ...fresh }))
        }
      }
      knownRef.current = nextKnown

      if (!aliveRef.current) return
      setData(body)
      setPhase('ready')
      setSyncedAt(new Date())
    } catch {
      if (aliveRef.current) setPhase('error')
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }, [])

  useEffect(() => {
    aliveRef.current = true
    // Deferred by a tick (same pattern as StatusBoard): the first fetch
    // flips local state, and doing that inside the effect body is the
    // render-phase update React warns about.
    const kick = setTimeout(() => void load(), 0)
    const timer = setInterval(() => void load(), POLL_MS)
    return () => {
      aliveRef.current = false
      clearTimeout(kick)
      clearInterval(timer)
    }
  }, [load])

  // Expire NEW highlights when their window passes so the pulse drops.
  useEffect(() => {
    const prune = setInterval(() => {
      setNewUntil((prev) => {
        const keys = Object.keys(prev)
        if (keys.length === 0) return prev
        const now = Date.now()
        let changed = false
        const next: Record<string, number> = {}
        for (const key of keys) {
          const expiry = prev[key] ?? 0
          if (expiry > now) next[key] = expiry
          else changed = true
        }
        return changed ? next : prev
      })
    }, 1_000)
    return () => clearInterval(prune)
  }, [])

  const freshKeys = useMemo(() => {
    const now = Date.now()
    const keys = new Set<string>()
    for (const [key, expiry] of Object.entries(newUntil)) {
      if (expiry > now) keys.add(key)
    }
    return keys
  }, [newUntil])

  return (
    <div>
      {/* live badge + manual refresh — polling continues in every phase,
          so the gate flips to live data the moment the owner signs in. */}
      {phase !== 'loading' ? (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#0078fc] opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#0078fc]" />
            </span>
            <span className="sr-only">Live — this view refreshes every five seconds.</span>
            <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#667284]">
              live · refreshes every 5s
            </p>
          </div>
          <div className="flex items-center gap-3">
            {syncedAt ? (
              <p className="text-[12px] font-semibold text-[#94a0b2]">
                Checked {syncedAt.toLocaleTimeString('en-US', { hour12: false })}
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => void load()}
              disabled={busy}
              aria-label="Refresh the vault snapshot now"
              className="flex items-center gap-1.5 rounded-xl border border-black/10 bg-white px-3.5 py-2 text-[13px] font-bold text-[#18232f] shadow-sm transition hover:border-[#0078fc]/40 focus-visible:ring-2 focus-visible:ring-[#0078fc] focus-visible:ring-offset-2 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>
        </div>
      ) : null}

      {phase === 'ready' && data ? (
        <>
          <StatsStrip data={data} />
          <div className="mt-4 overflow-hidden rounded-2xl bg-[#0d1620] shadow-sm">
            <TerminalHeader />
            <VaultTree data={data} freshKeys={freshKeys} />
          </div>
        </>
      ) : phase === 'forbidden' ? (
        <section className="mt-4 rounded-2xl border border-black/5 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-3">
            <span
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#0078fc]/10 text-[#0078fc]"
              aria-hidden="true"
            >
              <Lock className="h-5 w-5" />
            </span>
            <h2 className="text-xl font-extrabold tracking-tight text-[#18232f]">
              Owner sign-in required
            </h2>
          </div>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-[#3c445e]">
            The vault explorer shows real accounts. Sign in as the deployment owner to view it — this
            page keeps polling, so the tree appears the moment you do.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              href="/signin"
              className="rounded-xl bg-[#18232f] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#243447]"
            >
              Sign in
            </Link>
            <Link
              href="/status"
              className="rounded-xl border border-black/10 bg-white px-5 py-3 text-sm font-bold text-[#18232f] transition hover:border-[#0078fc]/40"
            >
              Public system status
            </Link>
          </div>
        </section>
      ) : phase === 'error' ? (
        <section className="mt-4 rounded-2xl border border-black/5 bg-white p-6 shadow-sm sm:p-8">
          <h2 className="text-xl font-extrabold tracking-tight text-[#18232f]">
            Vault snapshot unreachable
          </h2>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-[#3c445e]">
            The vault could not be fetched from this deployment — a network or server error, not a
            permissions one. Polling continues automatically; retry now to fetch it immediately.
          </p>
          <button
            type="button"
            onClick={() => void load()}
            disabled={busy}
            aria-label="Retry fetching the vault snapshot"
            className="mt-5 rounded-xl bg-[#0078fc] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#0068dc] focus-visible:ring-2 focus-visible:ring-[#0078fc] focus-visible:ring-offset-2 disabled:opacity-60"
          >
            {busy ? 'Retrying…' : 'Retry now'}
          </button>
        </section>
      ) : (
        <VaultSkeleton />
      )}

      <ExplainerCards />
    </div>
  )
}
