// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — view helpers (pure, client-safe).
// ─────────────────────────────────────────────────────────────

import type { ConversationDTO, PublicUserDTO } from '@/lib/wire/types'

/** Minimal user shape — satisfied by the store's `me`. */
export interface MeLike {
  id: string
  displayName?: string
}

/** Pastel avatar gradient pool: violet / rose / amber / mint / teal. */
const ACCENTS = [
  'bg-linear-to-br from-[#cdc0ff] to-[#a593ff]', // violet
  'bg-linear-to-br from-[#ffd4e2] to-[#ffb3cd]', // rose
  'bg-linear-to-br from-[#ffe7bd] to-[#ffd88a]', // amber
  'bg-linear-to-br from-[#d2f5e3] to-[#b4f0cd]', // mint
  'bg-linear-to-br from-[#c9efee] to-[#92dcdb]', // teal
] as const

function hashString(value: string): number {
  let h = 0
  for (let i = 0; i < value.length; i++) {
    h = (h * 31 + value.charCodeAt(i)) | 0
  }
  return Math.abs(h)
}

/** Deterministic pastel gradient for a user id. */
export function convAccent(userId: string): string {
  return ACCENTS[hashString(userId) % ACCENTS.length]
}

/** Two-letter initials from a display name. */
export function initialsOf(name?: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '#'
  const first = parts[0].charAt(0)
  const second = parts.length > 1 ? parts[parts.length - 1].charAt(0) : ''
  return (first + second).toUpperCase()
}

/** Conversation kind: 0 self | 1 direct | 2 group. */
export function isSelfChat(conv: ConversationDTO): boolean {
  return conv.kind === 0
}
export function isGroup(conv: ConversationDTO): boolean {
  return conv.kind === 2
}

/** For direct chats: the member who is not me (fallback: me). */
export function otherMember(conv: ConversationDTO, me: MeLike | null): PublicUserDTO | null {
  if (conv.kind !== 1) return null
  return (conv.members ?? []).find(m => m.id !== me?.id) ?? (conv.members ?? [])[0] ?? null
}

/** Display title for a conversation. */
export function convTitle(conv: ConversationDTO, me: MeLike | null): string {
  if (conv.kind === 0) return 'My Notes'
  if (conv.kind === 2) return conv.name?.trim() || 'Group'
  const other = otherMember(conv, me)
  if (other) return other.displayName || other.username
  return me?.displayName || 'Conversation'
}

/** '14:32' local time. */
export function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const h = String(d.getHours()).padStart(2, '0')
  const m = String(d.getMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** 'Today' | 'Yesterday' | '12 June 2025' — for chat day dividers. */
export function formatDay(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const today = new Date()
  const diffDays = Math.round((startOfDay(today) - startOfDay(d)) / 86_400_000)
  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' }
  return new Intl.DateTimeFormat(undefined, opts).format(d)
}

/** Compact sidebar stamp: '14:32' today, else '3 Jun'. */
export function formatStamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const today = new Date()
  if (startOfDay(today) === startOfDay(d)) return formatTime(iso)
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
  return new Intl.DateTimeFormat(undefined, opts).format(d)
}
