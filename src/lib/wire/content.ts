'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Wire-style encrypted content model.
// Wire's proteus payload here carries structured JSON instead of
// raw text: text, assets (photo/gif/voice), reactions, edits and
// deletes all travel INSIDE the E2EE envelope. Assets are sealed
// with AES-GCM before upload; the key rides only in the message.
// ─────────────────────────────────────────────────────────────

import { wireApi } from './api'
import type { ChatMessage } from './types'

export type Content =
  | { t: 'text'; body: string }
  | {
      t: 'asset'
      kind: 'photo' | 'gif' | 'voice'
      id: string
      key: string // base64 AES-GCM key
      nonce: string // base4 IV
      mime: string
      name?: string
      dur?: number // voice duration seconds
      w?: number
      h?: number
    }
  | { t: 'edit'; ref: string; body: string }
  | { t: 'react'; ref: string; emoji: string; on?: boolean }
  | { t: 'del'; ref: string }

export interface RenderedMessage extends ChatMessage {
  content: Content | null
  edited: boolean
  deleted: boolean
  reactions: Record<string, string[]> // emoji -> sender user ids
}

// ── Serialization ───────────────────────────────────────────

export function encodeContent(c: Content): string {
  return JSON.stringify(c)
}

/** Parses a decrypted payload: legacy plain text → {t:'text'}. */
export function parseContent(raw: string): Content | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Content
      if (obj && typeof obj === 'object' && typeof (obj as { t?: string }).t === 'string') return obj
    } catch {}
  }
  return { t: 'text', body: raw }
}

// ── Asset crypto (AES-GCM, WebCrypto) ───────────────────────

async function b64(bytes: Uint8Array): Promise<string> {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(s)
}

function unb64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function importKey(b64Key: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', unb64(b64Key) as unknown as ArrayBuffer, { name: 'AES-GCM' }, false, [
    'decrypt',
  ])
}

/** Seals bytes for upload → {key, nonce, blob} — key never leaves E2EE. */
export async function sealAsset(bytes: Uint8Array): Promise<{
  blob: Uint8Array
  key: string
  nonce: string
}> {
  const rawKey = crypto.getRandomValues(new Uint8Array(32))
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const key = await crypto.subtle.importKey('raw', rawKey as unknown as ArrayBuffer, { name: 'AES-GCM' }, false, [
    'encrypt',
  ])
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, bytes as unknown as ArrayBuffer))
  return { blob: sealed, key: await b64(rawKey), nonce: await b64(nonce) }
}

/** Downloads an encrypted asset and unseals it. */
export async function openAsset(content: Extract<Content, { t: 'asset' }>): Promise<Blob> {
  const sealed = await wireApi.fetchAsset(content.id)
  const key = await importKey(content.key)
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(content.nonce) as unknown as ArrayBuffer },
    key,
    sealed as unknown as ArrayBuffer,
  )
  return new Blob([plain], { type: content.mime })
}

// ── Cache reduction: content ops applied to the local cache ──

/** Applies edit/react/del ops onto a rendered list (in place). */
export function applyContentOp(list: RenderedMessage[], op: Content, senderUserId: string): void {
  if (op.t === 'edit') {
    const target = list.find(m => m.id === op.ref)
    if (target && target.senderUserId === senderUserId) {
      target.content = { t: 'text', body: op.body }
      target.text = op.body
      target.edited = true
    }
  } else if (op.t === 'del') {
    const target = list.find(m => m.id === op.ref)
    if (target && target.senderUserId === senderUserId) {
      target.deleted = true
      target.text = ''
      target.content = null
    }
  } else if (op.t === 'react') {
    const target = list.find(m => m.id === op.ref)
    if (target) {
      const users = target.reactions[op.emoji] ?? []
      const has = users.includes(senderUserId)
      // Intent-carrying ops (on) converge on every device; legacy
      // toggle ops (on === undefined) behave as flips.
      const shouldHave = op.on ?? !has
      if (shouldHave && !has) {
        target.reactions[op.emoji] = [...users, senderUserId]
      } else if (!shouldHave && has) {
        const next = users.filter(u => u !== senderUserId)
        if (next.length) target.reactions[op.emoji] = next
        else delete target.reactions[op.emoji]
      }
    }
  }
}

/** Upgrades a cached ChatMessage into a RenderedMessage. */
export function render(m: ChatMessage): RenderedMessage {
  const content = parseContent(m.text)
  const reactions = (m as RenderedMessage).reactions ?? {}
  const edited = (m as RenderedMessage).edited ?? false
  const deleted = (m as RenderedMessage).deleted ?? false
  return { ...m, content, reactions, edited, deleted }
}

/** Turns a content op into a ChatMessage-shaped cache row so it
 *  can persist across sessions (reactions survive reloads). */
export function opToChat(op: Content, base: ChatMessage): ChatMessage {
  const rendered = {
    ...base,
    text: JSON.stringify(op),
    content: op,
    reactions: {} as Record<string, string[]>,
    edited: false,
    deleted: false,
  } satisfies RenderedMessage
  return rendered as unknown as ChatMessage
}
