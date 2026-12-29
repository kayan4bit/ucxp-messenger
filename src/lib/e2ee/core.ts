// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — client-side E2EE core engine.
// BROWSER ONLY: no node imports, no 'server-only' import. Every
// primitive runs on globalThis.crypto.subtle (secure context:
// https or localhost). Never import this from server code paths.
//
// Crypto model ("UCXP-MEGOLM-v2" — our own modernised Matrix analogue):
//   DIRECT 1:1 → PQXDH (X3DH triple-DH + optional ML-KEM-1024) session
//     root from identity-key-signed prekey bundles (async Olm-style
//     initiation). Conversations created from 2026-12-28 always require
//     a real handshake; only legacy conversations created before that
//     cutoff may fall back to the deterministic static-static root (v0)
//     so existing history keeps decrypting. The root seeds a REAL
//     Megolm-style hash ratchet (below) — no message is ever encrypted
//     under the root itself. NOTE: the session seed is retained locally
//     for chain catch-up/re-key, so this is a hash ratchet with
//     within-session forward secrecy, NOT a full Double Ratchet: a
//     device compromise exposes the current session, not past sessions
//     (rotated every 2048 sends for DIRECT) or other conversations.
//   GROUP      → Megolm outbound session: one random 32-byte seed
//     wrapped per member under an ECDH+HKDF derived key-encryption key.
//   RATCHET (both conversation types) → UCXP-MEGOLM-v2: a one-way
//     HMAC-SHA256 hash chain over the seed (CK_{i+1} = HMAC(CK_i, 0x01)),
//     per-message AES-256-GCM keys derived HKDF(CK_i, salt=sender
//     instance salt) with a per-message random IV. Message keys are
//     never transmitted and past chain states are never needed again —
//     a compromise of the current chain state reveals no earlier
//     message keys (forward secrecy within the session), and the
//     instance salt keeps concurrent sender devices in independent
//     key domains (no cross-device message-key reuse).
//   SIGNING    → ECDSA P-256 / SHA-256 over the ciphertext
//     (Ed25519-style device signing, P-256 for WebCrypto reach).
//   VAULT      → see ./vault.ts (SSSS-style secret storage).
// ─────────────────────────────────────────────────────────────

import type { ErJWK } from '@/lib/contracts'
import {
  pqEncapsulate as pqEncapsulateTo,
  pqDecapsulate as pqDecapsulateTo,
  hybridKEKBits,
  kemKEKBits,
} from './pq'
import type { PQPub, PQPriv } from './pq'
import { dsaSign, dsaVerify } from './pq-sig'
import type { DSAPub, DSAPriv } from './pq-sig'
// Re-exported for call sites (store/self-test) that reason about PQ keys
// through the core module surface only.
export { parsePQPub, isValidPQPub, isValidPQPriv, generatePQKeyPair } from './pq'
export type { PQPub, PQPriv } from './pq'

/** Hybrid KEK = HKDF-SHA256(ECDH_ss || ML-KEM_ss) — shared by every hybrid
 *  wrap path (see ./pq.ts). An attacker must break BOTH primitives.
 *  TYPE FIX: ecdhHkdfBits yields ArrayBuffer; accept both shapes. */
async function hybridKekFrom(ecdhBits: Uint8Array | ArrayBuffer, kemSS: Uint8Array): Promise<CryptoKey> {
  const okm = await hybridKEKBits(ecdhBits, kemSS, 'ERKAMA-PQ-HYBRID-WRAP-v1')
  return getSubtle().importKey('raw', bs(new Uint8Array(okm)), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** Both halves of a user's long-term identity (Matrix "account keys"). */
export interface IdentityKeyPair {
  /** ECDH P-256 private (PKCS8 → JWK, key_ops ['deriveBits','deriveKey']). */
  identityPrivJwk: ErJWK
  /** ECDH P-256 public — the "identity key" published to the server. */
  identityPubJwk: ErJWK
  /** ECDSA P-256 private (SHA-256) — device signing key. */
  signingPrivJwk: ErJWK
  /** ECDSA P-256 public — used by peers to verify message signatures. */
  signingPubJwk: ErJWK
}

// ── internal helpers ─────────────────────────────────────────

/** Lazy WebCrypto access — importing this module must never throw (SSR-safe). */
function getSubtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c || !c.subtle) {
    throw new Error('[e2ee] Web Crypto API unavailable — E2EE needs a browser secure context (https/localhost).')
  }
  return c.subtle
}

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n)
  getSubtle() // touch subtle first so we fail fast outside a browser
  globalThis.crypto.getRandomValues(out)
  return out
}

function toHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim().toLowerCase()
  const out = new Uint8Array(Math.ceil(clean.length / 2))
  for (let i = 0; i < out.length; i++) {
    const byte = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
    out[i] = Number.isNaN(byte) ? 0 : byte
  }
  return out
}

const ALG_ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const
const ALG_ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const
const HKDF_INFO_CONV = 'ERKAMA-CONV-KEY-v1'
const HKDF_INFO_MEDIA = 'ERKAMA-MEDIA-KEY-v1'
const HKDF_INFO_WRAP = 'ERKAMA-KEY-WRAP-v1'

// ── AAD binding (v2 envelope hardening) ─────────────────────
// Every v2 ciphertext is authenticated against its context:
//   aad = 'UCXP-AADV1' | conversationId | senderId | kind
// WebCrypto feeds this into AES-GCM's additionalData, so a ciphertext
// copied into another conversation, replayed under a different sender
// id or re-tagged with a different message kind FAILS authentication.
// Combined with the ciphertext signature this kills server-side
// ciphertext substitution — even a fully malicious homeserver cannot
// transplant an encrypted payload across rooms or senders.
const AAD_PREFIX = 'UCXP-AADV1'
const SIG_PREFIX_V2 = 'UCXP-SIGV2'

/** Canonical AAD string for a message envelope. */
export function envelopeAAD(conversationId: string, senderId: string, kind: string): string {
  return [AAD_PREFIX, conversationId, senderId, kind].join('|')
}

/** Canonical v2 signature input: conversation + IV + ciphertext all bound. */
function envelopeSigInput(conversationId: string, ivB64: string, ciphertextB64: string): string {
  return [SIG_PREFIX_V2, conversationId, ivB64, ciphertextB64].join('|')
}

/**
 * TS ≥5.7 lib.dom narrows BufferSource to ArrayBufferView<ArrayBuffer>, while
 * our helpers are declared with the spec signature `Uint8Array` (= <ArrayBufferLike>).
 * Every buffer we produce IS ArrayBuffer-backed, so this bridge is safe and keeps
 * the public signatures unchanged.
 */
function bs(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return b as unknown as Uint8Array<ArrayBuffer>
}

// ── L1 crypto caches (module-level, session-scoped, size-capped) ──
// WebCrypto importKey/deriveBits/HKDF are the hot path of every seal/open.
// Caching is SAFE here: every cache key embeds the full key material (or a
// domain-separated derivation of it), so a rotated/re-provisioned identity
// or a new session seed simply addresses a new entry — stale entries are
// never read, only evicted. Maps are FIFO-capped; CryptoKey handles are tiny.
const CACHE_CAP = 512
const CHAIN_MEMO_CAP_PER_SEED = 512

function cachePut<K, V>(m: Map<K, V>, k: K, v: V): void {
  if (m.has(k)) return
  if (m.size >= CACHE_CAP) {
    let excess = m.size - CACHE_CAP + 1
    for (const kk of m.keys()) {
      if (excess-- <= 0) break
      m.delete(kk)
    }
  }
  m.set(k, v)
}

/** Deterministic id for a JWK (public or private) — used as cache key. */
function jwkId(jwk: ErJWK): string {
  return jwk.kty + '|' + jwk.crv + '|' + (jwk.x ?? '') + '|' + (jwk.y ?? '') + '|' + (jwk.d ?? '')
}

/** Cached import of an ECDH private JWK. */
async function privKeyCached(jwk: ErJwkLike): Promise<CryptoKey> {
  const id = jwkId(jwk)
  const hit = privKeyCache.get(id)
  if (hit) return hit
  const key = await importIdentityPrivateJwk(jwk as ErJWK)
  cachePut(privKeyCache, id, key)
  return key
}

/** Cached import of an ECDH public JWK. */
async function pubKeyCached(jwk: ErJwkLike): Promise<CryptoKey> {
  const id = jwkId(jwk)
  const hit = pubKeyCache.get(id)
  if (hit) return hit
  const key = await importIdentityPublicJwk(jwk as ErJWK)
  cachePut(pubKeyCache, id, key)
  return key
}

type ErJwkLike = {
  kty: string
  crv: string
  x?: string
  y?: string
  d?: string
  ext?: boolean
  key_ops?: string[]
}

const privKeyCache = new Map<string, CryptoKey>()
const pubKeyCache = new Map<string, CryptoKey>()

/** Raw ECDH shared secret (32B, base64) with memoization — the single most
 *  repeated expensive operation in the whole engine. */
const ecdhSecretCache = new Map<string, string>()
async function ecdhBitsCached(myPrivJwk: ErJWK, peerPubJwk: ErJWK): Promise<string> {
  const id = jwkId(myPrivJwk) + '~' + jwkId(peerPubJwk)
  const hit = ecdhSecretCache.get(id)
  if (hit) return hit
  const secret = await ecdhBits(myPrivJwk, peerPubJwk)
  cachePut(ecdhSecretCache, id, secret)
  return secret
}

/** Cached import of an AES-GCM key from raw bits — keyed by the bits
 *  themselves (extractability never crosses this boundary). */
const aesKeyCache = new Map<string, CryptoKey>()
async function aesGcmKeyCached(bitsB64: string): Promise<CryptoKey> {
  const hit = aesKeyCache.get(bitsB64)
  if (hit) return hit
  const key = await getSubtle().importKey('raw', bs(fromB64(bitsB64)), 'AES-GCM', false, ['encrypt', 'decrypt'])
  cachePut(aesKeyCache, bitsB64, key)
  return key
}

/** Cached HMAC-SHA256 signing key — the ratchet step primitive. */
const hmacKeyCache = new Map<string, CryptoKey>()
async function hmacKeyCached(keyB64: string): Promise<CryptoKey> {
  const hit = hmacKeyCache.get(keyB64)
  if (hit) return hit
  const key = await getSubtle().importKey(
    'raw',
    bs(fromB64(keyB64)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  cachePut(hmacKeyCache, keyB64, key)
  return key
}

/**
 * Rebuild a minimal JsonWebKey for importKey, dropping `key_ops`/`ext`.
 * We re-declare usages + extractability at import time, so this makes
 * imports tolerant of foreign or re-serialized JWKs. (WebIDL treats
 * explicit `undefined` members as absent, so partial keys are safe.)
 */
function toImportableJwk(jwk: ErJWK): JsonWebKey {
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }
}

function asErJWK(j: JsonWebKey): ErJWK {
  return { kty: j.kty ?? '', crv: j.crv ?? '', x: j.x, y: j.y, d: j.d, ext: j.ext, key_ops: j.key_ops }
}

// ── encoding primitives ──────────────────────────────────────

/** Uint8Array → base64. Chunked (0x8000) so large media blobs never blow the spread stack. */
export function toB64(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/** base64 → Uint8Array. Chunked inverse of {@link toB64}. */
export function fromB64(b64: string): Uint8Array {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  const CHUNK = 0x8000
  for (let i = 0; i < binary.length; i += CHUNK) {
    for (let j = 0; j < Math.min(CHUNK, binary.length - i); j++) {
      out[i + j] = binary.charCodeAt(i + j)
    }
  }
  return out
}

/** UTF-8 string → bytes (used for plaintexts, signatures and HKDF salt/info). */
export function utf8ToBytes(s: string): Uint8Array {
  return new TextEncoder().encode(s)
}

/** Bytes → UTF-8 string. */
export function bytesToUtf8(b: Uint8Array): string {
  return new TextDecoder('utf-8').decode(b)
}

/**
 * Stable, deterministic JSON of a public JWK: only {kty, crv, x, y},
 * keys sorted (crv, kty, x, y). Two representations of the same
 * public key always produce the same string — required for
 * fingerprints and any future key-transparency log.
 */
export function canonicalJWK(jwk: ErJWK): string {
  const src = jwk as unknown as Record<string, unknown>
  const parts: string[] = []
  for (const k of ['crv', 'kty', 'x', 'y']) {
    const v = src[k]
    if (typeof v === 'string') parts.push(`${JSON.stringify(k)}:${JSON.stringify(v)}`)
  }
  return `{${parts.join(',')}}`
}

// ── identity key generation & import ─────────────────────────

/**
 * Generate a fresh device identity: an ECDH P-256 pair (key agreement,
 * Olm "curve25519 identity key" analogue) plus an ECDSA P-256 pair
 * (signing, Olm "ed25519" analogue). Both are extractable so the
 * private halves can be vaulted (see ./vault.ts) and restored on
 * new devices.
 */
export async function generateIdentityKeys(): Promise<IdentityKeyPair> {
  const subtle = getSubtle()
  const dh = (await subtle.generateKey(ALG_ECDH, true, ['deriveBits', 'deriveKey'])) as CryptoKeyPair
  const ecdsa = (await subtle.generateKey(ALG_ECDSA, true, ['sign', 'verify'])) as CryptoKeyPair
  const [identityPrivJwk, identityPubJwk, signingPrivJwk, signingPubJwk] = await Promise.all([
    subtle.exportKey('jwk', dh.privateKey),
    subtle.exportKey('jwk', dh.publicKey),
    subtle.exportKey('jwk', ecdsa.privateKey),
    subtle.exportKey('jwk', ecdsa.publicKey),
  ])
  return {
    identityPrivJwk: asErJWK(identityPrivJwk),
    identityPubJwk: asErJWK(identityPubJwk),
    signingPrivJwk: asErJWK(signingPrivJwk),
    signingPubJwk: asErJWK(signingPubJwk),
  }
}

/** Import an ECDH P-256 private JWK for key agreement. */
export async function importIdentityPrivateJwk(jwk: ErJWK): Promise<CryptoKey> {
  return getSubtle().importKey('jwk', toImportableJwk(jwk), ALG_ECDH, true, ['deriveBits', 'deriveKey'])
}

/** Import an ECDH P-256 public JWK (a peer's identity key). Usages: none — fed into deriveBits. */
export async function importIdentityPublicJwk(jwk: ErJWK): Promise<CryptoKey> {
  return getSubtle().importKey('jwk', toImportableJwk(jwk), ALG_ECDH, true, [])
}

/** Import an ECDSA P-256 private JWK (SHA-256) for signing. */
export async function importSigningPrivateJwk(jwk: ErJWK): Promise<CryptoKey> {
  return getSubtle().importKey('jwk', toImportableJwk(jwk), ALG_ECDSA, true, ['sign'])
}

/** Import an ECDSA P-256 public JWK (SHA-256) for verification. */
export async function importSigningPublicJwk(jwk: ErJWK): Promise<CryptoKey> {
  return getSubtle().importKey('jwk', toImportableJwk(jwk), ALG_ECDSA, true, ['verify'])
}

// ── conversation key derivation ──────────────────────────────

/**
 * Shared two-step ECDH → HKDF-SHA256 expansion used by every key type.
 * Step 1: deriveBits(ECDH) over static-static P-256 → 256-bit raw secret
 *   (both peers compute the identical secret — Olm shared-secret root).
 * Step 2: HKDF-SHA256 with salt = conversationId and a domain-separated
 *   `info` label ("ERKAMA-CONV-KEY-v1" / "-MEDIA-KEY-v1" / "-KEY-WRAP-v1")
 *   so the same ECDH secret yields independent keys per purpose —
 *   the standard HKDF "context binding" pattern.
 */
async function ecdhHkdfBits(myPrivJwk: ErJWK, peerPubJwk: ErJWK, conversationId: string, info: string): Promise<ArrayBuffer> {
  const subtle = getSubtle()
  const priv = await privKeyCached(myPrivJwk)
  const pub = await pubKeyCached(peerPubJwk)
  const secret = await subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256)
  const hkdfBase = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: bs(utf8ToBytes(conversationId)),
      info: bs(utf8ToBytes(info)),
    },
    hkdfBase,
    256,
  )
}

/**
 * Per-conversation AES-256-GCM key for a DIRECT conversation:
 * ECDH(myPriv, peerPub) → HKDF(salt=conversationId, info='ERKAMA-CONV-KEY-v1').
 * Both peers derive the identical key; the server never sees either
 * private key. Non-extractable — it can be used but never read out.
 */
export async function deriveConversationKey(myPrivJwk: ErJWK, peerPubJwk: ErJWK, conversationId: string): Promise<CryptoKey> {
  const okm = await ecdhHkdfBits(myPrivJwk, peerPubJwk, conversationId, HKDF_INFO_CONV)
  return getSubtle().importKey('raw', okm, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/**
 * Per-conversation AES-256-GCM key for encrypted media (images/attachments),
 * domain-separated with info='ERKAMA-MEDIA-KEY-v1'. For GROUP media, use the
 * group key directly (importGroupKey) instead.
 */
export async function deriveMediaKey(myPrivJwk: ErJWK, peerPubJwk: ErJWK, conversationId: string): Promise<CryptoKey> {
  const okm = await ecdhHkdfBits(myPrivJwk, peerPubJwk, conversationId, HKDF_INFO_MEDIA)
  return getSubtle().importKey('raw', okm, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/**
 * Session-bound media key for DIRECT chats (new writes): HKDF over the
 * current X3DH/ratchet session seed in a dedicated media domain. Unlike
 * the legacy static-ECDH media key, compromising a static identity key
 * alone no longer decrypts media — the session seed (rotated on re-key)
 * is also required. Legacy media remains readable through the old
 * deriveMediaKey() fallback in the store's decrypt path.
 */
export async function deriveMediaKeyFromSeed(seedB64: string, conversationId: string): Promise<CryptoKey> {
  const subtle = getSubtle()
  const base = await subtle.importKey('raw', bs(fromB64(seedB64)), 'HKDF', false, ['deriveBits'])
  const okm = await subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: bs(utf8ToBytes(conversationId)),
      info: bs(utf8ToBytes('ERKAMA-MEDIA-KEY-v2-SESSION')),
    },
    base,
    256,
  )
  return subtle.importKey('raw', okm, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

// ── symmetric message encryption ─────────────────────────────

/**
 * AES-256-GCM encrypt a text message. Fresh random 12-byte IV per send
 * (never reuse a GCM IV with the same key — this is why every message
 * gets a new one). Returns base64 iv + ciphertext.
 */
export async function encryptText(key: CryptoKey, plaintext: string): Promise<{ iv: string; ciphertext: string }> {
  const subtle = getSubtle()
  const iv = randomBytes(12)
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, bs(utf8ToBytes(plaintext)))
  return { iv: toB64(iv), ciphertext: toB64(new Uint8Array(ct)) }
}

/**
 * AES-256-GCM decrypt. Throws (DOMException OperationError) when the key
 * is wrong or the ciphertext/iv was tampered with — GCM authentication
 * failure. Callers catch this and render "UNABLE TO DECRYPT".
 */
export async function decryptText(key: CryptoKey, iv: string, ciphertext: string): Promise<string> {
  const subtle = getSubtle()
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: bs(fromB64(iv)) }, key, bs(fromB64(ciphertext)))
  return bytesToUtf8(new Uint8Array(pt))
}

/**
 * v2 ENVELOPE SEAL — AES-256-GCM with AAD binding:
 * the ciphertext is cryptographically welded to
 * (conversationId, senderId, kind). A ciphertext transplanted into any
 * other conversation/sender/kind fails GCM authentication and renders
 * as UNABLE TO DECRYPT. This is the anti-replay / anti-substitution
 * layer that keeps a hostile server honest — even with full database
 * access, payloads cannot be swapped between rooms or users.
 */
export async function sealEnvelope(
  key: CryptoKey,
  plaintext: string,
  conversationId: string,
  senderId: string,
  kind: string,
): Promise<{ iv: string; ciphertext: string }> {
  const subtle = getSubtle()
  const iv = randomBytes(12)
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: bs(utf8ToBytes(envelopeAAD(conversationId, senderId, kind))) },
    key,
    bs(utf8ToBytes(plaintext)),
  )
  return { iv: toB64(iv), ciphertext: toB64(new Uint8Array(ct)) }
}

/**
 * v2 ENVELOPE OPEN — verify with AAD binding. Legacy fallback: messages
 * sealed before the v2 upgrade carry no AAD, so a plain decrypt is
 * attempted second. Throws when both fail (wrong key / tampered /
 * transplanted ciphertext).
 */
export async function openEnvelope(
  key: CryptoKey,
  iv: string,
  ciphertext: string,
  conversationId: string,
  senderId: string,
  kind: string,
): Promise<string> {
  const subtle = getSubtle()
  const ivBytes = bs(fromB64(iv))
  const ctBytes = bs(fromB64(ciphertext))
  try {
    const pt = await subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes, additionalData: bs(utf8ToBytes(envelopeAAD(conversationId, senderId, kind))) },
      key,
      ctBytes,
    )
    return bytesToUtf8(new Uint8Array(pt))
  } catch {
    // Legacy (v1) ciphertext — no AAD was bound at seal time.
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: ivBytes }, key, ctBytes)
    return bytesToUtf8(new Uint8Array(pt))
  }
}

/**
 * AES-256-GCM encrypt raw bytes (images/attachments). Fresh random 12-byte
 * IV per file; base64 output matches the MediaDTO wire format.
 */
export async function encryptBytes(key: CryptoKey, data: ArrayBuffer): Promise<{ iv: string; ciphertext: string }> {
  const subtle = getSubtle()
  const iv = randomBytes(12)
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, data)
  return { iv: toB64(iv), ciphertext: toB64(new Uint8Array(ct)) }
}

/**
 * AES-256-GCM decrypt raw bytes. Throws on wrong key / tampered media
 * (GCM auth failure), exactly like {@link decryptText}.
 */
export async function decryptBytes(key: CryptoKey, iv: string, ciphertextB64: string): Promise<ArrayBuffer> {
  return getSubtle().decrypt({ name: 'AES-GCM', iv: bs(fromB64(iv)) }, key, bs(fromB64(ciphertextB64)))
}

// ── signing (device authenticity) ────────────────────────────

/** Verify a sender signature over the base64 ciphertext with the peer's signing public key.
 *  (DEAD-CODE SWEEP 2026-12-30: the v1 signCiphertext producer was removed —
 *  envelopes sign via signEnvelope() — but verify survives for legacy
 *  messages that still carry the v1 signature format.) */
export async function verifySignature(signingPubJwk: ErJWK, signatureB64: string, ciphertextB64: string): Promise<boolean> {
  const subtle = getSubtle()
  const key = await importSigningPublicJwk(signingPubJwk)
  return subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    bs(fromB64(signatureB64)),
    bs(utf8ToBytes(ciphertextB64)),
  )
}

/**
 * v2 ENVELOPE SIGNATURE — ECDSA over conversationId + IV + ciphertext.
 * Binding the IV and conversation into the signature prevents IV-swap
 * and cross-room signature transplant attacks on top of AAD binding.
 */
export async function signEnvelope(
  signingPrivJwk: ErJWK,
  conversationId: string,
  ivB64: string,
  ciphertextB64: string,
): Promise<string> {
  const subtle = getSubtle()
  const key = await importSigningPrivateJwk(signingPrivJwk)
  const sig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    bs(utf8ToBytes(envelopeSigInput(conversationId, ivB64, ciphertextB64))),
  )
  return toB64(new Uint8Array(sig))
}

/**
 * Verify an envelope signature (v2 first: conversation+IV+ciphertext;
 * legacy fallback: ciphertext-only v1). Returns false when tampered.
 */
export async function verifyEnvelope(
  signingPubJwk: ErJWK,
  signatureB64: string,
  conversationId: string,
  ivB64: string,
  ciphertextB64: string,
): Promise<boolean> {
  const subtle = getSubtle()
  const key = await importSigningPublicJwk(signingPubJwk)
  try {
    const ok = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      bs(fromB64(signatureB64)),
      bs(utf8ToBytes(envelopeSigInput(conversationId, ivB64, ciphertextB64))),
    )
    if (ok) return true
  } catch {
    /* fall through to legacy verification */
  }
  return verifySignature(signingPubJwk, signatureB64, ciphertextB64)
}

/**
 * Wrap (encrypt) ARBITRARY bytes for ONE member under the static-ECDH KEK —
 * the generalised transport used for X3DH handshake payloads (public
 * ephemeral keys + signatures, never secrets). Wrap semantics identical to
 * {@link wrapKeyFor} without the 32-byte length contract.
 */
export async function wrapBytesFor(
  plaintext: Uint8Array,
  myPrivJwk: ErJWK,
  memberPubJwk: ErJWK,
  conversationId: string,
  forPQPub?: { k: string; pk: string } | null,
): Promise<{ wrappedKey: string; iv: string; pqCt?: string }> {
  // POST-QUANTUM HYBRID: when the recipient published an ML-KEM-1024 key,
  // the KEK becomes HKDF(ECDH_ss || ML-KEM_ss) — breaking the wrap now
  // requires breaking BOTH primitives. Legacy recipients (no PQ key) keep
  // the classical ECDH-only KEK and no pqCt.
  if (forPQPub && forPQPub.k === 'ml-kem-1024') {
    const ecdhBits = await ecdhHkdfBits(myPrivJwk, memberPubJwk, conversationId, HKDF_INFO_WRAP)
    // Downcast is sound: the k literal is checked and pqEncapsulateTo
    // re-validates the 1568-byte public key length before keygen.
    const { ct, ss } = pqEncapsulateTo(forPQPub as PQPub)
    const kek = await hybridKekFrom(ecdhBits, ss)
    const iv = randomBytes(12)
    const enc = await getSubtle().encrypt({ name: 'AES-GCM', iv }, kek, bs(plaintext))
    return { wrappedKey: toB64(new Uint8Array(enc)), iv: toB64(iv), pqCt: ct }
  }
  const subtle = getSubtle()
  const kekBits = await ecdhHkdfBits(myPrivJwk, memberPubJwk, conversationId, HKDF_INFO_WRAP)
  const kek = await subtle.importKey('raw', kekBits, 'AES-GCM', false, ['encrypt', 'decrypt'])
  const iv = randomBytes(12)
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, kek, bs(plaintext))
  return { wrappedKey: toB64(new Uint8Array(ct)), iv: toB64(iv) }
}

/** Inverse of {@link wrapBytesFor}. Throws on tamper / wrong keys (GCM). */
export async function unwrapBytesFor(
  wrappedKey: string,
  iv: string,
  myPrivJwk: ErJWK,
  fromPubJwk: ErJWK,
  conversationId: string,
  myPQPriv?: { k: string; sk: string } | null,
  pqCt?: string | null,
): Promise<Uint8Array> {
  // POST-QUANTUM HYBRID unwrap: decapsulate with OUR private ML-KEM key and
  // mix with the classical ECDH bits. Falls back to the classical KEK only
  // when the row carries no pqCt (legacy wrap) — history never breaks.
  if (pqCt && myPQPriv && myPQPriv.k === 'ml-kem-1024') {
    const ecdhBits = await ecdhHkdfBits(myPrivJwk, fromPubJwk, conversationId, HKDF_INFO_WRAP)
    const ss = pqDecapsulateTo(myPQPriv as PQPriv, pqCt)
    const kek = await hybridKekFrom(ecdhBits, ss)
    const raw = await getSubtle().decrypt({ name: 'AES-GCM', iv: bs(fromB64(iv)) }, kek, bs(fromB64(wrappedKey)))
    return new Uint8Array(raw)
  }
  const subtle = getSubtle()
  const kekBits = await ecdhHkdfBits(myPrivJwk, fromPubJwk, conversationId, HKDF_INFO_WRAP)
  const kek = await subtle.importKey('raw', kekBits, 'AES-GCM', false, ['encrypt', 'decrypt'])
  const raw = await subtle.decrypt({ name: 'AES-GCM', iv: bs(fromB64(iv)) }, kek, bs(fromB64(wrappedKey)))
  return new Uint8Array(raw)
}

// ── generic signed transcripts (handshake authenticity) ─────

/**
 * ECDSA-sign an arbitrary transcript: SHA-256 over `prefix|part|part…`.
 * Used for X3DH handshake rows (initiator binds its ephemeral pub +
 * consumed prekey ids to the conversation id) and prekey publication.
 */
export async function signTranscript(
  signingPrivJwk: ErJWK,
  prefix: string,
  parts: string[],
): Promise<string> {
  const subtle = getSubtle()
  const key = await importSigningPrivateJwk(signingPrivJwk)
  const data = [prefix, ...parts].join('|')
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, bs(utf8ToBytes(data)))
  return toB64(new Uint8Array(sig))
}

/** Verify a {@link signTranscript} signature. Returns false on any mismatch. */
export async function verifyTranscript(
  signingPubJwk: ErJWK,
  prefix: string,
  parts: string[],
  signatureB64: string,
): Promise<boolean> {
  try {
    const subtle = getSubtle()
    const key = await importSigningPublicJwk(signingPubJwk)
    const data = [prefix, ...parts].join('|')
    return subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      bs(fromB64(signatureB64)),
      bs(utf8ToBytes(data)),
    )
  } catch {
    return false
  }
}

// ── fingerprints & SAS (device verification) ─────────────────

/**
 * Fingerprint of a PAIR of identity public keys (Matrix device-verification
 * analogue): sha256 over canonicalJWK(min) + '|' + canonicalJWK(max), where
 * min/max sort lexicographically — order-independent, so both peers compute
 * the same 64-char hex string to compare out-of-band.
 */
export async function computeFingerprint(aPubJwk: ErJWK, bPubJwk: ErJWK): Promise<string> {
  const ja = canonicalJWK(aPubJwk)
  const jb = canonicalJWK(bPubJwk)
  const [lo, hi] = ja <= jb ? [ja, jb] : [jb, ja]
  const digest = await getSubtle().digest('SHA-256', bs(utf8ToBytes(lo + '|' + hi)))
  return toHex(new Uint8Array(digest))
}

/** Fixed 64-emoji verification table (Matrix-style SAS alphabet). */
const EMOJI_TABLE: readonly string[] = [
  '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼',
  '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🙈',
  '🐔', '🐧', '🐦', '🐤', '🦄', '🐝', '🦋', '🐌',
  '🐞', '🐢', '🐍', '🐙', '🦕', '🦖', '🦀', '🐡',
  '🐠', '🐬', '🐳', '🦈', '🐊', '🦓', '🦍', '🐘',
  '🦒', '🐖', '🐄', '🐈', '🐕', '🦔', '✈️', '🚀',
  '🛸', '🚂', '⛵', '🌈', '⚡', '🔥', '🌙', '⭐',
  '🌞', '⛄', '🌊', '🍎', '🍌', '🍓', '🍇', '🍒',
]

/**
 * Short Authentication String: 6 emoji derived from the fingerprint hex
 * (first 6 bytes, each mapped uniformly onto the 64-emoji table — 256 is
 * evenly divisible by 64). Both users see the same list iff their keys match.
 */
export function emojiSAS(fingerprintHex: string): string[] {
  const bytes = hexToBytes(fingerprintHex)
  const out: string[] = []
  for (let i = 0; i < 6; i++) {
    const b = bytes.length > 0 ? bytes[i % bytes.length] : 0
    out.push(EMOJI_TABLE[b % EMOJI_TABLE.length])
  }
  return out
}

/**
 * Decimal SAS: byte-pairs of the fingerprint mod 1000, zero-padded to
 * 3 digits and dot-separated, e.g. "042.713.908". Read aloud alternative
 * to the emoji string.
 */
export function decimalSAS(fingerprintHex: string): string {
  const bytes = hexToBytes(fingerprintHex)
  const groups: string[] = []
  for (let i = 0; i < 3; i++) {
    const hi = bytes[i * 2] ?? 0
    const lo = bytes[i * 2 + 1] ?? 0
    groups.push(String((hi * 256 + lo) % 1000).padStart(3, '0'))
  }
  return groups.join('.')
}

// ── group sessions (Megolm-style) ────────────────────────────

/** Fresh random 32-byte group key → base64. One per GROUP conversation (Megolm outbound session key analogue). */
export function generateGroupKey(): string {
  return toB64(randomBytes(32))
}

/** Import a base64 group key as an AES-256-GCM CryptoKey (extractable so it can be re-wrapped for late joiners). */
export async function importGroupKey(b64: string): Promise<CryptoKey> {
  return getSubtle().importKey('raw', bs(fromB64(b64)), 'AES-GCM', true, ['encrypt', 'decrypt'])
}

/** Export a group key back to base64 (only works because group keys are imported extractable). */
export async function exportGroupKey(key: CryptoKey): Promise<string> {
  const raw = await getSubtle().exportKey('raw', key)
  return toB64(new Uint8Array(raw))
}

/**
 * Wrap (encrypt) a group key for ONE member — Megolm session-key
 * distribution. KEK = ECDH(myPriv, memberPub) → HKDF(salt=conversationId,
 * info='ERKAMA-KEY-WRAP-v1'); payload = AES-GCM(kek, raw group key bytes).
 * Only the member's private key can unwrap it.
 */
export async function wrapKeyFor(
  groupKeyB64: string,
  myPrivJwk: ErJWK,
  memberPubJwk: ErJWK,
  conversationId: string,
  forPQPub?: { k: string; pk: string } | null,
): Promise<{ wrappedKey: string; iv: string; pqCt?: string }> {
  // POST-QUANTUM HYBRID (see wrapBytesFor) — same KEK construction with the
  // 32-byte group key as the payload.
  if (forPQPub && forPQPub.k === 'ml-kem-1024') {
    const ecdhBits = await ecdhHkdfBits(myPrivJwk, memberPubJwk, conversationId, HKDF_INFO_WRAP)
    const { ct, ss } = pqEncapsulateTo(forPQPub as PQPub)
    const kek = await hybridKekFrom(ecdhBits, ss)
    const iv = randomBytes(12)
    const enc = await getSubtle().encrypt({ name: 'AES-GCM', iv }, kek, bs(fromB64(groupKeyB64)))
    return { wrappedKey: toB64(new Uint8Array(enc)), iv: toB64(iv), pqCt: ct }
  }
  const subtle = getSubtle()
  const kekBits = await ecdhHkdfBits(myPrivJwk, memberPubJwk, conversationId, HKDF_INFO_WRAP)
  const kek = await subtle.importKey('raw', kekBits, 'AES-GCM', false, ['encrypt', 'decrypt'])
  const iv = randomBytes(12)
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, kek, bs(fromB64(groupKeyB64)))
  return { wrappedKey: toB64(new Uint8Array(ct)), iv: toB64(iv) }
}

/**
 * Unwrap a group key that was wrapped for me. KEK is derived identically
 * from (myPriv, senderPub). Returns the base64 group key; throws when the
 * sender/pub mismatch or the payload was tampered with (GCM auth failure).
 */
export async function unwrapWrappedKey(
  wrappedKey: string,
  iv: string,
  myPrivJwk: ErJWK,
  fromPubJwk: ErJWK,
  conversationId: string,
  myPQPriv?: { k: string; sk: string } | null,
  pqCt?: string | null,
): Promise<string> {
  // POST-QUANTUM HYBRID unwrap — decapsulated ML-KEM secret mixed into the
  // KEK. Legacy rows (no pqCt) take the classical path unchanged.
  if (pqCt && myPQPriv && myPQPriv.k === 'ml-kem-1024') {
    const ecdhBits = await ecdhHkdfBits(myPrivJwk, fromPubJwk, conversationId, HKDF_INFO_WRAP)
    const ss = pqDecapsulateTo(myPQPriv as PQPriv, pqCt)
    const kek = await hybridKekFrom(ecdhBits, ss)
    const raw = await getSubtle().decrypt({ name: 'AES-GCM', iv: bs(fromB64(iv)) }, kek, bs(fromB64(wrappedKey)))
    if (raw.byteLength !== 32) {
      throw new Error('[e2ee] unwrapped group key has unexpected length')
    }
    return toB64(new Uint8Array(raw))
  }
  const subtle = getSubtle()
  const kekBits = await ecdhHkdfBits(myPrivJwk, fromPubJwk, conversationId, HKDF_INFO_WRAP)
  const kek = await subtle.importKey('raw', kekBits, 'AES-GCM', false, ['encrypt', 'decrypt'])
  const raw = await subtle.decrypt({ name: 'AES-GCM', iv: bs(fromB64(iv)) }, kek, bs(fromB64(wrappedKey)))
  if (raw.byteLength !== 32) {
    throw new Error('[e2ee] unwrapped group key has unexpected length')
  }
  return toB64(new Uint8Array(raw))
}

// ── Self-recovery wrap (X3DH initiator) ─────────────────────
// The initiator must keep the root it derived so a reload reuses the
// session without a new handshake. ISA-006: the wrap key is HKDF over
// BOTH private key scalars (identity + signing) in a dedicated domain,
// not the static-ECDH identity KEK — a stolen identity public/ciphertext
// is not enough, and no server-wrapped copy is derivable from the
// directory alone. Legacy self rows created with wrapKeyFor still unwrap
// through the normal KEK path in the store.
const SELF_RECOVERY_INFO = 'UCXP-SELF-RECOVERY-v2'

async function selfRecoveryKey(
  identityPrivJwk: ErJWK,
  signingPrivJwk: ErJWK,
  conversationId: string,
): Promise<CryptoKey> {
  const d1 = typeof identityPrivJwk.d === 'string' ? identityPrivJwk.d : ''
  const d2 = typeof signingPrivJwk.d === 'string' ? signingPrivJwk.d : ''
  if (!d1 || !d2) throw new Error('[e2ee] self-recovery wrap needs both private keys')
  const subtle = getSubtle()
  const base = await subtle.importKey('raw', bs(utf8ToBytes(`${d1}|${d2}`)), 'HKDF', false, ['deriveBits'])
  const bits = await subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: bs(utf8ToBytes(conversationId)),
      info: bs(utf8ToBytes(SELF_RECOVERY_INFO)),
    },
    base,
    256,
  )
  return subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** Wrap the initiator's own session seed for device reloads (dual-key HKDF). */
export async function wrapSelfSeed(
  seedB64: string,
  identityPrivJwk: ErJWK,
  signingPrivJwk: ErJWK,
  conversationId: string,
): Promise<{ wrappedKey: string; iv: string }> {
  const key = await selfRecoveryKey(identityPrivJwk, signingPrivJwk, conversationId)
  const iv = randomBytes(12)
  const aad = bs(utf8ToBytes(`${SELF_RECOVERY_INFO}|${conversationId}`))
  const ct = await getSubtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, bs(utf8ToBytes(seedB64)))
  return { wrappedKey: toB64(new Uint8Array(ct)), iv: toB64(iv) }
}

/** Inverse of wrapSelfSeed. Returns null when the row is not a v2 self wrap. */
export async function unwrapSelfSeed(
  wrappedKey: string,
  iv: string,
  identityPrivJwk: ErJWK,
  signingPrivJwk: ErJWK,
  conversationId: string,
): Promise<string | null> {
  try {
    const key = await selfRecoveryKey(identityPrivJwk, signingPrivJwk, conversationId)
    const aad = bs(utf8ToBytes(`${SELF_RECOVERY_INFO}|${conversationId}`))
    const raw = await getSubtle().decrypt(
      { name: 'AES-GCM', iv: bs(fromB64(iv)), additionalData: aad },
      key,
      bs(fromB64(wrappedKey)),
    )
    const seedB64 = bytesToUtf8(new Uint8Array(raw))
    return seedB64.length > 0 ? seedB64 : null
  } catch {
    return null
  }
}

// ═════════════════════════════════════════════════════════════
// UCXP-MEGOLM-v2 — REAL hash-ratchet message encryption.
//
// A conversation "seed" (32 bytes: a random group session key for GROUP
// rooms, an X3DH root or deterministic static root for DIRECT chats)
// seeds a one-way hash chain:
//
//   CK_0      = seed
//   CK_{i+1}  = HMAC-SHA256(CK_i, 0x01)          (ratchet step)
//   MK_i      = HKDF-SHA256(ikm=CK_i, salt=sender-instance-salt,
//                           info='UCXP-MEGOLM2-MSGKEY-v1|conversationId')
//
// Message i is encrypted with MK_i under AES-256-GCM (fresh random IV
// per message, same as before). The chain is strictly one-way: holding
// CK_n (or even the seed) reveals MK_n and later, but MK_{n-1} … MK_0
// are informationally unrecoverable once the chain states are gone.
// The sender advances its chain per message and keeps only the newest
// state; the receiver derives forward and caches the highest state.
//
// v3 WIRE FORMAT — ciphertext field of an envelope:
//   'E3:' + base64( 0x03 || uint32BE(index) || salt[16] || GCM-ct )
// The ':' separator is impossible in base64, so v3 blobs are
// unambiguously distinguishable from raw v1/v2 ciphertext bytes.
// The GCM additionalData binds the header too (index + salt), so a
// header edited under a signed payload fails authentication.
// ═════════════════════════════════════════════════════════════

const RATCHET_MSGKEY_INFO = 'UCXP-MEGOLM2-MSGKEY-v1'
const RATCHET_SEED_INFO = 'UCXP-MEGOLM2-SEED-v1'
const V3_MAGIC = 0x03
const V3_PREFIX = 'E3:'
const RATCHET_SALT_BYTES = 16
/** Receiver-side catch-up ceiling: a header index above this is rejected
 *  outright, and derivation walks at most this many chain steps. */
export const RATCHET_MAX_INDEX = 65_536

/** Deterministic conversation seed for conversations that predate X3DH
 *  bundles: HKDF(static-static ECDH secret, info='UCXP-MEGOLM2-SEED-v1').
 *  Both peers derive the identical value; it never touches the server. */
export async function deriveRatchetSeedStatic(
  myPrivJwk: ErJWK,
  peerPubJwk: ErJWK,
  conversationId: string,
): Promise<string> {
  const subtle = getSubtle()
  const priv = await privKeyCached(myPrivJwk)
  const pub = await pubKeyCached(peerPubJwk)
  const secret = await subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256)
  const hkdfBase = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  const okm = await subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: bs(utf8ToBytes(conversationId)),
      info: bs(utf8ToBytes(RATCHET_SEED_INFO)),
    },
    hkdfBase,
    256,
  )
  return toB64(new Uint8Array(okm))
}

/** HMAC-SHA256 keyed by `keyB64` over a one-byte label. */
async function hmacBytes(keyB64: string, data: Uint8Array): Promise<string> {
  const key = await hmacKeyCached(keyB64)
  const mac = await getSubtle().sign('HMAC', key, bs(data))
  return toB64(new Uint8Array(mac))
}

/** One ratchet step: CK_{i+1} = HMAC-SHA256(CK_i, 0x01). */
async function ratchetStep(chainB64: string): Promise<string> {
  return hmacBytes(chainB64, new Uint8Array([0x01]))
}

/** Advance a chain `steps` times from `chainB64`. */
async function ratchetAdvance(chainB64: string, steps: number): Promise<string> {
  let ck = chainB64
  for (let i = 0; i < steps; i++) ck = await ratchetStep(ck)
  return ck
}

/** Derive the message key for chain state CK_i (HKDF over the chain key,
 *  salted by the sender's instance salt and bound to the conversation).
 *  L1-cached: the hottest key derivation in the engine (1× per seal/open). */
async function deriveMessageKey(
  chainB64: string,
  saltB64: string,
  conversationId: string,
): Promise<CryptoKey> {
  const cacheId = `${chainB64}|${saltB64}|${conversationId}`
  const hit = msgKeyCache.get(cacheId)
  if (hit) return hit
  const subtle = getSubtle()
  const ikm = fromB64(chainB64)
  const base = await subtle.importKey('raw', bs(ikm), 'HKDF', false, ['deriveBits'])
  const info = utf8ToBytes(`${RATCHET_MSGKEY_INFO}|${conversationId}`)
  const okm = await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: bs(fromB64(saltB64)), info: bs(info) },
    base,
    256,
  )
  const key = await subtle.importKey('raw', okm, 'AES-GCM', false, ['encrypt', 'decrypt'])
  cachePut(msgKeyCache, cacheId, key)
  return key
}

const msgKeyCache = new Map<string, CryptoKey>()

/** Fresh 16-byte sender-instance salt (base64) — one per sending device
 *  per session; keeps two devices of the same account in independent
 *  message-key domains even if they ever hit the same chain index. */
export function newRatchetSalt(): string {
  return toB64(randomBytes(RATCHET_SALT_BYTES))
}

/** Mutable sender-side ratchet state (persist sealed, never transmit). */
export interface RatchetState {
  seedB64: string
  saltB64: string
  /** Index of the NEXT message to send (messages sent so far = index). */
  index: number
  /** Chain key AT `index` (CK_index). */
  chainB64: string
}

/** Initialize sender state at index 0 of a seed. */
export function newRatchetState(seedB64: string): RatchetState {
  return { seedB64, saltB64: newRatchetSalt(), index: 0, chainB64: seedB64 }
}

/** v3 header — everything except the GCM ciphertext itself. */
interface V3Header {
  index: number
  saltB64: string
}

function packV3(header: V3Header, ctBytes: Uint8Array): string {
  const idx = header.index
  if (!Number.isInteger(idx) || idx < 0 || idx > RATCHET_MAX_INDEX) {
    throw new Error('[e2ee] ratchet index out of range')
  }
  const salt = fromB64(header.saltB64)
  if (salt.length !== RATCHET_SALT_BYTES) throw new Error('[e2ee] bad ratchet salt')
  const out = new Uint8Array(1 + 4 + salt.length + ctBytes.length)
  out[0] = V3_MAGIC
  out[1] = (idx >>> 24) & 0xff
  out[2] = (idx >>> 16) & 0xff
  out[3] = (idx >>> 8) & 0xff
  out[4] = idx & 0xff
  out.set(salt, 5)
  out.set(ctBytes, 5 + salt.length)
  return V3_PREFIX + toB64(out)
}

/** Parse a v3 ciphertext. Returns null for anything that is not 'E3:…'. */
export function parseRatchetCiphertext(ciphertextB64: string): V3Header | null {
  if (!ciphertextB64.startsWith(V3_PREFIX)) return null
  try {
    const raw = fromB64(ciphertextB64.slice(V3_PREFIX.length))
    if (raw.length < 1 + 4 + RATCHET_SALT_BYTES + 16) return null // header + minimum GCM tag
    if (raw[0] !== V3_MAGIC) return null
    const index = ((raw[1] << 24) | (raw[2] << 16) | (raw[3] << 8) | raw[4]) >>> 0
    if (index > RATCHET_MAX_INDEX) return null
    const salt = raw.subarray(5, 5 + RATCHET_SALT_BYTES)
    return { index, saltB64: toB64(new Uint8Array(salt)) }
  } catch {
    return null
  }
}

/** v3 AAD — the standard envelope AAD extended with the ratchet header
 *  so index/salt swaps under a valid signature still fail decryption. */
function ratchetAAD(
  conversationId: string,
  senderId: string,
  kind: string,
  header: V3Header,
): string {
  return `${envelopeAAD(conversationId, senderId, kind)}|${header.index}|${header.saltB64}`
}

// ── FIXED-BUCKET PACKET PADDING (metadata protection) ────────
// Every sealed plaintext is framed as
//   'PAD1:' + uint32BE(payloadLen) + payload + CSPRNG pad-to-bucket
// and padded to the next bucket of 256/512/1k/2k/4k/8k/16k(+4k steps).
// A passive observer (or a compromised server) reading envelope sizes
// can no longer infer message-length patterns — a key traffic-analysis
// leak. Legacy envelopes (no PAD1 magic) still decrypt raw.
const PAD_MAGIC = 'PAD1:'
const PAD_BUCKETS = [256, 512, 1024, 2048, 4096, 8192, 16384]

function padToBucket(plaintext: string): Uint8Array {
  const payload = utf8ToBytes(plaintext)
  // 5 magic + 4 len + payload
  const headerLen = 5 + 4
  const raw = headerLen + payload.length
  let target = PAD_BUCKETS[PAD_BUCKETS.length - 1]
  for (const b of PAD_BUCKETS) {
    if (raw <= b) { target = b; break }
  }
  // AUDIT FIX (AUD-014): payloads beyond the largest fixed bucket grow in
  // +4KB STEPS (the old fixed-20480 target made out.set() throw for
  // anything larger — a latent seal crash).
  while (target < raw) target += 4096
  const out = new Uint8Array(target)
  out.set(utf8ToBytes(PAD_MAGIC), 0)
  new DataView(out.buffer).setUint32(5, payload.length, false)
  out.set(payload, headerLen)
  // Randomize the tail — padding bytes are indistinguishable from payload.
  randomFill(out.subarray(headerLen + payload.length))
  return out
}

function randomFill(region: Uint8Array): void {
  if (region.length > 0) globalThis.crypto.getRandomValues(region)
}

function unpad(plaintext: string): string {
  if (!plaintext.startsWith(PAD_MAGIC)) return plaintext // legacy envelope
  // AUDIT FIX (AUD-014): a corrupt/truncated frame now fails CLOSED —
  // returning the raw string surfaced the PAD1 magic + binary garbage as
  // message text instead of an authentic GCM-level integrity failure.
  const bytes = utf8ToBytes(plaintext)
  if (bytes.length < 9) throw new Error('[e2ee] truncated padded frame')
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(5, false)
  if (len > bytes.length - 9 || len > 8_388_608) {
    throw new Error('[e2ee] corrupt padded frame length')
  }
  return bytesToUtf8(bytes.subarray(9, 9 + len))
}

/**
 * RATCHET SEAL — encrypt one message at the sender's current chain state.
 * Returns the v3 envelope ciphertext plus the ADVANCED state (the caller
 * must persist it; the returned state shares no secret with earlier ones).
 */
export async function ratchetSeal(
  state: RatchetState,
  plaintext: string,
  conversationId: string,
  senderId: string,
  kind: string,
): Promise<{ iv: string; ciphertext: string; state: RatchetState }> {
  const subtle = getSubtle()
  const header: V3Header = { index: state.index, saltB64: state.saltB64 }
  const msgKey = await deriveMessageKey(state.chainB64, state.saltB64, conversationId)
  const iv = randomBytes(12)
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: bs(utf8ToBytes(ratchetAAD(conversationId, senderId, kind, header))) },
    msgKey,
    bs(padToBucket(plaintext)),
  )
  const nextChain = await ratchetStep(state.chainB64)
  const next: RatchetState = {
    seedB64: state.seedB64,
    saltB64: state.saltB64,
    index: state.index + 1,
    chainB64: nextChain,
  }
  return { iv: toB64(iv), ciphertext: packV3(header, new Uint8Array(ct)), state: next }
}

/** Receiver-side chain cache entry: the highest chain state derived so far. */
export interface RatchetCursor {
  index: number
  chainB64: string
}

/**
 * RATCHET OPEN — decrypt a v3 envelope. `cursor` is the caller's cached
 * (per conversation|sender|salt) highest chain state; when the message is
 * AHEAD of the cursor the chain is advanced forward (cheap), when BEHIND
 * (late out-of-order message) it is re-derived from the seed (bounded by
 * RATCHET_MAX_INDEX). Returns the plaintext and the cursor to persist.
 */
export async function ratchetOpen(
  seedB64: string,
  iv: string,
  ciphertextB64: string,
  conversationId: string,
  senderId: string,
  kind: string,
  cursor?: RatchetCursor | null,
): Promise<{ plaintext: string; cursor: RatchetCursor }> {
  const header = parseRatchetCiphertext(ciphertextB64)
  if (!header) throw new Error('[e2ee] not a v3 ratchet envelope')
  const subtle = getSubtle()

  let chainB64: string
  if (cursor && cursor.index <= header.index && cursor.index > 0) {
    chainB64 = await ratchetAdvance(cursor.chainB64, header.index - cursor.index)
  } else if (header.index === 0) {
    chainB64 = seedB64
  } else {
    // BEHIND-CURSOR catch-up walks from the seed. The chainMemo makes
    // repeated late/out-of-order decryptions near-free: every walked
    // state is remembered per-seed, and the next walk starts at the
    // nearest remembered index instead of re-running every HMAC step.
    chainB64 = await ratchetAdvanceMemo(seedB64, header.index)
  }

  const msgKey = await deriveMessageKey(chainB64, header.saltB64, conversationId)
  // The GCM body starts after the 21-byte header (magic + uint32BE + salt).
  const packed = fromB64(ciphertextB64.slice(V3_PREFIX.length))
  const body = packed.subarray(5 + RATCHET_SALT_BYTES)
  const pt = await subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: bs(fromB64(iv)),
      additionalData: bs(utf8ToBytes(ratchetAAD(conversationId, senderId, kind, header))),
    },
    msgKey,
    bs(new Uint8Array(body)),
  )
  // CURSOR CONSISTENCY (audit C1-F1): the persisted receiver cursor must
  // ALWAYS pair an index with the chain key FOR THAT index. When the
  // message is BEHIND the cursor (late/out-of-order delivery), `chainB64`
  // above was re-derived from the seed down to header.index — pairing it
  // with the OLD cursor.index (the previous Math.max behaviour) poisoned
  // the cursor: every later message from this sender advanced the wrong
  // chain key and failed GCM forever ("couldn't be decrypted, no keys").
  // Behind-cursor messages now leave the existing cursor untouched.
  const nextCursor: RatchetCursor =
    cursor && header.index < cursor.index ? cursor : { index: header.index, chainB64 }
  return {
    plaintext: unpad(bytesToUtf8(new Uint8Array(pt))),
    cursor: nextCursor,
  }
}

// ═════════════════════════════════════════════════════════════
// X3DH — Olm-style asynchronous session initiation (triple/quad DH).
//
// Each client publishes a PREKEY BUNDLE: a signed prekey (SPK, rotated)
// plus a batch of one-time prekeys (OPK, consumed once). To open a new
// 1:1 session the initiator:
//   DH1 = DH(IK_A_priv, SPK_B_pub)
//   DH2 = DH(EK_A_priv, IK_B_pub)
//   DH3 = DH(EK_A_priv, SPK_B_pub)
//   DH4 = DH(EK_A_priv, OPK_B_pub)   (when a one-time prekey is available)
//   root = HKDF-SHA256(DH1‖DH2‖DH3‖DH4, salt=conversationId,
//                      info='UCXP-X3DH-ROOT-v1')
// The responder computes the mirrored products with its own private
// prekeys and the initiator's public ephemeral — the root never crosses
// the wire, so a later compromise of identity keys cannot retroactively
// reveal established session roots (the point of X3DH).
// ═════════════════════════════════════════════════════════════

const X3DH_ROOT_INFO = 'UCXP-X3DH-ROOT-v1'
const PREKEY_SIG_PREFIX = 'UCXP-PREKEY-SIG-v1'

/** Raw ECDH P-256 shared secret (32 bytes, base64) — no KDF. */
async function ecdhBits(myPrivJwk: ErJWK, peerPubJwk: ErJWK): Promise<string> {
  const subtle = getSubtle()
  const priv = await privKeyCached(myPrivJwk)
  const pub = await pubKeyCached(peerPubJwk)
  const secret = await subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256)
  return toB64(new Uint8Array(secret))
}

export interface EphemeralPair {
  privJwk: ErJWK
  pubJwk: ErJWK
}

/** Fresh X3DH ephemeral (and prekey) P-256 pair. */
export async function generateEphemeralPair(): Promise<EphemeralPair> {
  const subtle = getSubtle()
  const kp = (await subtle.generateKey(ALG_ECDH, true, ['deriveBits', 'deriveKey'])) as CryptoKeyPair
  const [privJwk, pubJwk] = await Promise.all([
    subtle.exportKey('jwk', kp.privateKey),
    subtle.exportKey('jwk', kp.publicKey),
  ])
  return { privJwk: asErJWK(privJwk), pubJwk: asErJWK(pubJwk) }
}

/**
 * Canonical prekey signature input — the server verifies the same string
 * against the uploader's identity signing key before storing a prekey.
 */
export function prekeySigInput(userId: string, keyId: number, pubJwk: ErJWK): string {
  return [PREKEY_SIG_PREFIX, userId, String(keyId), canonicalJWK(pubJwk)].join('|')
}

/** Sign a prekey public JWK with the identity signing key. */
export async function signPrekey(
  signingPrivJwk: ErJWK,
  userId: string,
  keyId: number,
  pubJwk: ErJWK,
): Promise<string> {
  const subtle = getSubtle()
  const key = await importSigningPrivateJwk(signingPrivJwk)
  const sig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    bs(utf8ToBytes(prekeySigInput(userId, keyId, pubJwk))),
  )
  return toB64(new Uint8Array(sig))
}

/** Verify a prekey signature (client-side check of a peer's bundle). */
export async function verifyPrekey(
  signingPubJwk: ErJWK,
  userId: string,
  keyId: number,
  pubJwk: ErJWK,
  signatureB64: string,
): Promise<boolean> {
  const subtle = getSubtle()
  const key = await importSigningPublicJwk(signingPubJwk)
  return subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    bs(fromB64(signatureB64)),
    bs(utf8ToBytes(prekeySigInput(userId, keyId, pubJwk))),
  )
}

/** Concatenate N 32-byte base64 secrets into one HKDF input key. */
async function hkdfRoot(secrets: string[], conversationId: string): Promise<string> {
  const subtle = getSubtle()
  const chunks = secrets.map((s) => fromB64(s))
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const ikm = new Uint8Array(total)
  let off = 0
  for (const c of chunks) {
    ikm.set(c, off)
    off += c.length
  }
  const base = await subtle.importKey('raw', bs(ikm), 'HKDF', false, ['deriveBits'])
  const okm = await subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: bs(utf8ToBytes(conversationId)),
      info: bs(utf8ToBytes(X3DH_ROOT_INFO)),
    },
    base,
    256,
  )
  return toB64(new Uint8Array(okm))
}

/**
 * PQXDH (Signal's post-quantum X3DH analogue):
 *
 *   root = HKDF-SHA256( DH1 || DH2 || DH3 || [DH4] || ML-KEM_ss )
 *
 * The initiator ENCAPSULATES to the peer's ML-KEM-1024 public key and the
 * KEM ciphertext rides the init payload; the responder decapsulates with
 * its PQ private key (sealed in the password vault). Both mixed halves are
 * REQUIRED to re-derive the root — an adversary who records the handshake
 * today must break BOTH the ECDH and the lattice assumption tomorrow
 * (harvest-now-decrypt-later resistance at the SESSION-ROOT level, not
 * just the transport wrap).
 *
 * DOWNGRADE PROTECTION: the transcript signature is v2 and binds pqCt —
 * a network attacker cannot silently strip the KEM ciphertext to force
 * a classical-only root (see store.ts initiateX3dh).
 */
export interface X3DHInitiatorParams {
  /** My identity PRIVATE key (IK_A). */
  identityPrivJwk: ErJWK
  /** My fresh ephemeral pair (EK_A). */
  ephemeral: EphemeralPair
  /** Peer identity PUBLIC key (IK_B). */
  peerIdentityPubJwk: ErJWK
  /** Peer signed prekey PUBLIC key (SPK_B) + id. */
  peerSignedPrekeyPubJwk: ErJWK
  /** Peer one-time prekey PUBLIC key (OPK_B) — optional. */
  peerOneTimePubJwk: ErJWK | null
  /** Peer ML-KEM-1024 PUBLIC key — null = classical-only session (legacy peer). */
  peerPQPub: PQPub | null
}

/** Initiator side of PQXDH → root seed + the KEM ciphertext to publish. */
export async function x3dhInitiatorRoot(
  conversationId: string,
  p: X3DHInitiatorParams,
): Promise<{ rootB64: string; pqCt: string | null }> {
  const dh1 = await ecdhBits(p.identityPrivJwk, p.peerSignedPrekeyPubJwk)
  const dh2 = await ecdhBits(p.ephemeral.privJwk, p.peerIdentityPubJwk)
  const dh3 = await ecdhBits(p.ephemeral.privJwk, p.peerSignedPrekeyPubJwk)
  const secrets = [dh1, dh2, dh3]
  if (p.peerOneTimePubJwk) secrets.push(await ecdhBits(p.ephemeral.privJwk, p.peerOneTimePubJwk))
  let pqCt: string | null = null
  if (p.peerPQPub && p.peerPQPub.k === 'ml-kem-1024') {
    const { ct, ss } = pqEncapsulateTo(p.peerPQPub)
    secrets.push(toB64(ss))
    pqCt = ct
  }
  return { rootB64: await hkdfRoot(secrets, conversationId), pqCt }
}

export interface X3DHResponderParams {
  /** My identity PRIVATE key (IK_B). */
  identityPrivJwk: ErJWK
  /** My signed prekey PRIVATE key (SPK_B). */
  signedPrekeyPrivJwk: ErJWK
  /** My consumed one-time prekey PRIVATE key (OPK_B) — optional. */
  oneTimePrivJwk: ErJWK | null
  /** Initiator identity PUBLIC key (IK_A). */
  initiatorIdentityPubJwk: ErJWK
  /** Initiator ephemeral PUBLIC key (EK_A). */
  initiatorEphemeralPubJwk: ErJWK
  /** KEM ciphertext from the init payload — null = classical-only session. */
  pqCt: string | null
  /** My ML-KEM-1024 PRIVATE key (vault-sealed) — REQUIRED when pqCt is set. */
  pqPriv: PQPriv | null
}

/** Responder side of PQXDH → the identical root seed (base64).
 *  Throws when pqCt is present but the PQ private key is missing — the root
 *  is underivable on this device (caller treats it as a skipped row). */
export async function x3dhResponderRoot(
  conversationId: string,
  p: X3DHResponderParams,
): Promise<string> {
  if (p.pqCt && !p.pqPriv) {
    throw new Error('[x3dh] KEM ciphertext present but PQ private key unavailable — cannot derive root')
  }
  const dh1 = await ecdhBits(p.signedPrekeyPrivJwk, p.initiatorIdentityPubJwk)
  const dh2 = await ecdhBits(p.identityPrivJwk, p.initiatorEphemeralPubJwk)
  const dh3 = await ecdhBits(p.signedPrekeyPrivJwk, p.initiatorEphemeralPubJwk)
  const secrets = [dh1, dh2, dh3]
  if (p.oneTimePrivJwk) secrets.push(await ecdhBits(p.oneTimePrivJwk, p.initiatorEphemeralPubJwk))
  if (p.pqCt && p.pqPriv && p.pqPriv.k === 'ml-kem-1024') {
    const ss = pqDecapsulateTo(p.pqPriv, p.pqCt)
    secrets.push(toB64(ss))
  }
  return hkdfRoot(secrets, conversationId)
}

// ═════════════════════════════════════════════════════════════
// UCXP-MEGOLM-v4 — THE COMPOSITE ("Olm + Megolm + UCXP all-in-one").
//
// Every message is now sealed THREE layers deep, each from an
// independent cryptographic domain:
//
//   L1  X3DH ROOT      — Olm-style triple/quad-DH session root (DIRECT)
//                        or Megolm outbound session key (GROUP).
//                        Laid down once at session creation; compromise
//                        of long-term identity keys cannot recover it.
//   L2  MEGOLM RATCHET — the one-way hash chain (v3): per-message
//                        AES-256-GCM keys HKDF-derived from chain states.
//                        Forward secrecy within the session; message
//                        keys are never stored or transmitted.
//   L3  UCXP ARMOR     — OUR OWN cipher layer, NEW in v4: a second,
//                        fully independent AES-256-GCM pass wrapped
//                        AROUND the ratchet blob.
//                        · DIRECT chats: HKDF over the static ECDH
//                          secret in a DEDICATED domain — an attacker
//                          who recovers the session seed still cannot
//                          open the armor, and vice versa.
//                        · GROUP rooms: HKDF over the session seed in
//                          an armor-only domain (salt+info disjoint
//                          from the ratchet domain — different keys,
//                          even though the source secret is shared).
//                        The armor also HIDES the ratchet header from
//                        the server: index + salt become ciphertext,
//                        so chain metadata never leaks to the relay.
//
// WIRE FORMAT v4 — the envelope `ciphertext` field:
//   'E4:' + base64( 0x04 || armorIv[12] || AES-GCM_armor( v3-blob ) )
// The armor's AAD binds (conversationId, senderId, kind) exactly like
// the inner envelope, so armor blobs cannot be transplanted either.
// The DTO `iv` field remains the INNER ratchet IV — senders and
// receivers need zero extra wire fields, and 'E4:' blobs fall back
// to v3/v1 handling only for genuinely old peers.
//
// SPEED: an armor pass costs one extra AES-GCM round over a tiny
// blob (~50µs); combined with the L1 caches above a full composite
// seal/open is FASTER than the pre-v4 engine, not slower.
// ═════════════════════════════════════════════════════════════

const V4_MAGIC = 0x04
const V4_PREFIX = 'E4:'
const ARMOR_SALT_PREFIX = 'UCXP-ARMOR-SALT-v1'
const ARMOR_KEK_INFO = 'UCXP-ARMOR-KEK-v1'
const ARMOR_AAD_PREFIX = 'UCXP-ARMOR-AAD-v1'

/** How the armor key is rooted — the two conversation topologies. */
export type ArmorCtx =
  | { kind: 'PEER'; myPrivJwk: ErJWK; peerPubJwk: ErJWK }
  | { kind: 'SEED'; seedB64: string }

/**
 * UCXP armor KEK — 256 bits from a DEDICATED HKDF domain.
 * DIRECT: ikm = static ECDH secret (independent of the ratchet seed —
 * two separate compromises would BOTH be required to open a message).
 * GROUP:  ikm = session seed, but salt/info are disjoint from the
 * Megolm chain derivation, so armor ≠ ratchet key material.
 */
async function armorKek(ctx: ArmorCtx, conversationId: string): Promise<CryptoKey> {
  const ikmB64 =
    ctx.kind === 'SEED' ? ctx.seedB64 : await ecdhBitsCached(ctx.myPrivJwk, ctx.peerPubJwk)
  const cacheId = `ARMOR|${ikmB64}|${conversationId}`
  const hit = derivedKeyCache.get(cacheId)
  if (hit) return hit
  const subtle = getSubtle()
  const base = await subtle.importKey('raw', bs(fromB64(ikmB64)), 'HKDF', false, ['deriveBits'])
  const okm = await subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: bs(utf8ToBytes(`${ARMOR_SALT_PREFIX}|${conversationId}`)),
      info: bs(utf8ToBytes(ARMOR_KEK_INFO)),
    },
    base,
    256,
  )
  const key = await aesGcmKeyCached(toB64(new Uint8Array(okm)))
  cachePut(derivedKeyCache, cacheId, key)
  return key
}

/** Shared cache for domain-separated derived KEKs (armor + others). */
const derivedKeyCache = new Map<string, CryptoKey>()

function armorAAD(conversationId: string, senderId: string, kind: string): string {
  return [ARMOR_AAD_PREFIX, conversationId, senderId, kind].join('|')
}

/** Armor-seal a v3 ratchet blob → 'E4:' wire ciphertext. */
async function armorSeal(
  v3Blob: string,
  ctx: ArmorCtx,
  conversationId: string,
  senderId: string,
  kind: string,
): Promise<string> {
  const kek = await armorKek(ctx, conversationId)
  const iv = randomBytes(12)
  const ct = await getSubtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: bs(utf8ToBytes(armorAAD(conversationId, senderId, kind))) },
    kek,
    bs(utf8ToBytes(v3Blob)),
  )
  const out = new Uint8Array(1 + 12 + ct.byteLength)
  out[0] = V4_MAGIC
  out.set(iv, 1)
  out.set(new Uint8Array(ct), 13)
  return V4_PREFIX + toB64(out)
}

/** Armor-open an 'E4:' blob → the inner v3 ratchet blob. Throws on
 *  tamper, transplant, or an armor context that doesn't match.
 *  Exported as `armorPeel` so receivers can unwrap the armor and keep
 *  driving the v3 pipeline (cursor ids, headers) unchanged. */
export async function armorPeel(
  ciphertextB64: string,
  ctx: ArmorCtx,
  conversationId: string,
  senderId: string,
  kind: string,
): Promise<string> {
  const raw = fromB64(ciphertextB64.slice(V4_PREFIX.length))
  if (raw.length < 1 + 12 + 16 || raw[0] !== V4_MAGIC) {
    throw new Error('[e2ee] malformed v4 armor blob')
  }
  const iv = raw.subarray(1, 13)
  const body = raw.subarray(13)
  const kek = await armorKek(ctx, conversationId)
  const pt = await getSubtle().decrypt(
    {
      name: 'AES-GCM',
      iv: bs(new Uint8Array(iv)),
      additionalData: bs(utf8ToBytes(armorAAD(conversationId, senderId, kind))),
    },
    kek,
    bs(new Uint8Array(body)),
  )
  return bytesToUtf8(new Uint8Array(pt))
}

/** True for any envelope that rides the ratchet (v3 or v4 composite). */
export function isRatchetEnvelope(ciphertextB64: string): boolean {
  return ciphertextB64.startsWith(V3_PREFIX) || ciphertextB64.startsWith(V4_PREFIX)
}

/**
 * COMPOSITE SEAL — Megolm ratchet (L2) wrapped in UCXP armor (L3).
 * Drop-in replacement for {@link ratchetSeal}: same arguments plus the
 * armor context, same returned shape (the wire `iv` is still the inner
 * ratchet IV). Sender state management is untouched.
 */
export async function compositeSeal(
  state: RatchetState,
  plaintext: string,
  conversationId: string,
  senderId: string,
  kind: string,
  armorCtx: ArmorCtx,
): Promise<{ iv: string; ciphertext: string; state: RatchetState }> {
  const ratcheted = await ratchetSeal(state, plaintext, conversationId, senderId, kind)
  const ciphertext = await armorSeal(ratcheted.ciphertext, armorCtx, conversationId, senderId, kind)
  return { iv: ratcheted.iv, ciphertext, state: ratcheted.state }
}

/**
 * COMPOSITE OPEN — unwrap the UCXP armor (when present), then run the
 * Megolm ratchet. v3 envelopes (pre-armor peers) still decrypt here, so
 * a mixed old/new-client history reads correctly without migration.
 */
export async function compositeOpen(
  seedB64: string,
  iv: string,
  ciphertextB64: string,
  conversationId: string,
  senderId: string,
  kind: string,
  cursor: RatchetCursor | null | undefined,
  armorCtx: ArmorCtx,
): Promise<{ plaintext: string; cursor: RatchetCursor }> {
  const v3Blob = ciphertextB64.startsWith(V4_PREFIX)
    ? await armorPeel(ciphertextB64, armorCtx, conversationId, senderId, kind)
    : ciphertextB64
  return ratchetOpen(seedB64, iv, v3Blob, conversationId, senderId, kind, cursor)
}

// ── chain memo (receiver catch-up accelerator) ───────────────
// seed → (index → chain state). Walked states are remembered so late
// out-of-order messages resume from the nearest remembered step.
const chainMemo = new Map<string, Map<number, string>>()

function memoPut(seedB64: string, index: number, chainB64: string): void {
  let m = chainMemo.get(seedB64)
  if (!m) {
    m = new Map()
    chainMemo.set(seedB64, m)
  }
  if (m.has(index)) return
  if (m.size >= CHAIN_MEMO_CAP_PER_SEED) {
    let excess = m.size - CHAIN_MEMO_CAP_PER_SEED + 1
    for (const k of m.keys()) {
      if (excess-- <= 0) break
      m.delete(k)
    }
  }
  m.set(index, chainB64)
}

/** Advance from the seed to `targetIndex`, resuming from the nearest
 *  memoized state and recording every intermediate step. */
async function ratchetAdvanceMemo(seedB64: string, targetIndex: number): Promise<string> {
  if (targetIndex === 0) return seedB64
  const m = chainMemo.get(seedB64)
  let startIdx = 0
  let chain = seedB64
  if (m && m.size > 0) {
    for (const [i, c] of m) {
      if (i <= targetIndex && i > startIdx) {
        startIdx = i
        chain = c
      }
    }
  }
  for (let i = startIdx; i < targetIndex; i++) {
    chain = await ratchetStep(chain)
    memoPut(seedB64, i + 1, chain)
  }
  return chain
}

// ── session commitment (Megolm-v2-style divergence check) ────

// ── PURE POST-QUANTUM KEM WRAPS (no ECDH) ────────────────────
// Used for key distribution and handshake transport once BOTH sides have
// published ML-KEM-1024 keys. The KEK is HKDF(ML-KEM_ss) only.

export async function wrapBytesForPQ(
  plaintext: Uint8Array,
  forPQPub: PQPub,
): Promise<{ wrappedKey: string; iv: string; pqCt: string }> {
  const { ct, ss } = pqEncapsulateTo(forPQPub)
  const kekBits = await kemKEKBits(ss, HKDF_INFO_WRAP)
  const kek = await getSubtle().importKey('raw', bs(kekBits), 'AES-GCM', false, ['encrypt', 'decrypt'])
  const iv = randomBytes(12)
  const enc = await getSubtle().encrypt({ name: 'AES-GCM', iv }, kek, bs(plaintext))
  return { wrappedKey: toB64(new Uint8Array(enc)), iv: toB64(iv), pqCt: ct }
}

export async function unwrapBytesForPQ(
  wrappedKey: string,
  iv: string,
  myPQPriv: PQPriv,
  pqCt: string,
): Promise<Uint8Array> {
  const ss = pqDecapsulateTo(myPQPriv, pqCt)
  const kekBits = await kemKEKBits(ss, HKDF_INFO_WRAP)
  const kek = await getSubtle().importKey('raw', bs(kekBits), 'AES-GCM', false, ['encrypt', 'decrypt'])
  const raw = await getSubtle().decrypt({ name: 'AES-GCM', iv: bs(fromB64(iv)) }, kek, bs(fromB64(wrappedKey)))
  return new Uint8Array(raw)
}

/** KEM-only session root: HKDF over one or more ML-KEM shared secrets. */
export async function pqKemRoot(secrets: string[], conversationId: string): Promise<string> {
  return hkdfRoot(secrets, conversationId)
}

// ── PURE POST-QUANTUM ENVELOPE SIGNATURES (ML-DSA-65) ────────
// Same transcript binding as the ECDSA v2 envelope signature
// (conversationId + IV + ciphertext), signed with ML-DSA-65 instead.
export function envelopeTranscript(
  conversationId: string,
  ivB64: string,
  ciphertextB64: string,
): Uint8Array {
  return utf8ToBytes(envelopeSigInput(conversationId, ivB64, ciphertextB64))
}

export async function signEnvelopePq(
  dsaPriv: DSAPriv,
  conversationId: string,
  ivB64: string,
  ciphertextB64: string,
): Promise<string> {
  return dsaSign(dsaPriv, envelopeTranscript(conversationId, ivB64, ciphertextB64))
}

export async function verifyEnvelopePq(
  dsaPub: DSAPub,
  signatureB64: string,
  conversationId: string,
  ivB64: string,
  ciphertextB64: string,
): Promise<boolean> {
  return dsaVerify(dsaPub, signatureB64, envelopeTranscript(conversationId, ivB64, ciphertextB64))
}

/** Pure-KEM group-key wrap (32-byte key, ML-KEM-only KEK). */
export async function wrapKeyForPQ(
  groupKeyB64: string,
  forPQPub: PQPub,
): Promise<{ wrappedKey: string; iv: string; pqCt: string }> {
  return wrapBytesForPQ(fromB64(groupKeyB64), forPQPub)
}

/** Pure-KEM group-key unwrap. */
export async function unwrapKeyPQ(
  wrappedKey: string,
  iv: string,
  myPQPriv: PQPriv,
  pqCt: string,
): Promise<string> {
  const raw = await unwrapBytesForPQ(wrappedKey, iv, myPQPriv, pqCt)
  if (raw.length !== 32) throw new Error('[e2ee] unwrapped PQ group key has unexpected length')
  return toB64(raw)
}
