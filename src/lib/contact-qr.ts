// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — QR CONTACT exchange (UCXP-CONTACT-v1).
// BROWSER ONLY: no node imports. WeChat-style scan-to-add-contact,
// rebuilt around identity-key TRANSPARENCY:
//
//   my device (contact QR)               other device (scanner)
//   ──────────────────────               ──────────────────────
//   QR = ucxp-contact|<handle>|<b64      scan → parse → server lookup
//       (canonical identity pub JWK)>    canonicalJWK(server copy)
//   the QR carries the FULL identity        === canonicalJWK(QR copy)?
//   public key, so the scanner compares     MATCH → add contact + auto-verify
//   the SERVER-returned key against the     MISMATCH → refuse + red tamper alert
//   key the contact's own screen showed.
//
// A malicious relay swapping the stored publicIdentityKey cannot pass:
// the QR speaks the key out-of-band, the server cannot forge it.
// Manual @handle entry (no QR) still adds the contact but is NEVER
// auto-verified — verification only rides the scanned key.
// ─────────────────────────────────────────────────────────────

import type { ErJWK } from '@/lib/contracts'
import { canonicalJWK, toB64, fromB64, utf8ToBytes, bytesToUtf8 } from './e2ee/core'

/** QR payload prefix — foreign QR content is never mistaken for a contact. */
export const CONTACT_QR_PREFIX = 'ucxp-contact'

const HANDLE_RE = /^[a-z0-9_]{3,24}$/

/** The four canonical public-JWK fields the QR carries. */
export interface ContactQrPayload {
  username: string
  key: ErJWK
}

/**
 * Build the QR payload for a contact card: the @handle plus the FULL
 * canonical identity public JWK (kty/crv/x/y). ~150 chars — small QR,
 * scans reliably from a phone screen.
 */
export function makeContactQrPayload(username: string, identityPubJwk: ErJWK): string {
  const handle = username.trim().toLowerCase().replace(/^@/, '')
  if (!HANDLE_RE.test(handle)) {
    throw new Error('[contact-qr] invalid handle')
  }
  const jwk = {
    kty: identityPubJwk.kty,
    crv: identityPubJwk.crv,
    x: identityPubJwk.x,
    y: identityPubJwk.y,
  }
  if (!jwk.kty || !jwk.crv || !jwk.x || !jwk.y) {
    throw new Error('[contact-qr] identity key is incomplete')
  }
  const body = toB64(utf8ToBytes(JSON.stringify(jwk)))
  return `${CONTACT_QR_PREFIX}|${handle}|${body}`
}

/**
 * QR AS A REAL LINK — the QR encodes a shareable URL, NOT raw text:
 * any phone camera app that scans it opens UCXP in a browser, and the
 * app consumes the `?add=` deep-link param to run the same verified
 * add flow the in-app scanner uses. The payload rides URL-encoded so
 * `|` and base64 survive every camera app.
 */
export function makeContactQrLink(origin: string, payload: string): string {
  return `${origin.replace(/\/+$/, '')}/?add=${encodeURIComponent(payload)}`
}

/**
 * Accept BOTH formats everywhere a QR is consumed: the raw
 * `ucxp-contact|handle|key` payload (in-app scanner) and a full
 * `https://…/?add=<payload>` link (native camera → deep link).
 * Returns the inner payload string, or null for foreign content.
 */
export function payloadFromScanned(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  if (s.startsWith(CONTACT_QR_PREFIX)) return s
  if (!/^https?:\/\//i.test(s)) return null
  try {
    const url = new URL(s)
    const fromQuery = url.searchParams.get('add')
    if (fromQuery) return fromQuery
    // `#add=` fallback for hosts that strip query params on redirect.
    const hash = url.hash.replace(/^#/, '')
    if (hash.startsWith('add=')) {
      try {
        return decodeURIComponent(hash.slice(4))
      } catch {
        return hash.slice(4)
      }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Parse a scanned QR payload. Returns null for anything that is not a
 * well-formed UCXP contact QR (wrong prefix, bad handle, incomplete key).
 * Accepts BOTH the raw `ucxp-contact|…` payload AND a full UCXP add-link
 * URL (`https://…/?add=<payload>`) — native camera deep links included.
 */
export function parseContactQrPayload(raw: string): ContactQrPayload | null {
  if (typeof raw !== 'string') return null
  const inner = payloadFromScanned(raw)
  if (!inner) return null
  const parts = inner.trim().split('|')
  if (parts.length !== 3) return null
  const [prefix, handle, body] = parts
  if (prefix !== CONTACT_QR_PREFIX) return null
  if (!HANDLE_RE.test(handle.toLowerCase())) return null
  try {
    const jwk = JSON.parse(bytesToUtf8(fromB64(body))) as Partial<ErJWK>
    if (
      typeof jwk.kty !== 'string' || jwk.kty.length === 0 ||
      typeof jwk.crv !== 'string' || jwk.crv.length === 0 ||
      typeof jwk.x !== 'string' || jwk.x.length === 0 ||
      typeof jwk.y !== 'string' || jwk.y.length === 0
    ) {
      return null
    }
    return {
      username: handle.toLowerCase(),
      key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
    }
  } catch {
    return null
  }
}

/**
 * True when the SERVER's copy of the identity key is byte-identical to
 * the key the QR carried (canonical form compares only the 4 real fields,
 * so bare registered JWKs and full exported JWKs compare equal).
 */
export function contactKeysMatch(serverJwk: ErJWK | null | undefined, qrJwk: ErJWK): boolean {
  if (!serverJwk) return false
  try {
    return canonicalJWK(serverJwk) === canonicalJWK(qrJwk)
  } catch {
    return false
  }
}

/** SHA-256(canonical JWK) → 16-hex fragment, for on-screen cross-checks. */
export async function contactFragOf(jwk: ErJWK): Promise<string> {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle
  if (!subtle) throw new Error('[contact-qr] Web Crypto unavailable')
  // TS ≥5.7 narrows BufferSource to ArrayBufferView<ArrayBuffer>; our
  // encoder IS ArrayBuffer-backed — bridge it (same pattern as e2ee/core).
  const data = utf8ToBytes(canonicalJWK(jwk)) as unknown as Uint8Array<ArrayBuffer>
  const digest = await subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest).slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}
