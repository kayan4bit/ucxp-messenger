// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — ML-DSA-65 SIGNATURE LAYER (FIPS 204).
// Pure post-quantum signatures for envelopes, prekeys and handshake
// transcripts. The private key lives ONLY inside the sealed device
// vault; the public half is published with the account.
//
// Wire shapes (JSON, base64 payload):
//   DSAPub  { k:'ml-dsa-65', pk:<base64 1952 bytes> }
//   DSAPriv { k:'ml-dsa-65', sk:<base64 4032 bytes> }
//   signature: base64(3309 bytes)
// ─────────────────────────────────────────────────────────────

import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'

export interface DSAPub {
  k: 'ml-dsa-65'
  pk: string
}

export interface DSAPriv {
  k: 'ml-dsa-65'
  sk: string
}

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

const DSA_PK_B64_LEN = 2608 // ceil(1952/3)*4
const DSA_SK_B64_LEN = 5376 // ceil(4032/3)*4
const DSA_SIG_B64_LEN = 4412 // ceil(3309/3)*4

export function isValidDSAPub(v: unknown): v is DSAPub {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return (
    o.k === 'ml-dsa-65' &&
    typeof o.pk === 'string' &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(o.pk) &&
    o.pk.length >= DSA_PK_B64_LEN - 4 &&
    o.pk.length <= DSA_PK_B64_LEN
  )
}

export function isValidDSAPriv(v: unknown): v is DSAPriv {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return (
    o.k === 'ml-dsa-65' &&
    typeof o.sk === 'string' &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(o.sk) &&
    o.sk.length >= DSA_SK_B64_LEN - 8 &&
    o.sk.length <= DSA_SK_B64_LEN
  )
}

export function parseDSAPub(raw: string | null | undefined): DSAPub | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as unknown
    return isValidDSAPub(v) ? v : null
  } catch {
    return null
  }
}

export function generateDSAKeyPair(): { pub: DSAPub; priv: DSAPriv } {
  const { publicKey, secretKey } = ml_dsa65.keygen()
  return {
    pub: { k: 'ml-dsa-65', pk: toB64(publicKey) },
    priv: { k: 'ml-dsa-65', sk: toB64(secretKey) },
  }
}

/** Sign arbitrary bytes (the caller builds the domain-separated transcript). */
export function dsaSign(priv: DSAPriv, message: Uint8Array): string {
  if (!isValidDSAPriv(priv)) throw new Error('[dsa] invalid signing key')
  const sig = ml_dsa65.sign(message, fromB64(priv.sk))
  return toB64(sig)
}

/** Verify a signature; returns false on any malformed input (never throws). */
export function dsaVerify(pub: DSAPub, signatureB64: string, message: Uint8Array): boolean {
  try {
    if (!isValidDSAPub(pub)) return false
    if (typeof signatureB64 !== 'string' || signatureB64.length === 0) return false
    if (signatureB64.length > DSA_SIG_B64_LEN + 8) return false
    return ml_dsa65.verify(fromB64(signatureB64), message, fromB64(pub.pk))
  } catch {
    return false
  }
}
