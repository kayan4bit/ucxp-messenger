// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — browser key vault (SSSS-style).
// BROWSER ONLY: no node imports, no 'server-only' import.
//
// Matrix analogue: SSSS (Secure Secret Storage and Sharing). The
// private identity keys are sealed at rest under a key derived from
// the user's login password:
//   PBKDF2-SHA256(password, salt=16 random bytes, 600000 iters)
//     → AES-256-GCM over JSON {identityPrivJwk, signingPrivJwk}
// The encrypted blob (plus its salt) is what the server stores, so a
// user can restore their identity on a new device by re-entering the
// password — without the server ever learning either.
//
// DEVICE-LOCAL PERSISTENCE (audit F-1/F-2): the UNSEALED vault is never
// written to web storage in plaintext. It is sealed under a device-local
// AES-256-GCM key that lives in IndexedDB as a NON-EXTRACTABLE CryptoKey,
// and only the sealed envelope goes to localStorage/sessionStorage. A
// passive read of web storage (XSS scraper, extension, stolen backup)
// now yields ciphertext, not identity keys. If IndexedDB is unavailable
// the code degrades gracefully to the legacy plaintext path rather than
// locking a real user out.
// ─────────────────────────────────────────────────────────────

import type { ErJWK } from '@/lib/contracts'
import { toB64, fromB64, utf8ToBytes, bytesToUtf8 } from './core'
import { isValidPQPub, isValidPQPriv } from './pq'
import type { PQPub, PQPriv } from './pq'
import { isValidDSAPub, isValidDSAPriv } from './pq-sig'
import type { DSAPub, DSAPriv } from './pq-sig'

/** Device-local representation of the unsealed vault. */
export interface Vault {
  identityPrivJwk: ErJWK
  signingPrivJwk: ErJWK
  /** Post-quantum ML-KEM-1024 halves (vault v2). Absent on pre-PQ vaults —
   *  the account can publish a PQ key later via the settings upgrade. */
  pqPub?: PQPub | null
  pqPriv?: PQPriv | null
  /** PURE POST-QUANTUM SIGNING — ML-DSA-65 halves (vault v3). */
  dsaPub?: DSAPub | null
  dsaPriv?: DSAPriv | null
  userId?: string
  savedAt: number
}

// PBKDF2-SHA256 600,000 iterations — OWASP 2024 password-storage floor.
// The envelope's persisted `iters` field keeps older 310k blobs readable.
const PBKDF2_ITERATIONS = 600_000
/** Legacy blobs sealed before the 600k upgrade keep working via env.iters. */
const LEGACY_PBKDF2_ITERATIONS = 310_000
const SALT_BYTES = 16
const IV_BYTES = 12
const BLOB_VERSION = 1

const VAULT_KEY = 'erkama.vault'
const VAULT_ENC_KEY = 'erkama.vault.enc'
const SESSION_TOKEN_KEY = 'erkama.session.enc'
const ROOMKEYS_KEY = 'erkama.roomkeys'
const VERIFIED_KEY = 'erkama.verified'

interface SealedPayload {
  identityPrivJwk: ErJWK
  signingPrivJwk: ErJWK
  /** Vault v2: PQ halves ride inside the same sealed envelope. */
  pqPub?: PQPub | null
  pqPriv?: PQPriv | null
  dsaPub?: DSAPub | null
  dsaPriv?: DSAPriv | null
}

interface BlobEnvelope {
  v: number
  iters: number
  iv: string
  ct: string
}

/** Lazy WebCrypto access (SSR-safe; importing this module never throws). */
function getSubtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c || !c.subtle) {
    throw new Error('[e2ee] Web Crypto API unavailable — the vault needs a browser secure context (https/localhost).')
  }
  return c.subtle
}

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n)
  globalThis.crypto.getRandomValues(out)
  return out
}

/**
 * TS ≥5.7 lib.dom narrows BufferSource to ArrayBufferView<ArrayBuffer>, while
 * core's helpers are declared with the spec signature `Uint8Array` (= <ArrayBufferLike>).
 * Every buffer we produce IS ArrayBuffer-backed, so this bridge is safe.
 */
function bs(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return b as unknown as Uint8Array<ArrayBuffer>
}

/** PBKDF2-SHA256 stretch of the password into an AES-256-GCM vault key. */
async function deriveVaultKey(password: string, saltB64: string, iterations: number): Promise<CryptoKey> {
  const subtle = getSubtle()
  const base = await subtle.importKey('raw', bs(utf8ToBytes(password)), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bs(fromB64(saltB64)), iterations },
    base,
    256,
  )
  return subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/**
 * Seal the private identity keys under `password`.
 * Returns the base64 blob (base64 of JSON {v:1, iters, iv, ct}) and the
 * base64 salt, ready for RegisterBody.vaultBlob / vaultSalt.
 */
export async function packVault(
  identityPrivJwk: ErJWK,
  signingPrivJwk: ErJWK,
  password: string,
  pq?: { pub: PQPub | null; priv: PQPriv | null },
  dsa?: { pub: DSAPub | null; priv: DSAPriv | null },
): Promise<{ blob: string; salt: string }> {
  const subtle = getSubtle()
  const salt = toB64(randomBytes(SALT_BYTES))
  const key = await deriveVaultKey(password, salt, PBKDF2_ITERATIONS)
  const iv = randomBytes(IV_BYTES)
  const payload: SealedPayload = {
    identityPrivJwk,
    signingPrivJwk,
    pqPub: pq?.pub ?? null,
    pqPriv: pq?.priv ?? null,
    dsaPub: dsa?.pub ?? null,
    dsaPriv: dsa?.priv ?? null,
  }
  // SECURITY (audit F-13): {v, iters} are GCM AAD — a server-side attacker
  // can no longer tamper with the KDF parameters without breaking the tag.
  const aad = bs(utf8ToBytes(`${BLOB_VERSION}|${PBKDF2_ITERATIONS}`))
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, bs(utf8ToBytes(JSON.stringify(payload))))
  const envelope: BlobEnvelope = {
    v: BLOB_VERSION,
    iters: PBKDF2_ITERATIONS,
    iv: toB64(iv),
    ct: toB64(new Uint8Array(ct)),
  }
  return { blob: toB64(utf8ToBytes(JSON.stringify(envelope))), salt }
}

/**
 * Unseal a vault blob with `password`. Throws when the password is wrong
 * (AES-GCM authentication failure → DOMException OperationError) or when
 * the blob is corrupt. The envelope's own `iters` field is honoured so
 * the iteration count can be raised in future versions without breaking
 * old blobs.
 */
export async function unpackVault(blob: string, salt: string, password: string): Promise<Vault> {
  const subtle = getSubtle()
  const env = JSON.parse(bytesToUtf8(fromB64(blob))) as Partial<BlobEnvelope>
  if (typeof env.iv !== 'string' || typeof env.ct !== 'string') {
    throw new Error('[e2ee] vault blob is malformed')
  }
  const iters = typeof env.iters === 'number' && env.iters > 0 ? env.iters : PBKDF2_ITERATIONS
  // SECURITY (hardening): clamp the attacker-controlled iteration count. The
  // blob (and `iters`) come from OUR server, but if the server DB is ever
  // tampered with, a huge value (client DoS via 10M iterations) or a tiny
  // one (offline brute-force acceleration) must both fail closed.
  const itersClamped = Math.min(Math.max(iters, 100_000), 2_000_000)
  const key = await deriveVaultKey(password, salt, itersClamped)
  // SECURITY (audit F-13): try the AAD-bound tag first (new blobs). Legacy
  // blobs (pre-binding) decrypt without AAD. Tampering with `iters` fails
  // BOTH paths — the key derivation itself depends on it — so the fallback
  // cannot be abused to downgrade the KDF for offline brute-force.
  const aad = bs(utf8ToBytes(`${typeof env.v === 'number' ? env.v : 1}|${itersClamped}`))
  let pt: ArrayBuffer
  try {
    pt = await subtle.decrypt({ name: 'AES-GCM', iv: bs(fromB64(env.iv)), additionalData: aad }, key, bs(fromB64(env.ct)))
  } catch {
    pt = await subtle.decrypt({ name: 'AES-GCM', iv: bs(fromB64(env.iv)) }, key, bs(fromB64(env.ct)))
  }
  const payload = JSON.parse(bytesToUtf8(new Uint8Array(pt))) as Partial<SealedPayload>
  if (!payload.identityPrivJwk || !payload.signingPrivJwk) {
    throw new Error('[e2ee] vault payload is missing private keys')
  }
  return {
    identityPrivJwk: payload.identityPrivJwk,
    signingPrivJwk: payload.signingPrivJwk,
    pqPub: payload.pqPub ?? null,
    pqPriv: payload.pqPriv ?? null,
    dsaPub: isValidDSAPub(payload.dsaPub) ? payload.dsaPub : null,
    dsaPriv: isValidDSAPriv(payload.dsaPriv) ? payload.dsaPriv : null,
    savedAt: Date.now(),
  }
}

// ── device-local persistence ─────────────────────────────────

/** Storage getters are wrapped: privacy modes / sandboxed iframes throw on access. */
function localStore(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function sessionStore(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

// ── DEVICE SEAL (audit F-1/F-2) ─────────────────────────────
// A non-extractable AES-256-GCM key generated on first use and stored in
// IndexedDB ('ucxp-device' db). Web storage only ever receives envelopes
// sealed under it. All failures degrade to null → callers fall back.

const DEVICE_DB_NAME = 'ucxp-device'
const DEVICE_STORE = 'keys'
const DEVICE_KEY_ID = 'device-seal'
let deviceKeyPromise: Promise<CryptoKey | null> | null = null

function openDeviceDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB
      if (!idb) return resolve(null)
      const req = idb.open(DEVICE_DB_NAME, 1)
      req.onupgradeneeded = () => {
        try {
          const db = req.result
          if (!db.objectStoreNames.contains(DEVICE_STORE)) db.createObjectStore(DEVICE_STORE)
        } catch {
          /* upgrade failure → error path resolves null */
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

function idbDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => resolve()
    tx.onabort = () => resolve()
  })
}

async function getDeviceKey(): Promise<CryptoKey | null> {
  if (!deviceKeyPromise) {
    deviceKeyPromise = (async () => {
      const db = await openDeviceDb()
      if (!db) return null
      try {
        const read = await new Promise<CryptoKey | null>((resolve) => {
          try {
            const tx = db.transaction(DEVICE_STORE, 'readonly')
            const req = tx.objectStore(DEVICE_STORE).get(DEVICE_KEY_ID)
            req.onsuccess = () => resolve((req.result as CryptoKey | undefined) ?? null)
            req.onerror = () => resolve(null)
          } catch {
            resolve(null)
          }
        })
        if (read) return read
        // First use on this device: generate a NON-EXTRACTABLE sealing key.
        // extractable:false means even in-context JS cannot serialise the
        // raw key material — it can only be used through the WebCrypto API.
        const key = await getSubtle().generateKey(
          { name: 'AES-GCM', length: 256 },
          false,
          ['encrypt', 'decrypt'],
        )
        const tx = db.transaction(DEVICE_STORE, 'readwrite')
        tx.objectStore(DEVICE_STORE).put(key, DEVICE_KEY_ID)
        await idbDone(tx)
        // Read-back: the transaction may still have aborted.
        const verify = await new Promise<CryptoKey | null>((resolve) => {
          try {
            const tx2 = db.transaction(DEVICE_STORE, 'readonly')
            const req = tx2.objectStore(DEVICE_STORE).get(DEVICE_KEY_ID)
            req.onsuccess = () => resolve((req.result as CryptoKey | undefined) ?? null)
            req.onerror = () => resolve(null)
          } catch {
            resolve(null)
          }
        })
        return verify
      } catch {
        return null
      }
    })()
  }
  return deviceKeyPromise
}

/** Seal any JSON string under the device key. Null = sealing unavailable. */
export async function sealDeviceJson(json: string): Promise<string | null> {
  try {
    const key = await getDeviceKey()
    if (!key) return null
    const iv = randomBytes(IV_BYTES)
    const ct = await getSubtle().encrypt({ name: 'AES-GCM', iv }, key, bs(utf8ToBytes(json)))
    return JSON.stringify({ v: 1, iv: toB64(iv), ct: toB64(new Uint8Array(ct)) })
  } catch {
    return null
  }
}

/** Unseal a device-sealed envelope. Null = wrong key / corrupt / unavailable. */
export async function unsealDeviceJson<T>(raw: string): Promise<T | null> {
  try {
    const key = await getDeviceKey()
    if (!key) return null
    const env = JSON.parse(raw) as { v?: number; iv?: string; ct?: string }
    if (typeof env.iv !== 'string' || typeof env.ct !== 'string') return null
    const pt = await getSubtle().decrypt({ name: 'AES-GCM', iv: bs(fromB64(env.iv)) }, key, bs(fromB64(env.ct)))
    return JSON.parse(bytesToUtf8(new Uint8Array(pt))) as T
  } catch {
    return null
  }
}

/** Remove the device-seal DB entirely (panic wipe). Best-effort. */
export function wipeDeviceSeal(): void {
  deviceKeyPromise = null
  try {
    const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB
    void idb?.deleteDatabase(DEVICE_DB_NAME)
  } catch {
    /* ignore */
  }
}

/**
 * Does a device-seal key EXIST (or can one be created)? Null means
 * IndexedDB/WebCrypto is unavailable THIS boot (private mode, quota,
 * sandboxed iframe) — callers must distinguish "cannot read because the
 * key is gone" from "cannot read because storage is merely unavailable".
 */
export async function hasDeviceKey(): Promise<boolean> {
  return (await getDeviceKey()) !== null
}

// ── SESSION TOKEN PERSISTENCE (reload-logout fix) ────────────
// SameSite=Lax cookies are not attached to fetches from cross-site
// iframes (the sandboxed preview panel) — the cookie existed but never
// travelled, so every reload landed on the sign-in screen. The session
// token is now ALSO persisted device-sealed and sent as a Bearer header,
// making auth work with or without cookies.
export function saveSessionToken(token: string): void {
  for (const store of [localStore(), sessionStore()]) {
    try {
      store?.removeItem(SESSION_TOKEN_KEY)
    } catch {
      /* ignore */
    }
  }
  const store = localStore()
  if (!store) return
  void (async () => {
    try {
      const sealed = await sealDeviceJson(JSON.stringify({ t: token, at: Date.now() }))
      if (sealed) store.setItem(SESSION_TOKEN_KEY, sealed)
    } catch {
      /* storage blocked — cookie auth still works */
    }
  })()
}

export async function loadSessionToken(): Promise<string | null> {
  for (const store of [localStore(), sessionStore()]) {
    try {
      const enc = store?.getItem(SESSION_TOKEN_KEY)
      if (!enc) continue
      const parsed = await unsealDeviceJson<{ t?: string; at?: number }>(enc)
      const token = typeof parsed?.t === 'string' ? parsed.t : null
      if (token) return token
    } catch {
      /* ignore */
    }
  }
  return null
}

export function clearSessionToken(): void {
  for (const store of [localStore(), sessionStore()]) {
    try {
      store?.removeItem(SESSION_TOKEN_KEY)
    } catch {
      /* ignore */
    }
  }
}

/**
 * Persist the vault — SEALED under the device key (audit F-1). The sealed
 * envelope goes to localStorage when `rememberMe`, else sessionStorage.
 * Any previous copy (sealed or legacy plaintext) in the *other* store is
 * removed so exactly one authoritative copy remains. Fire-and-forget: the
 * in-memory vault is already authoritative for the running session.
 */
export function saveVault(vault: Vault, rememberMe: boolean): void {
  const target = rememberMe ? localStore() : sessionStore()
  const other = rememberMe ? sessionStore() : localStore()
  // Kill every plaintext copy (legacy key) in BOTH stores immediately.
  for (const store of [localStore(), sessionStore()]) {
    try {
      store?.removeItem(VAULT_KEY)
    } catch {
      /* ignore */
    }
  }
  try {
    other?.removeItem(VAULT_ENC_KEY)
  } catch {
    /* ignore */
  }
  if (!target) return
  void (async () => {
    const json = JSON.stringify(vault)
    const sealed = await sealDeviceJson(json)
    try {
      if (sealed) {
        target.setItem(VAULT_ENC_KEY, sealed)
      } else {
        // IndexedDB unavailable (rare) — SECURITY (audit hardening): never
        // park a PLAINTEXT vault in localStorage (it survives browser exits
        // and disk forensics). Keep the remember-me convenience for the
        // session only: sessionStorage is cleared when the browser closes.
        sessionStore()?.setItem(VAULT_KEY, json)
      }
    } catch {
      /* storage blocked or full — vault simply stays in memory */
    }
  })()
}

/**
 * Load the vault: SEALED envelope first, then the legacy plaintext entry
 * (transparently migrated + deleted on read — audit F-1). The stored shape
 * is validated (both private JWKs present, numeric savedAt); any corruption,
 * tampering or absence yields null instead of throwing — callers treat null
 * as "no local identity, show unlock" (the server sealed blob + passphrase
 * always remain the recovery path).
 */
export async function loadVault(): Promise<Vault | null> {
  for (const store of [localStore(), sessionStore()]) {
    if (!store) continue
    // 1) Device-sealed envelope.
    const enc = store.getItem(VAULT_ENC_KEY)
    if (enc) {
      const unsealed = await unsealDeviceJson<unknown>(enc)
      if (unsealed && isVaultShape(unsealed)) {
        return {
          identityPrivJwk: unsealed.identityPrivJwk,
          signingPrivJwk: unsealed.signingPrivJwk,
          // AUDIT FIX (AUD-002): the PQ halves MUST ride the restore path —
          // dropping them made every hybrid-wrapped room key undecryptable
          // after a reload (silent classical downgrade + GCM failures).
          pqPub: isValidPQPub((unsealed as { pqPub?: unknown }).pqPub) ? (unsealed as { pqPub: PQPub }).pqPub : null,
          pqPriv: isValidPQPriv((unsealed as { pqPriv?: unknown }).pqPriv) ? (unsealed as { pqPriv: PQPriv }).pqPriv : null,
          // PURE POST-QUANTUM SIGNING — restore the ML-DSA-65 halves too.
          dsaPub: isValidDSAPub((unsealed as { dsaPub?: unknown }).dsaPub) ? (unsealed as { dsaPub: DSAPub }).dsaPub : null,
          dsaPriv: isValidDSAPriv((unsealed as { dsaPriv?: unknown }).dsaPriv) ? (unsealed as { dsaPriv: DSAPriv }).dsaPriv : null,
          userId: unsealed.userId,
          savedAt: unsealed.savedAt,
        }
      }
      // Unreadable envelope. ONLY discard it when the device key actually
      // EXISTS but the ciphertext failed (real rotation/tamper). BUGFIX
      // (reload-logout): when IndexedDB was merely UNAVAILABLE this boot
      // (private mode, quota pressure, sandboxed preview iframe) the old
      // code DELETED a perfectly valid envelope — the next reload then
      // had nothing to unseal and landed on the password unlock screen.
      if (await hasDeviceKey()) {
        try {
          store.removeItem(VAULT_ENC_KEY)
        } catch {
          /* ignore */
        }
      }
    }
    // 2) Legacy plaintext (pre-upgrade device) — migrate + delete.
    const raw = store.getItem(VAULT_KEY)
    if (raw) {
      try {
        const parsed: unknown = JSON.parse(raw)
        if (isVaultShape(parsed)) {
          const migrated = await sealDeviceJson(raw)
          if (migrated) {
            try {
              store.setItem(VAULT_ENC_KEY, migrated)
              store.removeItem(VAULT_KEY)
            } catch {
              /* keep plaintext if the write fails — never lock a user out */
            }
          }
          return {
            identityPrivJwk: parsed.identityPrivJwk,
            signingPrivJwk: parsed.signingPrivJwk,
            pqPub: isValidPQPub((parsed as { pqPub?: unknown }).pqPub) ? (parsed as { pqPub: PQPub }).pqPub : null,
            pqPriv: isValidPQPriv((parsed as { pqPriv?: unknown }).pqPriv) ? (parsed as { pqPriv: PQPriv }).pqPriv : null,
            dsaPub: isValidDSAPub((parsed as { dsaPub?: unknown }).dsaPub) ? (parsed as { dsaPub: DSAPub }).dsaPub : null,
            dsaPriv: isValidDSAPriv((parsed as { dsaPriv?: unknown }).dsaPriv) ? (parsed as { dsaPriv: DSAPriv }).dsaPriv : null,
            userId: parsed.userId,
            savedAt: parsed.savedAt,
          }
        }
      } catch {
        /* corrupt entry — fall through to the next store */
      }
    }
  }
  return null
}

function isVaultShape(v: unknown): v is Vault {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  const jwkOk = (j: unknown): j is ErJWK => {
    if (!j || typeof j !== 'object') return false
    const k = j as Record<string, unknown>
    return typeof k.kty === 'string' && typeof k.crv === 'string'
  }
  return jwkOk(o.identityPrivJwk) && jwkOk(o.signingPrivJwk) && typeof o.savedAt === 'number'
}

/**
 * Wipe every client-side crypto secret: the vault (sealed + legacy) from
 * both stores plus any cached room keys ('erkama.roomkeys', sealed or
 * legacy) and verified-user flags ('erkama.verified') if present. Used by
 * logout and "panic wipe".
 */
export function clearVault(): void {
  for (const store of [localStore(), sessionStore()]) {
    if (!store) continue
    for (const key of [VAULT_KEY, VAULT_ENC_KEY, SESSION_TOKEN_KEY, ROOMKEYS_KEY, VERIFIED_KEY]) {
      try {
        store.removeItem(key)
      } catch {
        /* ignore */
      }
    }
    // Per-user scoped room-key maps (sealed + plaintext variants).
    const doomed: string[] = []
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      if (k && (k.startsWith('erkama.roomkeys.') || k.startsWith('erkama.verified.'))) doomed.push(k)
    }
    for (const k of doomed) {
      try {
        store.removeItem(k)
      } catch {
        /* ignore */
      }
    }
  }
}
