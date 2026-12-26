// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — ZERO-KNOWLEDGE RECOVERY KIT (BIP-39).
// BROWSER ONLY: no 'server-only', no node imports.
//
// A 24-word BIP-39 recovery phrase (256-bit entropy, real BIP-39
// checksummed wordlist) generated client-side with the CSPRNG. The
// phrase NEVER crosses the wire in any form. Two independent
// derivations happen in the browser:
//
//   1. WRAP KEY — PBKDF2-SHA256(phrase, wrapSalt, 600k) → AES-256-GCM
//      seal over the full E2EE key bundle {identity, signing, PQ}.
//      Only the sealed blob (recoveryWrapBlob) + salt are uploaded.
//   2. VERIFIER — SHA-256(PBKDF2-SHA256(phrase, verifierSalt, 600k)).
//      This 32-byte FINGERPRINT is what the server stores
//      (recoveryVerifier); presenting the same fingerprint later is
//      proof-of-possession the server can check WITHOUT any ability
//      to reconstruct the phrase (the KDF is one-way, and the
//      wrap-secret and verifier-secret are domain-separated with
//      different salts).
//
// Reset flow (see /api/auth/reset): prove possession (fingerprint) →
// receive a single-use hashed reset token → submit new password +
// re-sealed vault + (kept) recovery wrap. The server rotates the
// scrypt hash, the vault, and revokes every live session.
// ─────────────────────────────────────────────────────────────

import { generateMnemonic, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import type { ErJWK } from '@/lib/contracts'
import type { PQPub, PQPriv } from '@/lib/e2ee/pq'
import { toB64, fromB64, utf8ToBytes, bytesToUtf8 } from '@/lib/e2ee/core'

/** The full E2EE key bundle sealed inside the recovery wrap. */
export interface RecoveryPayload {
  v: 2
  identityPrivJwk: ErJWK
  signingPrivJwk: ErJWK
  pqPub: PQPub | null
  pqPriv: PQPriv | null
}

interface WrapEnvelope {
  v: number
  iv: string
  ct: string
}

const PBKDF2_ITERATIONS = 600_000
const SALT_BYTES = 16
const IV_BYTES = 12
const DOMAIN_WRAP = 'UCXP-RECOVERY-WRAP-v1'
const DOMAIN_VERIFIER = 'UCXP-RECOVERY-VERIFIER-v1'

function subtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c?.subtle) throw new Error('[recovery] WebCrypto unavailable — needs a secure context')
  return c.subtle
}

function bs(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return b as unknown as Uint8Array<ArrayBuffer>
}

function randomSaltB64(): string {
  const out = new Uint8Array(SALT_BYTES)
  globalThis.crypto.getRandomValues(out)
  return toB64(out)
}

/** BIP-39 normalization: collapse whitespace, lowercase — typed phrases
 *  with stray capitals/double spaces still validate. */
export function normalizePhrase(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** Generate a fresh 24-word BIP-39 phrase (256-bit entropy). */
export function generateRecoveryPhrase(): string {
  return generateMnemonic(wordlist, 256)
}

/** Strict BIP-39 checksum validation of a normalized phrase. */
export function isValidRecoveryPhrase(phrase: string): boolean {
  try {
    return validateMnemonic(normalizePhrase(phrase), wordlist)
  } catch {
    return false
  }
}

/** AUDIT FIX (AUD-015): the domain label is mixed INTO the PBKDF2 salt —
 *  previously the parameter was dead and the wrap/verifier separation relied
 *  solely on the salts being independently random (a future caller reusing
 *  one salt for both purposes would have silently derived identical keys). */
async function pbkdf2Bits(phrase: string, saltB64: string, domain: string): Promise<Uint8Array> {
  const base = await subtle().importKey('raw', bs(utf8ToBytes(phrase)), 'PBKDF2', false, ['deriveBits'])
  const salted = new Uint8Array(fromB64(saltB64).length + domain.length)
  salted.set(fromB64(saltB64), 0)
  salted.set(utf8ToBytes(domain), fromB64(saltB64).length)
  return new Uint8Array(
    await subtle().deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: bs(salted), iterations: PBKDF2_ITERATIONS },
      base,
      256,
    ),
  )
}

// PUBLIC API is async-key-based; domain label keeps wrap/verifier split.

async function deriveWrapKey(phrase: string, saltB64: string): Promise<CryptoKey> {
  const bits = await pbkdf2Bits(phrase, saltB64, DOMAIN_WRAP)
  // TYPE FIX: importKey needs a BufferSource; bs() narrows the generic
  // Uint8Array<ArrayBufferLike> to the ArrayBuffer-backed view it is.
  return subtle().importKey('raw', bs(bits), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** The verifier fingerprint the SERVER stores — a 32-byte SHA-256 over a
 *  domain-separated derivation of the phrase. hex. */
export async function recoveryVerifier(phrase: string, verifierSaltB64: string): Promise<string> {
  const bits = await pbkdf2Bits(phrase, verifierSaltB64, DOMAIN_VERIFIER)
  const h = await subtle().digest('SHA-256', bs(bits))
  return toHex(new Uint8Array(h))
}

function toHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

// ── seal / unseal the key bundle ─────────────────────────────

export async function packRecoveryKit(
  phrase: string,
  payload: RecoveryPayload,
): Promise<{ blob: string; salt: string }> {
  const salt = randomSaltB64()
  const key = await deriveWrapKey(phrase, salt)
  const iv = new Uint8Array(IV_BYTES)
  globalThis.crypto.getRandomValues(iv)
  // GCM AAD binds the KDF domain into the tag — tamper-evidence for the
  // persisted envelope parameters.
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv: bs(iv), additionalData: bs(utf8ToBytes(DOMAIN_WRAP)) },
    key,
    bs(utf8ToBytes(JSON.stringify(payload))),
  )
  const env: WrapEnvelope = { v: 2, iv: toB64(iv), ct: toB64(new Uint8Array(ct)) }
  return { blob: toB64(utf8ToBytes(JSON.stringify(env))), salt }
}

export async function unpackRecoveryKit(
  phrase: string,
  blob: string,
  salt: string,
): Promise<RecoveryPayload> {
  const env = JSON.parse(bytesToUtf8(fromB64(blob))) as Partial<WrapEnvelope>
  if (typeof env.iv !== 'string' || typeof env.ct !== 'string') {
    throw new Error('[recovery] kit blob is malformed')
  }
  const key = await deriveWrapKey(phrase, salt)
  let pt: ArrayBuffer
  try {
    pt = await subtle().decrypt(
      { name: 'AES-GCM', iv: bs(fromB64(env.iv)), additionalData: bs(utf8ToBytes(DOMAIN_WRAP)) },
      key,
      bs(fromB64(env.ct)),
    )
  } catch {
    // Pre-AAD fallback (first-generation kits) — still fully authenticated.
    pt = await subtle().decrypt({ name: 'AES-GCM', iv: bs(fromB64(env.iv)) }, key, bs(fromB64(env.ct)))
  }
  const payload = JSON.parse(bytesToUtf8(new Uint8Array(pt))) as Partial<RecoveryPayload>
  if (!payload.identityPrivJwk || !payload.signingPrivJwk) {
    throw new Error('[recovery] kit payload is missing private keys')
  }
  return {
    v: 2,
    identityPrivJwk: payload.identityPrivJwk,
    signingPrivJwk: payload.signingPrivJwk,
    pqPub: payload.pqPub ?? null,
    pqPriv: payload.pqPriv ?? null,
  }
}

/** Everything the settings "save recovery kit" request needs:
 *  sealed wrap + verifier + salts — zero phrase-derived key material
 *  outside the browser. */
export async function buildRecoveryRegistration(
  phrase: string,
  payload: RecoveryPayload,
): Promise<{
  recoveryWrapBlob: string
  recoveryWrapSalt: string
  recoveryVerifier: string
  recoveryVerifierSalt: string
}> {
  const verifierSalt = randomSaltB64()
  const packed = await packRecoveryKit(phrase, payload)
  return {
    recoveryWrapBlob: packed.blob,
    recoveryWrapSalt: packed.salt,
    recoveryVerifier: await recoveryVerifier(phrase, verifierSalt),
    recoveryVerifierSalt: verifierSalt,
  }
}

// ── DURESS PIN (zero-knowledge, same construction) ───────────

export async function duressVerifier(pin: string, saltB64: string): Promise<string> {
  const base = await subtle().importKey('raw', bs(utf8ToBytes(pin)), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(
    await subtle().deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: bs(fromB64(saltB64)), iterations: PBKDF2_ITERATIONS },
      base,
      256,
    ),
  )
  const h = await subtle().digest('SHA-256', bits)
  return toHex(new Uint8Array(h))
}

export function newSalt(): string {
  return randomSaltB64()
}
