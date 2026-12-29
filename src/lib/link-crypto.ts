// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — QR LINK pairing crypto (UCXP-LINK-v1).
// BROWSER ONLY: no node imports. WebCrypto primitives only.
//
// Scan-to-sign-in: an already-unlocked device hands the account's
// private identity keys to a NEW device — sealed end-to-end so the
// relay transports nothing it can open:
//
//   joining device                     trusted device
//   ──────────────                     ──────────────
//   linkPriv/linkPub (ephemeral) ─┐
//        │                        └─ POST /pair/request {linkPub}
//        │                            → code (8 chars, 120 s)
//        │  QR: ucxp-link|code|frag
//        │                        ┌─ GET /pair/lookup?code
//        │                        │  verify SHA-256(linkPub) frag
//        │                        │  POST /pair/approve {code}
//        │                        │  → approveToken (single use)
//        │                        │  ECIES(vault → linkPub)
//        │                        └─ POST /pair/deliver
//   GET /pair/poll ────────────────  → {sessionToken, wrapped}
//   unwrap with linkPriv → vault
//
// ECIES: ECDH P-256 (ephemeral secret, linkPub) → HKDF-SHA256
// (info 'UCXP-LINK-KDF-v1') → AES-256-GCM over the vault JSON.
// The QR carries a 16-hex fragment of SHA-256(canonical linkPub) so a
// malicious relay swapping the stored public key breaks the binding.
// ─────────────────────────────────────────────────────────────

import type { ErJWK } from '@/lib/contracts'
import { toB64, fromB64, utf8ToBytes, bytesToUtf8 } from './e2ee/core'

const ALG_ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const
const LINK_KDF_INFO = utf8ToBytes('UCXP-LINK-KDF-v1')
/** QR payload prefix — keeps foreign QR content from being mistaken for a link code. */
export const LINK_QR_PREFIX = 'ucxp-link'

function subtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c || !c.subtle) {
    throw new Error('[link] Web Crypto unavailable — QR LINK needs a secure context.')
  }
  return c.subtle
}

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n)
  globalThis.crypto.getRandomValues(out)
  return out
}

function bs(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return b as unknown as Uint8Array<ArrayBuffer>
}

function toHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

// ── code generation ─────────────────────────────────────────
// 8 chars from an unambiguous alphabet (no 0/O/1/I/L) — typeable by hand
// when a camera or the BarcodeDetector API is unavailable.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function generateLinkCode(): string {
  // REJECTION SAMPLING (2026-12-30 audit L): the old `bytes[i] % 31` had
  // modulo bias (256 % 31 != 0 — later alphabet entries were ~3% likelier).
  // Draw from 248 = 31*8 uniform bytes, rejecting the 8 remainder values.
  const N = CODE_ALPHABET.length
  const LIMIT = Math.floor(256 / N) * N
  let out = ''
  let i = 0
  const buf = randomBytes(16)
  while (out.length < 8) {
    const b = buf[i % buf.length]
    i++
    if (b < LIMIT) out += CODE_ALPHABET[b % N]
    if (i >= buf.length && out.length < 8) {
      buf.set(randomBytes(16))
      i = 0
    }
  }
  return out
}

export function isValidLinkCode(raw: string): boolean {
  const code = raw.trim().toUpperCase().replace(/[\s-]/g, '')
  return code.length === 8 && /^[A-HJ-NP-Z2-9]{8}$/.test(code)
}

export function normalizeLinkCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]/g, '')
}

/** The full string encoded in the QR image. */
export function makeLinkQrPayload(code: string, frag: string): string {
  return `${LINK_QR_PREFIX}|v1|${code}|${frag}`
}

/**
 * QR AS A REAL LINK (bugfix: phone cameras saw inert text) — the pairing QR
 * encodes a shareable URL; any native camera app that scans it opens UCXP
 * and the app consumes the `?pair=` deep-link param to run the SAME
 * in-app scan flow. The integrity fragment rides along so the trusted
 * device keeps the relay-tamper binding.
 */
export function makeLinkQrLink(origin: string, code: string, frag: string): string {
  const value = frag ? `${code}|${frag}` : code
  return `${origin.replace(/\/+$/, '')}/?pair=${encodeURIComponent(value)}`
}

/**
 * Parse a scanned QR payload → {code, frag} (null when not a link QR).
 * Accepts BOTH the raw `ucxp-link|v1|CODE|frag` payload (in-app scanner)
 * AND a full `https://…/?pair=CODE|frag` link (native camera → deep link).
 */
export function parseLinkQrPayload(raw: string): { code: string; frag: string } | null {
  const s = raw.trim()
  // Deep-link form: the `?pair=` param carries `CODE|frag` directly
  // (optionally a bare CODE). Raw form: `ucxp-link|v1|CODE|frag`.
  let inner = s
  let deepLink = false
  if (/^https?:\/\//i.test(s)) {
    deepLink = true
    try {
      const url = new URL(s)
      const fromQuery = url.searchParams.get('pair')
      const hash = url.hash.replace(/^#/, '')
      const fromHash = hash.startsWith('pair=') ? decodeURIComponent(hash.slice(5)) : null
      const param = fromQuery ?? fromHash
      if (!param) return null
      inner = param
    } catch {
      return null
    }
  }
  const parts = inner.split('|')
  if (deepLink) {
    // `CODE|frag` or `CODE`
    const code = parts[0] ?? ''
    const frag = parts[1] ?? ''
    if (!isValidLinkCode(code)) return null
    if (frag && !/^[0-9a-f]{16}$/.test(frag)) return null
    return { code: normalizeLinkCode(code), frag }
  }
  if (parts.length < 3 || parts.length > 4) return null
  if (parts[0] !== LINK_QR_PREFIX || parts[1] !== 'v1') return null
  const code = parts[2]
  const frag = parts[3] ?? ''
  if (!isValidLinkCode(code)) return null
  if (frag && !/^[0-9a-f]{16}$/.test(frag)) return null
  return { code: normalizeLinkCode(code), frag }
}

// ── key handling ────────────────────────────────────────────

export interface LinkKeypair {
  privJwk: ErJWK
  pubJwk: ErJWK
  /** CryptoKey handle for the private half (ECDH deriveBits only). */
  privKey: CryptoKey
}

/** Canonical JSON of a public JWK — the hash input for the integrity fragment. */
function canonicalJwk(jwk: ErJWK): string {
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y })
}

/** 16-hex fragment of SHA-256(canonical linkPub) — travels inside the QR. */
export async function linkFragOf(pubJwk: ErJWK): Promise<string> {
  const digest = await subtle().digest('SHA-256', bs(utf8ToBytes(canonicalJwk(pubJwk))))
  return toHex(new Uint8Array(digest)).slice(0, 16)
}

/** Generate the joining device's ephemeral ECDH P-256 keypair. */
export async function generateLinkKeypair(): Promise<LinkKeypair> {
  const pair = await subtle().generateKey(ALG_ECDH, true, ['deriveBits'])
  const privJwk = (await subtle().exportKey('jwk', pair.privateKey)) as ErJWK
  const pubJwk = (await subtle().exportKey('jwk', pair.publicKey)) as ErJWK
  // Strip noise fields for a clean wire format.
  const p = privJwk as unknown as Record<string, unknown>
  const u = pubJwk as unknown as Record<string, unknown>
  delete p.key_ops
  delete p.ext
  delete u.key_ops
  delete u.ext
  const privKey = await subtle().importKey(
    'jwk',
    privJwk,
    ALG_ECDH,
    false,
    ['deriveBits'],
  )
  return { privJwk, pubJwk, privKey }
}

interface EciesEnvelope {
  ephPub: ErJWK
  iv: string
  ct: string
}

/**
 * ECIES-seal `plaintextJson` to the joining device's public key.
 * Used by the TRUSTED device to hand over the vault payload.
 */
export async function eciesSealToLink(
  linkPubJwk: ErJWK,
  plaintextJson: string,
): Promise<EciesEnvelope> {
  const s = subtle()
  const linkPub = await s.importKey('jwk', stripToPublic(linkPubJwk), ALG_ECDH, false, [])
  const eph = await s.generateKey(ALG_ECDH, true, ['deriveBits'])
  const sharedBits = await s.deriveBits({ name: 'ECDH', public: linkPub }, eph.privateKey, 256)
  const aesKey = await hkdfAes(sharedBits)
  const iv = randomBytes(12)
  const ct = await s.encrypt({ name: 'AES-GCM', iv }, aesKey, bs(utf8ToBytes(plaintextJson)))
  const ephPubJwk = (await s.exportKey('jwk', eph.publicKey)) as ErJWK
  const e = ephPubJwk as unknown as Record<string, unknown>
  delete e.key_ops
  delete e.ext
  return { ephPub: ephPubJwk, iv: toB64(iv), ct: toB64(new Uint8Array(ct)) }
}

/**
 * Open an ECIES envelope with the joining device's private key.
 * Returns the plaintext JSON (the vault payload).
 */
export async function eciesOpenWithLink(
  linkPriv: LinkKeypair,
  env: EciesEnvelope,
): Promise<string> {
  const s = subtle()
  const ephPub = await s.importKey('jwk', stripToPublic(env.ephPub), ALG_ECDH, false, [])
  const sharedBits = await s.deriveBits({ name: 'ECDH', public: ephPub }, linkPriv.privKey, 256)
  const aesKey = await hkdfAes(sharedBits)
  const pt = await s.decrypt(
    { name: 'AES-GCM', iv: bs(fromB64(env.iv)) },
    aesKey,
    bs(fromB64(env.ct)),
  )
  return bytesToUtf8(new Uint8Array(pt))
}

function stripToPublic(jwk: ErJWK): ErJWK {
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }
}

async function hkdfAes(sharedBits: ArrayBuffer): Promise<CryptoKey> {
  const s = subtle()
  const base = await s.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey'])
  return s.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0).buffer, info: bs(LINK_KDF_INFO) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  ) as Promise<CryptoKey>
}
