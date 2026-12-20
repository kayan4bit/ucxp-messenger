'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — WHATSAPP-STYLE STATUS (24h ephemeral, E2EE).
// BROWSER ONLY — rides the same e2ee core as everything else:
//
//   poster:  random 32-byte content key → AES-256-GCM seal of the
//            payload JSON → key wrapped per viewer via ECDH
//            (poster identityPriv → viewer identityPub, HKDF domain
//            = statusId — the exact ConversationKey pattern).
//   viewer:  unwrap their key copy with (viewer identityPriv →
//            poster identityPub) — ECDH is symmetric, so the same
//            wrap/unwrap pair works for the self-addressed copy on
//            the poster's own devices.
//   server:  ciphertext + wrapped keys ONLY. It cannot open any of
//            it, and it learns nothing the Contact table doesn't
//            already hold (the recipient set IS the contact list).
// ─────────────────────────────────────────────────────────────

import type { ErJWK, StatusDTO } from './contracts'
import {
  generateGroupKey,
  importGroupKey,
  encryptText,
  decryptText,
  wrapKeyFor,
  unwrapWrappedKey,
} from './e2ee/core'

/** Hard TTL — mirrored server-side (server sets expiresAt itself). */
export const STATUS_TTL_MS = 24 * 60 * 60 * 1000

/** Max status text length (WhatsApp text status is ~700). */
export const STATUS_MAX_TEXT = 700

/** Poster rate cap — the server enforces this too. */
export const STATUS_MAX_PER_DAY = 12

/** The sealed status payload (plaintext only ever exists on devices). */
export interface StatusPlaintext {
  t: 'status'
  text: string
  /** Background color hex for the text-card presentation. */
  bg: string
  ts: number
}

/** Text-status background palette (NDot-friendly, no blue/indigo). */
export const STATUS_BGS = [
  '#D71921', // erk red (signature)
  '#111111', // black
  '#1F1F1F', // charcoal
  '#7A1F1F', // deep oxblood
  '#2E4A2E', // forest
  '#4A3A1F', // bronze
  '#3A2E4A', // muted violet
  '#0F3A3A', // teal
] as const

export const DEFAULT_STATUS_BG = '#D71921'

/** Client-generated status row id — doubles as the HKDF wrap domain. */
export function newStatusId(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** Text color that stays readable on every palette entry. */
export const STATUS_TEXT_COLOR = '#FFFFFF'

/**
 * Seal a status: generate a fresh content key, AES-GCM the payload,
 * return the ciphertext + nonce + the raw key (b64) for per-viewer
 * wrapping. The raw key never leaves the caller except wrapped.
 */
export async function sealStatus(
  text: string,
  bg: string,
): Promise<{ ciphertext: string; iv: string; keyB64: string }> {
  const payload: StatusPlaintext = {
    t: 'status',
    text,
    bg,
    ts: Date.now(),
  }
  const keyB64 = generateGroupKey()
  const key = await importGroupKey(keyB64)
  const sealed = await encryptText(key, JSON.stringify(payload))
  return { ciphertext: sealed.ciphertext, iv: sealed.iv, keyB64 }
}

/**
 * Wrap the status content key for one viewer. `domain` MUST be the
 * status id the server returned (HKDF binds the wrap to that row).
 */
export async function wrapStatusKeyFor(
  keyB64: string,
  posterPrivJwk: ErJWK,
  viewerPubJwk: ErJWK,
  statusId: string,
): Promise<{ wrappedKey: string; iv: string }> {
  return wrapKeyFor(keyB64, posterPrivJwk, viewerPubJwk, statusId)
}

/**
 * Open a status addressed to me. Returns null when there is no key
 * copy for me or when GCM auth fails (tamper / wrong key epoch) —
 * callers must render a neutral placeholder, never raw errors.
 */
export async function openStatus(
  dto: StatusDTO,
  myId: string,
  myPrivJwk: ErJWK,
): Promise<StatusPlaintext | null> {
  const mine = dto.keys.find((k) => k.forUserId === myId)
  if (!mine) return null
  try {
    const keyB64 = await unwrapWrappedKey(
      mine.wrappedKey,
      mine.iv,
      myPrivJwk,
      dto.user.publicIdentityKey,
      dto.id,
    )
    const key = await importGroupKey(keyB64)
    const plain = await decryptText(key, dto.iv, dto.ciphertext)
    const parsed = JSON.parse(plain) as Partial<StatusPlaintext>
    if (parsed.t !== 'status' || typeof parsed.text !== 'string') return null
    return {
      t: 'status',
      text: parsed.text,
      bg: typeof parsed.bg === 'string' ? parsed.bg : DEFAULT_STATUS_BG,
      ts: typeof parsed.ts === 'number' ? parsed.ts : Date.parse(dto.createdAt),
    }
  } catch {
    return null
  }
}
