'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — STATUS HUB (WhatsApp-style, E2EE, 24h TTL).
//
//   StatusStrip   — sidebar rail: my status + contacts' unseen rings
//   StatusComposer— sealed text-card composer (bg palette, 700 cap)
//   StatusViewer  — full-screen story viewer, 6s auto-advance,
//                   progress segments, delete-own, seen tracking
//
// Encryption rides /lib/status.ts (fresh AES-256-GCM content key per
// status, wrapped per viewer via ECDH — the ConversationKey pattern).
// The relay never sees plaintext; seen-state is device-local only.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import {
  DEFAULT_STATUS_BG,
  STATUS_BGS,
  STATUS_MAX_TEXT,
  STATUS_TEXT_COLOR,
  type StatusPlaintext,
} from '@/lib/status'
import { ErAvatar, DotSpinner, ErkButton, NDotText } from './primitives'

const SEEN_BASE = 'ucxp.statusSeen'
const VIEW_MS = 6000

// BUG SWEEP R3-F13: seen-state is now PER-USER (`ucxp.statusSeen.<uid>`) —
// the old unscoped key let account B inherit account A's seen map during a
// same-device session. The legacy global key is migrated on first load so
// existing viewers do not re-mark everything unseen.
function seenKey(uid: string): string {
  return uid ? `${SEEN_BASE}.${uid}` : SEEN_BASE
}

function loadSeen(uid: string): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(seenKey(uid))
    if (raw) return JSON.parse(raw) as Record<string, number>
    // Legacy migration: unscoped pre-sweep map.
    if (uid) {
      const legacy = window.localStorage.getItem(SEEN_BASE)
      if (legacy) return JSON.parse(legacy) as Record<string, number>
    }
    return {}
  } catch {
    return {}
  }
}

function saveSeen(uid: string, map: Record<string, number>) {
  try {
    // Keep the map bounded — statuses expire in 24h, 500 entries is plenty.
    const keys = Object.keys(map)
    const write = (target: string, value: Record<string, number>) =>
      window.localStorage.setItem(target, JSON.stringify(value))
    if (keys.length > 500) {
      const trimmed: Record<string, number> = {}
      for (const k of keys.slice(-250)) trimmed[k] = map[k]
      write(seenKey(uid), trimmed)
    } else {
      write(seenKey(uid), map)
    }
  } catch {
    /* private mode — seen-state just won't persist */
  }
}

function ageLabel(iso: string, t: (k: string, v?: Record<string, string | number>) => string): string {
  const ms = Date.now() - Date.parse(iso)
  if (ms < 60_000) return t('status.justNow')
  const mins = Math.floor(ms / 60_000)
  if (mins < 60) return t('status.minsAgo', { count: mins })
  const hours = Math.floor(mins / 60)
  if (hours < 24) return t('status.hoursAgo', { count: hours })
  return t('status.expired')
}

/** One ringed avatar in the rail. Unseen = hot red ring, seen = dim. */
function RingAvatar({
  name,
  accent,
  avatar,
  seen,
  mine,
  onClick,
  label,
  addBadge,
}: {
  name: string
  accent: string
  avatar: string | null
  seen: boolean
  mine?: boolean
  onClick: () => void
  label: string
  addBadge?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-[64px] shrink-0 flex-col items-center gap-1.5 transition-transform active:scale-95"
      aria-label={label}
    >
      <span
        className="flex h-[54px] w-[54px] items-center justify-center rounded-full p-[2.5px]"
        style={{
          border: `2.5px ${mine ? 'dashed' : 'solid'} ${seen ? 'var(--color-erk-dim, #666)' : accent}`,
          opacity: seen ? 0.55 : 1,
        }}
      >
        <span className="relative flex h-full w-full items-center justify-center">
          <ErAvatar name={name} accent={accent} avatar={avatar} size={44} />
          {addBadge ? (
            <span
              className="absolute -bottom-[2px] -right-[2px] flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 border-erk-bg bg-erk-red text-white"
              aria-hidden
            >
              <Plus size={11} strokeWidth={3} />
            </span>
          ) : null}
        </span>
      </span>
      <span className="w-full truncate text-center text-[10.5px] font-semibold text-erk-dim">
        {label}
      </span>
    </button>
  )
}

// ── composer ─────────────────────────────────────────────────

function StatusComposer({
  onClose,
  onPosted,
}: {
  onClose: () => void
  onPosted: () => void
}) {
  const { t } = useI18n()
  const postStatus = useErkama((s) => s.postStatus)
  const [text, setText] = React.useState('')
  const [bg, setBg] = React.useState<string>(DEFAULT_STATUS_BG)
  const [busy, setBusy] = React.useState(false)

  const canPost = text.trim().length > 0 && !busy

  const submit = async () => {
    if (!canPost) return
    setBusy(true)
    const ok = await postStatus(text, bg)
    setBusy(false)
    if (ok) {
      onPosted()
      onClose()
    }
  }

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-erk-bg/80 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={t('status.composerTitle')}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div className="erk-modal-in flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-erk-line bg-erk-surface shadow-2xl">
        <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-4">
          <NDotText className="text-[15px] font-bold text-erk-bright" weight={700}>
            {t('status.composerTitle')}
          </NDotText>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            disabled={busy}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-erk/10 text-erk-dim transition-colors hover:bg-erk/20 hover:text-erk disabled:opacity-40"
          >
            <X size={16} />
          </button>
        </div>

        <div className="erk-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-2">
          {/* live preview — exactly how viewers will see the card */}
          <div
            className="flex min-h-[190px] items-center justify-center rounded-2xl px-6 py-8"
            style={{ background: bg, color: STATUS_TEXT_COLOR }}
          >
            <p
              className="break-words text-center text-[19px] font-semibold leading-snug"
              style={{ opacity: text.trim() ? 1 : 0.45 }}
            >
              {text.trim() || t('status.placeholder')}
            </p>
          </div>

          {/* bg palette */}
          <div className="mt-3 flex items-center gap-2" role="radiogroup" aria-label={t('status.composerTitle')}>
            {STATUS_BGS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={bg === c}
                onClick={() => setBg(c)}
                className="h-7 w-7 rounded-full transition-transform active:scale-90"
                style={{
                  background: c,
                  outline: bg === c ? '2px solid var(--color-erk, #D71921)' : 'none',
                  outlineOffset: 2,
                }}
                aria-label={c}
              />
            ))}
          </div>

          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, STATUS_MAX_TEXT))}
            maxLength={STATUS_MAX_TEXT}
            rows={3}
            placeholder={t('status.placeholder')}
            aria-label={t('status.placeholder')}
            className="erk-scroll mt-3 w-full resize-none rounded-xl border border-erk-line bg-erk-bg px-3.5 py-2.5 text-[14px] text-erk-fg placeholder:text-erk-dim focus:border-erk-dim focus:outline-none focus:ring-2 focus:ring-erk/20"
          />
          <div className="mt-1 flex items-center justify-between">
            <span className="text-[10px] font-ndot tracking-[0.14em] text-erk-dim">
              {t('status.privacy')}
            </span>
            <span
              className={`text-[10.5px] font-semibold ${text.length >= STATUS_MAX_TEXT ? 'text-erk-red' : 'text-erk-dim'}`}
            >
              {text.length}/{STATUS_MAX_TEXT}
            </span>
          </div>
        </div>

        <div className="hairline-t shrink-0 px-4 py-3">
          <ErkButton
            variant="primary"
            className="w-full"
            loading={busy}
            disabled={!canPost}
            onClick={() => void submit()}
          >
            {busy ? t('status.posting') : t('status.post')}
          </ErkButton>
          <p className="mt-2 text-center text-[10px] font-ndot tracking-[0.12em] text-erk-dim/70">
            {t('status.viewers')}
          </p>
        </div>
      </div>
    </div>
  )
}

// ── viewer ───────────────────────────────────────────────────

interface ViewerEntry {
  id: string
  userId: string
  displayName: string
  username: string | null
  accent: string
  avatar: string | null
  createdAt: string
  mine: boolean
  plain: StatusPlaintext | null
}

function StatusViewer({
  entries,
  startIndex,
  onClose,
}: {
  entries: ViewerEntry[]
  startIndex: number
  onClose: () => void
}) {
  const { t } = useI18n()
  const deleteStatus = useErkama((s) => s.deleteStatus)
  const pushToast = useErkama((s) => s.pushToast)
  const myId = useErkama((s) => s.me?.id ?? '')
  const [idx, setIdx] = React.useState(startIndex)
  const [paused, setPaused] = React.useState(false)
  const [seen, setSeen] = React.useState<Record<string, number>>(() => loadSeen(myId))
  // C3-F30 — keyboard control surface for the viewer.
  const viewerRef = React.useRef<HTMLDivElement | null>(null)
  // C4-F9 tap zones — refs hoisted ABOVE the `if (!current) return null`
  // early return (hooks must run unconditionally; rules-of-hooks).
  const pressRef = React.useRef<{ at: number; paused0: boolean } | null>(null)
  const heldRef = React.useRef(false)

  const current = entries[idx]

  // C3-F30 — focus the viewer on open (arrow keys / Escape work immediately).
  React.useEffect(() => {
    viewerRef.current?.focus()
  }, [])

  // C3-F30 — Escape closes; ArrowLeft/Right step prev/next.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setIdx((i) => Math.max(0, i - 1))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setIdx((i) => Math.min(entries.length - 1, i + 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, entries.length])

  // Auto-advance — pauses on hold (pointerdown), never advances past the last.
  React.useEffect(() => {
    if (paused || !current) return
    const timer = setTimeout(() => {
      if (idx < entries.length - 1) setIdx(idx + 1)
      else onClose()
    }, VIEW_MS)
    return () => clearTimeout(timer)
  }, [idx, paused, entries.length, onClose, current])

  // Mark seen device-locally (never networked — no read receipts on status).
  React.useEffect(() => {
    if (!current) return
    setSeen((prev) => {
      if (prev[current.id]) return prev
      const next = { ...prev, [current.id]: Date.now() }
      saveSeen(myId, next)
      return next
    })
  }, [current, myId])

  if (!current) return null

  // Tap zones (C4-F9): left third = back, right third = forward, middle =
  // pause toggle. Holding anywhere still pauses (hold-to-pause); a long-press
  // release suppresses the click so holds never fire navigation/toggle.
  const zoneOf = (clientX: number, el: HTMLElement): 'back' | 'mid' | 'fwd' => {
    const rect = el.getBoundingClientRect()
    const x = clientX - rect.left
    if (x < rect.width / 3) return 'back'
    if (x > (rect.width * 2) / 3) return 'fwd'
    return 'mid'
  }
  const onCardClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (heldRef.current) {
      heldRef.current = false
      return
    }
    const zone = zoneOf(e.clientX, e.currentTarget)
    if (zone === 'back') {
      if (idx > 0) setIdx(idx - 1)
    } else if (zone === 'fwd') {
      if (idx < entries.length - 1) setIdx(idx + 1)
      else onClose()
    } else {
      setPaused((p) => !p)
    }
  }

  const remove = async () => {
    const id = current.id
    onClose()
    await deleteStatus(id)
    pushToast('ok', t('status.deleted'))
  }

  const broken = !current.plain

  return (
    <div
      ref={viewerRef}
      tabIndex={-1}
      className="fixed inset-0 z-[96] flex flex-col bg-black/95 outline-none"
      role="dialog"
      aria-modal="true"
      aria-label={t('status.title')}
    >
      {/* progress segments */}
      <div className="absolute inset-x-0 top-0 z-10 flex gap-1 p-3">
        {entries.map((en, i) => (
          <div key={en.id} className="h-[2.5px] flex-1 overflow-hidden rounded-full bg-white/25">
            <div
              className="h-full bg-white"
              style={{
                width: i < idx ? '100%' : i === idx ? '100%' : '0%',
                // C4-F9: ONE animation per segment; pause/resume toggles only
                // animationPlayState so a pause never restarts the fill.
                animation: i === idx ? `erk-status-progress ${VIEW_MS}ms linear forwards` : undefined,
                animationPlayState: i === idx ? (paused ? 'paused' : 'running') : undefined,
              }}
            />
          </div>
        ))}
      </div>

      {/* header */}
      <div className="absolute inset-x-0 top-0 z-10 flex items-center gap-3 px-4 pb-3 pt-8">
        <ErAvatar name={current.displayName} accent={current.accent} avatar={current.avatar} size={38} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-semibold text-white">
            {current.mine ? t('status.myStatus') : current.displayName}
          </p>
          <p className="text-[11px] text-white/60">{ageLabel(current.createdAt, t)}</p>
        </div>
        {current.mine ? (
          <button
            type="button"
            onClick={() => void remove()}
            aria-label={t('status.delete')}
            title={t('status.delete')}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-erk-red hover:text-white"
          >
            <Trash2 size={16} />
          </button>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/25 hover:text-white"
        >
          <X size={17} />
        </button>
      </div>

      {/* card */}
      <div
        className="flex min-h-0 flex-1 items-center justify-center px-4 py-14"
        onClick={onCardClick}
        onPointerDown={() => {
          pressRef.current = { at: Date.now(), paused0: paused }
          heldRef.current = false
          setPaused(true)
        }}
        onPointerUp={() => {
          const press = pressRef.current
          pressRef.current = null
          const held = !!press && Date.now() - press.at >= 250
          heldRef.current = held
          setPaused(held ? false : press ? press.paused0 : false)
        }}
        onPointerCancel={() => {
          pressRef.current = null
          heldRef.current = false
          setPaused(false)
        }}
      >
        {broken ? (
          <p className="max-w-xs text-center font-ndot text-[12px] tracking-[0.18em] text-white/60">
            {t('status.undecryptable')}
          </p>
        ) : (
          <div
            className="erk-fade-up flex max-h-full w-full max-w-md items-center justify-center overflow-y-auto rounded-2xl px-8 py-14"
            style={{ background: current.plain?.bg ?? DEFAULT_STATUS_BG, color: STATUS_TEXT_COLOR }}
          >
            <p className="break-words text-center text-[21px] font-semibold leading-snug">
              {current.plain?.text ?? ''}
            </p>
          </div>
        )}
      </div>

      {/* footer — E2EE note */}
      <p className="pb-5 text-center font-ndot text-[9px] tracking-[0.22em] text-white/35">
        {t('status.privacy')}
      </p>
    </div>
  )
}

// ── sidebar rail ─────────────────────────────────────────────

export default function StatusStrip() {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  const contacts = useErkama((s) => s.contacts)
  const statuses = useErkama((s) => s.statuses)
  const statusThreads = useErkama((s) => s.statusThreads)
  const statusesLoading = useErkama((s) => s.statusesLoading)
  const loadStatuses = useErkama((s) => s.loadStatuses)
  const loadContacts = useErkama((s) => s.loadContacts)

  const [seen, setSeenMap] = React.useState<Record<string, number>>({})
  const [composerOpen, setComposerOpen] = React.useState(false)
  const [viewStart, setViewStart] = React.useState<number | null>(null)
  const [viewerOpen, setViewerOpen] = React.useState(false)
  const [queue, setQueue] = React.useState<ViewerEntry[]>([])
  const myId = me?.id ?? ''

  React.useEffect(() => {
    setSeenMap(loadSeen(myId))
  }, [myId])

  // Pull the feed on mount + every 2 min (statuses are 24h-ephemeral).
  React.useEffect(() => {
    void loadStatuses()
    void loadContacts()
    const timer = setInterval(() => void loadStatuses(), 120_000)
    return () => clearInterval(timer)
  }, [loadStatuses, loadContacts])

  if (!me) return null

  const active = statuses
  const mine = active.filter((s) => s.userId === me.id)
  const theirs = active
    .filter((s) => s.userId !== me.id)
    // group per author, newest first
    .reduce<Array<typeof active>>((acc, s) => {
      const bucket = acc.find((b) => b[0].userId === s.userId)
      if (bucket) bucket.push(s)
      else acc.push([s])
      return acc
    }, [])

  const mineUnseen = mine.some((s) => !seen[s.id])

  const buildEntries = (rows: typeof active): ViewerEntry[] =>
    rows.map((s) => ({
      id: s.id,
      userId: s.userId,
      displayName: s.user.displayName,
      username: s.user.username,
      accent: s.user.accent,
      avatar: s.user.avatar,
      createdAt: s.createdAt,
      mine: s.userId === me.id,
      plain: statusThreads[s.id] ?? null,
    }))

  // Viewer queue: tapped author first, then the rest of the rail —
  // the WhatsApp flow. `start` is the index of the tapped row inside
  // that queue (0 for both openers here).
  const openQueue = (first: typeof active) => {
    const rest = active.filter((s) => s.userId !== first[0].userId)
    setQueue(buildEntries([...first, ...rest]))
    setViewStart(0)
    setViewerOpen(true)
  }

  const openMine = () => {
    if (mine.length > 0) openQueue(mine)
    else setComposerOpen(true)
  }

  return (
    <div className="shrink-0 border-b border-erk-line px-3 pb-3 pt-2.5">
      <div className="mb-2 flex items-center justify-between px-1">
        <NDotText className="text-[11px] font-bold tracking-[0.22em] text-erk-dim" weight={700}>
          {t('status.title')}
        </NDotText>
        <span className="font-ndot text-[9px] tracking-[0.18em] text-erk-dim/60">
          {t('status.privacy')}
        </span>
      </div>

      {statusesLoading && active.length === 0 ? (
        <div className="flex h-[74px] items-center justify-center">
          <DotSpinner />
        </div>
      ) : (
        <div className="erk-scroll flex gap-2 overflow-x-auto pb-1" role="list" aria-label={t('status.title')}>
          {/* my status — add or view my own */}
          <RingAvatar
            name={me.displayName}
            accent={me.accent}
            avatar={me.avatar}
            seen={!mineUnseen}
            mine
            addBadge={mine.length === 0}
            label={mine.length > 0 ? t('status.myStatus') : t('status.tapToAdd')}
            onClick={openMine}
          />
          {/* contacts' status groups */}
          {theirs.map((rows) => {
            const author = rows[0].user
            const unseen = rows.some((s) => !seen[s.id])
            return (
              <RingAvatar
                key={author.id}
                name={author.displayName}
                accent={author.accent}
                avatar={author.avatar}
                seen={!unseen}
                label={author.displayName}
                onClick={() => openQueue(rows)}
              />
            )
          })}
          {mine.length === 0 && theirs.length === 0 ? (
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="flex h-[54px] min-w-0 flex-1 items-center rounded-full border border-dashed border-erk-line px-4 text-left transition-colors hover:border-erk-dim"
            >
              <span className="truncate text-[11.5px] font-semibold text-erk-dim">
                {t('status.empty')}
              </span>
            </button>
          ) : null}
        </div>
      )}

      {composerOpen ? (
        <StatusComposer onClose={() => setComposerOpen(false)} onPosted={() => setSeenMap(loadSeen(myId))} />
      ) : null}
      {viewerOpen && queue.length > 0 ? (
        <StatusViewer
          entries={queue}
          startIndex={Math.max(0, viewStart ?? 0)}
          onClose={() => {
            setViewerOpen(false)
            setSeenMap(loadSeen(myId))
          }}
        />
      ) : null}
    </div>
  )
}

// ── full STATUS TAB (discoverable WhatsApp-style Status view) ──
// BUGFIX ("I don't see status"): the rail-only strip was too subtle — a
// dedicated sidebar tab now surfaces the feature with a proper list.

export function StatusPanel() {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  const statuses = useErkama((s) => s.statuses)
  const statusThreads = useErkama((s) => s.statusThreads)
  const statusesLoading = useErkama((s) => s.statusesLoading)
  const loadStatuses = useErkama((s) => s.loadStatuses)

  const [seen, setSeenMap] = React.useState<Record<string, number>>({})
  const [composerOpen, setComposerOpen] = React.useState(false)
  const [viewerOpen, setViewerOpen] = React.useState(false)
  const [queue, setQueue] = React.useState<ViewerEntry[]>([])
  const myId = me?.id ?? ''

  React.useEffect(() => {
    setSeenMap(loadSeen(myId))
  }, [myId])

  React.useEffect(() => {
    void loadStatuses()
    const timer = setInterval(() => void loadStatuses(), 120_000)
    return () => clearInterval(timer)
  }, [loadStatuses])

  if (!me) return null

  const active = statuses
  const mine = active.filter((s) => s.userId === me.id)
  const theirs = active
    .filter((s) => s.userId !== me.id)
    .reduce<Array<typeof active>>((acc, s) => {
      const bucket = acc.find((b) => b[0].userId === s.userId)
      if (bucket) bucket.push(s)
      else acc.push([s])
      return acc
    }, [])

  const mineUnseen = mine.some((s) => !seen[s.id])

  const buildEntries = (rows: typeof active): ViewerEntry[] =>
    rows.map((s) => ({
      id: s.id,
      userId: s.userId,
      displayName: s.user.displayName,
      username: s.user.username,
      accent: s.user.accent,
      avatar: s.user.avatar,
      createdAt: s.createdAt,
      mine: s.userId === me.id,
      plain: statusThreads[s.id] ?? null,
    }))

  const openQueue = (first: typeof active) => {
    const rest = active.filter((s) => s.userId !== first[0].userId)
    setQueue(buildEntries([...first, ...rest]))
    setViewerOpen(true)
  }

  return (
    <div className="erk-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-4">
      {/* my status — hero row */}
      <button
        type="button"
        onClick={() => {
          if (mine.length > 0) openQueue(mine)
          else setComposerOpen(true)
        }}
        className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors hover:bg-erk/8 active:bg-erk/14"
        aria-label={mine.length > 0 ? t('status.myStatus') : t('status.tapToAdd')}
      >
        <span
          className="flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-full p-[3px]"
          style={{
            border: `2.5px dashed ${mine.length > 0 && !mineUnseen ? 'var(--color-erk-dim, #666)' : 'var(--color-erk, #D71921)'}`,
            opacity: mine.length > 0 && !mineUnseen ? 0.6 : 1,
          }}
        >
          <ErAvatar name={me.displayName} accent={me.accent} avatar={me.avatar} size={44} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14.5px] font-bold text-erk-bright">{t('status.myStatus')}</span>
          <span className="block truncate text-[12px] text-erk-dim">
            {mine.length > 0 ? ageLabel(mine[0].createdAt, t) : t('status.tapToAdd')}
          </span>
        </span>
        {mine.length === 0 ? (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-erk text-white" aria-hidden>
            <Plus size={18} strokeWidth={2.5} />
          </span>
        ) : null}
      </button>

      {/* recent updates */}
      <p className="px-3 pb-1.5 pt-3 font-ndot text-[10px] font-bold tracking-[0.22em] text-erk-dim/70">
        {t('status.title').toUpperCase()} — {active.length}
      </p>
      {statusesLoading && active.length === 0 ? (
        <div className="flex h-24 items-center justify-center">
          <DotSpinner />
        </div>
      ) : theirs.length === 0 ? (
        <div className="flex flex-col items-center gap-2.5 px-6 py-10 text-center">
          <Plus size={22} className="text-erk-dim/40" />
          <NDotText className="text-[12.5px] font-semibold text-erk-dim">{t('status.empty')}</NDotText>
          <p className="max-w-[240px] text-[11.5px] leading-snug text-erk-dim/70">{t('status.viewers')}</p>
          <ErkButton size="sm" variant="ghost" onClick={() => setComposerOpen(true)}>
            {t('status.tapToAdd')}
          </ErkButton>
        </div>
      ) : (
        <div className="pb-2">
          {theirs.map((rows) => {
            const author = rows[0].user
            const unseen = rows.some((s) => !seen[s.id])
            return (
              <button
                key={author.id}
                type="button"
                onClick={() => openQueue(rows)}
                className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors hover:bg-erk/8 active:bg-erk/14"
              >
                <span
                  className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full p-[2.5px]"
                  style={{
                    border: `2.5px solid ${unseen ? author.accent : 'var(--color-erk-dim, #666)'}`,
                    opacity: unseen ? 1 : 0.55,
                  }}
                >
                  <ErAvatar name={author.displayName} accent={author.accent} avatar={author.avatar} size={40} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold text-erk-bright">
                    {author.displayName}
                  </span>
                  <span className="block truncate text-[12px] text-erk-dim">
                    {ageLabel(rows[0].createdAt, t)} · {rows.length} {rows.length === 1 ? 'UPDATE' : 'UPDATES'}
                  </span>
                </span>
                {unseen ? <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-erk-red" aria-hidden /> : null}
              </button>
            )
          })}
        </div>
      )}

      {composerOpen ? (
        <StatusComposer onClose={() => setComposerOpen(false)} onPosted={() => setSeenMap(loadSeen(myId))} />
      ) : null}
      {viewerOpen && queue.length > 0 ? (
        <StatusViewer
          entries={queue}
          startIndex={0}
          onClose={() => {
            setViewerOpen(false)
            setSeenMap(loadSeen(myId))
          }}
        />
      ) : null}
    </div>
  )
}
