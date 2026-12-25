'use client'

// ─────────────────────────────────────────────────────────────
// UCXP — OWNER CONSOLE (visible ONLY to @ucxp).
//
// The owner's window into everything the AI agent / automation does:
//   · AI AUDIT    — AccountLedger (every durable DB mutation, hash-chained)
//                   + SecurityEvents (logins, bans, key ops) + server log tail
//   · BAN CONTROL — live account states; one-click UNBAN (owner override)
//   · SYSTEM      — durability chain check, sync daemon heartbeat, push,
//                   process info
// Data: GET /api/owner/audit · Action: POST /api/owner/unban.
// Server-enforced: 403 for anyone whose username is not the owner.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from 'react'
import { ErModal, NDotText, DotSpinner } from '@/components/ucxp/primitives'

interface AuditUser {
  id: string
  username: string | null
  displayName: string
  status: string
  bannedReason: string | null
  bannedAt: string | null
  lockedUntil: string | null
  failedLoginCount: number
  lastSeenAt: string | null
  createdAt: string
  isOwner: boolean
}
interface LedgerEntry {
  kind: string
  username: string | null
  hash: string
  createdAt: string
}
interface SecurityEventEntry {
  kind: string
  detail: string | null
  createdAt: string
  user?: { username: string | null }
}
interface BanEntry {
  id: string
  username: string | null
  category: string
  reason: string
  confidence: number
  active: boolean
  createdAt: string
}
interface Audit {
  users: AuditUser[]
  ledger: LedgerEntry[]
  securityEvents: SecurityEventEntry[]
  bans: BanEntry[]
  chain: { ok: boolean; entries: number; brokenAt: string | null }
  system: {
    uptimeSec: number
    sync: { ok: boolean; finishedAt: string | null; tail: string }
    pushConfigured: boolean
    logTail: string[]
    generatedAt: string
  }
}

type Tab = 'audit' | 'bans' | 'system'

const dt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

export default function OwnerConsole({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('audit')
  const [data, setData] = useState<Audit | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const r = await fetch('/api/owner/audit', { cache: 'no-store' })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      setData((await r.json()) as Audit)
    } catch {
      setNote('AUDIT FEED UNAVAILABLE — CHECK SERVER')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void load()
    const iv = setInterval(() => void load(), 30000) // live while open
    return () => clearInterval(iv)
  }, [open, load])

  const unban = async (username: string) => {
    setBusy(username)
    setNote(null)
    try {
      const r = await fetch('/api/owner/unban', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username }),
      })
      const j = (await r.json()) as { ok?: boolean; error?: string; banRecordsDeactivated?: number }
      if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
      setNote(`@${username} RESTORED — ${j.banRecordsDeactivated ?? 0} BAN RECORD(S) DEACTIVATED`)
      await load()
    } catch (e) {
      setNote(`UNBAN FAILED — ${e instanceof Error ? e.message : 'ERROR'}`)
    } finally {
      setBusy(null)
    }
  }

  const tabBtn = (id: Tab, label: string) => (
    <button
      type="button"
      onClick={() => setTab(id)}
      className={`rounded-none px-3 py-1.5 text-[10px] font-semibold tracking-[0.18em] transition-colors ${
        tab === id ? 'bg-erk-invert text-erk-invert-fg' : 'text-erk-dim hover:bg-erk/10 hover:text-erk'
      }`}
      aria-pressed={tab === id}
    >
      {label}
    </button>
  )

  return (
    <ErModal open={open} onClose={onClose} width="max-w-2xl" title="OWNER CONSOLE">
      <div className="flex flex-col gap-4">
        {/* tabs */}
        <div className="hairline-b flex gap-1 pb-2">
          {tabBtn('audit', 'AI AUDIT')}
          {tabBtn('bans', 'BAN CONTROL')}
          {tabBtn('system', 'SYSTEM')}
          <div className="ml-auto flex items-center gap-2 self-center">
            {loading && <DotSpinner className="text-erk-dim" />}
            <button
              type="button"
              onClick={() => void load()}
              className="text-[10px] font-semibold tracking-[0.18em] text-erk-dim hover:text-erk"
            >
              REFRESH
            </button>
          </div>
        </div>

        {note && (
          <div className="border border-erk/40 bg-erk/10 px-3 py-2 text-[10px] font-semibold tracking-wider text-erk">
            {note.toUpperCase()}
          </div>
        )}

        {!data && loading && (
          <div className="flex items-center justify-center py-10 text-erk-dim">
            <DotSpinner />
          </div>
        )}

        {data && tab === 'audit' && (
          <div className="max-h-[46vh] space-y-4 overflow-y-auto pr-1">
            <section>
              <div className="mb-1.5 flex items-center justify-between">
                <h4 className="text-[10px] font-bold tracking-[0.2em] text-erk-dim/80">
                  ACCOUNT LEDGER — {data.chain.ok ? `CHAIN INTACT (${data.chain.entries})` : `CHAIN BROKEN @ ${data.chain.brokenAt}`}
                </h4>
                <span className="text-[9px] text-erk-dim/60">{data.ledger.length} RECENT</span>
              </div>
              <div className="divide-y divide-white/5 border border-white/10">
                {data.ledger.map((e, i) => (
                  <div key={i} className="flex items-center gap-2 px-2.5 py-1.5 text-[11px]">
                    <span className={`font-ndot text-[10px] tracking-wider ${e.kind === 'REGISTER' ? 'text-erk' : 'text-erk-dim'}`}>
                      {e.kind}
                    </span>
                    <span className="font-semibold text-white/90">@{e.username ?? '—'}</span>
                    <span className="ml-auto font-mono text-[9px] text-erk-dim/50">{e.hash.slice(0, 10)}…</span>
                    <span className="w-24 text-right text-[9px] text-erk-dim/60">{dt(e.createdAt)}</span>
                  </div>
                ))}
              </div>
            </section>
            <section>
              <h4 className="mb-1.5 text-[10px] font-bold tracking-[0.2em] text-erk-dim/80">SECURITY EVENTS</h4>
              <div className="max-h-40 divide-y divide-white/5 border border-white/10 overflow-y-auto">
                {data.securityEvents.map((e, i) => (
                  <div key={i} className="flex items-center gap-2 px-2.5 py-1.5 text-[11px]">
                    <span className="font-ndot text-[10px] tracking-wider text-erk-dim">{e.kind}</span>
                    <span className="text-white/80">@{e.user?.username ?? '—'}</span>
                    <span className="truncate text-[10px] text-erk-dim/70">{e.detail ?? ''}</span>
                    <span className="ml-auto shrink-0 text-[9px] text-erk-dim/60">{dt(e.createdAt)}</span>
                  </div>
                ))}
              </div>
            </section>
            <section>
              <h4 className="mb-1.5 text-[10px] font-bold tracking-[0.2em] text-erk-dim/80">SERVER LOG TAIL</h4>
              <pre className="max-h-32 overflow-y-auto border border-white/10 bg-white/[0.03] p-2 font-mono text-[9px] leading-relaxed text-erk-dim/80">
                {data.system.logTail.join('\n') || '(no log in this runtime)'}
              </pre>
            </section>
          </div>
        )}

        {data && tab === 'bans' && (
          <div className="space-y-3">
            <div className="divide-y divide-white/5 border border-white/10">
              {data.users.map((u) => {
                const banned = u.status !== 'ACTIVE'
                return (
                  <div key={u.id} className="flex items-center gap-2 px-2.5 py-2 text-[11px]">
                    <span className={`font-ndot text-[10px] tracking-wider ${banned ? 'text-erk-red' : 'text-erk-ok'}`}>
                      {u.status}
                    </span>
                    <span className="font-semibold text-white/90">
                      @{u.username ?? '—'} {u.isOwner && <span className="text-[9px] tracking-widest text-erk-dim/60">· OWNER · IMMUNE</span>}
                    </span>
                    <span className="truncate text-[10px] text-erk-dim/70">
                      {banned ? (u.bannedReason ?? 'RESTRICTED') : u.lockedUntil ? `LOCKED UNTIL ${dt(u.lockedUntil)}` : ''}
                    </span>
                    {!u.isOwner && banned && (
                      <button
                        type="button"
                        onClick={() => void unban(u.username ?? '')}
                        disabled={busy === u.username}
                        className="ml-auto shrink-0 bg-erk-invert px-3 py-1 text-[10px] font-bold tracking-[0.15em] text-erk-invert-fg transition-opacity hover:opacity-85 disabled:opacity-40"
                      >
                        {busy === u.username ? '…' : 'UNBAN'}
                      </button>
                    )}
                    {u.isOwner && <span className="ml-auto text-[9px] tracking-widest text-erk-dim/50">SELF-HEALS</span>}
                  </div>
                )
              })}
            </div>
            {data.bans.length > 0 && (
              <section>
                <h4 className="mb-1.5 text-[10px] font-bold tracking-[0.2em] text-erk-dim/80">DEVICE BAN RECORDS</h4>
                <div className="max-h-36 divide-y divide-white/5 border border-white/10 overflow-y-auto">
                  {data.bans.map((b) => (
                    <div key={b.id} className="flex items-center gap-2 px-2.5 py-1.5 text-[11px]">
                      <span className={`font-ndot text-[10px] tracking-wider ${b.active ? 'text-erk' : 'text-erk-dim/50'}`}>
                        {b.active ? 'ACTIVE' : 'LIFTED'}
                      </span>
                      <span className="text-white/80">@{b.username ?? '—'}</span>
                      <span className="text-[10px] text-erk-dim/70">{b.category} · {(b.confidence * 100).toFixed(0)}%</span>
                      <span className="ml-auto text-[9px] text-erk-dim/60">{dt(b.createdAt)}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {data && tab === 'system' && (
          <div className="grid grid-cols-2 gap-3 text-[11px]">
            <div className="border border-white/10 p-3">
              <div className="text-[9px] tracking-[0.2em] text-erk-dim/60">DURABILITY CHAIN</div>
              <div className={`mt-1 font-ndot tracking-wider ${data.chain.ok ? 'text-erk-ok' : 'text-erk-red'}`}>
                {data.chain.ok ? `INTACT · ${data.chain.entries} ENTRIES` : 'BROKEN'}
              </div>
            </div>
            <div className="border border-white/10 p-3">
              <div className="text-[9px] tracking-[0.2em] text-erk-dim/60">AUTO-SYNC DAEMON</div>
              <div className={`mt-1 font-ndot tracking-wider ${data.system.sync.ok ? 'text-erk-ok' : 'text-erk-red'}`}>
                {data.system.sync.ok ? 'HEALTHY' : 'NO HEARTBEAT'}
              </div>
              <div className="mt-0.5 text-[9px] text-erk-dim/60">{dt(data.system.sync.finishedAt)}</div>
            </div>
            <div className="border border-white/10 p-3">
              <div className="text-[9px] tracking-[0.2em] text-erk-dim/60">WEB PUSH (VAPID)</div>
              <div className={`mt-1 font-ndot tracking-wider ${data.system.pushConfigured ? 'text-erk-ok' : 'text-erk-red'}`}>
                {data.system.pushConfigured ? 'CONFIGURED' : 'NOT CONFIGURED'}
              </div>
            </div>
            <div className="border border-white/10 p-3">
              <div className="text-[9px] tracking-[0.2em] text-erk-dim/60">SERVER UPTIME</div>
              <div className="mt-1 font-ndot tracking-wider text-white/90">
                {Math.floor(data.system.uptimeSec / 3600)}H {Math.floor((data.system.uptimeSec % 3600) / 60)}M
              </div>
            </div>
            <div className="col-span-2 border border-white/10 p-3">
              <div className="text-[9px] tracking-[0.2em] text-erk-dim/60">SYNC CYCLE TAIL</div>
              <div className="mt-1 font-mono text-[9px] leading-relaxed text-erk-dim/80">{data.system.sync.tail}</div>
            </div>
            {/* COMPLETE RELEASE PACKAGE — owner-only live ZIP: source (git
                HEAD) + live SQLite database + sealed vault + AI-agent docs.
                Built at request time by GET /api/download/release so it
                always reflects the running deployment. */}
            <div className="col-span-2 border border-white/10 p-3">
              <div className="text-[9px] tracking-[0.2em] text-erk-dim/60">RELEASE PACKAGE</div>
              <div className="mt-1 font-ndot tracking-wider text-white/90">
                SOURCE · DATABASE · VAULT · AGENT DOCS
              </div>
              <p className="mt-1 text-[9px] leading-relaxed text-erk-dim/60">
                Everything in one ZIP — contains credential material (password
                hashes, sealed vaults). Owner-only by design; never publish it.
              </p>
              <a
                href="/api/download/release"
                download
                className="mt-2 inline-block border border-erk/40 bg-erk/10 px-3 py-1.5 text-[10px] font-semibold tracking-[0.18em] text-erk hover:bg-erk/20"
              >
                DOWNLOAD COMPLETE RELEASE (.ZIP)
              </a>
            </div>
          </div>
        )}

        <div className="hairline-t flex items-center justify-between pt-2">
          <span className="text-[9px] tracking-[0.2em] text-erk-dim/50">
            {data ? `UPDATED ${dt(data.system.generatedAt)}` : '—'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-[10px] font-semibold tracking-[0.18em] text-erk-dim hover:text-erk"
          >
            CLOSE
          </button>
        </div>
      </div>
    </ErModal>
  )
}
