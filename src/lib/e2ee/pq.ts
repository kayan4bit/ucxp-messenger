// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST-QUANTUM HYBRID LAYER (PQXDH-style).
// BROWSER ONLY (no 'server-only'; pure-JS @noble/post-quantum).
//
// ML-KEM-1024 (CRYSTALS-Kyber, NIST FIPS 203) via @noble/post-quantum.
// Every key-distribution wrap in the app becomes HYBRID:
//
//   KEK = HKDF-SHA256( ECDH_P256_ss || ML-KEM_ss )
//
// An adversary must break BOTH the classical elliptic-curve assumption
// AND the lattice assumption to recover the wrapped room key — exactly
// the harvest-now-decrypt-later threat Signal's PQXDH counters. The KEM
// ciphertext travels with the wrap record (`pqCt`); only the RECIPIENT's
// PQ private key (sealed inside its password vault + recovery kit) can
// decapsulate. Legacy wraps without pqCt remain readable (classical-only
// path) — history never breaks during the upgrade.
//
// Wire shapes (JSON, base64 payload):
//   PQPub  { k:'ml-kem-1024', pk:<base64 1568 bytes> }
//   PQCt   base64(1568 bytes) — stored in ConversationKey.pqCt
//   PQPriv { k:'ml-kem-1024', sk:<base64 3168 bytes> } — vault-only
// ─────────────────────────────────────────────────────────────

import { ml_kem1024 } from '@noble/post-quantum/ml-kem.js'

// Local b64 helpers (deliberately NOT imported from ./core — core imports
// the KEM functions from this module, and keeping pq.ts self-contained
// keeps that a one-directional dependency edge).
function toB64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i])
  return btoa(out)
}
function fromB64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Serialized public half — what User.pqPubKey stores. */
export interface PQPub {
  k: 'ml-kem-1024'
  pk: string // base64
}

/** Serialized private half — sealed in the vault payload, never on the wire. */
export interface PQPriv {
  k: 'ml-kem-1024'
  sk: string // base64
}

/** Parsed byte forms used by the KEM itself. */
export type PQRawPub = Uint8Array // 1568 bytes
export type PQRawPriv = Uint8Array // 3168 bytes

const PQ_PUB_B64_LEN = 2088 // ceil(1568/3)*4
const PQ_SK_B64_LEN = 4224 // ceil(3168/3)*4
const PQ_CT_B64_LEN = 2092 // ceil(1568/3)*4

function subtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c?.subtle) throw new Error('[pq] WebCrypto unavailable — needs a secure context')
  return c.subtle
}

/** Cast helper for TS ≥5.7 lib.dom BufferSource narrowing. */
function bs(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return b as unknown as Uint8Array<ArrayBuffer>
}

// ── serialization ────────────────────────────────────────────

export function isValidPQPub(v: unknown): v is PQPub {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return o.k === 'ml-kem-1024' && typeof o.pk === 'string' &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(o.pk) && o.pk.length >= PQ_PUB_B64_LEN - 2 && o.pk.length <= PQ_CT_B64_LEN
}

export function parsePQPub(raw: string): PQPub | null {
  try {
    const v = JSON.parse(raw) as unknown
    return isValidPQPub(v) ? v : null
  } catch {
    return null
  }
}

export function isValidPQPriv(v: unknown): v is PQPriv {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return o.k === 'ml-kem-1024' && typeof o.sk === 'string' &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(o.sk) && o.sk.length >= PQ_SK_B64_LEN - 4 && o.sk.length <= PQ_SK_B64_LEN
}

// ── key lifecycle ────────────────────────────────────────────

/** Generate a fresh ML-KEM-1024 pair (both halves serialized). */
export function generatePQKeyPair(): { pub: PQPub; priv: PQPriv } {
  const { publicKey, secretKey } = ml_kem1024.keygen()
  return {
    pub: { k: 'ml-kem-1024', pk: toB64(publicKey) },
    priv: { k: 'ml-kem-1024', sk: toB64(secretKey) },
  }
}

// ── hybrid KEK (the heart of the upgrade) ────────────────────

/**
 * Concat-KDF style hybrid expansion: HKDF-SHA256 over
 * `ECDH_ss || ML-KEM_ss` with the same domain info the classical wrap
 * used — a break of EITHER primitive alone yields only half the IKM,
 * so the room key stays sealed.
 */
async function hybridKEK(
  ecdhBits: Uint8Array,
  kemSS: Uint8Array,
  info: string,
): Promise<CryptoKey> {
  const ikm = new Uint8Array(ecdhBits.length + kemSS.length)
  ikm.set(ecdhBits, 0)
  ikm.set(kemSS, ecdhBits.length)
  const base = await subtle().importKey('raw', bs(ikm), 'HKDF', false, ['deriveBits'])
  const okm = await subtle().deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: bs(new Uint8Array(32)), info: bs(new TextEncoder().encode(info)) },
    base,
    256,
  )
  return subtle().importKey('raw', new Uint8Array(okm), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/**
 * Encapsulate to the recipient's PQ public key → (kemCiphertext b64, ss).
 * Caller (the wrapper) mixes ss into the hybrid KEK and ships pqCt.
 */
export function pqEncapsulate(pub: PQPub): { ct: string; ss: Uint8Array } {
  const pk = fromB64(pub.pk)
  if (pk.length !== 1568) throw new Error('[pq] malformed ML-KEM-1024 public key')
  const { cipherText, sharedSecret } = ml_kem1024.encapsulate(pk)
  return { ct: toB64(cipherText), ss: sharedSecret }
}

/** Decapsulate a stored pqCt with the recipient's PQ private key. */
export function pqDecapsulate(priv: PQPriv, ctB64: string): Uint8Array {
  const sk = fromB64(priv.sk)
  const ct = fromB64(ctB64)
  if (sk.length !== 3168) throw new Error('[pq] malformed ML-KEM-1024 secret key')
  if (ct.length !== 1568) throw new Error('[pq] malformed KEM ciphertext')
  return ml_kem1024.decapsulate(ct, sk)
}

// ── hybrid wrap/unwrap (drop-in companions to core.ts) ───────

/**
 * HYBRID wrap: classical ECDH bits + ML-KEM shared secret → AES-256-GCM
 * over the payload. Returns the wrapped blob, IV, and the KEM ciphertext
 * to persist alongside (pqCt). Throws when the classical ECDH fails or
 * the KEM rejects the public key.
 */
export async function hybridWrapBytesFor(
  plaintext: Uint8Array,
  ecdhBits: Uint8Array,
  recipientPQPub: PQPub,
  info: string,
): Promise<{ wrappedKey: string; iv: string; pqCt: string }> {
  const { ct, ss } = pqEncapsulate(recipientPQPub)
  const kek = await hybridKEK(ecdhBits, ss, info)
  const iv = new Uint8Array(12)
  globalThis.crypto.getRandomValues(iv)
  const enc = await subtle().encrypt({ name: 'AES-GCM', iv: bs(iv) }, kek, bs(plaintext))
  return { wrappedKey: toB64(new Uint8Array(enc)), iv: toB64(iv), pqCt: ct }
}

/**
 * HYBRID unwrap: classical ECDH bits + decapsulated ML-KEM secret → the
 * KEK that unseals the wrap. Inverse of {@link hybridWrapBytesFor}.
 */
export async function hybridUnwrapBytes(
  wrappedKey: string,
  iv: string,
  ecdhBits: Uint8Array,
  myPQPriv: PQPriv,
  pqCt: string,
  info: string,
): Promise<Uint8Array> {
  const ss = pqDecapsulate(myPQPriv, pqCt)
  const kek = await hybridKEK(ecdhBits, ss, info)
  const raw = await subtle().decrypt(
    { name: 'AES-GCM', iv: bs(fromB64(iv)) },
    kek,
    bs(fromB64(wrappedKey)),
  )
  return new Uint8Array(raw)
}

/** Hybrid KEK shared construction — exported for core.ts's wrap paths.
 *  HKDF-SHA256(ECDH_ss || ML-KEM_ss) with a fixed domain label. */
export async function hybridKEKBits(ecdhBits: Uint8Array, kemSS: Uint8Array, info: string): Promise<Uint8Array> {
  const ikm = new Uint8Array(ecdhBits.length + kemSS.length)
  ikm.set(ecdhBits, 0)
  ikm.set(kemSS, ecdhBits.length)
  const base = await subtle().importKey('raw', bs(ikm), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(
    await subtle().deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: bs(new Uint8Array(0)), info: bs(new TextEncoder().encode(info)) },
      base,
      256,
    ),
  )
}

export { PQ_PUB_B64_LEN, PQ_SK_B64_LEN, PQ_CT_B64_LEN }
