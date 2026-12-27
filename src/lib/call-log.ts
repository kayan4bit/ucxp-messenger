'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — device-local call log.
//
// E2EE means the server can never hold call history, so the log
// lives ONLY in this browser's localStorage (capped, never synced,
// one tap to clear). The Calls view renders it under "RECENT
// CALLS"; every completed / missed / declined / busy call is
// recorded by the personal and team call engines.
// ─────────────────────────────────────────────────────────────

export type CallLogOutcome =
  | 'completed'
  | 'missed'
  | 'declined'
  | 'cancelled'
  | 'busy'
  | 'no-answer'

export interface CallLogEntry {
  id: string
  scope: 'personal' | 'team'
  conversationId: string | null
  /** Display name or channel label shown to the user. */
  title: string
  kind: 'audio' | 'video'
  direction: 'in' | 'out'
  outcome: CallLogOutcome
  /** Epoch ms when the call STARTED (ring or connect). */
  startedAt: number
  /** Seconds live; 0 for never-connected calls. */
  durationSec: number
}

const KEY = 'ucxp.calllog.v1'
const CAP = 60

let cache: CallLogEntry[] | null = null
const listeners = new Set<() => void>()

function read(): CallLogEntry[] {
  if (cache) return cache
  try {
    const raw = window.localStorage.getItem(KEY)
    const parsed = raw ? (JSON.parse(raw) as CallLogEntry[]) : []
    cache = Array.isArray(parsed) ? parsed : []
  } catch {
    cache = []
  }
  return cache
}

function write(entries: CallLogEntry[]): void {
  cache = entries.slice(0, CAP)
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    /* storage full / private mode — the in-memory list still works */
  }
  for (const fn of listeners) fn()
}

export function getCallLog(): CallLogEntry[] {
  return [...read()].sort((a, b) => b.startedAt - a.startedAt)
}

/** STABLE snapshot reference between writes — for useSyncExternalStore
 *  (which compares with Object.is on every render). */
export function getCallLogSnapshot(): CallLogEntry[] {
  return read()
}

export function recordCallLog(entry: Omit<CallLogEntry, 'id'>): void {
  if (typeof window === 'undefined') return
  const full: CallLogEntry = {
    ...entry,
    id: `call-${entry.startedAt}-${Math.random().toString(36).slice(2, 10)}`,
  }
  write([full, ...read()])
}

export function clearCallLog(): void {
  write([])
}

export function subscribeCallLog(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Outcome → i18n-agnostic icon intent for the UI. */
export function outcomeTone(outcome: CallLogOutcome): 'ok' | 'missed' | 'neutral' {
  if (outcome === 'completed') return 'ok'
  if (outcome === 'missed' || outcome === 'no-answer') return 'missed'
  return 'neutral'
}
