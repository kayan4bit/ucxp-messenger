'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA client brain — zustand store.
// Owns: auth phases, the SSSS vault, conversation keys
// (ECDH-derived for DIRECT, Megolm-style wrapped for GROUP),
// encryption/decryption orchestration, realtime bindings.
// Plaintext exists ONLY here in memory — never on the server.
// ─────────────────────────────────────────────────────────────

import { create } from 'zustand'
import * as e2ee from '@/lib/e2ee/core'
import { loadLastConversation, saveLastConversation } from '@/lib/last-conversation'
import { broadcastTab, listenTabs } from '@/lib/tab-sync'
import {
  eciesOpenWithLink,
  eciesSealToLink,
  type LinkKeypair,
} from '@/lib/link-crypto'
import {
  clearSessionToken,
  clearVault,
  loadSessionToken,
  loadVault,
  packVault,
  saveSessionToken,
  saveVault,
  sealDeviceJson,
  unsealDeviceJson,
  unpackVault,
  wipeDeviceSeal,
  type Vault,
} from '@/lib/e2ee/vault'
import { loadConvPrefs, saveConvPrefs, EMPTY_PREFS } from '@/lib/conv-prefs'
import { stripImageMetadata, isImageMime, neutralizeFileName } from '@/lib/e2ee/media'
import { normalizePhrase, recoveryVerifier, unpackRecoveryKit } from '@/lib/recovery'
import { generatePQKeyPair as pqGenerate } from '@/lib/e2ee/pq'
import type { PQPriv } from '@/lib/e2ee/pq'
import { generateDSAKeyPair, dsaSign, dsaVerify } from '@/lib/e2ee/pq-sig'
import { pqEncapsulate, pqDecapsulate as pqDecapsulateTo } from '@/lib/e2ee/pq'
import type { PQPub } from '@/lib/e2ee/pq'
import type { DSAPub } from '@/lib/e2ee/pq-sig'
import { api, ApiError, asConversationList, setAuthToken } from '@/lib/api'
import { ensurePersistentStorage } from '@/lib/pwa'
import { DEFAULT_CLIENT_PREFS, type ClientPrivacyPrefs, type ServerPrivacy } from '@/lib/privacy/contracts'
import { guardOutgoingText, guardOutgoingMedia, deviceToken as getDeviceToken } from '@/lib/safety-guard'
import { ensureAudioCtx, notifyIncomingMessage, primeNotifications } from '@/lib/sound'
import { nativeConnectKeeper, nativeDisconnectKeeper } from '@/lib/native-bridge'
import {
  clearUnreadBadge,
  ensurePushSubscription,
  isFirefox,
  refreshUnreadBadge,
  removePushSubscription,
  showSystemNotification,
} from '@/lib/notify'
import {
  connectRealtime,
  disconnectRealtime,
  rtGlyph,
  rtJoin,
  rtMessage,
  rtReceipt,
  rtReauth,
  rtTyping,
  rtVerified,
} from '@/lib/realtime'
import {
  DEFAULT_SETTINGS,
  type CipherEnvelope,
  type CommunityDTO,
  type ContactDTO,
  type ConversationDTO,
  type ErJWK,
  type GlyphPattern,
  type MessageDTO,
  type MessageKind,
  type PairPollResponse,
  type PublicUser,
  type SoundId,
  type StatusAudienceMemberDTO,
  type StatusDTO,
  type UserSettings,
} from '@/lib/contracts'
import {
  STATUS_MAX_TEXT,
  newStatusId,
  openStatus,
  sealStatus,
  type StatusPlaintext,
} from '@/lib/status'

export type Phase = 'boot' | 'auth' | 'unlock' | 'app' | 'banned'

/**
 * GUARD — a 2xx response that is not a valid AuthPayload (cold-start hiccup,
 * gateway 200-with-error-body, truncated JSON) used to crash the client with
 * `cannot access property "status", user is undefined`. Surface it instead as
 * a clean, retriable ApiError so the auth screen shows a real message.
 */
function assertAuthPayload<T extends { user?: unknown }>(payload: T | null | undefined, fallback: string): T & { user: { id: string; status?: string; bannedReason?: string | null } } {
  const user = (payload as { user?: { id?: unknown } } | null | undefined)?.user
  if (!payload || !user || typeof user.id !== 'string') {
    throw new ApiError(502, fallback)
  }
  return payload as T & { user: { id: string; status?: string; bannedReason?: string | null } }
}

export interface Toast {
  id: number
  kind: 'info' | 'ok' | 'error'
  text: string
}

/** WhatsApp-style heads-up banner (click → open the conversation). */
export interface RichNotification {
  id: number
  kind: 'message' | 'call' | 'system'
  title: string
  body: string
  avatar: string | null
  accent: string
  conversationId: string | null
  createdAt: number
}

export interface Thread {
  messages: MessageDTO[]
  /** msgId → decrypted plaintext (null = UNABLE TO DECRYPT) */
  plaintext: Record<string, string | null>
  /** msgId → decrypted image object URL */
  mediaUrls: Record<string, string>
  /** msgId → true when the sender's Ed25519 signature was VERIFIED before
   *  decryption (audit H-2). Unsigned legacy messages decrypt for back-compat
   *  but stay false → the UI renders an UNVERIFIED SENDER chip on them. */
  senderVerified: Record<string, boolean>
  loading: boolean
}

interface PendingUnlock {
  blob: string
  salt: string
}

// SECURITY (audit F-6): room keys and verification fingerprints used to be
// stored under GLOBAL keys — on a shared browser, a 401→re-login as a
// different account inherited the previous account's room keys AND its
// "Verified" badges. Both maps are now namespaced per user id.
const LS_ROOMKEYS_BASE = 'erkama.roomkeys'
const LS_VERIFIED_BASE = 'erkama.verified'

function userScopedKey(base: string, userId: string | null | undefined): string | null {
  return userId ? `${base}.${userId}` : null
}

function lsRead<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? { ...fallback, ...(JSON.parse(raw) as T) } : fallback
  } catch {
    return fallback
  }
}
function lsWrite(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* private mode */
  }
}
function lsWriteUser(base: string, userId: string | null | undefined, value: unknown) {
  const key = userScopedKey(base, userId)
  if (key) lsWrite(key, value)
}
function lsRemoveUser(base: string, userId: string | null | undefined) {
  const key = userScopedKey(base, userId)
  if (!key) return
  try {
    window.localStorage.removeItem(key)
  } catch {
    /* private mode */
  }
}

// SECURITY (audit F-2): Megolm-style room keys are LONG-LIVE AES-256 keys —
// they used to sit in PLAINTEXT localStorage (any XSS = every group
// compromised). Now they are sealed under the non-extractable device key
// (see vault.ts) before touching web storage; the plaintext legacy entry is
// migrated on first read and removed.
type RoomKeyMap = Record<string, { keyB64: string; version: number }>

/** Pre-F-2 GLOBAL plaintext key (and the key the old key-shield wrongly
 *  wrote) — migrated into the sealed per-user store on load, then removed. */
const LS_ROOMKEYS_LEGACY_GLOBAL = 'erkama.roomkeys'

/** AUDIT F16 — persist single-writer generation counters (latest-wins). */
let roomKeysPersistGen = 0
let ratchetPersistGen = 0
let prekeyPersistGen = 0

function persistRoomKeys(userId: string | null | undefined, roomKeys: RoomKeyMap): void {
  if (!userId) return
  // AUDIT F16: single-writer latest-wins — two rapid calls (e.g. X3DH adopt
  // + group rotate in the same tick) used to race the async seal and an
  // OLDER snapshot could land last, silently regressing the persisted keys.
  const gen = ++roomKeysPersistGen
  const encKey = `${LS_ROOMKEYS_BASE}.enc.${userId}`
  const plainKey = userScopedKey(LS_ROOMKEYS_BASE, userId)
  void (async () => {
    const sealed = await sealDeviceJson(JSON.stringify(roomKeys))
    if (gen !== roomKeysPersistGen) return // a newer snapshot exists — drop this stale write
    try {
      if (sealed) {
        window.localStorage.setItem(encKey, sealed)
        if (plainKey) window.localStorage.removeItem(plainKey)
      } else if (plainKey) {
        // PRIVACY (audit C5-F8): the seal is unavailable (no IndexedDB/
        // WebCrypto device key). The old fallback wrote LONG-LIVE group keys
        // as PLAINTEXT localStorage — an XSS scraper or disk image got every
        // group conversation. Mirror the vault's downgrade: sessionStorage
        // only (dies with the tab, survives the session).
        window.sessionStorage.setItem(plainKey, JSON.stringify(roomKeys))
        window.localStorage.removeItem(plainKey)
      }
    } catch {
      /* storage blocked — room keys stay in memory */
    }
  })()
}

async function loadRoomKeys(userId: string): Promise<RoomKeyMap> {
  try {
    // Legacy GLOBAL plaintext key — the pre-F-2 shape AND the key the old
    // key-shield rotation/restore paths wrongly wrote to (security audit 6-b
    // #1/#2). Migrate it into the sealed per-user store, then delete it.
    let legacy: RoomKeyMap | null = null
    try {
      const legacyRaw = window.localStorage.getItem(LS_ROOMKEYS_LEGACY_GLOBAL)
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as RoomKeyMap
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
          legacy = parsed
        }
      }
    } catch {
      /* corrupt legacy blob — ignore */
    }

    const enc = window.localStorage.getItem(`${LS_ROOMKEYS_BASE}.enc.${userId}`)
    if (enc) {
      const unsealed = await unsealDeviceJson<RoomKeyMap>(enc)
      if (unsealed && typeof unsealed === 'object') {
        if (legacy) {
          // Sealed (authoritative) wins over the stale global plaintext blob.
          const merged = { ...legacy, ...unsealed }
          persistRoomKeys(userId, merged)
          try {
            window.localStorage.removeItem(LS_ROOMKEYS_LEGACY_GLOBAL)
          } catch {
            /* best-effort cleanup */
          }
          return merged
        }
        return unsealed
      }
    }
    const plainKey = userScopedKey(LS_ROOMKEYS_BASE, userId)
    // Plaintext fallback now lives in sessionStorage (C5-F8); accept the
    // legacy localStorage copy only to migrate it away.
    const rawLegacyPlain = plainKey ? window.localStorage.getItem(plainKey) : null
    if (rawLegacyPlain) {
      try {
        const parsed = JSON.parse(rawLegacyPlain) as RoomKeyMap
        if (parsed && typeof parsed === 'object') {
          const merged = legacy ? { ...legacy, ...parsed } : parsed
          persistRoomKeys(userId, merged) // migrate → sealed (or sessionStorage), delete plaintext
          try {
            window.localStorage.removeItem(plainKey!)
          } catch {
            /* best-effort */
          }
          if (legacy) {
            try {
              window.localStorage.removeItem(LS_ROOMKEYS_LEGACY_GLOBAL)
            } catch {
              /* best-effort cleanup */
            }
          }
          return merged
        }
      } catch {
        /* corrupt legacy blob — heal from server instead */
      }
    }
    const raw = plainKey ? window.sessionStorage.getItem(plainKey) : null
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as RoomKeyMap
        if (parsed && typeof parsed === 'object') {
          const merged = legacy ? { ...legacy, ...parsed } : parsed
          persistRoomKeys(userId, merged) // migrate → sealed, delete plaintext
          if (legacy) {
            try {
              window.localStorage.removeItem(LS_ROOMKEYS_LEGACY_GLOBAL)
            } catch {
              /* best-effort cleanup */
            }
          }
          return merged
        }
      } catch {
        /* corrupt — heal from server instead */
      }
    }
    if (legacy) {
      // Only the legacy global blob exists — adopt it sealed, then remove it.
      persistRoomKeys(userId, legacy)
      try {
        window.localStorage.removeItem(LS_ROOMKEYS_LEGACY_GLOBAL)
      } catch {
        /* best-effort cleanup */
      }
      return legacy
    }
  } catch {
    /* private mode */
  }
  return {}
}

// ── X3DH PREKEY PRIVATES (sealed device-local — never transmitted) ──
// The server stores PUBLIC halves only. Private halves of the signed
// prekey + one-time prekeys live here so the device can answer X3DH
// initiations (responder side). Consumed ids are pruned against the
// server's own status report at every login.
interface PrekeyPrivs {
  signed: { keyId: number; privJwk: ErJWK } | null
  /** PURE POST-QUANTUM — ML-KEM-1024 private half of the signed prekey. */
  pqSigned?: { keyId: number; priv: PQPriv } | null
  /** Previous signed prekey — retained for one rotation so X3DH-INIT rows
   * that grabbed the OLD signed prekey (grabbed before another device/this
   * device rotated) can still be answered (audit F6/A3). Signal keeps the
   * same grace window. */
  signedPrev?: { keyId: number; privJwk: ErJWK } | null
  pqSignedPrev?: { keyId: number; priv: PQPriv } | null
  oneTime: Record<string, ErJWK>
  /** PURE POST-QUANTUM — ML-KEM-1024 private halves of one-time prekeys. */
  pqOneTime?: Record<string, PQPriv>
  /** Audit F1: consumed one-time privates are NOT deleted at first sight.
   * id → first-seen-consumed timestamp; hard-delete only after the grace
   * window. An X3DH-INIT that consumed this OPK may still be waiting to be
   * answered (boot ordering, offline responder) — deleting the private
   * immediately made those sessions permanently unanswerable, which was the
   * root cause of the random "couldn't decrypt — no keys" reports. */
  consumedAt?: Record<string, number>
}

/** Consumed one-time prekey privates are kept answerable for 24h. */
const OPK_GRACE_MS = 24 * 60 * 60 * 1000

const LS_PREKEYS_BASE = 'erkama.prekeys'

function persistPrekeyPrivs(userId: string | null | undefined, privs: PrekeyPrivs): void {
  if (!userId) return
  // AUDIT F16: single-writer latest-wins (see persistRoomKeys).
  const gen = ++prekeyPersistGen
  void (async () => {
    try {
      const sealed = await sealDeviceJson(JSON.stringify(privs))
      if (gen !== prekeyPersistGen) return // newer snapshot in flight
      if (sealed) {
        window.localStorage.setItem(`${LS_PREKEYS_BASE}.enc.${userId}`, sealed)
      } else {
        // Device sealing unavailable — keep privates in sessionStorage (cleared
        // when the browser closes) rather than ever hitting disk plaintext.
        window.sessionStorage.setItem(`${LS_PREKEYS_BASE}.plain.${userId}`, JSON.stringify(privs))
      }
    } catch {
      /* storage blocked — prekeys stay in memory for this session only */
    }
  })()
}

async function loadPrekeyPrivs(userId: string): Promise<PrekeyPrivs> {
  try {
    const enc = window.localStorage.getItem(`${LS_PREKEYS_BASE}.enc.${userId}`)
    if (enc) {
      const unsealed = await unsealDeviceJson<PrekeyPrivs>(enc)
      if (unsealed && typeof unsealed === 'object') {
        return {
          signed: unsealed.signed ?? null,
          signedPrev: unsealed.signedPrev ?? null,
          pqSigned: unsealed.pqSigned ?? null,
          pqSignedPrev: unsealed.pqSignedPrev ?? null,
          oneTime: unsealed.oneTime ?? {},
          pqOneTime: unsealed.pqOneTime ?? {},
          consumedAt: unsealed.consumedAt ?? {},
        }
      }
    }
    const plain = window.sessionStorage.getItem(`${LS_PREKEYS_BASE}.plain.${userId}`)
    if (plain) {
      const parsed = JSON.parse(plain) as PrekeyPrivs
      if (parsed && typeof parsed === 'object') return parsed
    }
  } catch {
    /* private mode */
  }
  return { signed: null, oneTime: {} }
}

/**
 * Ensure the account has a publishable X3DH bundle: one signed prekey + a
 * topped-up pool of one-time prekeys. Public halves are uploaded (signature
 * enforced server-side); private halves stay in this device's sealed store.
 * Consumed one-time ids reported by the server are pruned locally.
 */
/**
 * SINGLE-FLIGHT GUARD (2027-01-01 decrypt outage): ensurePrekeys used to be
 * fire-and-forget per postAuthInit, and postAuthInit itself can run more
 * than once around signup/session-restore. Two OVERLAPPING runs each loaded
 * the SAME (empty) local priv map, each minted a full prekey set, and both
 * UPLOADED — but the latest-wins local persist kept only ONE run's private
 * halves. The other run's public rows stayed on the server as ORPHANS: a
 * peer's bundle served an orphan one-time prekey, this device had no
 * matching private, the PQKEM-INIT was unanswerable and every message under
 * that session stayed \"Encrypted message\" forever (live repro: fresh
 * accounts showed oneTimeRemaining 15 + 1 consumed = 16 minted against a
 * pool target of 8). Concurrent callers now share one in-flight run.
 */
let ensurePrekeysJob: Promise<void> | null = null

async function ensurePrekeys(set: SetState, get: GetState): Promise<void> {
  if (ensurePrekeysJob) return ensurePrekeysJob
  ensurePrekeysJob = (async () => {
    try {
      await ensurePrekeysInner(set, get)
    } finally {
      ensurePrekeysJob = null
    }
  })()
  return ensurePrekeysJob
}

async function ensurePrekeysInner(set: SetState, get: GetState): Promise<void> {
  const { me, vault } = get()
  if (!me || !vault) return
  try {
    const status = await api.prekeyStatus()
    const privs = await loadPrekeyPrivs(me.id)

    // AUDIT F1 — consumed one-time privates are stamped, not deleted: the
    // responder side of a pending X3DH-INIT still needs the OPK private to
    // recompute the session root, and at boot this prune used to beat the
    // handshake processor → permanent "no keys" divergence for that session.
    // Privates are now hard-deleted only after OPK_GRACE_MS (24h).
    let changed = false
    const privsNow = Date.now()
    for (const consumedId of status.consumedKeyIds) {
      const key = String(consumedId)
      if (privs.oneTime[key]) {
        if (!privs.consumedAt?.[key]) {
          privs.consumedAt = { ...(privs.consumedAt ?? {}), [key]: privsNow }
          changed = true
        } else if (privsNow - privs.consumedAt[key] > OPK_GRACE_MS) {
          delete privs.oneTime[key]
          const { [key]: _drop, ...rest } = privs.consumedAt
          privs.consumedAt = rest
          changed = true
        }
      } else if (privs.consumedAt?.[key] && privsNow - privs.consumedAt[key] > OPK_GRACE_MS) {
        // Stale stamp for an already-gone private — tidy the map.
        const { [key]: _drop, ...rest } = privs.consumedAt
        privs.consumedAt = rest
        changed = true
      }
    }

    // Publish a signed prekey when the server has none (or we lack its private).
    const upload: Array<{
      keyId: number
      pubJwk: ErJWK
      signature: string
      isOneTime: boolean
      pqPubJwk?: { k: 'ml-kem-1024'; pk: string }
      pqSignature?: string
    }> = []
    // BUGFIX (keyId collision): ids used to be epoch-seconds, so a signed
    // prekey and one-time keys minted minutes apart could COLLIDE on
    // (userId, keyId) — the server upsert overwrote the row, the published
    // bundle no longer matched the private this device held, and X3DH
    // adoption silently failed ("couldn't decrypt — no keys"). Random
    // 31-bit ids make collisions vanishingly unlikely.
    const randomKeyId = (): number => {
      const buf = new Uint32Array(1)
      globalThis.crypto.getRandomValues(buf)
      return buf[0] % 2_147_483_647
    }
    // PURE POST-QUANTUM: every new prekey also carries an ML-KEM-1024 half
    // signed with the account's ML-DSA-65 key. A peer with a PQ-capable
    // bundle then derives a KEM-ONLY session root (no ECDH anywhere).
    const pqPrekeyFor = async (keyId: number): Promise<
      { pqPubJwk: { k: 'ml-kem-1024'; pk: string }; pqSignature: string; pqPriv: PQPriv } | undefined
    > => {
      if (!vault.dsaPriv) return undefined
      try {
        const kp = pqGenerate()
        const canonical = JSON.stringify({ k: 'ml-kem-1024', pk: kp.pub.pk })
        const input = e2ee.utf8ToBytes(
          ['UCXP-PQPREKEY-SIG-v1', me.id, String(keyId), canonical].join('|'),
        )
        return { pqPubJwk: { k: 'ml-kem-1024', pk: kp.pub.pk }, pqSignature: dsaSign(vault.dsaPriv, input), pqPriv: kp.priv }
      } catch {
        return undefined
      }
    }
    if (status.signedPrekeyId === null || !privs.signed || privs.signed.keyId !== status.signedPrekeyId || !privs.pqSigned) {
      const kp = await e2ee.generateEphemeralPair()
      const keyId = randomKeyId()
      const signature = await e2ee.signPrekey(vault.signingPrivJwk, me.id, keyId, kp.pubJwk)
      const pq = await pqPrekeyFor(keyId)
      upload.push({ keyId, pubJwk: kp.pubJwk, signature, isOneTime: false, ...(pq ? { pqPubJwk: pq.pqPubJwk, pqSignature: pq.pqSignature } : {}) })
      // AUDIT A3/F6 — keep the previous signed prekey answerable for one
      // rotation instead of overwriting it (in-flight X3DH-INIT rows that
      // grabbed the old bundle stay answerable).
      if (privs.signed) privs.signedPrev = privs.signed
      if (privs.pqSigned) privs.pqSignedPrev = privs.pqSigned
      privs.signed = { keyId, privJwk: kp.privJwk }
      if (pq) privs.pqSigned = { keyId, priv: pq.pqPriv }
      changed = true
    }

    // Top the one-time pool up to 8 usable prekeys (classical + PQ halves).
    const missing = Math.max(0, 8 - status.oneTimeRemaining)
    const pqMissing = Math.max(0, 8 - (status.pqOneTimeRemaining ?? 0))
    const mint = Math.max(missing, pqMissing)
    for (let i = 0; i < mint; i++) {
      const kp = await e2ee.generateEphemeralPair()
      const keyId = randomKeyId()
      const signature = await e2ee.signPrekey(vault.signingPrivJwk, me.id, keyId, kp.pubJwk)
      const pq = await pqPrekeyFor(keyId)
      upload.push({ keyId, pubJwk: kp.pubJwk, signature, isOneTime: true, ...(pq ? { pqPubJwk: pq.pqPubJwk, pqSignature: pq.pqSignature } : {}) })
      privs.oneTime[String(keyId)] = kp.privJwk
      if (pq) privs.pqOneTime = { ...(privs.pqOneTime ?? {}), [String(keyId)]: pq.pqPriv }
      changed = true
    }

    if (upload.length > 0) await api.uploadPrekeys({ prekeys: upload })
    if (changed) persistPrekeyPrivs(me.id, privs)
  } catch {
    /* prekeys are an upgrade — never block the session on them */
  }
}

// ── UCXP-MEGOLM-v2 ratchet state (sealed device-local) ─────
// Out: per-conversation SENDER chain (seed, salt, index, current CK).
// In: per conversation|sender|salt receiver cursors (highest CK derived).
const LS_RATCHET_BASE = 'erkama.ratchet'

type RatchetOutMap = Record<string, import('@/lib/e2ee/core').RatchetState>
type RatchetInMap = Record<string, import('@/lib/e2ee/core').RatchetCursor>

function persistRatchetStates(
  userId: string | null | undefined,
  out: RatchetOutMap,
  inMap: RatchetInMap,
): void {
  if (!userId) return
  // AUDIT F16: single-writer latest-wins (see persistRoomKeys) — two rapid
  // sends could otherwise persist an OLDER chain snapshot.
  const gen = ++ratchetPersistGen
  void (async () => {
    try {
      const sealed = await sealDeviceJson(JSON.stringify({ out, in: inMap }))
      if (gen !== ratchetPersistGen) return // newer snapshot in flight
      if (sealed) {
        window.localStorage.setItem(`${LS_RATCHET_BASE}.enc.${userId}`, sealed)
      } else {
        window.sessionStorage.setItem(`${LS_RATCHET_BASE}.plain.${userId}`, JSON.stringify({ out, in: inMap }))
      }
    } catch {
      /* storage blocked — chain states stay in memory */
    }
  })()
}

async function loadRatchetStates(userId: string): Promise<{ out: RatchetOutMap; inMap: RatchetInMap }> {
  try {
    const enc = window.localStorage.getItem(`${LS_RATCHET_BASE}.enc.${userId}`)
    if (enc) {
      const unsealed = await unsealDeviceJson<{ out?: RatchetOutMap; in?: RatchetInMap }>(enc)
      if (unsealed && typeof unsealed === 'object') {
        return { out: unsealed.out ?? {}, inMap: unsealed.in ?? {} }
      }
    }
    const plain = window.sessionStorage.getItem(`${LS_RATCHET_BASE}.plain.${userId}`)
    if (plain) {
      const parsed = JSON.parse(plain) as { out?: RatchetOutMap; in?: RatchetInMap }
      if (parsed && typeof parsed === 'object') return { out: parsed.out ?? {}, inMap: parsed.in ?? {} }
    }
  } catch {
    /* private mode */
  }
  return { out: {}, inMap: {} }
}

interface ErkamaState {
  phase: Phase
  bootError: string | null
  /** Server-enforced ban reason (BANNED accounts see BannedScreen). */
  bannedReason: string | null
  me: (PublicUser & { settings: UserSettings }) | null
  vault: Vault | null
  pendingUnlock: PendingUnlock | null
  sessionToken: string | null
  rememberMe: boolean
  realtimeOk: boolean

  conversations: ConversationDTO[]
  convLoading: boolean
  /** CLIENT-ONLY conversation prefs — pin/mute/archive/stars (zero-knowledge:
   *  never sent to the server; per-user localStorage). */
  convPrefs: import('./conv-prefs').ConvPrefs
  convPrefsLoaded: boolean
  activeId: string | null
  threads: Record<string, Thread>
  users: Record<string, PublicUser>
  presence: Record<string, boolean>
  typing: Record<string, Record<string, number>>
  peerRead: Record<string, string>
  verified: Record<string, string>
  roomKeys: Record<string, { keyB64: string; version: number }>
  keyCache: Record<string, CryptoKey>
  /** UCXP-MEGOLM-v2 sender chains (per conversation) — sealed-persisted. */
  ratchetOut: RatchetOutMap
  /** UCXP-MEGOLM-v2 receiver cursors (per conversation|sender|salt). */
  ratchetIn: RatchetInMap
  cipherLog: CipherEnvelope[]
  /** Send-later outbox — client-side only, per-account persistence. */
  scheduled: ScheduledSend[]
  toasts: Toast[]
  glyph: { pattern: GlyphPattern; ts: number } | null
  /** Personal address book — pulled live from the user's own DB rows. */
  contacts: ContactDTO[]
  contactsLoading: boolean
  /** STATUS — WhatsApp-style 24h ephemeral updates (E2EE, relay-blind).
   *  Rows carry ciphertext only; plaintext lives in statusThreads. */
  statuses: StatusDTO[]
  statusThreads: Record<string, StatusPlaintext | null>
  statusesLoading: boolean
  /** AUDIT F14 — the MUTUAL status audience (contacts ∪ followers, with
   *  public identity keys) straight from GET /api/status. postStatus wraps
   *  a content key for every member so followers see the status too. */
  statusAudience: StatusAudienceMemberDTO[]
  /** WhatsApp-style heads-up banners. */
  notifications: RichNotification[]
  /** LIVE USER COUNTER — { registered, online } from the public /api/stats
   *  (relay-pushed online count). Rendered on the auth gate + sidebar. */
  liveStats: { registered: number; online: number } | null
  refreshLiveStats: () => Promise<void>

  // ── PRIVACY CENTER (server-enforced settings + blocks) ──
  privacyServer: ServerPrivacy | null
  privacyClient: ClientPrivacyPrefs
  privacyLoaded: boolean
  blockedIds: string[]
  loadPrivacy: () => Promise<void>
  setPrivacyServer: (patch: Partial<ServerPrivacy>) => Promise<void>
  setPrivacyClient: (patch: Partial<ClientPrivacyPrefs>) => Promise<void>
  blockUser: (userId: string) => Promise<void>
  unblockUser: (userId: string) => Promise<void>

  // lifecycle
  boot: () => Promise<void>
  register: (p: {
    displayName: string
    /** OPTIONAL — public @handle; auto-slugged from the display name when
     *  omitted. Explicit so users always know EXACTLY what they sign in with. */
    username?: string
    password: string
    rememberMe: boolean
  }) => Promise<void>
  login: (p: { username: string; password: string; rememberMe: boolean }) => Promise<void>
  /** TOTP step 2 — exchange the password-stage loginToken + authenticator
   *  code for a full session. The SignIn screen branches to a code field
   *  when the server answers `totpRequired` (store.totpPending). */
  verifyTotpLogin: (code: string) => Promise<void>
  /** True after login() got {totpRequired, loginToken} — the password stage
   *  succeeded but a 6-digit authenticator code is still required. */
  totpPending: boolean
  unlockVault: (p: { password: string; rememberMe: boolean }) => Promise<void>
  /** PANIC LOCK — instantly re-seal the vault and drop every in-memory
   *  secret (keys, ratchets, threads, plaintext). The server session is
   *  KEPT, so re-entering the vault password restores the app in place —
   *  no re-login, no data loss. Trigger: hotkey (Ctrl/Cmd+Shift+L),
   *  settings row, or the idle auto-lock timer. */
  lockNow: () => Promise<void>
  logout: () => Promise<void>
  /** Local-only vault upgrade (e.g. adding the PQ halves after a recovery
   *  kit save) — persists the vault and refreshes the in-memory copy. */
  setVaultLocal: (vault: Vault) => void
  /** ZERO-KNOWLEDGE RESET step 1 — client-side proof from the phrase. */
  recoveryProof: (username: string, phrase: string) => Promise<{ verifierSalt: string } | null>
  /** ZERO-KNOWLEDGE RESET step 2 — mint the single-use token + earn the wrap. */
  resetRequest: (username: string, phrase: string) => Promise<{ token: string; wrapBlob: string; wrapSalt: string }>
  /** ZERO-KNOWLEDGE RESET step 3 — new password + re-sealed vault + sign in. */
  resetConfirm: (
    username: string,
    token: string,
    phrase: string,
    newPassword: string,
    wrapBlob: string,
    wrapSalt: string,
    rememberMe: boolean,
  ) => Promise<boolean>
  panicWipe: () => Promise<void>
  /** Password-confirmed cryptographic account deletion (server wipes DB rows
   * + disk tiers + uploads; ban records survive). Returns success. */
  deleteAccount: (password: string) => Promise<boolean>
  /** Local-only security event appended to the ACTIVE thread (never networked). */
  logLocalSystemEvent: (text: string) => void

  // data
  loadConversations: () => Promise<void>
  /** Apply a conversation-pref mutation (pin/mute/archive/star) — persists
   *  locally (zero-knowledge) and updates the store atomically. */
  applyConvPrefs: (
    mutate: (prefs: import('./conv-prefs').ConvPrefs) => import('./conv-prefs').ConvPrefs,
  ) => void
  openConversation: (id: string) => Promise<void>
  closeConversation: () => void
  /** Returns false when encryption failed (draft is kept for retry).
   *  `conversationIdOverride` lets retry/forward paths target a thread that
   *  is not the active one (optimistic-echo wave). */
  sendText: (
    text: string,
    ttlSeconds: number,
    replyToId?: string | null,
    conversationIdOverride?: string,
  ) => Promise<boolean>
  /** Retry a FAILED optimistic echo: drops the dead bubble and re-seals +
   *  re-sends its plaintext through the full sendText pipeline. */
  retryEchoSend: (conversationId: string, echoId: string) => Promise<boolean>
  /** EDIT a sent message (sender-only, 15-min window) — re-seals the new
   *  text under the conversation session and PATCHes the row; the local
   *  thread updates instantly, other clients pick it up on next open. */
  editMessage: (messageId: string, text: string) => Promise<boolean>
  /** Load one older page of history for the ACTIVE conversation
   * (before-cursor pagination; older history is no longer truncated). */
  loadOlderMessages: () => Promise<boolean>
  /** FORWARD — re-encrypt + resend a decrypted plaintext into ANOTHER
   *  conversation (true end-to-end forward, never plaintext on the wire). */
  forwardTextTo: (convId: string, text: string) => Promise<boolean>
  sendImage: (
    file: File,
    caption: string,
    ttlSeconds: number,
    replyToId?: string | null,
    /** VIEW-ONCE: receiver gets a single view; blob is wiped after viewing. */
    viewOnce?: boolean,
  ) => Promise<boolean>
  /** E2EE emoji reaction — sealed {t:'reaction', targetId, emoji} envelope
   *  (kind 'REACTION'). Never touches the conversation list order or the
   *  sidebar preview (updateConvMeta=false). Toggle-off is a retract. */
  sendReaction: (targetId: string, emoji: string) => Promise<boolean>
  /** E2EE voice note — mic recording (webm/opus) rides the FILE kind with
   *  meta {t:'voice', duration, wave}. Waveform is INSIDE the encrypted
   *  envelope: the relay never learns it is audio. */
  sendVoice: (
    blob: Blob,
    durationMs: number,
    wave: number[],
    ttlSeconds: number,
    replyToId?: string | null,
  ) => Promise<boolean>

  // ── SUPER-APP WAVE (all sealed E2EE envelopes, relay-blind) ──
  /** SECRET INK — hold-to-reveal text (kind INK, {t:'ink', text}). */
  sendInk: (text: string, ttlSeconds: number, replyToId?: string | null) => Promise<boolean>
  /** TIME CAPSULE — sealed on-device until `unlockAt` (epoch ms) (kind CAPSULE). */
  sendCapsule: (
    text: string,
    unlockAt: number,
    ttlSeconds: number,
    replyToId?: string | null,
  ) => Promise<boolean>
  /** BURN AFTER READ — melts for the reader on open; a burnack SIGNAL makes
   *  the sender's client auto-retract it everywhere seconds later. */
  sendBurn: (text: string, replyToId?: string | null) => Promise<boolean>
  /** Protocol signal envelope (kind SIGNAL) — burnack, never rendered. */
  sendBurnAck: (targetId: string) => Promise<boolean>
  /** In-chat E2EE poll (kind POLL, {t:'poll', qid, question, options[]}). */
  sendPoll: (question: string, options: string[], replyToId?: string | null) => Promise<boolean>
  /** Poll vote envelope (kind VOTE) — metadata-grade, never bumps the list. */
  sendVote: (qid: string, optionIdx: number) => Promise<boolean>
  /** Provably fair roll (kind ROLL) — commit = SHA-256(salt|value) shipped
   *  in the envelope; recipients verify the hash themselves. */
  sendRoll: (game: 'coin' | 'dice', sides?: number) => Promise<boolean>
  /** E2EE wallet ledger entry (kind IOU) — running balance, settle support. */
  sendIou: (
    op: 'add' | 'settle',
    amountCents: number,
    currency: string,
    who: 'me' | 'them',
    note: string,
  ) => Promise<boolean>
  /** Poll governance — the AUTHOR closes voting with a metadata-grade
   *  SIGNAL envelope ({t:'pollclose', qid}); every client freezes the tally. */
  sendPollClose: (qid: string) => Promise<boolean>

  // ── SCHEDULED MESSAGES (send-later outbox) ──
  /** Queue a TEXT message to be sealed + sent at `sendAt` (epoch ms).
   *  Client-side only: the server learns NOTHING until dispatch time —
   *  scheduled content stays on this device, encrypted at rest under the
   *  same threat model as drafts, wiped on logout / panic wipe. */
  scheduleMessage: (convId: string, text: string, sendAt: number, replyToId?: string | null) => boolean
  /** Cancel a queued send before it dispatches. */
  cancelScheduled: (id: string) => void
  /** Force-dispatch one queued item immediately (send-now button). */
  sendScheduledNow: (id: string) => void
  /** Dispatch every queued item whose sendAt has passed (ticker + focus). */
  dispatchDueScheduled: () => Promise<void>

  // ── QR LINK (scan-to-sign-in device pairing, UCXP-LINK-v1) ──
  /** TRUSTED device: approve a scanned code and deliver the ECIES-sealed
   *  vault payload to the joining device. True on success. */
  linkApproveAndDeliver: (p: { code: string; linkPub: ErJWK }) => Promise<boolean>
  /** JOINING device: consume an APPROVED poll response — unwrap the vault
   *  payload, persist it device-sealed and enter the app. */
  linkFinish: (p: Extract<PairPollResponse, { status: 'APPROVED' }>, linkPriv: LinkKeypair) => Promise<void>
  loadMediaUrl: (msgId: string) => Promise<string | null>
  /** Version-aware content key for message envelopes (TEXT/IMAGE/FILE metadata).
   *  Single source of truth — components must NOT re-derive keys themselves. */
  resolveContentKey: (convId: string) => Promise<CryptoKey | null>
  /** Version-aware media key for image/file BYTES (same E2EE key domain). */
  resolveMediaKey: (convId: string, pinnedVersion?: number) => Promise<CryptoKey | null>
  markRead: (id: string) => Promise<void>
  createDirect: (userId: string) => Promise<string | null>
  createGroup: (name: string, userIds: string[]) => Promise<string | null>
  createCommunity: (name: string, topic: string) => Promise<CommunityDTO | null>
  updateSettings: (patch: Partial<UserSettings>) => Promise<void>
  updateProfile: (patch: {
    displayName?: string
    bio?: string | null
    accent?: string
    avatar?: string | null
  }) => Promise<void>

  // contacts (address book)
  loadContacts: () => Promise<void>
  addContact: (userId: string, nickname?: string | null) => Promise<boolean>
  removeContact: (userId: string) => Promise<void>

  // status — WhatsApp-style 24h ephemeral updates (E2EE)
  loadStatuses: () => Promise<void>
  postStatus: (text: string, bg: string) => Promise<boolean>
  deleteStatus: (id: string) => Promise<void>

  // notifications
  pushNotification: (n: Omit<RichNotification, 'id' | 'createdAt'>) => number
  updateNotificationBody: (id: number, body: string) => void
  dismissNotification: (id: number) => void

  // interaction
  setTyping: (isTyping: boolean) => void
  fingerprintWith: (userId: string) => Promise<string | null>
  confirmVerify: (userId: string, fingerprint: string) => void
  /** QR CONTACT BEAM: anchor a verification fingerprint proven by a
   *  scanned contact QR (the identity key arrived out-of-band, screen
   *  to screen — the server copy was compared before this runs). */
  confirmVerifyViaQr: (userId: string, fingerprint: string) => void
  unverifyUser: (userId: string) => void
  /** Single sanctioned write path for room keys (security audit 6-b #1):
   *  updates live state AND persists sealed under the device key. Every
   *  component that touches room keys MUST go through this — never write
   *  the raw map to localStorage directly. */
  updateRoomKeys: (next: Record<string, { keyB64: string; version: number }>) => void
  pushToast: (kind: Toast['kind'], text: string) => void
  dismissToast: (id: number) => void
  triggerGlyph: (pattern: GlyphPattern) => void
  clearGlyph: () => void
}

/** AUDIT F15 — blob-URL LIFECYCLE. Every decrypted image/voice/file created
 *  an object URL that was never revoked: blobs hold the FULL decrypted media
 *  in memory for the tab's life, so a media-heavy session slowly ate
 *  hundreds of MB. A registry tracks every URL we mint; when the cap is
 *  exceeded the OLDEST urls from NON-ACTIVE conversations are revoked and
 *  dropped from their thread map (the bubble simply re-fetches + re-decrypts
 *  on next view — same path as a fresh app boot). */
const MEDIA_BLOB_CAP = 48
const mediaBlobRegistry = new Map<string, { convId: string; msgId: string }>()

function revokeMediaBlobUrl(
  set: SetState,
  get: GetState,
  url: string,
): void {
  const entry = mediaBlobRegistry.get(url)
  mediaBlobRegistry.delete(url)
  try {
    URL.revokeObjectURL(url)
  } catch {
    /* already revoked */
  }
  if (!entry) return
  set((s) => {
    const thread = s.threads[entry.convId]
    if (!thread?.mediaUrls?.[entry.msgId]) return {}
    const { [entry.msgId]: _drop, ...rest } = thread.mediaUrls
    return { threads: { ...s.threads, [entry.convId]: { ...thread, mediaUrls: rest } } }
  })
}

function registerMediaBlobUrl(
  set: SetState,
  get: GetState,
  convId: string,
  msgId: string,
  url: string,
): void {
  mediaBlobRegistry.set(url, { convId, msgId })
  if (mediaBlobRegistry.size <= MEDIA_BLOB_CAP) return
  const activeId = get().activeId
  // Oldest-first eviction; never evict the ACTIVE conversation's blobs
  // (they may be rendered right now).
  for (const [u, e] of mediaBlobRegistry) {
    if (mediaBlobRegistry.size <= MEDIA_BLOB_CAP) break
    if (e.convId === activeId) continue
    revokeMediaBlobUrl(set, get, u)
  }
}

function revokeAllMediaBlobUrls(): void {
  for (const url of mediaBlobRegistry.keys()) {
    try {
      URL.revokeObjectURL(url)
    } catch {
      /* already revoked */
    }
  }
  mediaBlobRegistry.clear()
}

let toastSeq = 1
let notifSeq = 1
const typingTimeouts = new Map<string, ReturnType<typeof setTimeout>>()

/** Total unread across every conversation — drives the tab-title + favicon badge. */
function totalUnread(state: {
  conversations: Array<{ id: string; unread?: number }>
}): number {
  return state.conversations.reduce((sum, c) => sum + (c.unread ?? 0), 0)
}

/** Monotonic id for heads-up notifications. */
function notificationSeq(): number {
  return notifSeq++
}

/** LoginToken stashed between the password stage and the TOTP stage.
 *  120-second single-use server-side — holding it in module scope (never
 *  persisted) is safe and dies with the tab. */
let pendingTotpToken: string | null = null

type FinishSet = (
  partial: Partial<ErkamaState> | ((s: ErkamaState) => Partial<ErkamaState>),
) => void

/** Shared tail of the PASSWORD login path: banned gate + vault unpack /
 *  re-provision + session adopt + post-auth init. (The TOTP path has its
 *  own tail — it never holds the password, so it restores via the
 *  device-sealed vault or the unlock screen instead.) */
async function finishLogin(
  set: FinishSet,
  get: () => ErkamaState,
  payload: Awaited<ReturnType<typeof api.login>>,
  password: string,
  rememberMe: boolean,
) {
  const auth = assertAuthPayload(payload, 'SERVER RESPONSE INVALID — TRY AGAIN')
  if (auth.user.status === 'BANNED') {
    set({ me: auth.user, bannedReason: auth.user.bannedReason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
    return
  }
  if (!auth.vault) {
    // ── IDENTITY RE-PROVISIONING ─────────────────────────────
    // Login succeeded but the server has no sealed vault (owner-level
    // password reset, or a blob that was irrecoverably lost). The
    // ACCOUNT always survives — username, password, chats, durability
    // anchor. Only the cryptographic identity is re-issued: fresh keys
    // are generated locally, sealed with the password just entered and
    // anchored in the key-transparency chain + durability ledger.
    // Old ciphertexts sealed to the previous identity keys stay
    // unreadable (that is what end-to-end encryption guarantees).
    const keys = await e2ee.generateIdentityKeys()
    // Re-provisioning also issues a fresh ML-KEM-1024 pair so the account
    // keeps hybrid post-quantum wraps after a vault-less login.
    const pq = pqGenerate()
    // Fresh ML-DSA-65 signing key with the re-provisioned identity.
    const dsa = generateDSAKeyPair()
    const packed = await packVault(
      keys.identityPrivJwk,
      keys.signingPrivJwk,
      password,
      pq,
      { pub: dsa.pub, priv: dsa.priv },
    )
    await api.reprovision({
      publicIdentityKey: keys.identityPubJwk,
      signingPublicKey: keys.signingPubJwk,
      vaultBlob: packed.blob,
      vaultSalt: packed.salt,
      password,
      pqPublicKey: pq.pub,
      pqSigningPublicKey: JSON.stringify(dsa.pub),
    })
    const freshVault: Vault = {
      identityPrivJwk: keys.identityPrivJwk,
      signingPrivJwk: keys.signingPrivJwk,
      pqPub: pq.pub,
      pqPriv: pq.priv,
      dsaPub: dsa.pub,
      dsaPriv: dsa.priv,
      userId: auth.user.id,
      savedAt: Date.now(),
    }
    saveVault(freshVault, rememberMe)
    adoptSessionToken(payload.sessionToken)
    set((s) => ({
      me: auth.user,
      vault: freshVault,
      sessionToken: payload.sessionToken ?? null,
      rememberMe,
      users: { ...s.users, [auth.user.id]: auth.user },
      phase: 'app',
    }))
    void postAuthInit(set, get)
    return
  }
  let vault: Vault
  try {
    vault = await unpackVault(auth.vault.blob, auth.vault.salt, password)
  } catch {
    // AUDIT HIGH: the server accepted the password but the sealed vault does
    // not open (stale blob after an owner reset / key rotation). The session
    // cookie is already set — clear the half-adopted session and route to
    // recovery instead of surfacing a raw DOMException.
    clearSessionToken()
    setAuthToken(null)
    set({ me: null, vault: null, sessionToken: null, phase: 'auth' })
    get().pushToast('error', 'VAULT UNLOCK FAILED — USE YOUR RECOVERY PHRASE OR RESET YOUR KEYS')
    return
  }
  saveVault({ ...vault, userId: auth.user.id }, rememberMe)
  adoptSessionToken(payload.sessionToken)
  set((s) => ({
    me: auth.user,
    vault: { ...vault, userId: auth.user.id },
    sessionToken: payload.sessionToken ?? null,
    rememberMe,
    users: { ...s.users, [auth.user.id]: auth.user },
    phase: 'app',
  }))
  void postAuthInit(set, get)
}

export const useErkama = create<ErkamaState>()((set, get) => ({
  phase: 'boot',
  bootError: null,
  bannedReason: null,
  me: null,
  vault: null,
  pendingUnlock: null,
  sessionToken: null,
  rememberMe: false,
  realtimeOk: false,
  totpPending: false,

  conversations: [],
  convLoading: true,
  convPrefs: EMPTY_PREFS,
  convPrefsLoaded: false,
  activeId: null,
  threads: {},
  users: {},
  presence: {},
  typing: {},
  peerRead: {},
  verified: {},
  roomKeys: {},
  keyCache: {},
  ratchetOut: {},
  ratchetIn: {},
  cipherLog: [],
  toasts: [],
  glyph: null,
  contacts: [],
  contactsLoading: false,
  statuses: [],
  statusThreads: {},
  statusesLoading: false,
  statusAudience: [],
  notifications: [],
  // SCHEDULED MESSAGES — loaded from the per-account outbox at auth.
  scheduled: [],
  liveStats: null,

  // ── PRIVACY CENTER ───────────────────────────────────────
  privacyServer: null,
  privacyClient: { ...DEFAULT_CLIENT_PREFS },
  privacyLoaded: false,
  blockedIds: [],

  async loadPrivacy() {
    try {
      const state = await api.getPrivacy()
      const blocks = await api.getBlocks()
      set({ privacyServer: state.server, privacyClient: state.client, blockedIds: blocks.blocks.map((b) => b.userId), privacyLoaded: true })
    } catch {
      // defaults keep the app usable if the route is unreachable
      set({ privacyLoaded: true })
    }
  },

  async setPrivacyServer(patch) {
    const prev = get().privacyServer
    if (prev) set({ privacyServer: { ...prev, ...patch } }) // optimistic
    try {
      const state = await api.putPrivacy({ server: patch as Record<string, unknown> })
      set({ privacyServer: state.server })
    } catch {
      if (prev) set({ privacyServer: prev })
      throw new Error('PRIVACY UPDATE FAILED')
    }
  },

  async setPrivacyClient(patch) {
    const prev = get().privacyClient
    set({ privacyClient: { ...prev, ...patch } }) // optimistic
    try {
      const state = await api.putPrivacy({ client: patch as Record<string, unknown> })
      set({ privacyClient: state.client })
    } catch {
      set({ privacyClient: prev })
      throw new Error('PRIVACY UPDATE FAILED')
    }
  },

  async blockUser(userId) {
    await api.blockUser(userId)
    set((s) => ({ blockedIds: [...s.blockedIds, userId] }))
  },

  async unblockUser(userId) {
    await api.unblockUser(userId)
    set((s) => ({ blockedIds: s.blockedIds.filter((id) => id !== userId) }))
  },

  // ── lifecycle ─────────────────────────────────────────────

  async boot() {
    // Live user counter — public data, works pre-auth (auth gate shows it).
    void get().refreshLiveStats()
    // MULTI-TAB SYNC — prefs saved by a sibling tab of this account are
    // re-read from localStorage here (once per boot; BroadcastChannel does
    // not replay missed events, so this also heals pre-boot changes).
    listenTabs((evt) => {
      const uid = get().me?.id
      if (evt.type === 'prefs' && evt.uid === uid && uid) {
        set({ convPrefs: loadConvPrefs(uid), convPrefsLoaded: true })
      }
    })
    try {
      // F-1: the device-sealed vault (async — IndexedDB unseal). Kicked off
      // in PARALLEL with the server probe so boot latency stays unchanged.
      const vaultPromise = loadVault()
      // ── RELOAD-LOGOUT FIX ── restore the persisted session token (sealed
      // under the device key) and probe the server with it as a Bearer
      // header. This works even when SameSite cookies never reach the API
      // (cross-site preview iframe). A 401 falls back to cookie-only auth.
      const storedToken = await loadSessionToken()
      if (storedToken) setAuthToken(storedToken)
      let storedTokenConsumed = false
      // ── ROBUST BOOT ── A hung/slow server must never strand the user on
      // the splash forever (live-gateway blank-UI fix): 3 attempts with a
      // hard 8s timeout each, then a visible RETRY surface, not a hang.
      let payload: Awaited<ReturnType<typeof api.me>> | null = null
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          payload = await Promise.race([
            api.me(),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
          ])
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            // Stale/invalid persisted token — drop it and give the COOKIE a
            // one-shot chance (a live cookie session must not be killed by
            // an expired sealed token).
            if (storedToken && !storedTokenConsumed) {
              storedTokenConsumed = true
              setAuthToken(null)
              clearSessionToken()
              continue
            }
            throw err
          }
          payload = null
        }
        if (payload) break
      }
      if (!payload) throw new Error('BOOT TIMEOUT — SERVER UNREACHABLE')
      assertAuthPayload(payload, 'SERVER RESPONSE INVALID — RETRY')
      const me = payload.user
      set((s) => ({
        users: { ...s.users, [me.id]: me },
      }))

      // Server-side ban enforcement: banned accounts never boot into the app.
      if (me.status === 'BANNED') {
        set({ me, bannedReason: me.bannedReason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
        return
      }

      // The server ECHOES the token it accepted — re-anchor it (storage +
      // Bearer) so realtime + push survive the reload too.
      if (payload.sessionToken) {
        setAuthToken(payload.sessionToken)
        saveSessionToken(payload.sessionToken)
      }

      const storedVault = await vaultPromise
      const vaultValid =
        storedVault && (!storedVault.userId || storedVault.userId === me.id)
          ? storedVault
          : null

      if (vaultValid) {
        set({
          me,
          vault: vaultValid,
          sessionToken: payload.sessionToken ?? null,
          rememberMe: true,
          phase: 'app',
        })
        void postAuthInit(set, get)
      } else if (payload.vault) {
        sealedVaultCache = payload.vault
        set({ me, pendingUnlock: payload.vault, sessionToken: payload.sessionToken ?? null, phase: 'unlock' })
      } else {
        set({ me, phase: 'auth' })
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        set({ phase: 'auth' })
      } else {
        // AUDIT HIGH: a non-401 boot failure used to flip phase to 'auth', so
        // the BootSplash RETRY card (the only place bootError renders) never
        // appeared — a signed-in user on a cold server was dumped on SignIn
        // with no explanation. Stay in boot and show the card.
        set({ phase: 'boot', bootError: 'SERVER UNREACHABLE — RETRY' })
      }
    }
  },

  async register({ displayName, username, password, rememberMe }) {
    const keys = await e2ee.generateIdentityKeys()
    // POST-QUANTUM: a fresh ML-KEM-1024 pair joins the vault payload; only
    // the PUBLIC half is published — room/session wraps become hybrid.
    const pqKeys = pqGenerate()
    // PURE POST-QUANTUM SIGNING — ML-DSA-65 keypair (FIPS 204). The private
    // half is sealed in the vault; the public half is published with the
    // account so every envelope and prekey can be verified without ECDSA.
    const dsaKeys = generateDSAKeyPair()
    const packed = await packVault(
      keys.identityPrivJwk,
      keys.signingPrivJwk,
      password,
      { pub: pqKeys.pub, priv: pqKeys.priv },
      { pub: dsaKeys.pub, priv: dsaKeys.priv },
    )
    const payload = assertAuthPayload(
      await api.register({
      username: username || undefined,
      password,
      displayName,
      publicIdentityKey: keys.identityPubJwk,
      signingPublicKey: keys.signingPubJwk,
        vaultBlob: packed.blob,
        vaultSalt: packed.salt,
        pqPublicKey: JSON.stringify(pqKeys.pub),
        pqSigningPublicKey: JSON.stringify(dsaKeys.pub),
        rememberMe,
        // SECURITY (audit 6-a #1): the server now REQUIRES the device token —
        // registration without it used to skip the banned-device gate
        // entirely. The token is a random 32-byte hex blob in localStorage
        // (no fingerprinting, no PII).
        deviceToken: await getDeviceToken(),
      }),
      'ACCOUNT CREATED BUT SERVER RESPONSE WAS INVALID — TRY AGAIN',
    )
    const vault: Vault = {
      identityPrivJwk: keys.identityPrivJwk,
      signingPrivJwk: keys.signingPrivJwk,
      pqPub: pqKeys.pub,
      pqPriv: pqKeys.priv,
      dsaPub: dsaKeys.pub,
      dsaPriv: dsaKeys.priv,
      userId: payload.user.id,
      savedAt: Date.now(),
    }
    saveVault(vault, rememberMe)
    adoptSessionToken(payload.sessionToken)
    set((s) => ({
      me: payload.user,
      vault,
      sessionToken: payload.sessionToken ?? null,
      rememberMe,
      users: { ...s.users, [payload.user.id]: payload.user },
      phase: 'app',
    }))
    void postAuthInit(set, get)
  },

  async login({ username, password, rememberMe }) {
    let payload: Awaited<ReturnType<typeof api.login>>
    try {
      payload = await api.login({
        username,
        password,
        rememberMe,
        // AUD-BUG LOW: login never sent a deviceToken, so new-device sign-in
        // alerts and device-scoped session rows were dead on the browser path.
        // Same token the registration path already uses (localStorage, no PII).
        deviceToken: await getDeviceToken(),
      })
    } catch (err) {
      // ACCOUNT BANNED (or banned-device registration block): the server
      // responds 403 { banned: true, reason } — surface the BannedScreen.
      if (err instanceof ApiError && err.status === 403) {
        set({ bannedReason: err.message || 'SEVERE POLICY VIOLATION', phase: 'banned' })
        return
      }
      throw err
    }
    // ── TOTP SECOND FACTOR — the password stage succeeded but the server
    // issued only a 120-second single-use loginToken (no `user`, no session).
    // AUD-BUG HIGH: this branch used to fall through into assertAuthPayload,
    // which threw "SERVER RESPONSE INVALID" — 2FA users were PERMANENTLY
    // LOCKED OUT of their accounts. The SignIn screen now shows a code field.
    const totp = payload as { totpRequired?: boolean; loginToken?: string }
    if (totp && typeof totp.totpRequired === 'boolean' ? totp.totpRequired : false) {
      pendingTotpToken = typeof totp.loginToken === 'string' ? totp.loginToken : null
      if (!pendingTotpToken) throw new ApiError(502, 'SERVER RESPONSE INVALID — TRY AGAIN')
      set({ totpPending: true, rememberMe })
      return
    }
    await finishLogin(set, get, payload, password, rememberMe)
  },

  async verifyTotpLogin(code) {
    if (!pendingTotpToken) throw new ApiError(400, 'NO PENDING SIGN-IN — START AGAIN')
    const rememberMe = get().rememberMe
    let payload: Awaited<ReturnType<typeof api.login>>
    try {
      payload = await api.totpVerifyLogin(pendingTotpToken, code, rememberMe)
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        set({ bannedReason: err.message || 'SEVERE POLICY VIOLATION', phase: 'banned', totpPending: false })
        pendingTotpToken = null
        return
      }
      throw err
    }
    const auth = assertAuthPayload(payload, 'SERVER RESPONSE INVALID — TRY AGAIN')
    const user = auth.user
    pendingTotpToken = null
    if (user.status === 'BANNED') {
      set({ me: user, bannedReason: user.bannedReason ?? 'SEVERE POLICY VIOLATION', phase: 'banned', totpPending: false })
      return
    }
    adoptSessionToken(payload.sessionToken)
    // The password is deliberately NOT retained between the two stages —
    // so the vault restores the same way boot() does it: a device-sealed
    // vault from a previous rememberMe login opens without a password;
    // otherwise the existing UNLOCK screen asks for it (never a re-provision
    // here — re-provisioning would forge fresh identity keys).
    const localVault = await loadVault().catch(() => null)
    const vaultValid =
      localVault && (!localVault.userId || localVault.userId === user.id) ? localVault : null
    if (vaultValid) {
      set((s) => ({
        me: user,
        vault: vaultValid,
        sessionToken: payload.sessionToken ?? null,
        rememberMe,
        totpPending: false,
        users: { ...s.users, [user.id]: user },
        phase: 'app',
      }))
      void postAuthInit(set, get)
      return
    }
    if (payload.vault) {
      sealedVaultCache = payload.vault
      set({
        me: user,
        pendingUnlock: payload.vault,
        sessionToken: payload.sessionToken ?? null,
        rememberMe,
        totpPending: false,
        phase: 'unlock',
      })
      return
    }
    // Vault-less 2FA account (owner-level reset wiped the blob): the
    // password stage is required to re-provision — send back to sign-in.
    set({ me: user, totpPending: false, phase: 'auth' })
    get().pushToast('error', 'SIGN IN AGAIN TO RESTORE YOUR KEYS')
  },

  async unlockVault({ password, rememberMe }) {
    const { pendingUnlock, me } = get()
    if (!pendingUnlock || !me) return
    // Stash the sealed blob so PANIC LOCK can re-lock instantly (offline too)
    // without another server round trip.
    sealedVaultCache = pendingUnlock
    let vault: Vault
    try {
      vault = await unpackVault(pendingUnlock.blob, pendingUnlock.salt, password)
    } catch {
      // Wrong password on the unlock screen — keep the sealed blob cached so
      // PANIC LOCK still works, and surface a clear message instead of a
      // raw DOMException.
      get().pushToast('error', 'WRONG PASSWORD — VAULT NOT UNLOCKED')
      return
    }
    saveVault({ ...vault, userId: me.id }, rememberMe)
    adoptSessionToken(get().sessionToken)
    set({
      vault: { ...vault, userId: me.id },
      pendingUnlock: null,
      rememberMe,
      phase: 'app',
    })
    void postAuthInit(set, get)
  },

  setVaultLocal(vault) {
    const remember = get().rememberMe
    saveVault(vault, remember)
    set({ vault })
  },

  async recoveryProof(username, phrase) {
    try {
      const uname = username.trim().toLowerCase().replace(/^@/, '')
      const st = await api.recoveryStatus(uname)
      if (!st.hasRecovery || !st.verifierSalt) return null
      return { verifierSalt: st.verifierSalt }
    } catch {
      return null
    }
  },

  async resetRequest(username, phrase) {
    const uname = username.trim().toLowerCase().replace(/^@/, '')
    const st = await api.recoveryStatus(uname)
    if (!st.hasRecovery || !st.verifierSalt || !st.wrapSalt) throw new ApiError(404, 'NO RECOVERY KIT')
    const proof = await recoveryVerifier(normalizePhrase(phrase), st.verifierSalt)
    const res = await api.resetRequest({ username: uname, proof })
    // AUD-010: the wrap is EARNED with the proof — it rides the token now.
    if (!res.wrapBlob || !res.wrapSalt) throw new ApiError(502, 'RECOVERY WRAP MISSING FROM RESET RESPONSE')
    return { token: res.token, wrapBlob: res.wrapBlob, wrapSalt: res.wrapSalt }
  },

  async resetConfirm(username, token, phrase, newPassword, wrapBlob, wrapSalt, rememberMe) {
    try {
      const uname = username.trim().toLowerCase().replace(/^@/, '')
      // Unseal the phrase-sealed key bundle — full possession restored.
      const kit = await unpackRecoveryKit(normalizePhrase(phrase), wrapBlob, wrapSalt)
      // Re-seal the vault under the NEW password (the server installs this
      // blob atomically with the rotated credential).
      const packed = await packVault(
        kit.identityPrivJwk,
        kit.signingPrivJwk,
        newPassword,
        { pub: kit.pqPub ?? null, priv: kit.pqPriv ?? null },
      )
      const payload = assertAuthPayload(
        await api.resetConfirm(
          {
            username: uname,
            token,
            password: newPassword,
            vaultBlob: packed.blob,
            vaultSalt: packed.salt,
            pqPublicKey: kit.pqPub ? JSON.stringify(kit.pqPub) : undefined,
          },
          rememberMe,
        ),
        'RESET CONFIRMED BUT SERVER RESPONSE WAS INVALID',
      )
      const vault: Vault = {
        identityPrivJwk: kit.identityPrivJwk,
        signingPrivJwk: kit.signingPrivJwk,
        pqPub: kit.pqPub ?? null,
        pqPriv: kit.pqPriv ?? null,
        userId: payload.user.id,
        savedAt: Date.now(),
      }
      saveVault(vault, rememberMe)
      adoptSessionToken(payload.sessionToken)
      set((s) => ({
        me: payload.user,
        vault,
        sessionToken: payload.sessionToken ?? null,
        rememberMe,
        users: { ...s.users, [payload.user.id]: payload.user },
        phase: 'app',
      }))
      return true
    } catch {
      return false
    }
  },

  async logout() {
    void removePushSubscription(get().sessionToken)
    try {
      await api.logout()
    } catch {
      /* best effort */
    }
    disconnectRealtime()
    // APK BACKGROUND CONNECTOR — sign-out stops the keep-alive service
    // (no rings for a signed-out device).
    nativeDisconnectKeeper()
    // CALL TEARDOWN — WebRTC media does NOT ride the realtime socket:
    // disconnectRealtime() killed the socket but an ACTIVE CALL kept its
    // getUserMedia tracks + peer connections hot through logout (mic/cam
    // LED stayed on with nobody in the app). Mirror lockNow: end any call
    // phase before the vault seals.
    try {
      const { useCall } = await import('@/lib/calls')
      const callPhase = useCall.getState().phase
      if (callPhase !== 'idle') {
        if (callPhase === 'ringing-in') await useCall.getState().declineCall()
        else await useCall.getState().hangup('LOGOUT')
      }
    } catch {
      /* call engine unavailable — nothing to tear down */
    }
    clearVault()
    // Reload-logout fix cleanup: the persisted session token must die with
    // the session (both the sealed store and the in-memory Bearer header).
    clearSessionToken()
    setAuthToken(null)
    // SECURITY (audit F-6): drop this account's scoped key maps — the next
    // login (possibly as a different account) must not inherit them.
    const myId = get().me?.id
    lsRemoveUser(LS_ROOMKEYS_BASE, myId)
    lsRemoveUser(LS_VERIFIED_BASE, myId)
    saveLastConversation(myId, null)
    if (myId) {
      try {
        window.localStorage.removeItem(`${LS_ROOMKEYS_BASE}.enc.${myId}`)
      } catch {
        /* ignore */
      }
    }
    // SECURITY (audit C1-F3 / C5-F14): ratchet chains and X3DH prekey
    // PRIVATES are also per-user key material — a shared-device next login
    // (or a later same-origin XSS) must not be able to unseal them.
    lsRemoveUser(LS_RATCHET_BASE, myId)
    lsRemoveUser(LS_PREKEYS_BASE, myId)
    try {
      window.localStorage.removeItem(`${LS_RATCHET_BASE}.enc.${myId}`)
      window.localStorage.removeItem(`${LS_PREKEYS_BASE}.enc.${myId}`)
      window.sessionStorage.removeItem(`${LS_RATCHET_BASE}.plain.${myId}`)
      window.sessionStorage.removeItem(`${LS_PREKEYS_BASE}.plain.${myId}`)
    } catch {
      /* private mode */
    }
    // Cross-account preference/marker residue (audit C5-F16).
    // BUG SWEEP R3-F13: status seen-state is per-user now — wipe THIS
    // account's map (plus the legacy unscoped key from older builds).
    try {
      window.localStorage.removeItem(`ucxp.statusSeen.${myId}`)
      window.localStorage.removeItem('ucxp.statusSeen')
      window.localStorage.removeItem('erkama.customRingtone')
    } catch {
      /* ignore */
    }
    // SECURITY (audit 6-b #3): drafts are plaintext unsent messages — wipe
    // this account's draft map on logout so a following login on a shared
    // device can never read them.
    if (myId) {
      try {
        window.localStorage.removeItem(`ucxp.drafts.${myId}`)
        // Scheduled sends are drafts with a timer — same privacy wipe.
        window.localStorage.removeItem(`ucxp.scheduled.${myId}`)
      } catch {
        /* ignore */
      }
    }
    clearUnreadBadge()
    revokeAllMediaBlobUrls()
    // Stale typing timers must not fire against the NEXT login's state.
    for (const t of typingTimeouts.values()) clearTimeout(t)
    typingTimeouts.clear()
    set((s) => ({
      phase: 'auth',
      me: null,
      vault: null,
      sessionToken: null,
      pendingUnlock: null,
      conversations: [],
      activeId: null,
      threads: {},
      presence: {},
      typing: {},
      peerRead: {},
      verified: {},
      roomKeys: {},
      keyCache: {},
      ratchetOut: {},
      ratchetIn: {},
      cipherLog: [],
      realtimeOk: false,
      scheduled: [],
      contacts: [],
      statuses: [],
      statusThreads: {},
      statusAudience: [],
      notifications: [],
      // AUDIT FIX (cross-account leak): convPrefs (pins / mutes / archives /
      // stars) were NOT reset — account B silently inherited account A's
      // pinned ordering, muted chats, archived filters and starred markers,
      // because loadConversations skips the reload once convPrefsLoaded is
      // true. Both flags now reset with the rest of the session state.
      convPrefs: EMPTY_PREFS,
      convPrefsLoaded: false,
      // Cross-account residue sweep (audit wave 3): the directory, privacy
      // center state and security-event glyphs are PER-ACCOUNT — account B
      // must never see account A's contacts, block list or glyph overlays.
      users: {},
      privacyServer: null,
      privacyClient: { ...DEFAULT_CLIENT_PREFS },
      privacyLoaded: false,
      blockedIds: [],
      bannedReason: null,
      glyph: null,
      bootError: null,
      toasts: s.toasts,
    }))
  },

  // ── PANIC LOCK ───────────────────────────────────────────────
  // One keystroke re-seals the vault and shreds every in-memory secret:
  // keys, ratchet chains, threads/plaintext, presence, notifications.
  // The SERVER SESSION survives (this is a lock, not a logout), so the
  // vault password brings the app back exactly where it was. Anyone
  // standing behind the user sees only the unlock screen.
  async lockNow() {
    const st = get()
    if (st.phase !== 'app') return
    let blob = sealedVaultCache
    if (!blob) {
      // The sealed blob is always available from the server for the live
      // session; the cache above covers the offline case.
      try {
        const payload = await api.me()
        if (payload?.vault) {
          blob = payload.vault
          sealedVaultCache = blob
        }
      } catch {
        /* offline — fall through */
      }
    }
    if (!blob) {
      st.pushToast('error', 'PANIC LOCK UNAVAILABLE — GO ONLINE ONCE, THEN IT WORKS EVERYWHERE')
      return
    }
    // Keep the incoming-call state consistent: a lock while ringing declines
    // silently instead of ringing into the locked screen.
    try {
      const { useCall } = await import('@/lib/calls')
      if (useCall.getState().phase === 'ringing-in') useCall.getState().declineCall()
      else if (useCall.getState().phase !== 'idle') useCall.getState().hangup('LOCKED')
    } catch {
      /* call module unavailable — never block the lock */
    }
    disconnectRealtime()
    revokeAllMediaBlobUrls()
    clearUnreadBadge()
    set((s) => ({
      phase: 'unlock',
      pendingUnlock: blob,
      me: s.me,
      vault: null,
      sessionToken: s.sessionToken,
      conversations: [],
      activeId: null,
      threads: {},
      presence: {},
      typing: {},
      peerRead: {},
      verified: {},
      roomKeys: {},
      keyCache: {},
      ratchetOut: {},
      ratchetIn: {},
      cipherLog: [],
      notifications: [],
      statuses: [],
      statusThreads: {},
      statusAudience: [],
      realtimeOk: false,
      // Lock must be a real seal: the send-later outbox leaves with the keys.
      scheduled: [],
    }))
    st.pushToast('info', 'APP LOCKED — VAULT SEALED')
  },

  async panicWipe() {
    void removePushSubscription(get().sessionToken)
    try {
      await api.logout()
    } catch {
      /* best effort */
    }
    disconnectRealtime()
    // SECURITY (audit F-1): destroy the device-seal key with everything else.
    wipeDeviceSeal()
    try {
      // SECURITY (audit W-12): nuke only THIS app's storage. The old
      // blanket localStorage.clear() also destroyed unrelated origin data
      // (theme prefs of embedded tools, other dev apps on the origin).
      const doomedPrefixes = ['ucxp.', 'erkama.']
      for (const store of [window.localStorage, window.sessionStorage]) {
        const doomed: string[] = []
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i)
          if (k && doomedPrefixes.some((p) => k.startsWith(p))) doomed.push(k)
        }
        for (const k of doomed) store.removeItem(k)
      }
    } catch {
      /* ignore */
    }
    window.location.reload()
  },

  // ── cryptographic account deletion ──
  async deleteAccount(password) {
    try {
      await api.deleteAccount({ password })
      disconnectRealtime()
      // CALL TEARDOWN — same reason as logout(): an active call's media
      // tracks do not ride the socket and must not survive the wipe.
      try {
        const { useCall } = await import('@/lib/calls')
        const callPhase = useCall.getState().phase
        if (callPhase !== 'idle') {
          if (callPhase === 'ringing-in') await useCall.getState().declineCall()
          else await useCall.getState().hangup('ACCOUNT DELETED')
        }
      } catch {
        /* call engine unavailable */
      }
      clearVault()
      lsRemoveUser(LS_ROOMKEYS_BASE, get().me?.id)
      lsRemoveUser(LS_VERIFIED_BASE, get().me?.id)
      saveLastConversation(get().me?.id, null)
      // SECURITY (audit C1-F3): ratchet chains + X3DH prekey privates also
      // die with the account on this device.
      lsRemoveUser(LS_RATCHET_BASE, get().me?.id)
      lsRemoveUser(LS_PREKEYS_BASE, get().me?.id)
      const wipedId = get().me?.id
      if (wipedId) {
        try {
          window.localStorage.removeItem(`${LS_ROOMKEYS_BASE}.enc.${wipedId}`)
          window.localStorage.removeItem(`${LS_RATCHET_BASE}.enc.${wipedId}`)
          window.localStorage.removeItem(`${LS_PREKEYS_BASE}.enc.${wipedId}`)
          window.sessionStorage.removeItem(`${LS_RATCHET_BASE}.plain.${wipedId}`)
          window.sessionStorage.removeItem(`${LS_PREKEYS_BASE}.plain.${wipedId}`)
        } catch {
          /* ignore */
        }
        // Drafts die with the account (audit 6-b #3).
        try {
          window.localStorage.removeItem(`ucxp.drafts.${wipedId}`)
          // Scheduled sends die with the account too.
          window.localStorage.removeItem(`ucxp.scheduled.${wipedId}`)
        } catch {
          /* ignore */
        }
      }
      clearUnreadBadge()
      try {
        window.localStorage.removeItem('ucxp.beta-accepted')
      } catch {
        /* ignore */
      }
      revokeAllMediaBlobUrls()
      set((s) => ({
        phase: 'auth',
        me: null,
        vault: null,
        sessionToken: null,
        pendingUnlock: null,
        bannedReason: null,
        conversations: [],
        activeId: null,
        threads: {},
        presence: {},
        typing: {},
        peerRead: {},
        verified: {},
        roomKeys: {},
        keyCache: {},
        // BUG SWEEP R2-F7: match logout() — the wiped identity's Megolm
        // sender/receiver chains and the status audience must not survive
        // into the next login on a shared device (the persisted ratchet
        // stores ARE wiped; only the in-memory maps were left behind).
        ratchetOut: {},
        ratchetIn: {},
        cipherLog: [],
        realtimeOk: false,
        scheduled: [],
        contacts: [],
        statuses: [],
        statusThreads: {},
        statusAudience: [],
        notifications: [],
        // AUDIT FIX (cross-account leak): same convPrefs reset as logout().
        convPrefs: EMPTY_PREFS,
        convPrefsLoaded: false,
        // Same residue sweep as logout(): directory + privacy center state
        // belong to the deleted account, not to the next one.
        users: {},
        privacyServer: null,
        privacyClient: { ...DEFAULT_CLIENT_PREFS },
        privacyLoaded: false,
        blockedIds: [],
        glyph: null,
        bootError: null,
        toasts: s.toasts,
      }))
      get().pushToast('ok', 'ACCOUNT WIPED')
      return true
    } catch {
      get().pushToast('error', 'ACCOUNT DELETION FAILED')
      return false
    }
  },

  // ── local-only security events (Screen Shield) ──
  logLocalSystemEvent(text) {
    const { activeId } = get()
    if (!activeId) return
    const msg: MessageDTO = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      conversationId: activeId,
      senderId: 'system',
      kind: 'SYSTEM',
      replyToId: null,
      ciphertext: '',
      iv: '',
      signature: null,
      mediaId: null,
      media: null,
      ttlSeconds: null,
      expiresAt: null,
      createdAt: new Date().toISOString(),
      sender: {
        id: 'system',
        displayName: 'SYSTEM',
        accent: '#D71921',
        avatar: null,
        // SYSTEM events carry no crypto identity — placeholder JWKs satisfy
        // the DTO shape; they are never used for verification on SYSTEM msgs.
        publicIdentityKey: { kty: 'EC', crv: 'P-256' } as ErJWK,
        signingPublicKey: { kty: 'EC', crv: 'P-256' } as ErJWK,
      },
    }
    appendMessage(set, get, activeId, msg, text, false)
  },

  // ── data ──────────────────────────────────────────────────

  applyConvPrefs(mutate) {
    const me = get().me
    if (!me) return
    const next = mutate(get().convPrefs)
    saveConvPrefs(me.id, next)
    // MULTI-TAB: another tab of this account re-reads the same key from
    // localStorage instead of fighting with a stale in-memory copy.
    broadcastTab({ type: 'prefs', uid: me.id })
    set({ convPrefs: next, convPrefsLoaded: true })
  },

  async loadConversations() {
    const { me, vault } = get()
    if (!me || !vault) return
    // Load the zero-knowledge conversation prefs (pin/mute/archive/stars)
    // once per account, together with the first conversation fetch.
    const prefsPatch = get().convPrefsLoaded ? {} : { convPrefs: loadConvPrefs(me.id), convPrefsLoaded: true }
    set({ convLoading: true, ...prefsPatch })
    try {
      const data = asConversationList(await api.conversations())
      const users = { ...get().users }
      for (const c of data) for (const m of c.members) users[m.id] = m
      set({ conversations: data, users, convLoading: false })
      refreshUnreadBadge(totalUnread(get()))
      // Key healing: hand the room key to members that joined after the
      // last key distribution (fire-and-forget — never blocks the list).
      void healGroupKeys(set, get)
      // UCXP-MEGOLM-v2: answer any X3DH-INIT handshakes addressed to me
      // (responder side of new DIRECT sessions) — fire-and-forget.
      void processDirectHandshakes(set, get)
      // Membership changes bump Conversation.keyEpoch — rotate the group
      // session so removed members lose access to FUTURE traffic.
      void rotateOnEpochChange(set, get)
    } catch (err) {
      set({ convLoading: false })
      if (!(err instanceof ApiError && err.status === 401)) {
        get().pushToast('error', 'FAILED TO LOAD CONVERSATIONS')
      }
    }
  },

  async openConversation(id) {
    set({ activeId: id })
    saveLastConversation(get().me?.id, id)
    rtJoin(id)

    if (!get().threads[id]?.messages?.length) {
      set((s) => ({
        threads: {
          ...s.threads,
          [id]: s.threads[id] ?? { messages: [], plaintext: {}, mediaUrls: {}, senderVerified: {}, loading: true },
        },
      }))
    }
    try {
      // RACE GUARD — capture the wall-clock moment BEFORE the fetch. A
      // socket-delivered message that lands while we await must not be
      // wiped by the wholesale server-list replace (the reconnect resync
      // used to delete just-delivered messages until the next resync).
      const fetchStartedAt = Date.now()
      const { messages } = await api.messages(id)
      const serverIds = new Set(messages.map((m) => m.id))
      // Local messages that arrived DURING the fetch (socket path) are
      // kept — the server snapshot predates them. Older local-only ids are
      // retracted/deleted server-side and must NOT resurrect.
      // AUD-BUG LOW: optimistic ECHO bubbles (echo-* ids — pending sends and
      // FAILED sends awaiting retry) are exempt from the age cutoff. Their
      // ids can never collide with server rows, and retryEchoSend depends on
      // them surviving a refetch — a message the user failed to send used to
      // silently VANISH (text gone, no retry affordance) when a reconnect
      // resync or visibility resync re-ran this fetch.
      const local = get().threads[id]?.messages ?? []
      const oldestServer =
        messages.length > 0
          ? Math.min(...messages.map((m) => new Date(m.createdAt).getTime()))
          : Number.POSITIVE_INFINITY
      const inFlight = local.filter(
        (m) =>
          !serverIds.has(m.id) &&
          (m.id.startsWith('echo-') ||
            new Date(m.createdAt).getTime() >= fetchStartedAt - 1500 ||
            // AUDIT MEDIUM: pages fetched with LOAD OLDER sit outside the
            // newest-200 resync page and used to vanish on every reconnect
            // or alt-tab. Keep local rows OLDER than the fetched page.
            new Date(m.createdAt).getTime() < oldestServer - 1000),
      )
      const merged =
        inFlight.length > 0
          ? [...messages, ...inFlight].sort(
              (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
            )
          : messages
      set((s) => ({
        threads: {
          ...s.threads,
          [id]: { messages: merged, plaintext: s.threads[id]?.plaintext ?? {}, mediaUrls: s.threads[id]?.mediaUrls ?? {}, senderVerified: s.threads[id]?.senderVerified ?? {}, loading: false },
        },
      }))
      void decryptThread(set, get, id, merged)
    } catch {
      set((s) => ({
        threads: { ...s.threads, [id]: { ...(s.threads[id] ?? emptyThread()), loading: false } },
      }))
      get().pushToast('error', 'FAILED TO LOAD MESSAGES')
    }
    await get().markRead(id)
    // STALE GUARD (audit 6-b #6): compare the CURRENT selection. The old
    // check used an `activeId` captured BEFORE `set({ activeId: id })`, so
    // it fired on the normal first-open path (skipping the roster refresh
    // + key healing) and passed when the user had already switched away.
    if (get().activeId !== id) return
    // refresh conversation meta (unread reset)
    try {
      const { conversation } = await api.conversation(id)
      set((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === id
            ? { ...c, unread: 0, members: conversation.members, keyHolders: conversation.keyHolders }
            : c,
        ),
        users: (() => {
          const u = { ...s.users }
          for (const m of conversation.members) u[m.id] = m
          return u
        })(),
      }))
      // Fresh roster — heal late joiners while I hold the current key.
      void healGroupKeys(set, get)
    } catch {
      /* non-fatal */
    }
  },

  closeConversation() {
    set({ activeId: null })
  },

  async resolveContentKey(convId) {
    const conv = get().conversations.find((c) => c.id === convId)
    if (!conv) return null
    return getConversationKey(set, get, conv)
  },

  async resolveMediaKey(convId, pinnedVersion?: number) {
    const conv = get().conversations.find((c) => c.id === convId)
    if (!conv) return null
    return getMediaKey(set, get, conv, pinnedVersion)
  },

  async forwardTextTo(convId, text) {
    // TRUE E2EE FORWARD: the plaintext is re-encrypted for the target
    // conversation's session — at no point does plaintext travel the wire.
    const { vault, me } = get()
    if (!vault || !me || !convId) return false
    const conv = get().conversations.find((c) => c.id === convId)
    if (!conv) return false
    try {
      const fwd = `↪ ${text}`
      const { st, armorCtx } = await resolveSealState(set, get, conv)
      const sealed = await e2ee.compositeSeal(st, fwd, convId, me.id, 'TEXT', armorCtx)
      set({ ratchetOut: { ...get().ratchetOut, [convId]: sealed.state } })
      persistRatchetStates(get().me?.id, get().ratchetOut, get().ratchetIn)
      const signature = await e2ee.signEnvelope(vault.signingPrivJwk, convId, sealed.iv, sealed.ciphertext)
const signaturePq = vault.dsaPriv
  ? await e2ee.signEnvelopePq(vault.dsaPriv, convId, sealed.iv, sealed.ciphertext)
  : null
      const { message } = await api.sendMessage(convId, {
        kind: 'TEXT',
        ciphertext: sealed.ciphertext,
        iv: sealed.iv,
        signature,
      signaturePq: signaturePq ?? undefined,
      })
      appendMessage(set, get, convId, message, fwd)
      rtMessage(convId, message)
      return true
    } catch (err) {
      get().pushToast('error', 'FORWARD FAILED — ENCRYPTION ERROR')
      return false
    }
  },

  async editMessage(messageId, text) {
    // ── MESSAGE EDIT (sender-only, 15-minute window) ──
    // The new text is re-sealed under the SAME conversation session (E2EE
    // end-to-end: the server only ever sees fresh ciphertext) and the row
    // is PATCHed in place; `editedAt` marks it for every client.
    const { activeId, vault, me } = get()
    if (!activeId || !vault || !me) return false
    const conv = get().conversations.find((c) => c.id === activeId)
    if (!conv) return false
    const existing = get().threads[activeId]?.messages.find((m) => m.id === messageId)
    if (!existing || existing.senderId !== me.id || existing.kind !== 'TEXT') {
      get().pushToast('error', 'ONLY YOUR OWN TEXT MESSAGES CAN BE EDITED')
      return false
    }
    if (Date.now() - new Date(existing.createdAt).getTime() > 15 * 60_000) {
      get().pushToast('error', 'EDIT WINDOW EXPIRED (15 MINUTES)')
      return false
    }
    try {
      // Same on-device safety guard as a fresh send — edits must not become
      // a bypass lane for the moderation pre-encryption check.
      const guard = await guardOutgoingText(text)
      if (guard.blocked) {
        if (guard.banned) {
          set({ bannedReason: guard.reason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
        } else {
          get().pushToast('error', 'EDIT BLOCKED BY ON-DEVICE SAFETY GUARD')
        }
        return false
      }
      const { st, armorCtx } = await resolveSealState(set, get, conv)
      const sealed = await e2ee.compositeSeal(st, text, activeId, me.id, 'TEXT', armorCtx)
      set({ ratchetOut: { ...get().ratchetOut, [activeId]: sealed.state } })
      persistRatchetStates(get().me?.id, get().ratchetOut, get().ratchetIn)
      const signature = await e2ee.signEnvelope(vault.signingPrivJwk, activeId, sealed.iv, sealed.ciphertext)
const signaturePq = vault.dsaPriv
  ? await e2ee.signEnvelopePq(vault.dsaPriv, activeId, sealed.iv, sealed.ciphertext)
  : null
      const res = await api.editMessage(activeId, messageId, {
        kind: 'TEXT',
        ciphertext: sealed.ciphertext,
        iv: sealed.iv,
        signature,
      signaturePq: signaturePq ?? undefined,
      })
      set((s) => {
        const thread = s.threads[activeId]
        if (!thread) return {}
        const messages = thread.messages.map((m) =>
          m.id === messageId
            ? { ...m, ciphertext: sealed.ciphertext, iv: sealed.iv, signature, editedAt: res.editedAt }
            : m,
        )
        const plaintext = { ...thread.plaintext, [messageId]: text }
        return { threads: { ...s.threads, [activeId]: { ...thread, messages, plaintext } } }
      })
      logEnvelope(set, get, existing, text.length)
      return true
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (err instanceof ApiError && err.status === 403) {
        get().pushToast('error', 'EDIT REJECTED — WINDOW CLOSED OR NOT YOUR MESSAGE')
      } else if (/fetch|network|Failed to fetch/i.test(msg)) {
        get().pushToast('error', 'EDIT NOT SAVED — NO CONNECTION')
      } else {
        get().pushToast('error', 'EDIT NOT SAVED — ENCRYPTION ERROR')
      }
      return false
    }
  },

  async loadOlderMessages() {
    // ── OLDER HISTORY (before-cursor) ── the thread used to hard-stop at
    // the last 200 rows with no way up; now the scroll position is the
    // cursor and history walks back page-by-page.
    const { activeId } = get()
    if (!activeId) return false
    const thread = get().threads[activeId]
    if (!thread || thread.messages.length === 0 || thread.loading) return false
    const oldest = thread.messages[0]
    try {
      set((s) => {
        const t = s.threads[activeId]
        return t ? { threads: { ...s.threads, [activeId]: { ...t, loading: true } } } : {}
      })
      // COMPOUND CURSOR (audit ISA2-004): (createdAt, id) — same-instant
      // messages at the page boundary are no longer skipped forever.
      const { messages } = await api.messages(activeId, 100, oldest.createdAt, oldest.id)
      const known = new Set(get().threads[activeId]?.messages.map((m) => m.id) ?? [])
      const fresh = messages.filter((m) => !known.has(m.id))
      if (fresh.length === 0) {
        // BUGFIX (2026-12-30): history exhausted — the early return used to
        // leave thread.loading=true forever, so the "LOADING" pill rendered
        // permanently once the scrollback hit the top of the thread.
        set((s) => {
          const t = s.threads[activeId]
          return t ? { threads: { ...s.threads, [activeId]: { ...t, loading: false } } } : {}
        })
        return false
      }
      set((s) => {
        const t = s.threads[activeId]
        if (!t) return {}
        return {
          threads: {
            ...s.threads,
            [activeId]: { ...t, messages: [...fresh, ...t.messages], loading: false },
          },
        }
      })
      void decryptThread(set, get, activeId, fresh)
      return true
    } catch {
      set((s) => {
        const t = s.threads[activeId]
        return t ? { threads: { ...s.threads, [activeId]: { ...t, loading: false } } } : {}
      })
      get().pushToast('error', 'FAILED TO LOAD OLDER MESSAGES')
      return false
    }
  },

  async sendText(text, ttlSeconds, replyToId, conversationIdOverride) {
    const { vault, me } = get()
    // OPTIMISTIC-ECHO WAVE: the override targets a thread that may not be
    // the active one (retry of a failed echo, forward-to flow).
    const convId = conversationIdOverride ?? get().activeId
    if (!convId || !vault || !me) return false
    const conv = get().conversations.find((c) => c.id === convId)
    if (!conv) return false
    const activeId = convId

    try {
      // ── ON-DEVICE SAFETY GUARD ── runs BEFORE encryption and BEFORE any
      // network. 6/6 consensus → the message is blocked and an encrypted ban
      // request is submitted to the server (moderation endpoint).
      const guard = await guardOutgoingText(text)
      if (guard.blocked) {
        if (guard.banned) {
          set({ bannedReason: guard.reason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
        } else {
          get().pushToast('error', 'MESSAGE BLOCKED BY ON-DEVICE SAFETY GUARD')
        }
        return false
      }
      // AUDIT F4: resolveSealState rotates the session when the sender chain
      // nears the 65,536-envelope ceiling (was a permanent send brick).
      const { st, armorCtx } = await resolveSealState(set, get, conv)
      const sealed = await e2ee.compositeSeal(st, text, activeId, me.id, 'TEXT', armorCtx)
      set({ ratchetOut: { ...get().ratchetOut, [activeId]: sealed.state } })
      persistRatchetStates(get().me?.id, get().ratchetOut, get().ratchetIn)
      // PURE POST-QUANTUM: when EVERY recipient publishes an ML-DSA-65 key,
      // the message carries a PQ signature ONLY — no ECDSA fallback.
      const recipients = conv.members.filter((m) => m.id !== me.id)
      const allDsa = recipients.length > 0 && recipients.every((m) => !!m.pqSigningPublicKey)
      const signature = allDsa
        ? null
        : await e2ee.signEnvelope(vault.signingPrivJwk, activeId, sealed.iv, sealed.ciphertext)
      const signaturePq = vault.dsaPriv
        ? await e2ee.signEnvelopePq(vault.dsaPriv, activeId, sealed.iv, sealed.ciphertext)
        : null

      // ── OPTIMISTIC ECHO (SPEED WAVE) ──────────────────────────
      // The sealed message appears in the thread INSTANTLY — before the
      // server round-trip. UX: typing feels local-fast even on a
      // high-RTT deployment. The echo carries the REAL ciphertext/iv
      // (it is exactly what is being POSTed), a client-only `pending`
      // flag, and a `echo-` id that can never collide with server cuids.
      // When the server ack lands the echo is REPLACED by the canonical
      // MessageDTO (same ciphertext — zero visual jump); on failure the
      // echo flips to `failed` and a tap retries the send.
      const echoId = `echo-${crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
      const optimistic: MessageDTO = {
        id: echoId,
        conversationId: activeId,
        senderId: me.id,
        kind: 'TEXT',
        replyToId: replyToId ?? null,
        ciphertext: sealed.ciphertext,
        iv: sealed.iv,
        signature,
        signaturePq: signaturePq ?? undefined,
        mediaId: null,
        media: null,
        ttlSeconds: ttlSeconds > 0 ? ttlSeconds : null,
        expiresAt: null,
        createdAt: new Date().toISOString(),
        sender: {
          id: me.id,
          displayName: me.displayName,
          accent: me.accent,
          avatar: me.avatar ?? null,
          publicIdentityKey: me.publicIdentityKey,
          signingPublicKey: me.signingPublicKey,
        },
        pending: true,
      }
      appendMessage(set, get, activeId, optimistic, text)

      try {
        const { message } = await api.sendMessage(activeId, {
          kind: 'TEXT',
          ciphertext: sealed.ciphertext,
          iv: sealed.iv,
          signature: signature ?? undefined,
          signaturePq: signaturePq ?? undefined,
          ttlSeconds: ttlSeconds > 0 ? ttlSeconds : undefined,
          replyToId: replyToId ?? undefined,
        })
        // Server ack — swap the pending echo for the canonical DTO.
        replaceMessage(set, activeId, echoId, message)
        rtMessage(activeId, message)
        logEnvelope(set, get, message, text.length)
        scheduleSelfDestruct(set, get, message)
        return true
      } catch (sendErr) {
        // The POST failed — the echo stays in the thread, flagged failed,
        // plaintext kept so retryEchoSend can re-seal it later.
        markEchoFailed(set, activeId, echoId)
        throw sendErr
      }
    } catch (err) {
      // HONEST ERROR REPORTING (audit C3-F38): the old catch-all labelled
      // every failure "ENCRYPTION FAILED", which misled users — most send
      // failures are network or server-side, not crypto. Branch on cause.
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('NO CONTENT KEY')) {
        get().pushToast('error', 'MESSAGE NOT SENT — NO ENCRYPTION KEY FOR THIS CHAT YET (THEY MUST COME ONLINE ONCE)')
      } else if (err instanceof TypeError || /fetch|network|Failed to fetch/i.test(msg)) {
        get().pushToast('error', 'MESSAGE NOT SENT — NO CONNECTION, TRY AGAIN WHEN ONLINE')
      } else if (err instanceof ApiError && err.status === 429) {
        get().pushToast('error', 'MESSAGE NOT SENT — RATE LIMIT, WAIT A MOMENT')
      } else if (err instanceof ApiError && err.status === 403) {
        get().pushToast('error', 'MESSAGE NOT SENT — YOU ARE NOT A MEMBER OF THIS CHAT')
      } else if (err instanceof ApiError) {
        get().pushToast('error', `MESSAGE NOT SENT — SERVER ERROR (${err.status})`)
      } else {
        get().pushToast('error', 'MESSAGE NOT SENT — ENCRYPTION ERROR, REOPEN THE CHAT')
      }
      return false
    }
  },

  async retryEchoSend(conversationId, echoId) {
    const thread = get().threads[conversationId]
    const echo = thread?.messages.find((m) => m.id === echoId)
    const text = thread?.plaintext[echoId]
    // Only failed echoes are retryable; the plaintext must be held locally.
    if (!echo || !echo.failed || typeof text !== 'string' || text.length === 0) return false
    dropLocalMessage(set, conversationId, echoId)
    // Full pipeline re-run: fresh seal (ratchet advanced), fresh optimistic
    // echo, fresh POST. TTL/reply context ride along from the original.
    return get().sendText(
      text,
      echo.ttlSeconds ?? 0,
      echo.replyToId,
      conversationId,
    )
  },

  async sendImage(file, caption, ttlSeconds, replyToId, viewOnce = false) {
    const { activeId, vault, me } = get()
    if (!activeId || !vault || !me) return false
    const conv = get().conversations.find((c) => c.id === activeId)
    if (!conv) return false
    if (file.size > 5 * 1024 * 1024) {
      get().pushToast('error', 'FILE TOO LARGE (MAX 5MB — USE THE FILE BUTTON FOR BIGGER)')
      return false
    }

    try {
      // ── ON-DEVICE SAFETY GUARD ── six-crop image scan BEFORE encryption.
      const guard = await guardOutgoingMedia(file)
      if (guard.blocked) {
        if (guard.banned) {
          set({ bannedReason: guard.reason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
        } else {
          get().pushToast('error', 'MESSAGE BLOCKED BY ON-DEVICE SAFETY GUARD')
        }
        return false
      }
      const mediaKey = await getMediaKey(set, get, conv)
      if (!mediaKey) throw new Error('NO CONTENT KEY')

      // METADATA STRIP (privacy): the bytes that get encrypted are a fresh
      // canvas re-encode — EXIF/GPS/camera fingerprints never leave this
      // device. Filenames are neutralized in the sealed payload too.
      const sourceMime = file.type || 'application/octet-stream'
      const stripped = isImageMime(sourceMime)
        ? await stripImageMetadata(file, sourceMime)
        : { bytes: await file.arrayBuffer(), mime: sourceMime, stripped: false }
      // AUDIT FIX (AUD-011): never strip-fail SILENTLY — the user gets told
      // their image could not be re-encoded (original metadata rides the
      // encrypted payload).
      if (!stripped.stripped && isImageMime(sourceMime)) {
        get().pushToast('error', 'COULD NOT STRIP IMAGE METADATA — SENDING ORIGINAL BYTES')
      }
      const bytes = stripped.bytes
      const sealedMedia = await e2ee.encryptBytes(mediaKey, bytes)
      const up = await api.uploadMedia({
        ciphertext: sealedMedia.ciphertext,
        iv: sealedMedia.iv,
        size: bytes.byteLength,
      })

      const plainPayload = JSON.stringify({
        caption,
        mime: stripped.mime,
        name: neutralizeFileName(file.name),
        // GROUP sessions rotate on roster changes — pin the session version
        // so this image decrypts with the session it was sealed under.
        ...(conv.type === 'GROUP' ? { kv: get().roomKeys[conv.id]?.version ?? 0 } : {}),
        ...(viewOnce ? { viewOnce: true } : {}),
      })
      // AUDIT F4: ceiling-aware seal state (auto-rotation past 65,536).
      const { st, armorCtx } = await resolveSealState(set, get, conv)
      const sealed = await e2ee.compositeSeal(st, plainPayload, activeId, me.id, 'IMAGE', armorCtx)
      set({ ratchetOut: { ...get().ratchetOut, [activeId]: sealed.state } })
      persistRatchetStates(get().me?.id, get().ratchetOut, get().ratchetIn)
      const signature = await e2ee.signEnvelope(vault.signingPrivJwk, activeId, sealed.iv, sealed.ciphertext)
const signaturePq = vault.dsaPriv
  ? await e2ee.signEnvelopePq(vault.dsaPriv, activeId, sealed.iv, sealed.ciphertext)
  : null
      const { message } = await api.sendMessage(activeId, {
        kind: 'IMAGE',
        ciphertext: sealed.ciphertext,
        iv: sealed.iv,
        signature,
        signaturePq: signaturePq ?? undefined,
        mediaId: up.id,
        ttlSeconds: ttlSeconds > 0 ? ttlSeconds : undefined,
        replyToId: replyToId ?? undefined,
      })
      appendMessage(set, get, activeId, message, plainPayload)
      rtMessage(activeId, message)
      logEnvelope(set, get, message, bytes.byteLength)
      scheduleSelfDestruct(set, get, message)
      get().pushToast('ok', 'ENCRYPTED IMAGE SENT [AES-256-GCM]')
      return true
    } catch {
      get().pushToast('error', 'ENCRYPTED UPLOAD FAILED')
      return false
    }
  },

  // ── E2EE EMOJI REACTIONS ─────────────────────────────────────
  // A reaction is a first-class sealed envelope (kind 'REACTION',
  // plaintext JSON {t:'reaction', targetId, emoji}) — the relay sees
  // only ciphertext, exactly like every other message. It appends to
  // the thread but deliberately does NOT touch the conversation list
  // (no lastMessage bump, no reorder): reactions are metadata-grade
  // signals, not messages.
  async sendReaction(targetId, emoji) {
    const { activeId, vault, me } = get()
    if (!activeId || !vault || !me) return false
    const conv = get().conversations.find((c) => c.id === activeId)
    if (!conv) return false
    if (typeof emoji !== 'string' || emoji.length === 0 || emoji.length > 16) return false
    try {
      const plainPayload = JSON.stringify({ t: 'reaction', targetId, emoji })
      // AUDIT F4: ceiling-aware seal state (auto-rotation past 65,536).
      const { st, armorCtx } = await resolveSealState(set, get, conv)
      const sealed = await e2ee.compositeSeal(st, plainPayload, activeId, me.id, 'REACTION', armorCtx)
      set({ ratchetOut: { ...get().ratchetOut, [activeId]: sealed.state } })
      persistRatchetStates(get().me?.id, get().ratchetOut, get().ratchetIn)
      const signature = await e2ee.signEnvelope(vault.signingPrivJwk, activeId, sealed.iv, sealed.ciphertext)
const signaturePq = vault.dsaPriv
  ? await e2ee.signEnvelopePq(vault.dsaPriv, activeId, sealed.iv, sealed.ciphertext)
  : null
      const { message } = await api.sendMessage(activeId, {
        kind: 'REACTION',
        ciphertext: sealed.ciphertext,
        iv: sealed.iv,
        signature,
      signaturePq: signaturePq ?? undefined,
      })
      appendMessage(set, get, activeId, message, plainPayload, false)
      rtMessage(activeId, message)
      logEnvelope(set, get, message, plainPayload.length)
      return true
    } catch {
      get().pushToast('error', 'REACTION FAILED — NOT SENT')
      return false
    }
  },

  // ── E2EE VOICE NOTES ─────────────────────────────────────────
  // Recorded mic audio (webm/opus ≤ 8 MB) rides the existing FILE
  // pipeline: bytes AES-256-GCM encrypted with the conversation MEDIA
  // key, uploaded as an opaque asset, metadata {t:'voice', durationMs,
  // wave[]} sealed with the Megolm2 ratchet. The waveform bars live
  // INSIDE the encrypted envelope — the relay never learns the message
  // is audio, let alone its shape.
  async sendVoice(blob, durationMs, wave, ttlSeconds, replyToId) {
    const { activeId, vault, me } = get()
    if (!activeId || !vault || !me) return false
    const conv = get().conversations.find((c) => c.id === activeId)
    if (!conv) return false
    if (blob.size > 5 * 1024 * 1024) {
      // Server cap (POST /api/media rejects > 5MB) — the old 8MB client
      // limit made longer recordings fail with a generic send error.
      get().pushToast('error', 'VOICE NOTE TOO LONG (MAX 5MB)')
      return false
    }
    if (blob.size === 0) return false
    try {
      const mediaKey = await getMediaKey(set, get, conv)
      if (!mediaKey) throw new Error('NO CONTENT KEY')
      const bytes = await blob.arrayBuffer()
      const sealedMedia = await e2ee.encryptBytes(mediaKey, bytes)
      const up = await api.uploadMedia({
        ciphertext: sealedMedia.ciphertext,
        iv: sealedMedia.iv,
        size: bytes.byteLength,
      })
      const safeWave = Array.isArray(wave)
        ? wave.slice(0, 48).map((n) => Math.max(2, Math.min(100, Math.round(n))))
        : []
      const plainPayload = JSON.stringify({
        t: 'voice',
        name: 'voice-note.webm',
        mime: blob.type || 'audio/webm',
        size: bytes.byteLength,
        durationMs: Math.max(0, Math.round(durationMs)),
        wave: safeWave,
        // GROUP sessions rotate on roster changes — pin the session version
        // so this voice note decrypts with the session it was sealed under.
        ...(conv.type === 'GROUP' ? { kv: get().roomKeys[conv.id]?.version ?? 0 } : {}),
      })
      // AUDIT F4: ceiling-aware seal state (auto-rotation past 65,536).
      const { st, armorCtx } = await resolveSealState(set, get, conv)
      const sealed = await e2ee.compositeSeal(st, plainPayload, activeId, me.id, 'FILE', armorCtx)
      set({ ratchetOut: { ...get().ratchetOut, [activeId]: sealed.state } })
      persistRatchetStates(get().me?.id, get().ratchetOut, get().ratchetIn)
      const signature = await e2ee.signEnvelope(vault.signingPrivJwk, activeId, sealed.iv, sealed.ciphertext)
const signaturePq = vault.dsaPriv
  ? await e2ee.signEnvelopePq(vault.dsaPriv, activeId, sealed.iv, sealed.ciphertext)
  : null
      const { message } = await api.sendMessage(activeId, {
        kind: 'FILE',
        ciphertext: sealed.ciphertext,
        iv: sealed.iv,
        signature,
        signaturePq: signaturePq ?? undefined,
        mediaId: up.id,
        ttlSeconds: ttlSeconds > 0 ? ttlSeconds : undefined,
        replyToId: replyToId ?? undefined,
      })
      appendMessage(set, get, activeId, message, plainPayload)
      rtMessage(activeId, message)
      logEnvelope(set, get, message, bytes.byteLength)
      scheduleSelfDestruct(set, get, message)
      get().pushToast('ok', 'ENCRYPTED VOICE NOTE SENT [AES-256-GCM]')
      return true
    } catch {
      get().pushToast('error', 'ENCRYPTED VOICE NOTE FAILED')
      return false
    }
  },

  // ═══ SUPER-APP WAVE ═══════════════════════════════════════════
  // Every feature below rides the UCXP-MEGOLM-v2 ratchet exactly like
  // TEXT: the payload is sealed BEFORE it leaves this device, signed
  // with the sender's device key and relayed as opaque ciphertext.
  // The server cannot tell a poll from a love letter — by design.

  async sendInk(text, ttlSeconds, replyToId) {
    const clean = text.trim().slice(0, 4000)
    if (!clean) return false
    const guard = await guardOutgoingText(clean)
    if (guard.blocked) {
      if (guard.banned) {
        set({ bannedReason: guard.reason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
      } else {
        get().pushToast('error', 'MESSAGE BLOCKED BY ON-DEVICE SAFETY GUARD')
      }
      return false
    }
    const ok = await sendSealedKind(set, get, 'INK', JSON.stringify({ t: 'ink', text: clean }), {
      ttlSeconds,
      replyToId,
    })
    if (!ok) get().pushToast('error', 'INK MESSAGE FAILED — NOT SENT')
    return ok
  },

  async sendCapsule(text, unlockAt, ttlSeconds, replyToId) {
    const clean = text.trim().slice(0, 4000)
    if (!clean) return false
    const now = Date.now()
    if (!Number.isFinite(unlockAt) || unlockAt < now + 60_000 || unlockAt > now + 366 * 86_400_000) {
      get().pushToast('error', 'CAPSULE UNLOCK TIME OUT OF RANGE')
      return false
    }
    const guard = await guardOutgoingText(clean)
    if (guard.blocked) {
      if (guard.banned) {
        set({ bannedReason: guard.reason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
      } else {
        get().pushToast('error', 'MESSAGE BLOCKED BY ON-DEVICE SAFETY GUARD')
      }
      return false
    }
    const ok = await sendSealedKind(
      set,
      get,
      'CAPSULE',
      JSON.stringify({ t: 'capsule', text: clean, unlockAt: new Date(unlockAt).toISOString() }),
      { ttlSeconds, replyToId },
    )
    if (!ok) get().pushToast('error', 'TIME CAPSULE FAILED — NOT SENT')
    return ok
  },

  async sendBurn(text, replyToId) {
    const clean = text.trim().slice(0, 4000)
    if (!clean) return false
    const guard = await guardOutgoingText(clean)
    if (guard.blocked) {
      if (guard.banned) {
        set({ bannedReason: guard.reason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
      } else {
        get().pushToast('error', 'MESSAGE BLOCKED BY ON-DEVICE SAFETY GUARD')
      }
      return false
    }
    const ok = await sendSealedKind(set, get, 'BURN', JSON.stringify({ t: 'burn', text: clean }), {
      replyToId,
    })
    if (!ok) get().pushToast('error', 'BURN MESSAGE FAILED — NOT SENT')
    return ok
  },

  /** Protocol signal (burnack) — silent, metadata-grade, never bumps. */
  async sendBurnAck(targetId) {
    if (!targetId) return false
    return sendSealedKind(
      set,
      get,
      'SIGNAL',
      JSON.stringify({ t: 'burnack', targetId }),
      { updateConvMeta: false },
    )
  },

  async sendPoll(question, options, replyToId) {
    const q = question.trim().slice(0, 200)
    const opts = options.map((o) => o.trim().slice(0, 80)).filter((o) => o.length > 0).slice(0, 6)
    if (!q || opts.length < 2) {
      get().pushToast('error', 'POLL NEEDS A QUESTION + 2 OPTIONS')
      return false
    }
    const guard = await guardOutgoingText([q, ...opts].join(' \u2022 '))
    if (guard.blocked) {
      if (guard.banned) {
        set({ bannedReason: guard.reason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
      } else {
        get().pushToast('error', 'MESSAGE BLOCKED BY ON-DEVICE SAFETY GUARD')
      }
      return false
    }
    const qid = randomId12()
    const ok = await sendSealedKind(
      set,
      get,
      'POLL',
      JSON.stringify({ t: 'poll', qid, question: q, options: opts }),
      { replyToId },
    )
    if (!ok) get().pushToast('error', 'POLL FAILED — NOT SENT')
    return ok
  },

  async sendVote(qid, optionIdx) {
    if (!qid || !Number.isInteger(optionIdx) || optionIdx < 0 || optionIdx > 63) return false
    return sendSealedKind(set, get, 'VOTE', JSON.stringify({ t: 'vote', qid, optionIdx }), {
      updateConvMeta: false,
    })
  },

  async sendPollClose(qid) {
    if (!qid) return false
    const ok = await sendSealedKind(
      set,
      get,
      'SIGNAL',
      JSON.stringify({ t: 'pollclose', qid }),
      { updateConvMeta: false },
    )
    if (!ok) get().pushToast('error', 'COULD NOT CLOSE THE POLL')
    return ok
  },

  scheduleMessage(convId, text, sendAt, replyToId = null) {
    const { me } = get()
    if (!me || !convId) return false
    const clean = text.trim().slice(0, 4000)
    if (!clean) return false
    // Refuse the past + anything under a 5-second lead (honest, testable).
    if (!Number.isFinite(sendAt) || sendAt < Date.now() + 5_000) {
      get().pushToast('error', 'SCHEDULED SEND NEEDS A FUTURE TIME')
      return false
    }
    const item: ScheduledSend = {
      id: randomId12(),
      convId,
      text: clean,
      sendAt,
      createdAt: Date.now(),
      replyToId: replyToId ?? null,
      attempts: 0,
    }
    const next = [...get().scheduled, item].sort((a, b) => a.sendAt - b.sendAt)
    set({ scheduled: next })
    persistScheduled(me.id, next)
    get().logLocalSystemEvent(
      `SCHEDULED SEND QUEUED — ${new Date(sendAt).toLocaleString()} (${clean.length} chars)`,
    )
    return true
  },

  cancelScheduled(id) {
    const { me, scheduled } = get()
    const item = scheduled.find((s) => s.id === id)
    const next = scheduled.filter((s) => s.id !== id)
    set({ scheduled: next })
    if (me) persistScheduled(me.id, next)
    if (item) get().logLocalSystemEvent('SCHEDULED SEND CANCELLED')
  },

  sendScheduledNow(id) {
    const { me, scheduled } = get()
    const next = scheduled.map((s) => (s.id === id ? { ...s, sendAt: 0 } : s))
    set({ scheduled: next })
    if (me) persistScheduled(me.id, next)
    void get().dispatchDueScheduled()
  },

  async dispatchDueScheduled() {
    const st = get()
    // A dispatch is already in flight (ticker + focus + send-now can race):
    // remember that work arrived and drain once the current run finishes
    // instead of silently dropping the request for a full tick.
    if (dispatchingScheduled) {
      pendingScheduledDrain = true
      return
    }
    if (!st.me || !st.vault) return
    const me = st.me
    const now = Date.now()
    const live = get().scheduled
    // Retry-limit enforcement: items past the cap are dropped honestly
    // (an infinite retry storm would toast every 5s forever).
    const dropped = live.filter((s) => s.sendAt <= now && s.attempts >= SCHEDULED_MAX_ATTEMPTS)
    const due = live.filter((s) => s.sendAt <= now && s.attempts < SCHEDULED_MAX_ATTEMPTS)
    if (due.length === 0 && dropped.length === 0) return
    dispatchingScheduled = true
    pendingScheduledDrain = false
    try {
      const sentIds = new Set<string>()
      const failedIds = new Set<string>()
      let failedToastShown = false
      for (const item of due) {
        // Abort mid-flight when the session died (logout / lock / wipe):
        // never re-persist an outbox for an account that just left — that
        // used to resurrect the LS key logout had just removed.
        const cur = get()
        if (cur.phase !== 'app' || !cur.me || cur.me.id !== me.id || !cur.vault) return
        // Re-check the live list — cancelScheduled may run mid-dispatch.
        const current = cur.scheduled.find((s) => s.id === item.id)
        if (!current) continue // cancelled while we were busy
        const sent = await sendScheduledText(set, get, current)
        if (sent) {
          sentIds.add(current.id)
        } else {
          failedIds.add(current.id)
          // Toast only on the FIRST failure of an item (0→1 transition) —
          // the 5s retry loop must not spam the user.
          if (!failedToastShown && current.attempts === 0) {
            failedToastShown = true
            get().pushToast('error', 'SCHEDULED SEND FAILED — WILL RETRY (CHECK CONNECTION)')
          }
        }
      }
      // RECONCILE from the live list — never write back a stale snapshot
      // (the old code resurrected cancelled items and deleted items the
      // user scheduled DURING the dispatch).
      const sentOrDropped = new Set<string>([...sentIds, ...dropped.map((d) => d.id)])
      const next = get()
        .scheduled.filter((s) => !sentOrDropped.has(s.id))
        .map((s) => (failedIds.has(s.id) ? { ...s, attempts: s.attempts + 1 } : s))
      set({ scheduled: next })
      const stillMe = get().me
      if (stillMe && stillMe.id === me.id) persistScheduled(me.id, next)
      if (dropped.length > 0) {
        for (const d of dropped) get().logLocalSystemEvent('SCHEDULED SEND DROPPED — RETRY LIMIT REACHED')
        get().pushToast('error', 'SCHEDULED SEND GAVE UP AFTER RETRIES — SEE SECURITY LOG')
      }
    } finally {
      dispatchingScheduled = false
      if (pendingScheduledDrain) void get().dispatchDueScheduled()
    }
  },

  async sendRoll(game, sides) {
    const salt = randomId12() + randomId12() // 24 hex chars of commit salt
    const value = game === 'coin' ? (randomBelow(2) as 0 | 1) : 1 + randomBelow(Math.max(2, Math.min(120, sides ?? 6)))
    const commit = await sha256HexInput(`${salt}|${value}`)
    const ok = await sendSealedKind(
      set,
      get,
      'ROLL',
      JSON.stringify({ t: 'roll', game, sides: game === 'dice' ? Math.max(2, Math.min(120, sides ?? 6)) : 2, value, salt, commit }),
      {},
    )
    if (!ok) get().pushToast('error', 'ROLL FAILED — NOT SENT')
    return ok
  },

  async sendIou(op, amountCents, currency, who, note) {
    const cleanNote = (note ?? '').trim().slice(0, 140)
    const cents = Math.round(amountCents)
    if (cents <= 0 || cents > 100_000_000) {
      get().pushToast('error', 'AMOUNT OUT OF RANGE')
      return false
    }
    const cur = (currency || 'EUR').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'EUR'
    if (cleanNote) {
      const guard = await guardOutgoingText(cleanNote)
      if (guard.blocked) {
        if (guard.banned) {
          set({ bannedReason: guard.reason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
        } else {
          get().pushToast('error', 'MESSAGE BLOCKED BY ON-DEVICE SAFETY GUARD')
        }
        return false
      }
    }
    const ok = await sendSealedKind(
      set,
      get,
      'IOU',
      JSON.stringify({
        t: 'iou',
        uid: randomId12(),
        op,
        amountCents: cents,
        currency: cur,
        who,
        note: cleanNote,
      }),
      {},
    )
    if (!ok) get().pushToast('error', 'WALLET ENTRY FAILED — NOT SENT')
    else get().pushToast('ok', 'E2EE WALLET ENTRY RECORDED')
    return ok
  },

  // ── QR LINK — trusted-device approve + ECIES key hand-over ──
  async linkApproveAndDeliver({ code, linkPub }) {
    const { vault, me } = get()
    if (!vault || !me) return false
    try {
      const armed = await api.pairApprove({ code })
      // The vault payload: exactly the private halves the joining device
      // needs — sealed to ITS ephemeral key, unreadable to the relay.
      // AUDIT FIX (AUD-003): the PQ halves ride the link too — a linked
      // device must be able to decapsulate hybrid ML-KEM wraps.
      const sealed = await eciesSealToLink(
        linkPub,
        JSON.stringify({
          identityPrivJwk: vault.identityPrivJwk,
          signingPrivJwk: vault.signingPrivJwk,
          pqPub: vault.pqPub ?? null,
          pqPriv: vault.pqPriv ?? null,
        }),
      )
      await api.pairDeliver({
        approveToken: armed.approveToken,
        ephPub: sealed.ephPub,
        iv: sealed.iv,
        ct: sealed.ct,
      })
      get().pushToast('ok', 'DEVICE LINKED — KEYS SEALED END-TO-END')
      return true
    } catch (err) {
      get().pushToast(
        'error',
        err instanceof Error && err.message ? err.message : 'LINK FAILED — CODE MAY HAVE EXPIRED',
      )
      return false
    }
  },

  // ── QR LINK — joining-device consume + login ──
  async linkFinish(poll, linkPriv) {
    const vaultJson = await eciesOpenWithLink(linkPriv, poll.wrapped)
    const parsed = JSON.parse(vaultJson) as {
      identityPrivJwk?: ErJWK
      signingPrivJwk?: ErJWK
      pqPub?: unknown
      pqPriv?: unknown
    }
    if (!parsed.identityPrivJwk || !parsed.signingPrivJwk) {
      throw new Error('LINK VAULT PAYLOAD MALFORMED')
    }
    // PQXDH TYPE-FIX + hardening: the relayed PQ halves are VALIDATED
    // (k literal + base64 shape + exact key lengths) instead of blindly
    // cast — a malformed relayed key can never enter the device vault.
    const pqPub = e2ee.isValidPQPub(parsed.pqPub) ? parsed.pqPub : null
    const pqPriv = e2ee.isValidPQPriv(parsed.pqPriv) ? parsed.pqPriv : null
    if (poll.user.status === 'BANNED') {
      set({ me: poll.user, bannedReason: poll.user.bannedReason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
      return
    }
    const vault: Vault = {
      identityPrivJwk: parsed.identityPrivJwk,
      signingPrivJwk: parsed.signingPrivJwk,
      pqPub,
      pqPriv,
      userId: poll.user.id,
      savedAt: Date.now(),
    }
    saveVault(vault, true)
    adoptSessionToken(poll.sessionToken)
    set((s) => ({
      me: poll.user,
      vault,
      sessionToken: poll.sessionToken,
      rememberMe: true,
      users: { ...s.users, [poll.user.id]: poll.user },
      phase: 'app',
    }))
    void postAuthInit(set, get)
  },

  async loadMediaUrl(msgId) {
    const { activeId, threads, me } = get()
    if (!activeId) return null
    const thread = threads[activeId]
    const cached = thread?.mediaUrls?.[msgId]
    if (cached) return cached
    const msg = thread?.messages.find((m) => m.id === msgId)
    if (!msg?.mediaId) return null
    const conv = get().conversations.find((c) => c.id === activeId)
    if (!conv) return null
    try {
      const media = await api.media(msg.mediaId)
      // Media uploaded under a pinned GROUP session version (kv in the
      // encrypted metadata) must decrypt with THAT session — rotations
      // otherwise orphan every previously uploaded image/file/voice note.
      let pinnedKv: number | undefined
      const rawMeta = thread?.plaintext?.[msgId]
      if (typeof rawMeta === 'string' && rawMeta.length > 0) {
        try {
          const kv = (JSON.parse(rawMeta) as { kv?: unknown }).kv
          if (typeof kv === 'number' && Number.isFinite(kv)) pinnedKv = kv
        } catch {
          /* sealed payload — no pin */
        }
      }
      const mediaKey = await getMediaKey(set, get, conv, pinnedKv)
      if (!mediaKey) return null
      let bytes: ArrayBuffer
      try {
        bytes = await e2ee.decryptBytes(mediaKey, media.iv, media.ciphertext)
      } catch (decErr) {
        // Legacy DIRECT media was sealed under the static-ECDH media key.
        // Fall back to it once so old images/voice notes stay readable; new
        // media uses the session-seed key above.
        if (conv.type !== 'DIRECT') throw decErr
        const peer = conv.members.find((m) => m.id !== me?.id) ?? conv.members[0]
        const { vault } = get()
        if (!peer || !vault) throw decErr
        const legacyKey = await e2ee.deriveMediaKey(vault.identityPrivJwk, peer.publicIdentityKey, conv.id)
        bytes = await e2ee.decryptBytes(legacyKey, media.iv, media.ciphertext)
      }
      let mime = 'application/octet-stream'
      const raw = thread?.plaintext?.[msgId]
      if (raw) {
        try {
          mime = (JSON.parse(raw) as { mime?: string }).mime ?? mime
        } catch {
          /* keep generic */
        }
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }))
      // AUDIT F15: track the URL for lifecycle management (LRU eviction +
      // revoke-on-logout) — blobs previously lived for the tab's whole life.
      registerMediaBlobUrl(set, get, activeId, msgId, url)
      // CRITICAL: merge ONLY mediaUrls onto the CURRENT thread. A previous
      // whole-thread snapshot here raced the realtime decrypt pass — the
      // stale object (plaintext still unset) was written back AFTER the
      // decrypt landed, wiping it and leaving IMAGE/FILE bubbles stuck on
      // "DECRYPTING…" forever on the receiving side.
      set((s) => {
        const cur = s.threads[activeId]
        if (!cur) return {}
        return {
          threads: {
            ...s.threads,
            [activeId]: { ...cur, mediaUrls: { ...cur.mediaUrls, [msgId]: url } },
          },
        }
      })
      return url
    } catch {
      return null
    }
  },

  async markRead(id) {
    const { me } = get()
    if (!me) return
    const settings = me.settings ?? DEFAULT_SETTINGS
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === id ? { ...c, unread: 0, lastReadAt: new Date().toISOString() } : c,
      ),
    }))
    refreshUnreadBadge(totalUnread(get()))
    // AUDIT FIX (read-state pipeline): the server-side markRead ONLY advances
    // the caller's OWN lastReadAt (unread-badge source of truth + cross-device
    // sync). It is NOT the read-receipt to peers — that is the separate
    // rtReceipt broadcast below. Gating the server call behind the receipts
    // toggle meant "send no receipts" silently froze the reader's unread
    // counter forever (every resync resurrected stale badges). The server
    // call now ALWAYS happens; only the peer-facing receipt honours the
    // privacy setting.
    try {
      const { lastReadAt } = await api.markRead(id)
      if (settings.readReceipts) rtReceipt(id, lastReadAt)
    } catch {
      /* non-fatal */
    }
  },

  async createDirect(userId) {
    try {
      const { conversation, created } = await api.createConversation({ type: 'DIRECT', userIds: [userId] })
      set((s) => ({
        conversations: [
          conversation,
          ...s.conversations.filter((c) => c.id !== conversation.id),
        ],
      }))
      if (created) {
        // Olm-style X3DH initiation: derive the session root from the peer's
        // prekey bundle (triple/quad-DH) and publish the handshake. Falls back
        // silently to the deterministic static root when the peer has no
        // bundle yet (they never signed in on the upgraded client).
        const { vault, me } = get()
        const peer = conversation.members.find((m) => m.id !== me?.id) ?? null
        if (vault && me && peer) {
          try {
            await initiateX3dhOnce(set, get, conversation.id, peer)
          } catch (err) {
            const msg = err instanceof Error ? err.message : ''
            // ISA-004: never silently fall back to a static root on a key
            // mismatch — surface the possible MITM loudly. ISA-006: no
            // static-root fallback for new chats at all; resolveSealState
            // retries initiation on send.
            if (/KEY MISMATCH/i.test(msg)) {
              get().pushToast(
                'error',
                'PEER KEY CHANGED — SESSION REFUSED. COMPARE THE SAFETY CODE BEFORE CONTINUING.',
              )
            } else {
              get().pushToast(
                'error',
                'E2EE HANDSHAKE PENDING — ASK THEM TO SIGN IN ONCE, THEN SEND AGAIN.',
              )
            }
          }
        }
      }
      await get().openConversation(conversation.id)
      return conversation.id
    } catch {
      get().pushToast('error', 'COULD NOT OPEN CHANNEL')
      return null
    }
  },

  async createGroup(name, userIds) {
    const { vault, me } = get()
    if (!vault || !me) return null
    try {
      const { conversation, created } = await api.createConversation({
        type: 'GROUP',
        userIds,
        name,
      })
      if (created) {
        // Megolm-style: generate one group key, wrap per member via ECDH.
        const groupKey = e2ee.generateGroupKey()
        const wrapped: Array<{ forUserId: string; wrappedKey: string; iv: string; keyVersion: number; pqCt?: string; wrapMode?: 'PQ' | 'HYBRID' }> = []
        for (const member of conversation.members) {
          // POST-QUANTUM HYBRID: ML-KEM-1024 ciphertext rides the wrap row
          // whenever the member published a PQ key.
          const sealed = await e2ee.wrapKeyFor(
            groupKey,
            vault.identityPrivJwk,
            member.publicIdentityKey,
            conversation.id,
            member.pqPublicKey ?? null,
          )
          wrapped.push({
            forUserId: member.id,
            wrappedKey: sealed.wrappedKey,
            iv: sealed.iv,
            keyVersion: 1,
            pqCt: sealed.pqCt,
          })
        }
        await api.postKeys(conversation.id, { keys: wrapped })
        const roomKeys = { ...get().roomKeys, [conversation.id]: { keyB64: groupKey, version: 1 } }
        set({ roomKeys })
        persistRoomKeys(get().me?.id, roomKeys)
      }
      set((s) => ({
        conversations: [
          conversation,
          ...s.conversations.filter((c) => c.id !== conversation.id),
        ],
      }))
      await get().openConversation(conversation.id)
      return conversation.id
    } catch {
      get().pushToast('error', 'GROUP CREATION FAILED')
      return null
    }
  },

  async createCommunity(name, topic) {
    const { vault, me } = get()
    if (!vault || !me) return null
    try {
      const { conversation } = await api.createCommunity(name, topic)
      // Megolm-style: the founder generates the group key and wraps it for
      // themselves — without this the community is permanently un-sendable.
      const groupKey = e2ee.generateGroupKey()
      const sealed = await e2ee.wrapKeyFor(groupKey, vault.identityPrivJwk, me.publicIdentityKey, conversation.id, vault.pqPub ?? null)
      await api.postKeys(conversation.id, {
        keys: [{ forUserId: me.id, wrappedKey: sealed.wrappedKey, iv: sealed.iv, keyVersion: 1, pqCt: sealed.pqCt }],
      })
      const roomKeys = { ...get().roomKeys, [conversation.id]: { keyB64: groupKey, version: 1 } }
      set({ roomKeys })
      persistRoomKeys(get().me?.id, roomKeys)
      await get().loadConversations()
      await get().openConversation(conversation.id)
      return conversation
    } catch {
      get().pushToast('error', 'COMMUNITY CREATION FAILED')
      return null
    }
  },

  async updateSettings(patch) {
    const { me } = get()
    if (!me) return
    const next = { ...me.settings, ...patch }
    set((s) => ({ me: s.me ? { ...s.me, settings: next } : s.me }))
    try {
      const { user } = await api.patchProfile({ settings: patch })
      set((s) => ({ me: s.me ? { ...s.me, settings: user.settings } : s.me }))
    } catch {
      get().pushToast('error', 'SETTINGS SYNC FAILED')
    }
  },

  async updateProfile(patch) {
    try {
      const { user } = await api.patchProfile(patch)
      set((s) => ({ me: s.me ? { ...s.me, ...user, settings: s.me.settings } : s.me }))
      get().pushToast('ok', 'PROFILE UPDATED')
    } catch {
      get().pushToast('error', 'PROFILE UPDATE FAILED')
    }
  },

  // ── contacts (personal address book) ──

  async loadContacts() {
    const { me } = get()
    if (!me) return
    set({ contactsLoading: true })
    try {
      const { contacts } = await api.contacts()
      const users = { ...get().users }
      for (const c of contacts) users[c.user.id] = c.user
      set({ contacts, users, contactsLoading: false })
    } catch {
      set({ contactsLoading: false })
    }
  },

  async addContact(userId, nickname) {
    try {
      const { contact } = await api.addContact({ userId, nickname: nickname ?? undefined })
      set((s) => {
        const exists = s.contacts.some((c) => c.targetUserId === contact.targetUserId)
        const contacts = exists
          ? s.contacts.map((c) => (c.targetUserId === contact.targetUserId ? contact : c))
          : [...s.contacts, contact]
        return { contacts, users: { ...s.users, [contact.user.id]: contact.user } }
      })
      get().pushToast('ok', 'CONTACT SAVED')
      return true
    } catch {
      get().pushToast('error', 'COULD NOT SAVE CONTACT')
      return false
    }
  },

  async removeContact(userId) {
    set((s) => ({ contacts: s.contacts.filter((c) => c.targetUserId !== userId) }))
    try {
      await api.removeContact(userId)
    } catch {
      /* already removed locally — the next load re-syncs */
    }
  },

  // ── STATUS — WhatsApp-style 24h ephemeral updates (E2EE) ──
  // Plaintext exists ONLY in statusThreads (memory) — the server row is
  // ciphertext + per-viewer wrapped keys it cannot open.

  async loadStatuses() {
    const { me, vault } = get()
    if (!me || !vault) return
    set({ statusesLoading: true })
    try {
      const { statuses, audience } = await api.getStatus()
      // Decrypt every row addressed to us (own rows unwrap the
      // self-addressed key copy). Tampered rows → null placeholder.
      const threads: Record<string, StatusPlaintext | null> = {}
      for (const dto of statuses) {
        threads[dto.id] = await openStatus(dto, me.id, vault.identityPrivJwk)
      }
      const users = { ...get().users }
      for (const s of statuses) users[s.userId] = s.user
      // AUDIT F14: keep the MUTUAL audience for the composer.
      set({ statuses, statusThreads: threads, statusAudience: audience ?? [], users, statusesLoading: false })
    } catch {
      set({ statusesLoading: false })
    }
  },

  async postStatus(text, bg) {
    const { me, vault } = get()
    if (!me || !vault) return false
    const clean = text.trim()
    if (!clean) return false
    if (clean.length > STATUS_MAX_TEXT) {
      get().pushToast('error', 'STATUS TOO LONG')
      return false
    }
    try {
      // 1. Fresh content key per status — sealed payload never touches the relay.
      const { ciphertext, iv, keyB64 } = await sealStatus(clean, bg)
      const id = newStatusId()
      // 2. Wrap the content key per viewer: myself (so other devices can
      //    read my own status) + the MUTUAL audience from the server
      //    (contacts ∪ followers — AUDIT F14: followers were previously
      //    silently unable to see my statuses because no key row could
      //    exist for anyone outside my own address book). Members with a
      //    stale/missing public key are skipped — they simply won't see
      //    this one status; the next audience refresh repairs them.
      const audience = get().statusAudience
      let viewers: Array<{ id: string; pubJwk: ErJWK }> = []
      const seenViewers = new Set<string>()
      if (me.publicIdentityKey) {
        viewers.push({ id: me.id, pubJwk: me.publicIdentityKey })
        seenViewers.add(me.id)
      }
      for (const a of audience) {
        if (seenViewers.has(a.id) || viewers.length >= 256) continue
        if (!a.publicIdentityKey) continue
        try {
          viewers.push({ id: a.id, pubJwk: JSON.parse(a.publicIdentityKey) as ErJWK })
          seenViewers.add(a.id)
        } catch {
          /* stale key row — skip this member for this status */
        }
      }
      if (audience.length === 0) {
        // Audience cache empty (fresh login, no GET yet) — one refresh, then
        // fall back to the local address book if the server still ships none.
        await get().loadStatuses()
        const refreshed = get().statusAudience
        for (const a of refreshed) {
          if (seenViewers.has(a.id) || viewers.length >= 256) continue
          if (!a.publicIdentityKey) continue
          try {
            viewers.push({ id: a.id, pubJwk: JSON.parse(a.publicIdentityKey) as ErJWK })
            seenViewers.add(a.id)
          } catch {
            /* stale key row */
          }
        }
        if (refreshed.length === 0) {
          for (const c of get().contacts) {
            if (seenViewers.has(c.targetUserId) || viewers.length >= 256) continue
            if (!c.user?.publicIdentityKey) continue
            viewers.push({ id: c.targetUserId, pubJwk: c.user.publicIdentityKey })
            seenViewers.add(c.targetUserId)
          }
        }
      }
      const keys: Array<{ forUserId: string; wrappedKey: string; iv: string; keyVersion: number }> = []
      for (const v of viewers) {
        const wrapped = await e2ee.wrapKeyFor(keyB64, vault.identityPrivJwk, v.pubJwk, id)
        keys.push({ forUserId: v.id, wrappedKey: wrapped.wrappedKey, iv: wrapped.iv, keyVersion: 1 })
      }
      // 3. Ship ciphertext + wrapped keys only.
      await api.postStatus({ id, ciphertext, iv, keys })
      // 4. Optimistic local thread + re-sync (server sets the authoritative TTL).
      set((s) => ({
        statusThreads: {
          ...s.statusThreads,
          [id]: { t: 'status', text: clean, bg, ts: Date.now() },
        },
      }))
      await get().loadStatuses()
      return true
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        get().pushToast('error', 'STATUS LIMIT — TRY LATER')
      } else {
        get().pushToast('error', 'STATUS POST FAILED')
      }
      return false
    }
  },

  async deleteStatus(id) {
    set((s) => {
      const threads = { ...s.statusThreads }
      delete threads[id]
      return { statuses: s.statuses.filter((st) => st.id !== id), statusThreads: threads }
    })
    try {
      await api.deleteStatus(id)
    } catch {
      /* already gone locally — the next load re-syncs */
    }
  },

  // ── WhatsApp-style heads-up notifications ──

  pushNotification(n) {
    const id = notificationSeq()
    const item: RichNotification = { ...n, id, createdAt: Date.now() }
    set((s) => ({ notifications: [...s.notifications.slice(-4), item] }))
    setTimeout(() => get().dismissNotification(id), 6500)
    return id
  },

  updateNotificationBody(id, body) {
    set((s) => ({
      notifications: s.notifications.map((n) => (n.id === id ? { ...n, body } : n)),
    }))
  },

  dismissNotification(id) {
    set((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) }))
  },

  // ── interaction ───────────────────────────────────────────

  setTyping(isTyping) {
    const { activeId, me } = get()
    if (!activeId || !me) return
    const settings = me.settings ?? DEFAULT_SETTINGS
    if (!settings.typingIndicators && isTyping) return
    rtTyping(activeId, isTyping)
  },

  async fingerprintWith(userId) {
    const { me, users } = get()
    if (!me) return null
    let peer = users[userId]
    if (!peer) {
      try {
        peer = await api.getUser(userId)
        set((s) => ({ users: { ...s.users, [userId]: peer as PublicUser } }))
      } catch {
        return null
      }
    }
    try {
      return await e2ee.computeFingerprint(me.publicIdentityKey, peer.publicIdentityKey)
    } catch {
      return null
    }
  },

  confirmVerify(userId, fingerprint) {
    const { me } = get()
    if (!me) return
    const verified = { ...get().verified, [userId]: fingerprint }
    set({ verified })
    lsWriteUser(LS_VERIFIED_BASE, me.id, verified)
    rtVerified(userId, me.displayName)
    rtGlyph(userId, 'confirm')
    get().pushToast('ok', 'IDENTITY VERIFIED — SAS MATCHED')
    get().triggerGlyph('confirm')
  },

  unverifyUser(userId) {
    const verified = { ...get().verified }
    delete verified[userId]
    set({ verified })
    lsWriteUser(LS_VERIFIED_BASE, get().me?.id, verified)
    get().pushToast('info', 'VERIFICATION REMOVED')
  },

  /** QR CONTACT BEAM — same verified map as SAS, different provenance:
   *  the peer's identity key was carried OUT-OF-BAND on their QR, the
   *  server copy matched it, and the contact was saved. rtVerified fires
   *  so the peer sees the verification event live. */
  confirmVerifyViaQr(userId, fingerprint) {
    const { me } = get()
    if (!me) return
    const verified = { ...get().verified, [userId]: fingerprint }
    set({ verified })
    lsWriteUser(LS_VERIFIED_BASE, me.id, verified)
    rtVerified(userId, me.displayName)
    get().pushToast('ok', 'CONTACT QR VERIFIED — IDENTITY KEYS MATCH')
    get().triggerGlyph('confirm')
  },

  // SECURITY (audit 6-b #1): the ONLY sanctioned write path for room keys.
  // Updates live state and persists the map SEALED under the non-extractable
  // device key (per-user). key-shield rotation/restore used to bypass this
  // and write a plaintext global blob — that regression is closed.
  updateRoomKeys(next) {
    set({ roomKeys: next })
    persistRoomKeys(get().me?.id, next)
  },

  pushToast(kind, text) {
    const id = toastSeq++
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }))
    setTimeout(() => get().dismissToast(id), 4200)
  },

  // ── LIVE USER COUNTER ──────────────────────────────────────
  async refreshLiveStats() {
    try {
      const stats = await api.stats()
      set({
        liveStats: {
          registered: Number(stats?.registered ?? 0),
          online: Number(stats?.online ?? 0),
        },
      })
    } catch {
      /* counter is best-effort — never blocks the UI */
    }
  },

  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },

  triggerGlyph(pattern) {
    set({ glyph: { pattern, ts: Date.now() } })
    setTimeout(() => {
      const g = get().glyph
      if (g && Date.now() - g.ts >= 3800) set({ glyph: null })
    }, 4000)
  },

  clearGlyph() {
    set({ glyph: null })
  },
}))

// ── SCHEDULED MESSAGES (send-later outbox) ─────────────────

/** A client-side queued send. The server never sees it until dispatch:
 *  content, recipient and timing stay on this device (privacy by design —
 *  scheduling through a server queue would leak “a message is planned”).
 *  Persistence matches the drafts model exactly: plaintext under a
 *  per-account LS key (device-local, same trust boundary as unsent
 *  drafts), wiped on logout / panic wipe / account deletion, sealed out of
 *  memory by lockNow(). */
export interface ScheduledSend {
  id: string
  convId: string
  text: string
  /** Epoch ms. 0 = “send now” flag set by sendScheduledNow(). */
  sendAt: number
  createdAt: number
  replyToId: string | null
  /** Failed dispatch attempts (kept for retry; surfaced in the UI). */
  attempts: number
}

const LS_SCHEDULED_BASE = 'ucxp.scheduled'

function persistScheduled(userId: string, items: ScheduledSend[]): void {
  try {
    window.localStorage.setItem(`${LS_SCHEDULED_BASE}.${userId}`, JSON.stringify(items))
  } catch {
    /* quota / private mode — the outbox degrades to memory-only */
  }
}

function loadScheduled(userId: string): ScheduledSend[] {
  try {
    const raw = window.localStorage.getItem(`${LS_SCHEDULED_BASE}.${userId}`)
    if (!raw) return []
    const arr = JSON.parse(raw) as unknown
    if (!Array.isArray(arr)) return []
    return arr.filter(
      (x): x is ScheduledSend =>
        !!x &&
        typeof x === 'object' &&
        typeof (x as ScheduledSend).id === 'string' &&
        typeof (x as ScheduledSend).convId === 'string' &&
        typeof (x as ScheduledSend).text === 'string' &&
        Number.isFinite((x as ScheduledSend).sendAt),
    ).map((x) => ({
      ...x,
      // Normalize the retry counter — legacy items without the field made
      // `attempts + 1` NaN, which silently broke the retry-limit UI.
      attempts: Number.isFinite(x.attempts) && (x.attempts as number) >= 0 ? x.attempts : 0,
      replyToId: typeof x.replyToId === 'string' ? x.replyToId : null,
      createdAt: Number.isFinite(x.createdAt) ? x.createdAt : Date.now(),
    }))
  } catch {
    return []
  }
}

/** One dispatch in flight at a time (the ticker + focus can race). */
let dispatchingScheduled = false
/** Set when dispatchDueScheduled is requested while one is already running. */
let pendingScheduledDrain = false
/** A permanently-failing item is dropped after this many attempts. */
const SCHEDULED_MAX_ATTEMPTS = 5

/** Seal + send one queued item to ITS conversation (not necessarily active).
 *  True = item is done (sent, or honestly dropped). False = retry later. */
async function sendScheduledText(
  set: SetState,
  get: GetState,
  item: ScheduledSend,
): Promise<boolean> {
  const { vault, me } = get()
  if (!vault || !me) return false
  const conv = get().conversations.find((c) => c.id === item.convId)
  if (!conv) {
    // Conversation vanished (left/deleted) — keep the text locally, drop
    // from the outbox; silently looping forever would be dishonest.
    get().logLocalSystemEvent('SCHEDULED SEND DROPPED — CONVERSATION NO LONGER A MEMBER')
    return true
  }
  try {
    // Same on-device safety guard as an immediate send — scheduled content
    // gets zero leniency (it is checked at DISPATCH time, not queue time).
    const guard = await guardOutgoingText(item.text)
    if (guard.blocked) {
      if (guard.banned) {
        set({ bannedReason: guard.reason ?? 'SEVERE POLICY VIOLATION', phase: 'banned' })
      } else {
        get().pushToast('error', 'SCHEDULED MESSAGE BLOCKED BY ON-DEVICE SAFETY GUARD')
      }
      get().logLocalSystemEvent('SCHEDULED SEND DROPPED — SAFETY GUARD')
      return true
    }
    const { st, armorCtx } = await resolveSealState(set, get, conv)
    const sealed = await e2ee.compositeSeal(st, item.text, item.convId, me.id, 'TEXT', armorCtx)
    set({ ratchetOut: { ...get().ratchetOut, [item.convId]: sealed.state } })
    persistRatchetStates(me.id, get().ratchetOut, get().ratchetIn)
    const signature = await e2ee.signEnvelope(vault.signingPrivJwk, item.convId, sealed.iv, sealed.ciphertext)
const signaturePq = vault.dsaPriv
  ? await e2ee.signEnvelopePq(vault.dsaPriv, item.convId, sealed.iv, sealed.ciphertext)
  : null
    const { message } = await api.sendMessage(item.convId, {
      kind: 'TEXT',
      ciphertext: sealed.ciphertext,
      iv: sealed.iv,
      signature,
      signaturePq: signaturePq ?? undefined,
      replyToId: item.replyToId ?? undefined,
    })
    // The SERVER ACCEPTED the envelope — the item is DONE no matter what
    // happens next. Returning false here would re-seal with a NEW chain
    // index on retry (uncatchable by the server's replay dedupe) and the
    // recipient would get the message twice.
    try {
      appendMessage(set, get, item.convId, message, item.text)
      rtMessage(item.convId, message)
      logEnvelope(set, get, message, item.text.length)
      scheduleSelfDestruct(set, get, message)
    } catch {
      /* local housekeeping failed — delivery already happened */
    }
    get().logLocalSystemEvent('SCHEDULED SEND DISPATCHED')
    return true
  } catch {
    return false // retry next tick
  }
}

let scheduledTickerBound = false

/** 5-second dispatch ticker + window-focus catch-up. Bound once per page
 *  load; a no-op while logged out. Catches tabs frozen by mobile browsers
 *  (the ticker stalls while frozen — focus fires on return). */
function bindScheduledTicker(get: GetState): void {
  if (scheduledTickerBound || typeof window === 'undefined') return
  scheduledTickerBound = true
  setInterval(() => {
    const st = get()
    if (st.phase !== 'app' || !st.me) return
    void st.dispatchDueScheduled()
  }, 5_000)
  window.addEventListener('focus', () => {
    const st = get()
    if (st.phase !== 'app' || !st.me) return
    void st.dispatchDueScheduled()
  })
}

// ── store helpers (non-reactive) ────────────────────────────

function emptyThread(): Thread {
  return { messages: [], plaintext: {}, mediaUrls: {}, senderVerified: {}, loading: false }
}

type SetState = (partial: Partial<ErkamaState> | ((s: ErkamaState) => Partial<ErkamaState>)) => void
type GetState = () => ErkamaState

/**
 * Anchor a session token after any successful auth (register/login/unlock/
 * QR-pair/boot): inject it into the API client (Bearer header) and persist
 * it device-sealed so a reload restores the session (reload-logout fix).
 */
function adoptSessionToken(token: string | null | undefined): void {
  if (!token) return
  setAuthToken(token)
  saveSessionToken(token)
}

let visibilityResyncBound = false

/**
 * AUD-PERF: every socket (re)connect AND every tab focus used to run a full
 * resync — conversation list (+ per-conversation key healing) plus a full
 * thread refetch/re-decrypt. Throttle to one full resync per 15 s; the
 * socket still delivers messages live inside that window.
 */
let lastFullResyncAt = 0
function shouldFullResync(minGapMs = 15000): boolean {
  const now = Date.now()
  if (now - lastFullResyncAt < minGapMs) return false
  lastFullResyncAt = now
  return true
}

/**
 * BACK-TO-FOREGROUND RESYNC — mobile browsers freeze background tabs and
 * may kill their sockets without the page ever noticing. When the user
 * returns, pull the conversation list + the open thread immediately so
 * messages that arrived while frozen APPEAR (fixes "message doesn't show
 * on mobile until reload"). Also re-runs the push subscription check so a
 * browser that revoked/rotated the subscription while frozen self-heals.
 */
function bindVisibilityResync(get: GetState): void {
  if (visibilityResyncBound || typeof document === 'undefined') return
  visibilityResyncBound = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    const st = get()
    if (st.phase !== 'app' || !st.sessionToken) return
    if (!shouldFullResync(15000)) {
      refreshUnreadBadge(totalUnread(st))
      return
    }
    void st.loadConversations()
    if (st.activeId) void st.openConversation(st.activeId)
    refreshUnreadBadge(totalUnread(st))
    void ensurePushSubscription(st.sessionToken)
  })
  // FIREFOX SUBSCRIPTION SELF-HEAL — Gecko never fires the SW
  // `pushsubscriptionchange` event, so a rotated/expired autopush
  // endpoint used to silently die until the tab happened to refocus.
  // A bounded hourly re-check keeps the subscription registered for as
  // long as the app is open (Chromium path is unaffected — the check
  // is a no-op when the persisted endpoint still matches).
  setInterval(() => {
    const st = get()
    if (st.phase !== 'app' || !st.sessionToken) return
    void ensurePushSubscription(st.sessionToken)
  }, 60 * 60 * 1000)
}

/** After a successful auth: load persisted caches, conversations, and connect realtime. */
/** PANIC LOCK — the sealed vault blob from the last boot/unlock, kept in
 *  module memory (never localStorage) so lockNow() can re-present the
 *  unlock screen instantly, even offline. */
let sealedVaultCache: { blob: string; salt: string } | null = null

/**
 * PURE POST-QUANTUM UPGRADE — make sure this device holds an ML-DSA-65
 * signing key and that the account's public half is published. New accounts
 * create it at registration; this covers accounts that predate the upgrade.
 * If another device already published the account key, this device does NOT
 * generate a competing one (that would break verification across devices).
 */
async function ensureDSAKey(set: SetState, get: GetState): Promise<void> {
  const { me, vault, rememberMe } = get()
  if (!me || !vault) return
  if (vault.dsaPriv && vault.dsaPub && vault.pqPriv && vault.pqPub) return
  // MULTI-DEVICE CONTRACT: the account-level DSA/KEM keys belong to the
  // device that published them. A device that does NOT hold the private
  // must never mint a competing public key (it would break verification
  // and unwrapping on the owning device) — it stays hybrid until it
  // re-provisions. Single-device accounts (the common case) upgrade fully.
  if (me.pqSigningPublicKey && !vault.dsaPriv) return
  try {
    // FULL POST-QUANTUM ON EVERY DEVICE — publish both halves:
    //   • ML-DSA-65 signing key (session transcripts, PQ prekey signatures)
    //   • ML-KEM-1024 device key (group-key wraps, PQKEM-INIT payload wraps)
    // Only clobber a published KEM key when THIS device owns the private.
    const dsaKeys = vault.dsaPriv && vault.dsaPub ? null : generateDSAKeyPair()
    const kemExistsElsewhere = !!me.pqPublicKey && !vault.pqPriv
    const kemKeys = !kemExistsElsewhere && !(vault.pqPriv && vault.pqPub) ? pqGenerate() : null
    if (!dsaKeys && !kemKeys) return
    const next: Vault = {
      ...vault,
      ...(dsaKeys ? { dsaPub: dsaKeys.pub, dsaPriv: dsaKeys.priv } : {}),
      ...(kemKeys ? { pqPub: kemKeys.pub, pqPriv: kemKeys.priv } : {}),
    }
    saveVault(next, rememberMe)
    set({ vault: next })
    const dsaPubToPublish = vault.dsaPub ?? dsaKeys?.pub
    const kemPubToPublish = next.pqPub ?? undefined
    await api.publishPQSigning(
      JSON.stringify(dsaPubToPublish),
      kemPubToPublish ? JSON.stringify(kemPubToPublish) : undefined,
    )
    set((s) => ({
      me: s.me
        ? {
            ...s.me,
            pqSigningPublicKey: dsaPubToPublish ?? s.me.pqSigningPublicKey,
            pqPublicKey: kemPubToPublish ?? s.me.pqPublicKey,
          }
        : s.me,
    }))
    get().pushToast('ok', 'FULL POST-QUANTUM KEYS PUBLISHED [ML-DSA-65 + ML-KEM-1024]')
  } catch {
    /* upgrade is best-effort — never block the session */
  }
}

async function postAuthInit(set: SetState, get: GetState) {
  const { sessionToken, me } = get()
  if (!sessionToken || !me) return

  // PRIVACY CENTER — load the server-enforced settings + block list so
  // every gate (face guard, PII guard, call blur, blocks) is live on boot.
  void useErkama.getState().loadPrivacy()

  // Unlock the Web Audio engine + desktop notifications while we are still
  // inside the sign-in user gesture — ringtones and alert sounds then work
  // on the very first incoming call/message without any extra click.
  ensureAudioCtx()
  // Notification permission asks happen HERE inside the gesture; Chrome's
  // quiet UI and iOS Safari resolve the prompt asynchronously, so the
  // subscribe call is retried the moment the permission actually lands.
  void primeNotifications().then((granted) => {
    if (granted) void ensurePushSubscription(get().sessionToken)
  })
  // WEB PUSH — subscribe this device so NEW MESSAGES + INCOMING CALLS pop
  // real system notifications even when the browser is closed or the
  // device locked (permission primed by the gesture above when needed).
  void ensurePushSubscription(sessionToken)
  // PWA / APK readiness: ask the browser to make local storage durable so
  // the E2EE vault, room keys and safety model survive quota pressure.
  void ensurePersistentStorage()
  // BACK-TO-FOREGROUND RESYNC — mobile browsers freeze background pages
  // (socket dies silently or events are lost). When the user returns to
  // the tab, pull everything that happened while we were frozen so the
  // conversation list, unread counts and the open thread are current.
  // Bound once per page load (postAuthInit can run after re-logins).
  bindVisibilityResync(get)

  const roomKeys = await loadRoomKeys(me.id)
  const verified = lsRead<Record<string, string>>(
    userScopedKey(LS_VERIFIED_BASE, me.id) ?? '',
    {},
  )
  set({ roomKeys, verified })

  // UCXP-MEGOLM-v2: restore sealed sender chains + receiver cursors, and
  // make sure the account has an X3DH prekey bundle published (fire-and-
  // forget — an upgrade path, never a login blocker).
  const ratchet = await loadRatchetStates(me.id)
  set({ ratchetOut: ratchet.out, ratchetIn: ratchet.inMap })
  void ensureDSAKey(set, get)
  void ensurePrekeys(set, get)

  // SCHEDULED MESSAGES — restore this account's send-later outbox and arm
  // the dispatch ticker (fires every 5s + on window focus; catches up on
  // anything that came due while the tab was frozen or closed).
  set({ scheduled: loadScheduled(me.id) })
  bindScheduledTicker(get)
  void get().dispatchDueScheduled()

  // APK BACKGROUND CONNECTOR — start the Android connection keeper
  // (foreground service + wake lock) so the WebView and its socket never
  // freeze in the background: incoming calls ring with the screen off.
  // No-op in a normal browser.
  nativeConnectKeeper()

  connectRealtime(sessionToken, {
    onAuthOk: (d) => {
      const presence = { ...get().presence }
      const onlineSet = new Set<string>(d.onlineUserIds)
      for (const id of onlineSet) presence[id] = true
      presence[get().me?.id ?? ''] = true
      // FULL SWEEP — the relay ships the complete online snapshot on every
      // auth-ok, so peers who went offline while OUR socket was down must
      // flip to false here. Only merging true left stale "online" ghosts
      // hanging until somebody's NEXT presence transition (hours on a
      // quiet instance).
      for (const id of Object.keys(presence)) {
        if (!onlineSet.has(id) && id !== get().me?.id) presence[id] = false
      }
      set({ presence, realtimeOk: true })
    },
    onAuthError: (d) => {
      // AUDIT FIX (realtime brittleness): ANY auth error used to permanently
      // kill realtime for the whole session — a single relay-side 5xx or the
      // 5s auth-probe timeout (transient API hiccup during a deploy) left all
      // rt* emitters as silent no-ops until a full page reload. Only a
      // DEFINITIVE rejection (invalid/expired/revoked token) tears the
      // socket down now; transient failures keep the socket connected — the
      // client re-emits erk:auth on the next reconnect tick.
      const reason = typeof (d as { error?: string } | null)?.error === 'string' ? (d as { error?: string }).error! : ''
      // Definitive = the token itself is bad (4xx-class rejections, session
      // revoked/expired). The relay phrases 4xx as "auth rejected (4xx)".
      const definitive =
        /invalid|expired|revoked|unauthorized|forbidden|account|rejected \(4\d\d\)/i.test(reason)
      if (definitive) {
        get().pushToast('error', 'REALTIME AUTH FAILED')
        disconnectRealtime()
      } else {
        // Transient — try again shortly (the socket itself stays alive).
        setTimeout(() => {
          const tok = get().sessionToken
          if (tok) rtReauth(tok)
        }, 2500)
      }
    },
    onConnectChange: (connected) => {
      set({ realtimeOk: connected })
      if (connected) {
        const { activeId } = get()
        if (activeId) rtJoin(activeId)
        if (!shouldFullResync(15000)) return
        // ── FULL RESYNC ON RECONNECT ── messages missed while the socket
        // was down are pulled from the server so the UI catches up with
        // EVERYTHING (sidebar order, unread counts, active thread).
        void get().loadConversations()
        void get().loadContacts()
        if (activeId) void get().openConversation(activeId)
      }
    },
    onMessageNew: ({ conversationId, message }) => {
      const state = get()
      const isActive = state.activeId === conversationId
      const known = state.threads[conversationId]?.messages?.some((m) => m.id === message.id)
      const convKnown = state.conversations.some((c) => c.id === conversationId)

      if (known) return
      // ── METADATA-GRADE ENVELOPES (VOTE / SIGNAL) ── the server never
      // bumps the list or pushes them; the RECEIVER must honor the same
      // contract or the sidebar reorder would leak "someone voted/signed"
      // as visible activity. They append (decrypt) into the thread when it
      // is open and are consumed by the poll tally / burnack processors —
      // never by the sidebar, banners, unread counters or sounds.
      const isMetaKind = message.kind === 'VOTE' || message.kind === 'SIGNAL'
      if (isMetaKind) {
        if (isActive && state.threads[conversationId]) {
          appendMessage(set, get, conversationId, message, undefined, false)
          void decryptThread(set, get, conversationId, [message])
        }
        return
      }
      if (!convKnown) {
        // Brand-new conversation (e.g. someone opened a channel with us) —
        // pull the full list so it appears in the sidebar.
        void get().loadConversations()
      }
      // ── SIDEBAR SYNC (bug found in live E2E testing) ──
      // The thread append path below only updates the OPEN thread; the
      // conversation list's lastMessage/updatedAt (preview + sort order)
      // must be updated for the ACTIVE conversation too — otherwise the
      // sidebar keeps a stale preview until the next full reload.
      set((s) => ({
        conversations: s.conversations
          .map((c) =>
            c.id === conversationId
              ? { ...c, lastMessage: message, updatedAt: message.createdAt }
              : c,
          )
          .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
      }))
      let notifId: number | null = null
      const sender = state.users[message.senderId] ?? message.sender ?? null
      // MUTED conversations suppress every notification surface — banner,
      // sound, system notification, glyph pulse — but the message still
      // lands in the thread/list (muted ≠ blocked).
      const mutedList = get().convPrefs.muted
      const isMuted = mutedList.includes(conversationId)
      if (message.senderId !== state.me?.id && !isMuted) {
        // ── WhatsApp-style heads-up banner (avatar + name + live preview) ──
        // NOTIFICATION PRIVACY tier 'stealth' hides even the sender here.
        const stealthBanner = (state.me?.settings.notifPrivacy ?? 'full') === 'stealth'
        notifId = get().pushNotification({
          kind: 'message',
          title: stealthBanner ? 'UCXP MESSENGER' : sender?.displayName ?? 'UNKNOWN',
          body: 'ENCRYPTED MESSAGE — TAP TO READ',
          avatar: stealthBanner ? null : sender?.avatar ?? null,
          accent: sender?.accent ?? '#D71921',
          conversationId,
        })
      }
      if (isActive && state.threads[conversationId]) {
        appendMessage(set, get, conversationId, message, undefined, false)
        // BUGFIX (audit F-21): a HIDDEN tab must not mark the thread as read
        // — the user hasn't seen the message yet. Only mark read when the
        // page is actually visible; the visibility-resync re-opens the
        // conversation (and marks read) when the tab returns to the front.
        if (typeof document === 'undefined' || !document.hidden) {
          void get().markRead(conversationId)
        }
      } else {
        set((s) => ({
          conversations: s.conversations
            .map((c) =>
              c.id === conversationId
                ? { ...c, unread: c.unread + 1, lastMessage: message, updatedAt: message.createdAt }
                : c,
            )
            .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
        }))
      }
      const st = get()
      refreshUnreadBadge(totalUnread(st))
      if (message.senderId !== st.me?.id && !isMuted) {
        const g = st.me?.settings?.glyphPulses !== false
        if (g) st.triggerGlyph('pulse')
        // ── Background alerts: custom Web-Audio sound + system notification ──
        const settings = st.me?.settings
        if (settings?.backgroundAlerts !== false) {
          // FIREFOX: Gecko ignores the notification `silent` option and
          // always plays its own OS alert — firing the Web Audio sound too
          // produced a double alert. On Gecko the system notification
          // (below) is the only sound source for hidden tabs.
          const gecko = isFirefox()
          const hidden = typeof document !== 'undefined' && document.hidden
          if (!(gecko && hidden)) {
            notifyIncomingMessage(
              (settings?.notificationSound ?? 'real-ping') as SoundId,
              {
                backgroundOnly: isActive && typeof document !== 'undefined' && !document.hidden,
              },
            )
          }
          if (hidden) {
            // DOUBLE-NOTIFICATION GUARD — when a Web-Push subscription
            // exists, the service worker ALREADY shows this message's
            // notification (its own tag). The page-side notification used
            // to stack on top of it with a DIFFERENT tag (conversationId
            // vs msg-<conversationId>) → two popups + double sound for one
            // message. With a live subscription the page stays silent and
            // the SW is the single OS surface (page-side remains the
            // fallback for browsers where the subscription failed).
            const pushWillNotify =
              typeof window !== 'undefined' && !!window.localStorage.getItem('ucxp.push.endpoint')
            if (!pushWillNotify) {
            // Tagged per conversation: a burst in one thread REPLACES its
            // notification instead of stacking. Silent on Chromium (the
            // Web Audio alert fired above); Gecko plays its own sound.
            // NOTIFICATION PRIVACY tiers:
            //   full    — "Name · Chat" title (WhatsApp-like)
            //   sender  — name only, chat stays secret
            //   stealth — a generic UCXP alert; not even the sender leaks
            const tier = st.me?.settings.notifPrivacy ?? 'full'
            const convName = st.conversations.find((c) => c.id === conversationId)?.name ?? null
            const who = st.users[message.senderId]?.displayName ?? 'UNKNOWN'
            if (tier === 'stealth') {
              void showSystemNotification({
                title: 'UCXP Messenger',
                body: 'NEW ENCRYPTED MESSAGE — OPEN UCXP TO READ',
                tag: conversationId,
                data: { conversationId },
              })
            } else if (tier === 'sender') {
              void showSystemNotification({
                title: who,
                body: 'SENT YOU AN ENCRYPTED MESSAGE — OPEN UCXP TO READ',
                tag: conversationId,
                data: { conversationId },
              })
            } else {
              void showSystemNotification({
                title: convName ? `${who} · ${convName}` : who,
                body: 'ENCRYPTED MESSAGE — OPEN UCXP TO READ',
                tag: conversationId,
                data: { conversationId },
              })
            }
            }
          }
        }
      }
      // Decrypt in the background, then upgrade the banner preview to the
      // real decrypted text (the notification lives ONLY on this device).
      // NOTIFICATION PRIVACY: tiers below 'full' never receive the preview.
      void decryptThread(set, get, conversationId, [message]).then(() => {
        if (notifId === null) return
        if ((get().me?.settings.notifPrivacy ?? 'full') !== 'full') return
        const plain = get().threads[conversationId]?.plaintext?.[message.id]
        if (typeof plain !== 'string' || plain.length === 0) return
        let preview = plain
        try {
          const meta = JSON.parse(plain) as { caption?: string; name?: string }
          if (meta && typeof meta === 'object') {
            preview = meta.caption ?? meta.name ?? '[ENCRYPTED ATTACHMENT]'
          }
        } catch {
          /* plain text message */
        }
        get().updateNotificationBody(
          notifId,
          preview.length > 90 ? `${preview.slice(0, 88)}…` : preview,
        )
      })
    },
    onTyping: ({ conversationId, userId, isTyping }) => {
      if (userId === get().me?.id) return
      set((s) => {
        const conv = { ...(s.typing[conversationId] ?? {}) }
        if (isTyping) conv[userId] = Date.now()
        else delete conv[userId]
        return { typing: { ...s.typing, [conversationId]: conv } }
      })
      const key = `${conversationId}:${userId}`
      const prev = typingTimeouts.get(key)
      if (prev) {
        clearTimeout(prev)
        typingTimeouts.delete(key)
      }
      if (isTyping) {
        typingTimeouts.set(
          key,
          setTimeout(() => {
            set((s) => {
              const conv = { ...(s.typing[conversationId] ?? {}) }
              delete conv[userId]
              return { typing: { ...s.typing, [conversationId]: conv } }
            })
            typingTimeouts.delete(key)
          }, 4200),
        )
      }
    },
    onReceipt: ({ conversationId, userId, lastReadAt }) => {
      if (userId === get().me?.id) return
      set((s) => ({ peerRead: { ...s.peerRead, [conversationId]: lastReadAt } }))
    },
    onPresence: ({ userId, online, onlineUserIds }) => {
      const presence = { ...get().presence, [userId]: online }
      if (onlineUserIds) {
        for (const id of onlineUserIds) presence[id] = true
        for (const id of Object.keys(presence)) {
          if (!onlineUserIds.includes(id)) presence[id] = false
        }
      }
      set({ presence })
    },
    onVerified: ({ byDisplayName }) => {
      get().pushToast('ok', `${byDisplayName} VERIFIED YOUR SESSION`)
      get().triggerGlyph('confirm')
    },
    onGlyph: ({ pattern }) => {
      get().triggerGlyph(pattern)
    },
    onConversationRevoked: ({ conversationId }) => {
      // The relay already dropped this socket from the room; mirror that
      // locally so the thread cannot keep rendering or accepting input.
      const st = get()
      st.pushToast('info', 'YOU NO LONGER HAVE ACCESS TO THIS CONVERSATION')
      const { [conversationId]: _revoked, ...threads } = st.threads
      set({
        conversations: st.conversations.filter((c) => c.id !== conversationId),
        activeId: st.activeId === conversationId ? null : st.activeId,
        threads,
      })
    },
  })

  // ── FULL LOGIN RESYNC ── every conversation, contact and the active
  // thread are pulled fresh from the server so a returning user ALWAYS
  // sees the complete up-to-date state (messages sent while away included).
  await get().loadConversations()
  await get().loadContacts()
  const current = get()
  // Reload with nothing selected: restore the thread the user had open, but
  // only if it still exists for THIS account (conversation may be gone).
  const restoreId = current.activeId ?? loadLastConversation(current.me?.id)
  if (restoreId && current.conversations.some((c) => c.id === restoreId)) {
    void get().openConversation(restoreId)
  }
}

/**
 * E2EE key healing for GROUP conversations: when I hold the current room key
 * and the roster contains members with NO wrapped key at that version (late
 * joiners), wrap the key for them and post it. The server stays blind — it
 * only ever relays opaque wrapped-key blobs. Fire-and-forget by design.
 */
async function healGroupKeys(set: SetState, get: GetState): Promise<void> {
  const { me, vault, conversations } = get()
  if (!me || !vault) return
  for (const conv of conversations) {
    if (conv.type !== 'GROUP') continue
    const holders = new Set(conv.keyHolders ?? [])
    const need = conv.members.filter((m) => m.id !== me.id && !holders.has(m.id))
    console.warn(
      `[KEY-HEAL] ${conv.name}: members=${conv.members.length} holders=${[...holders].length} need=${need.map((n) => n.username ?? n.id.slice(0, 6)).join(',') || 'none'}`,
    )
    if (need.length === 0) continue
    try {
      // Resolve the current room key: local cache first, then unwrap the
      // newest key version that was wrapped for me.
      let entry = get().roomKeys[conv.id] ?? null
      if (!entry) {
        const { keys } = await api.keys(conv.id)
        if (keys.length === 0) continue
        const mine = keys
          .filter((k) => k.forUserId === me.id)
          .sort((a, b) => b.keyVersion - a.keyVersion)[0]
        if (!mine) continue
        let fromUser = get().users[mine.fromUserId]
        if (!fromUser) {
          fromUser = await api.getUser(mine.fromUserId)
          set((s) => ({ users: { ...s.users, [mine.fromUserId]: fromUser as PublicUser } }))
        }
        const keyB64 = await e2ee.unwrapWrappedKey(
          mine.wrappedKey,
          mine.iv,
          vault.identityPrivJwk,
          fromUser.publicIdentityKey,
          conv.id,
          vault.pqPriv ?? null,
          mine.pqCt ?? null,
        )
        entry = { keyB64, version: mine.keyVersion }
        const next = { ...get().roomKeys, [conv.id]: entry }
        set({ roomKeys: next })
        persistRoomKeys(get().me?.id, next)
      }
      const wrapped: Array<{ forUserId: string; wrappedKey: string; iv: string; keyVersion: number; pqCt?: string; wrapMode?: 'PQ' | 'HYBRID' }> = []
      for (const m of need) {
        try {
          const sealed = await e2ee.wrapKeyFor(entry.keyB64, vault.identityPrivJwk, m.publicIdentityKey, conv.id, m.pqPublicKey ?? null)
          wrapped.push({ forUserId: m.id, wrappedKey: sealed.wrappedKey, iv: sealed.iv, keyVersion: entry.version, pqCt: sealed.pqCt })
        } catch {
          /* skip this member — public key unreachable/invalid */
        }
      }
      if (wrapped.length > 0) await api.postKeys(conv.id, { keys: wrapped })
    } catch {
      /* non-fatal — healing retries on the next roster refresh */
    }
  }
}

// ── UCXP-MEGOLM-v2 membership-driven rotation ───────────────
// The server bumps Conversation.keyEpoch whenever a member is removed or
// leaves. The epoch bump used to be a dead signal — remaining members kept
// the old session and a removed member could decrypt future traffic. Now:
// every remaining member that observes a NEW epoch immediately issues a
// fresh session version (Megolm new session) wrapped for the CURRENT
// roster only. The removed member keeps access to history (same as
// Matrix's stock behaviour) but can never read anything sent afterwards.

const LS_EPOCHS_BASE = 'erkama.epochs'

function readKnownEpochs(userId: string | null | undefined): Record<string, number> {
  if (!userId) return {}
  try {
    return lsRead<Record<string, number>>(userScopedKey(LS_EPOCHS_BASE, userId) ?? '', {})
  } catch {
    return {}
  }
}

function writeKnownEpochs(userId: string | null | undefined, epochs: Record<string, number>): void {
  if (!userId) return
  try {
    lsWrite(userScopedKey(LS_EPOCHS_BASE, userId) ?? '', epochs)
  } catch {
    /* storage blocked — rotation simply re-checks next refresh */
  }
}

async function rotateOnEpochChange(set: SetState, get: GetState): Promise<void> {
  const { me, vault, conversations } = get()
  if (!me || !vault) return
  const known = readKnownEpochs(me.id)
  let dirty = false
  for (const conv of conversations) {
    if (conv.type !== 'GROUP') {
      if (known[conv.id] !== conv.keyEpoch) {
        known[conv.id] = conv.keyEpoch
        dirty = true
      }
      continue
    }
    const seen = known[conv.id]
    known[conv.id] = conv.keyEpoch
    dirty = true
    if (seen === undefined || seen >= conv.keyEpoch) continue
    // Fresh Megolm session at max(current rows, epoch base) + 1, wrapped for
    // the CURRENT roster only — the removed member is no longer a member.
    try {
      const { keys } = await api.keys(conv.id)
      const maxRow = keys.reduce((m, k) => Math.max(m, k.keyVersion), 0)
      const version = Math.max(maxRow, conv.keyVersion, 1) + 1
      const groupKey = e2ee.generateGroupKey()
      const wrapped: Array<{ forUserId: string; wrappedKey: string; iv: string; keyVersion: number; pqCt?: string; wrapMode?: 'PQ' | 'HYBRID' }> = []
      for (const member of conv.members) {
        try {
          // PURE POST-QUANTUM: a member with an ML-KEM key gets a KEM-ONLY
          // wrap (no ECDH in the key distribution path). Legacy members keep
          // the hybrid wrap so history stays readable during the upgrade.
          const sealed = member.pqPublicKey
            ? await e2ee.wrapKeyForPQ(groupKey, member.pqPublicKey as PQPub)
            : await e2ee.wrapKeyFor(groupKey, vault.identityPrivJwk, member.publicIdentityKey, conv.id, member.pqPublicKey ?? null)
          wrapped.push({
            forUserId: member.id,
            wrappedKey: sealed.wrappedKey,
            iv: sealed.iv,
            keyVersion: version,
            pqCt: sealed.pqCt,
            wrapMode: member.pqPublicKey ? 'PQ' : undefined,
          })
        } catch {
          /* member key unreachable — they re-key via the deadlock path */
        }
      }
      if (wrapped.length === 0) continue
      await api.postKeys(conv.id, { keys: wrapped })
      const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: groupKey, version } }
      set({ roomKeys })
      persistRoomKeys(get().me?.id, roomKeys)
      get().pushToast('ok', `ROSTER CHANGE — ROOM ROTATED TO SESSION v${version} [E2EE::MEGOLM]`)
    } catch {
      /* 409 split-brain → the winner's session is adopted on next refresh */
    }
  }
  if (dirty) writeKnownEpochs(me.id, known)
}

/**
 * Responder side of X3DH — scan DIRECT conversations for handshake rows
 * addressed to me and establish the session locally. Runs on every roster
 * refresh. VERSION-AWARE (bugfix): a local entry at v<N> no longer blocks
 * adoption of a NEWER server session (peer re-key / identity reprovision) —
 * the old "session already established" skip left peers permanently on
 * divergent seeds, which users saw as random "couldn't decrypt — no keys".
 */
async function processDirectHandshakes(set: SetState, get: GetState): Promise<void> {
  const { me, vault, conversations } = get()
  if (!me || !vault) return
  for (const conv of conversations) {
    if (conv.type !== 'DIRECT') continue
    const cur = get().roomKeys[conv.id]?.version
    // Adopt when we have NO session yet, or the server advertises a newer one.
    if (cur !== undefined && conv.keyVersion <= cur) continue
    await adoptDirectSeed(set, get, conv)
  }
}

/** Cheap non-crypto cache discriminator over a peer JWK — when a peer
 *  re-provisions their identity the cache id changes and keys re-derive
 *  against the new public key instead of dead-locking on a stale entry. */
function stableKeyHash(jwk: unknown): string {
  try {
    const s = JSON.stringify(jwk)
    let h = 0
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
    return h.toString(36)
  } catch {
    return 'x'
  }
}

/** Unwrap one wrapped room key for me. Retries ONCE against a live copy of
 *  the sender when the cached public key fails (their identity may have been
 *  re-provisioned since it was cached). Throws when genuinely undecryptable. */
async function unwrapForMe(
  get: GetState,
  set: SetState,
  k: { wrappedKey: string; iv: string; keyVersion: number; fromUserId: string; pqCt?: string | null; wrapMode?: 'PQ' | 'HYBRID' | null },
  convId: string,
  identityPrivJwk: ErJWK,
  pqPriv?: { k: string; sk: string } | null,
): Promise<string> {
  let fromUser = get().users[k.fromUserId]
  if (!fromUser) {
    fromUser = await api.getUser(k.fromUserId)
    set((s) => ({ users: { ...s.users, [k.fromUserId]: fromUser as PublicUser } }))
  }
  try {
    if (k.wrapMode === 'PQ' && pqPriv && k.pqCt) {
      return await e2ee.unwrapKeyPQ(k.wrappedKey, k.iv, pqPriv as PQPriv, k.pqCt)
    }
    return await e2ee.unwrapWrappedKey(k.wrappedKey, k.iv, identityPrivJwk, fromUser.publicIdentityKey, convId, pqPriv ?? null, k.pqCt ?? null)
  } catch {
    fromUser = await api.getUser(k.fromUserId)
    set((s) => ({ users: { ...s.users, [k.fromUserId]: fromUser as PublicUser } }))
    if (k.wrapMode === 'PQ' && pqPriv && k.pqCt) {
      return e2ee.unwrapKeyPQ(k.wrappedKey, k.iv, pqPriv as PQPriv, k.pqCt)
    }
    return e2ee.unwrapWrappedKey(k.wrappedKey, k.iv, identityPrivJwk, fromUser.publicIdentityKey, convId, pqPriv ?? null, k.pqCt ?? null)
  }
}

/**
 * GROUP room-session resolution (extracted from getConversationKey so both
 * the legacy CryptoKey path and the UCXP-MEGOLM-v2 seed path share it):
 * cached entry → newest server row I can unwrap → deadlock re-key.
 */
async function resolveRoomEntry(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
): Promise<{ keyB64: string; version: number } | null> {
  const { vault, me } = get()
  if (!vault || !me) return null

  // GROUP — resolve the newest room-key session I can actually unwrap.
  let entry: { keyB64: string; version: number } | undefined = get().roomKeys[conv.id]
  // A newer version exists server-side (key rotation, or a re-provisioned
  // member re-keying the room) — discard the stale local session.
  if (entry && conv.keyVersion > entry.version) entry = undefined

  if (!entry) {
    const { keys } = await api.keys(conv.id)
    keys.sort((a, b) => b.keyVersion - a.keyVersion)
    const mine = keys.filter((k) => k.forUserId === me.id)
    for (const k of mine) {
      try {
        const keyB64 = await unwrapForMe(get, set, k, conv.id, vault.identityPrivJwk, vault.pqPriv ?? null)
        entry = { keyB64, version: k.keyVersion }
        break
      } catch {
        /* sealed to an identity I no longer hold — try the next version */
      }
    }

    // RE-KEY (Megolm new session): every version on the server is sealed
    // to an identity I no longer hold — fresh identity after vault-less
    // re-provisioning, or a wiped device. Issue session version
    // max(current)+1 wrapped for EVERY member with my CURRENT identity
    // key, so the room converges instead of dead-locking. Older members
    // adopt it as soon as their conversation list sees the new version.
    if (!entry) {
      // SPLIT-BRAIN FIX (group crypto): the version used to be
      // `Math.max(conv.keyVersion, 0) + 1` — computed from the STALE list
      // snapshot. If another member posted the SAME version number already
      // (e.g. they rotated to v2 while my list still said v1), I re-issued
      // my own v2 with a different key: no member ever adopts it, because
      // adoption requires a STRICTLY greater keyVersion. Every future
      // message stays undecryptable for one side forever. The version must
      // dominate EVERYTHING on the server right now: the rows I just
      // fetched + the list snapshot.
      const maxRow = keys.reduce((m, k) => Math.max(m, k.keyVersion), 0)
      const version = Math.max(maxRow, conv.keyVersion, 0) + 1
      const groupKey = e2ee.generateGroupKey()
      const wrapped: Array<{ forUserId: string; wrappedKey: string; iv: string; keyVersion: number }> = []
      for (const member of conv.members) {
        try {
          const sealed = await e2ee.wrapKeyFor(
            groupKey,
            vault.identityPrivJwk,
            member.publicIdentityKey,
            conv.id,
          )
          wrapped.push({
            forUserId: member.id,
            wrappedKey: sealed.wrappedKey,
            iv: sealed.iv,
            keyVersion: version,
          })
        } catch {
          /* member key unreachable — they stay on the older session */
        }
      }
      if (wrapped.length === 0) return null
      await api.postKeys(conv.id, { keys: wrapped })
      entry = { keyB64: groupKey, version }
      get().pushToast('ok', `ROOM RE-KEYED — SESSION v${version} ISSUED [E2EE::MEGOLM]`)
    }

    const roomKeys = { ...get().roomKeys, [conv.id]: entry }
    set({ roomKeys })
    persistRoomKeys(get().me?.id, roomKeys)
  }

  return entry
}

/** Content key for a conversation: ECDH-derived (DIRECT) or unwrapped group
 *  key (GROUP). Both cache tiers are version-bound so identity changes and
 *  room re-keys invalidate stale entries automatically. */
async function getConversationKey(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
): Promise<CryptoKey | null> {
  const { vault, keyCache, me } = get()
  if (!vault || !me) return null

  try {
    if (conv.type === 'DIRECT') {
      const peer = conv.members.find((m) => m.id !== me.id) ?? conv.members[0]
      if (!peer) return null
      const cacheId = `${conv.id}::i::${stableKeyHash(peer.publicIdentityKey)}`
      const cached = keyCache[cacheId]
      if (cached) return cached
      const key = await e2ee.deriveConversationKey(
        vault.identityPrivJwk,
        peer.publicIdentityKey,
        conv.id,
      )
      set({ keyCache: { ...get().keyCache, [cacheId]: key } })
      return key
    }

    const entry = await resolveRoomEntry(set, get, conv)
    if (!entry) return null
    const cacheId = `${conv.id}::g::v${entry.version}`
    const cached = keyCache[cacheId]
    if (cached) return cached
    const key = await e2ee.importGroupKey(entry.keyB64)
    set({ keyCache: { ...get().keyCache, [cacheId]: key } })
    return key
  } catch {
    return null
  }
}

// ── DIRECT DEADLOCK RE-KEY ───────────────────────────────────
// When a device can no longer unwrap ANY row of a DIRECT session (identity
// re-provisioning, lost prekey privates) while the server advertises a
// newer version, the only way out is a fresh session published wrapped to
// BOTH members' CURRENT public identity keys. Mirrors the GROUP deadlock
// re-key in resolveRoomEntry. Rate-limited per conversation so a
// persistently-failing wrap can never churn versions in a loop.
const directRekeyAt = new Map<string, number>()

async function directRekey(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
  floorVersion: number,
): Promise<{ seedB64: string; version: number } | null> {
  const { vault, me } = get()
  if (!vault || !me) return null
  const peer = conv.members.find((m) => m.id !== me.id) ?? conv.members[0]
  if (!peer) return null
  const last = directRekeyAt.get(conv.id) ?? 0
  if (Date.now() - last < 30_000) return null
  directRekeyAt.set(conv.id, Date.now())
  try {
    const { keys } = await api.keys(conv.id)
    const maxRow = keys.reduce((m, k) => Math.max(m, k.keyVersion), 0)
    const version = Math.max(maxRow, floorVersion, 0) + 1
    const seed = e2ee.generateGroupKey()
    // AUDIT FIX (AUD-007): hybrid wraps here too — this re-key path used to
    // publish classical-only wraps (silent PQ downgrade for the session).
    const rows: Array<{ forUserId: string; wrappedKey: string; iv: string; keyVersion: number; pqCt?: string }> = []
    for (const target of [peer, me]) {
      // Use the freshest public key — a re-provisioned peer must be wrapped
      // to their NEW identity, not a stale conversation roster copy.
      let pubKey = target.publicIdentityKey
      let pqPub = target.pqPublicKey ?? null
      const cached = get().users[target.id]
      if (cached?.publicIdentityKey) pubKey = cached.publicIdentityKey
      if (cached?.pqPublicKey !== undefined) pqPub = cached.pqPublicKey ?? null
      // For MYSELF the live vault's PQ public half is authoritative.
      if (target.id === me.id && vault.pqPub) pqPub = vault.pqPub
      try {
        const sealed = await e2ee.wrapKeyFor(seed, vault.identityPrivJwk, pubKey, conv.id, pqPub)
        rows.push({ forUserId: target.id, wrappedKey: sealed.wrappedKey, iv: sealed.iv, keyVersion: version, pqCt: sealed.pqCt })
      } catch {
        /* unreachable member — they re-key via their own deadlock path */
      }
    }
    // Without a row for MYSELF this device would lose the session entirely.
    if (!rows.some((r) => r.forUserId === me.id)) return null
    try {
      await api.postKeys(conv.id, { keys: rows })
    } catch {
      return null // 409 split-brain — adopt the winner on the next refresh
    }
    const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: seed, version } }
    set({ roomKeys })
    persistRoomKeys(get().me?.id, roomKeys)
    get().pushToast('ok', `SESSION RE-KEYED TO v${version} [OLM::RECOVERY]`)
    return { seedB64: seed, version }
  } catch {
    return null
  }
}

/**
 * UCXP-MEGOLM-v2 SEED RESOLUTION — the 32-byte ratchet seed for any
 * conversation, agreed identically by every member:
 *   GROUP  → the wrapped room session (Megolm outbound distribution).
 *   DIRECT → a posted X3DH session root (initiator derived it locally via
 *            triple-DH; the responder recomputes it from its own prekey
 *            privates — the root itself is only ever carried wrapped, and
 *            only in the initiator's own device-recovery row), else a
 *            deterministic static root for conversations that predate
 *            prekey bundles.
 * VERSION-AWARE (bugfix): a cached local entry no longer wins forever —
 * when the server advertises a NEWER session this device cannot derive,
 * higher rows are adopted; if adoption fails (identity/prekeys lost) the
 * deadlock re-key publishes a fresh session so the conversation converges
 * instead of failing with "couldn't decrypt — no session key" forever.
 * Returns null only when resolution genuinely fails (no vault / no peer). */
// ── UCXP-MEGOLM-v4.1 — seed history (rotation-safe history reads) ──
// Rotations (roster change → epoch bump, chain-ceiling rotation, deadlock
// re-keys) move a room onto a NEW Megolm session. Messages sealed under an
// older session must stay readable — decryption now falls back through
// every seed this device has ever resolved for the conversation.
// DURABLE (2027-01-01 decrypt outage, part 3): this map used to be
// in-memory only, so a RELOAD after any session adoption/rotation dropped
// every previous root and the whole older thread turned back into
// "Encrypted message". The history is now sealed to this device's local
// store (same device sealing as prekeys/room keys) and reloaded lazily.
const seedHistoryByConv = new Map<string, string[]>()
const SEED_HISTORY_CAP = 24
const SEED_HISTORY_BASE = 'erkama.seedhist'
let seedHistoryLoadedFor = ''
let seedHistPersistGen = 0

async function loadSeedHistory(userId: string): Promise<void> {
  if (seedHistoryLoadedFor === userId) return
  seedHistoryLoadedFor = userId
  try {
    const enc = window.localStorage.getItem(`${SEED_HISTORY_BASE}.enc.${userId}`)
    if (!enc) return
    const unsealed = await unsealDeviceJson<Record<string, string[]>>(enc)
    if (unsealed && typeof unsealed === 'object') {
      for (const [convId, seeds] of Object.entries(unsealed)) {
        if (Array.isArray(seeds)) {
          const clean = seeds.filter((s): s is string => typeof s === 'string' && s.length > 0)
          if (clean.length > 0) seedHistoryByConv.set(convId, clean)
        }
      }
    }
  } catch {
    /* fresh device / private mode — empty history is legitimate */
  }
}

function persistSeedHistory(userId: string | null | undefined): void {
  if (!userId) return
  const gen = ++seedHistPersistGen
  void (async () => {
    try {
      const obj: Record<string, string[]> = {}
      for (const [convId, seeds] of seedHistoryByConv) obj[convId] = seeds
      const sealed = await sealDeviceJson(JSON.stringify(obj))
      if (gen !== seedHistPersistGen) return // newer snapshot in flight
      if (sealed) {
        window.localStorage.setItem(`${SEED_HISTORY_BASE}.enc.${userId}`, sealed)
      }
    } catch {
      /* storage blocked — history stays in memory for this session */
    }
  })()
}

function rememberSeed(conversationId: string, seedB64: string, userId?: string | null): void {
  let list = seedHistoryByConv.get(conversationId)
  if (!list) {
    list = []
    seedHistoryByConv.set(conversationId, list)
  }
  if (!list.includes(seedB64)) {
    list.push(seedB64)
    if (list.length > SEED_HISTORY_CAP) list.splice(0, list.length - SEED_HISTORY_CAP)
    if (userId) persistSeedHistory(userId)
  }
}

/** Every seed this device knows for the conversation, newest resolved
 *  first (the primary seed is recorded by the caller and skipped there). */
async function seedCandidates(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
  primarySeedB64: string,
): Promise<string[]> {
  const me = get().me
  if (me?.id) await loadSeedHistory(me.id)
  rememberSeed(conv.id, primarySeedB64, me?.id)
  if (conv.type === 'GROUP') await archivedSeedsForConv(set, get, conv)
  const list = seedHistoryByConv.get(conv.id) ?? []
  return [...list].reverse()
}

/** GROUP rotation recovery — unwrap every key row still wrapped for me and
 *  memoise the seeds. This entitles the device to any session it created,
 *  adopted or was wrapped into; rows sealed to identities it no longer
 *  holds are skipped. One unwrap pass per session, then cached in the
 *  shared seed history. */
const archivedSeedsJobs = new Map<string, Promise<void>>()
async function archivedSeedsForConv(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
): Promise<void> {
  const job = archivedSeedsJobs.get(conv.id)
  if (job) return job
  const run = (async (): Promise<void> => {
    const { vault, me } = get()
    if (!vault || !me) return
    try {
      const { keys } = await api.keys(conv.id)
      for (const k of keys) {
        if (k.forUserId !== me.id) continue
        try {
          const keyB64 = await unwrapForMe(get, set, k, conv.id, vault.identityPrivJwk, vault.pqPriv ?? null)
          rememberSeed(conv.id, keyB64, get().me?.id)
        } catch {
          /* sealed to an identity this device no longer holds */
        }
      }
    } catch {
      /* keys fetch failed — history fallback still covers same-device */
    }
  })()
  archivedSeedsJobs.set(conv.id, run)
  return run
}

/**
 * COMPOSITE OPEN with rotation-safe history — the current session seed
 * first; when the Megolm GCM check fails, the message was sealed under an
 * older session (rotation moved the room). Fall back through every known
 * seed, re-peeling the GROUP armor under EACH candidate's own armor domain
 * (GROUP armor roots in the session seed, so pre-rotation messages need
 * their own seed's KEK). DIRECT armor roots in the static ECDH domain and
 * is rotation-independent — one peel serves all seeds. Returns null when
 * no seed opens the message (then legacy v1/v2 handling applies).
 */
async function openCompositeWithHistory(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
  m: MessageDTO,
  ciphertextB64: string,
  primarySeed: { seedB64: string; version: number },
): Promise<{
  plaintext: string
  cursor: import('@/lib/e2ee/core').RatchetCursor
  cursorId: string
} | null> {
  const cursors = get().ratchetIn

  const trySeed = async (
    seedB64: string,
    useCursor: boolean,
  ): Promise<{
    plaintext: string
    cursor: import('@/lib/e2ee/core').RatchetCursor
    cursorId: string
  } | null> => {
    let blob = ciphertextB64
    if (blob.startsWith('E4:')) {
      const armorCtx =
        conv.type === 'GROUP'
          ? ({ kind: 'SEED', seedB64 } as import('@/lib/e2ee/core').ArmorCtx)
          : armorCtxForDecrypt(get, conv, seedB64, m)
      if (!armorCtx) return null
      blob = await e2ee.armorPeel(blob, armorCtx, conv.id, m.senderId, m.kind)
    }
    const header = e2ee.parseRatchetCiphertext(blob)
    if (!header) return null
    const cursorId = `${conv.id}|${m.senderId}|${header.saltB64}`
    const opened = await e2ee.ratchetOpen(
      seedB64,
      m.iv,
      blob,
      conv.id,
      m.senderId,
      m.kind,
      useCursor ? cursors[cursorId] ?? null : null,
    )
    return { plaintext: opened.plaintext, cursor: opened.cursor, cursorId }
  }

  // 1) current session — full cursor fast path + the stale-identity armor retry
  try {
    const primary = await trySeed(primarySeed.seedB64, true)
    if (primary) return primary
  } catch {
    try {
      const armorCtx = armorCtxForDecrypt(get, conv, primarySeed.seedB64, m)
      const fresh = armorCtx ? await armorCtxForDecryptFresh(get, set, conv, primarySeed.seedB64) : null
      if (fresh) {
        const blob = ciphertextB64.startsWith('E4:')
          ? await e2ee.armorPeel(ciphertextB64, fresh, conv.id, m.senderId, m.kind)
          : ciphertextB64
        const header = e2ee.parseRatchetCiphertext(blob)
        if (header) {
          const cursorId = `${conv.id}|${m.senderId}|${header.saltB64}`
          const opened = await e2ee.ratchetOpen(
            primarySeed.seedB64,
            m.iv,
            blob,
            conv.id,
            m.senderId,
            m.kind,
            cursors[cursorId] ?? null,
          )
          return { plaintext: opened.plaintext, cursor: opened.cursor, cursorId }
        }
      }
    } catch {
      /* fall through to history */
    }
  }

  // 2) rotation history — older sessions this device has held (and, for
  // GROUP, sessions still wrapped for it server-side). Fresh chain derive
  // (no cursor): cursors from the current session belong to another chain.
  for (const cand of await seedCandidates(set, get, conv, primarySeed.seedB64)) {
    if (cand === primarySeed.seedB64) continue
    try {
      const opened = await trySeed(cand, false)
      if (opened) return opened
    } catch {
      /* next candidate */
    }
  }
  return null
}

/**
 * PER-CONVERSATION SINGLE-FLIGHT (2027-01-01 decrypt outage, part 4):
 * session resolution used to run concurrently for the same conversation —
 * createDirect's initiation (slow WASM: bundle fetch + ML-KEM + ML-DSA)
 * raced the first send's seed resolution, each side derived/posted its OWN
 * root (v1, v2 INITs), and the first message was sealed under a transient
 * root the peer never adopted ("Encrypted message" on exactly the first
 * message of a fresh chat). Concurrent callers now share one resolution.
 */
const seedResolutionJobs = new Map<
  string,
  Promise<{ seedB64: string; version: number } | null>
>()

async function getRatchetSeed(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
): Promise<{ seedB64: string; version: number } | null> {
  const existing = seedResolutionJobs.get(conv.id)
  if (existing) return existing
  const job = (async () => {
    try {
      const seed = await getRatchetSeedInner(set, get, conv)
      if (seed) rememberSeed(conv.id, seed.seedB64, get().me?.id)
      return seed
    } finally {
      seedResolutionJobs.delete(conv.id)
    }
  })()
  seedResolutionJobs.set(conv.id, job)
  return job
}

async function getRatchetSeedInner(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
): Promise<{ seedB64: string; version: number } | null> {
  const { vault, me } = get()
  if (!vault || !me) return null
  try {
    if (conv.type === 'GROUP') {
      const entry = await resolveRoomEntry(set, get, conv)
      return entry ? { seedB64: entry.keyB64, version: entry.version } : null
    }

    // DIRECT — an agreed session wins (X3DH root at v≥1, or the deterministic
    // static root at v0 that both peers derive identically). Later X3DH
    // upgrades for v0 conversations are handled by processDirectHandshakes.
    const entry = get().roomKeys[conv.id]
    if (entry && conv.keyVersion > entry.version) {
      // A newer session exists server-side (peer X3DH, re-key, or their
      // identity re-provision). Try to adopt it; never downgrade.
      const adopted = await adoptDirectSeed(set, get, conv)
      if (adopted && adopted.version > entry.version) return adopted
      // Adoption failed — our prekey privates/identity cannot read the new
      // session. Re-key so BOTH sides converge on a fresh one.
      return directRekey(set, get, conv, Math.max(conv.keyVersion, entry.version))
    }
    if (entry) return { seedB64: entry.keyB64, version: entry.version }

    // Try to adopt from the server: an X3DH-INIT handshake row addressed to
    // me (responder side) or a raw seed row (device-recovery / fallback).
    const adopted = await adoptDirectSeed(set, get, conv)
    if (adopted) return adopted

    // CONVERGENCE FIX (2027-01-01 decrypt outage): when the peer ALREADY
    // published a session (keyVersion > 0) but this device cannot adopt it
    // — e.g. the initiator consumed an orphaned one-time prekey this device
    // holds no private for — initiating a SECOND independent X3DH here used
    // to produce an ASYMMETRIC conversation: each side encrypted under its
    // own root and neither could read the other ("Encrypted message"
    // forever). Re-key instead: ONE fresh seed wrapped for BOTH members,
    // which the peer adopts on its next resolution. Only a conversation
    // with NO key rows at all (true fresh start) proceeds to initiateX3dh.
    if (conv.keyVersion > 0) {
      return directRekey(set, get, conv, conv.keyVersion)
    }

    const peer = conv.members.find((m) => m.id !== me.id) ?? conv.members[0]
    if (!peer) return null

    // ISA-006: new conversations (created from 2026-12-28) NEVER use the
    // static deterministic root. The only remaining use is read-compat for
    // legacy v0 conversations that predate X3DH enforcement.
    if (conv.keyVersion === 0 && new Date(conv.createdAt).getTime() < LEGACY_STATIC_ROOT_CUTOFF) {
      const seedB64 = await e2ee.deriveRatchetSeedStatic(
        vault.identityPrivJwk,
        peer.publicIdentityKey,
        conv.id,
      )
      const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: seedB64, version: 0 } }
      set({ roomKeys })
      persistRoomKeys(get().me?.id, roomKeys)
      return { seedB64, version: 0 }
    }

    // Fresh conversation with no session yet — initiate PQXDH/X3DH now and
    // use the derived root. Throws (→ null) when the peer has no prekey
    // bundle; the UI then reports NO CONTENT KEY instead of downgrading.
    try {
      return await initiateX3dhOnce(set, get, conv.id, peer)
    } catch {
      return null
    }
  } catch {
    return null
  }
}

/**
 * DIRECT seed adoption: unwrap my rows newest-first. A raw 32-byte row is a
 * session seed (peer fallback or initiator device-recovery). An X3DH-INIT
 * row is the Olm-style handshake: verify the initiator's identity-bound
 * transcript signature, derive the root locally with MY prekey privates
 * (triple/quad-DH), and adopt it. The root is never extracted from the row
 * itself — the server cannot learn it even with full database access.
 */
async function adoptDirectSeed(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
): Promise<{ seedB64: string; version: number } | null> {
  const { vault, me } = get()
  if (!vault || !me) return null
  try {
    const currentVersion = get().roomKeys[conv.id]?.version
    const { keys } = await api.keys(conv.id)
    keys.sort((a, b) => b.keyVersion - a.keyVersion)
    for (const k of keys) {
      if (k.forUserId !== me.id) continue
      // DOWNGRADE GUARD — never move to an OLDER session than the one this
      // device already holds (the old rows stay server-side forever).
      if (currentVersion !== undefined && k.keyVersion < currentVersion) continue
      // ISA-006: self-recovery rows use the dual-key wrap (identity +
      // signing). Try that first; legacy self rows fall through to KEK.
      if (k.fromUserId === me.id) {
        // PURE POST-QUANTUM self row — KEM-only wrap, no ECDH.
        if (k.wrapMode === 'PQ' && vault.pqPriv && k.pqCt) {
          try {
            let selfRaw = await e2ee.unwrapBytesForPQ(k.wrappedKey, k.iv, vault.pqPriv, k.pqCt)
            // b64-string seed shape (initiator self-recovery rows wrap the
            // base64 seed STRING — 44 bytes — not raw 32; same fix as the
            // peer-adoption loop).
            if (selfRaw.length !== 32) {
              try {
                const cand = e2ee.fromB64(e2ee.bytesToUtf8(selfRaw).trim())
                if (cand.length === 32) selfRaw = cand
              } catch {
                /* not a b64 seed */
              }
            }
            if (selfRaw.length === 32) {
              const seedB64 = e2ee.toB64(selfRaw)
              const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: seedB64, version: k.keyVersion } }
              set({ roomKeys })
              persistRoomKeys(get().me?.id, roomKeys)
              return { seedB64, version: k.keyVersion }
            }
          } catch {
            /* fall through to the legacy self-recovery wrap */
          }
        }
        const selfSeed = await e2ee.unwrapSelfSeed(
          k.wrappedKey,
          k.iv,
          vault.identityPrivJwk,
          vault.signingPrivJwk,
          conv.id,
        )
        if (selfSeed) {
          const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: selfSeed, version: k.keyVersion } }
          set({ roomKeys })
          persistRoomKeys(get().me?.id, roomKeys)
          return { seedB64: selfSeed, version: k.keyVersion }
        }
      }
      let fromUser = get().users[k.fromUserId]
      if (!fromUser) {
        fromUser = await api.getUser(k.fromUserId)
        set((s) => ({ users: { ...s.users, [k.fromUserId]: fromUser as PublicUser } }))
      }
      try {
        // PURE POST-QUANTUM wrap — KEM-only KEK (no ECDH).
        if (k.wrapMode === 'PQ') {
          if (!k.pqCt) {
            console.warn('[ucxp-dbg] PQ row without pqCt — skipping', conv.id)
            continue
          }
          // Decapsulation key: the device's account-level ML-KEM-1024 private,
          // with the PQ SIGNED PREKEY privates as fallback (initiators may
          // wrap the transcript to the prekey when the account has not yet
          // published a device KEM key — pre-provision devices still join).
          let raw: Uint8Array | null = null
          if (vault.pqPriv) {
            try {
              raw = await e2ee.unwrapBytesForPQ(k.wrappedKey, k.iv, vault.pqPriv, k.pqCt)
            } catch (err) {
              console.warn('[ucxp-dbg] account KEM decap FAILED', conv.id, String(err))
              raw = null
            }
          } else {
            console.warn('[ucxp-dbg] vault has NO pqPriv — trying prekey fallbacks', conv.id)
          }
          if (!raw) {
            const privs = await loadPrekeyPrivs(me.id)
            for (const cand of [privs.pqSigned?.priv, privs.pqSignedPrev?.priv]) {
              if (!cand) continue
              try {
                raw = await e2ee.unwrapBytesForPQ(k.wrappedKey, k.iv, cand, k.pqCt)
                break
              } catch {
                raw = null
              }
            }
          }
          if (!raw) {
            console.warn('[ucxp-dbg] ALL decap paths failed for PQ row', conv.id, 'from', k.fromUserId)
            continue
          }
          if (raw.length !== 32) {
            // RE-KEY SEED ADOPTION FIX (2027-01-01 decrypt outage, part 2):
            // directRekey wraps the base64 SEED STRING (44 UTF-8 bytes),
            // not the raw 32 bytes. Only raw-32 rows used to be recognised
            // as seeds, so the PEER could never adopt a re-keyed session —
            // each side re-keyed itself in a v1→v2→v3 staircase and every
            // reply stayed "Encrypted message". Accept the b64-string shape.
            try {
              const candidate = e2ee.fromB64(e2ee.bytesToUtf8(raw).trim())
              if (candidate.length === 32) raw = candidate
            } catch {
              /* not a base64 seed — falls through to the payload parse */
            }
          }
          if (raw.length === 32) {
            const seedB64 = e2ee.toB64(raw)
            const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: seedB64, version: k.keyVersion } }
            set({ roomKeys })
            persistRoomKeys(get().me?.id, roomKeys)
            return { seedB64, version: k.keyVersion }
          }
          let pqPayload: {
            t?: string
            spkId?: number
            opkId?: number | null
            ctSpk?: string
            ctOtk?: string | null
            sig?: string
          } | null = null
          try {
            pqPayload = JSON.parse(e2ee.bytesToUtf8(raw)) as {
              t?: string
              spkId?: number
              opkId?: number | null
              ctSpk?: string
              ctOtk?: string | null
              sig?: string
            } | null
          } catch {
            pqPayload = null
          }
          if (
            !pqPayload ||
            pqPayload.t !== 'PQKEM-INIT' ||
            typeof pqPayload.spkId !== 'number' ||
            typeof pqPayload.ctSpk !== 'string' ||
            !pqPayload.sig
          ) {
            console.warn('[ucxp-dbg] PQKEM-INIT payload invalid', conv.id, 'parsed:', !!pqPayload, 't:', pqPayload?.t)
            continue
          }
          // Transcript authenticity — ML-DSA-65 (no ECDSA in this path).
          const transcript = pqkemTranscript(
            conv.id,
            pqPayload.spkId,
            pqPayload.opkId ?? null,
            pqPayload.ctSpk,
            pqPayload.ctOtk ?? null,
          )
          if (!fromUser.pqSigningPublicKey) {
            console.warn('[ucxp-dbg] initiator lacks pqSigningPublicKey in local store', conv.id)
            continue
          }
          if (!dsaVerify(fromUser.pqSigningPublicKey as DSAPub, pqPayload.sig, e2ee.utf8ToBytes(transcript))) {
            console.warn('[ucxp-dbg] PQKEM-INIT ML-DSA transcript verify FAILED', conv.id)
            continue
          }
          const privs = await loadPrekeyPrivs(me.id)
          const spkPriv =
            privs.pqSigned && privs.pqSigned.keyId === pqPayload.spkId
              ? privs.pqSigned.priv
              : privs.pqSignedPrev && privs.pqSignedPrev.keyId === pqPayload.spkId
                ? privs.pqSignedPrev.priv
                : null
          if (!spkPriv) {
            console.warn('[ucxp-dbg] no matching PQ signed-prekey private', conv.id, 'want spkId', pqPayload.spkId, 'have', privs.pqSigned?.keyId, privs.pqSignedPrev?.keyId)
            continue
          }
          const otkPriv =
            pqPayload.opkId != null
              ? privs.pqOneTime?.[String(pqPayload.opkId)] ?? null
              : null
          if (pqPayload.opkId != null && !otkPriv) {
            console.warn('[ucxp-dbg] no matching PQ one-time prekey private', conv.id, 'want opkId', pqPayload.opkId)
            continue
          }
          const ss1 = pqDecapsulateTo(spkPriv, pqPayload.ctSpk)
          const ss2 = pqPayload.ctOtk && otkPriv ? pqDecapsulateTo(otkPriv, pqPayload.ctOtk) : null
          const secrets = ss2 ? [e2ee.toB64(ss1), e2ee.toB64(ss2)] : [e2ee.toB64(ss1)]
          const root = await e2ee.pqKemRoot(secrets, conv.id)
          const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: root, version: k.keyVersion } }
          set({ roomKeys })
          persistRoomKeys(get().me?.id, roomKeys)
          get().pushToast('ok', 'PURE PQ SESSION ESTABLISHED [ML-KEM-1024 + ML-DSA-65]')
          return { seedB64: root, version: k.keyVersion }
        }
        const raw = await e2ee.unwrapBytesFor(
          k.wrappedKey,
          k.iv,
          vault.identityPrivJwk,
          fromUser.publicIdentityKey,
          conv.id,
          vault.pqPriv ?? null,
          k.pqCt ?? null,
        )
        // Same b64-string seed shape as the PQ branch above (re-key rows).
        if (raw.length !== 32) {
          try {
            const candidate = e2ee.fromB64(e2ee.bytesToUtf8(raw).trim())
            if (candidate.length === 32) {
              const seedB64 = e2ee.toB64(candidate)
              const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: seedB64, version: k.keyVersion } }
              set({ roomKeys })
              persistRoomKeys(get().me?.id, roomKeys)
              return { seedB64, version: k.keyVersion }
            }
          } catch {
            /* not a base64 seed — continue to the payload parse */
          }
        }
        if (raw.length === 32) {
          // Raw seed row (initiator recovery / peer fallback session).
          const seedB64 = e2ee.toB64(raw)
          const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: seedB64, version: k.keyVersion } }
          set({ roomKeys })
          persistRoomKeys(get().me?.id, roomKeys)
          return { seedB64, version: k.keyVersion }
        }
        const payload = JSON.parse(e2ee.bytesToUtf8(raw)) as {
          t?: string
          ek?: ErJWK
          spkId?: number
          opkId?: number | null
          sig?: string
          /** PQXDH: the KEM ciphertext (absent on legacy v1 sessions). */
          pqCt?: string | null
        }
        if (payload.t !== 'X3DH-INIT' || !payload.ek || typeof payload.spkId !== 'number' || !payload.sig) {
          continue
        }
        const hasPqCt = typeof payload.pqCt === 'string' && payload.pqCt.length > 0
        // Transcript authenticity — v2 (PQXDH) binds the KEM ciphertext in
        // the signed transcript, so STRIPPING pqCt breaks the signature
        // (downgrade to a classical-only root is impossible); legacy rows
        // verify under the v1 transcript.
        const sigOk = await e2ee.verifyTranscript(
          fromUser.signingPublicKey,
          hasPqCt ? 'UCXP-X3DH-INIT-v2' : 'UCXP-X3DH-INIT-v1',
          [
            conv.id,
            e2ee.canonicalJWK(payload.ek),
            String(payload.spkId),
            payload.opkId == null ? '' : String(payload.opkId),
            ...(hasPqCt ? [payload.pqCt as string] : []),
          ],
          payload.sig,
        )
        if (!sigOk) continue
        // Derive the SAME root the initiator derived — from MY prekey privates.
        const privs = await loadPrekeyPrivs(me.id)
        // AUDIT A3 — accept the previous signed prekey during its grace window.
        const spkPriv =
          privs.signed && privs.signed.keyId === payload.spkId
            ? privs.signed.privJwk
            : privs.signedPrev && privs.signedPrev.keyId === payload.spkId
              ? privs.signedPrev.privJwk
              : null
        if (!spkPriv) continue // signed-prekey private not on this device — fall through
        const opkPriv = payload.opkId != null ? privs.oneTime[String(payload.opkId)] ?? null : null
        if (payload.opkId != null && !opkPriv) continue // consumed OTK private lost
        const root = await e2ee.x3dhResponderRoot(conv.id, {
          identityPrivJwk: vault.identityPrivJwk,
          signedPrekeyPrivJwk: spkPriv,
          oneTimePrivJwk: opkPriv,
          initiatorIdentityPubJwk: fromUser.publicIdentityKey,
          initiatorEphemeralPubJwk: payload.ek,
          // PQXDH: decapsulate the KEM ciphertext with the vault-sealed PQ
          // private key and mix the shared secret into the root. A missing
          // pqPriv throws inside x3dhResponderRoot → the row is skipped
          // (this device cannot derive that root).
          pqCt: hasPqCt ? (payload.pqCt as string) : null,
          pqPriv: vault.pqPriv ?? null,
        })
        const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: root, version: k.keyVersion } }
        set({ roomKeys })
        persistRoomKeys(get().me?.id, roomKeys)
        get().pushToast(
          'ok',
          hasPqCt ? 'PQXDH SESSION ESTABLISHED [OLM::TRIPLE-DH + ML-KEM-1024]' : 'X3DH SESSION ESTABLISHED [OLM::TRIPLE-DH]',
        )
        return { seedB64: root, version: k.keyVersion }
      } catch (err) {
        console.warn('[ucxp-dbg] key row processing threw', conv.id, String(err))
        /* not for me / wrong format — try the next row */
      }
    }
    console.warn('[ucxp-dbg] NO key row established a session', conv.id, 'rows:', keys.length)
    return null
  } catch (err) {
    console.warn('[ucxp-dbg] resolveRoomEntry outer failure', conv.id, String(err))
    return null
  }
}

/** Canonical PQKEM-INIT transcript (both sides derive/verify over this). */
function pqkemTranscript(
  conversationId: string,
  spkId: number,
  opkId: number | null,
  ctSpk: string,
  ctOtk: string | null,
): string {
  return JSON.stringify({
    t: 'PQKEM-INIT',
    c: conversationId,
    s: spkId,
    o: opkId,
    a: ctSpk,
    b: ctOtk,
  })
}

/**
 * PURE POST-QUANTUM SESSION (initiator) — no ECDH anywhere.
 *
 *   ss1 = ML-KEM(responder signed prekey)   → forward secrecy via OTK below
 *   ss2 = ML-KEM(responder one-time prekey) → deleted after the grace window
 *   root = HKDF-SHA256(ss1 || ss2, conversationId)
 *
 * The handshake row is itself wrapped with a KEM-only KEK, and the transcript
 * is signed with ML-DSA-65. A quantum adversary must break ML-KEM-1024
 * (FIPS 203) to recover the session — there is no classical fallback.
 */
async function initiatePQKem(
  set: SetState,
  get: GetState,
  conversationId: string,
  peer: PublicUser,
  bundle: Awaited<ReturnType<typeof api.fetchPrekeys>>,
): Promise<{ seedB64: string; version: number }> {
  const { vault, me } = get()
  if (!vault || !me) throw new Error('[pqkem] NOT SIGNED IN')
  if (!vault.dsaPriv || !vault.pqPub) throw new Error('[pqkem] DEVICE LACKS ML-DSA/ML-KEM KEYS')
  if (!peer.pqSigningPublicKey) throw new Error('[pqkem] PEER LACKS ML-DSA SIGNING KEY')
  const spk = bundle.pqSignedPrekey
  if (!spk) throw new Error('[pqkem] NO PQ SIGNED PREKEY')

  // 1) Verify the peer's PQ prekey signature (ML-DSA-65, account-bound).
  const spkCanonical = JSON.stringify({ k: spk.pubJwk.k, pk: spk.pubJwk.pk })
  if (!spk.signature) throw new Error('[pqkem] UNSIGNED PQ PREKEY')
  const spkOk = dsaVerify(
    peer.pqSigningPublicKey as DSAPub,
    spk.signature,
    e2ee.utf8ToBytes(
      ['UCXP-PQPREKEY-SIG-v1', peer.id, String(spk.keyId), spkCanonical].join('|'),
    ),
  )
  if (!spkOk) throw new Error('[pqkem] PQ PREKEY SIGNATURE INVALID')

  // 2) Encapsulate to the signed prekey (and the one-time prekey when present).
  const enc1 = pqEncapsulate(spk.pubJwk as PQPub)
  let enc2: { ct: string; ss: Uint8Array } | null = null
  if (bundle.pqOneTimePrekey) {
    const otk = bundle.pqOneTimePrekey
    if (otk.signature) {
      const otkOk = dsaVerify(
        peer.pqSigningPublicKey as DSAPub,
        otk.signature,
        e2ee.utf8ToBytes(
          ['UCXP-PQPREKEY-SIG-v1', peer.id, String(otk.keyId), JSON.stringify({ k: otk.pubJwk.k, pk: otk.pubJwk.pk })].join('|'),
        ),
      )
      if (otkOk) enc2 = pqEncapsulate(otk.pubJwk as PQPub)
    }
  }

  // 3) KEM-only root.
  const secrets = enc2 ? [toB64Raw(enc1.ss), toB64Raw(enc2.ss)] : [toB64Raw(enc1.ss)]
  const root = await e2ee.pqKemRoot(secrets, conversationId)

  // 4) Sign the transcript with ML-DSA-65 and wrap it KEM-only.
  const opkId = enc2 && bundle.pqOneTimePrekey ? bundle.pqOneTimePrekey.keyId : null
  const transcript = pqkemTranscript(conversationId, spk.keyId, opkId, enc1.ct, enc2?.ct ?? null)
  const sig = dsaSign(vault.dsaPriv, e2ee.utf8ToBytes(transcript))
  const payload = e2ee.utf8ToBytes(
    JSON.stringify({
      t: 'PQKEM-INIT',
      spkId: spk.keyId,
      opkId,
      ctSpk: enc1.ct,
      ctOtk: enc2?.ct ?? null,
      sig,
    }),
  )
  // Wrap target — the peer's account-level ML-KEM-1024 key when present;
  // otherwise the peer's SIGNED PQ PREKEY (the responder holds that
  // private and falls back to it — see the PQ unwrap path). Either way the
  // transcript rides a KEM-only wrap: no ECDH anywhere in the session.
  const wrapTarget = (peer.pqPublicKey ?? spk.pubJwk) as PQPub
  const forPeer = await e2ee.wrapBytesForPQ(payload, wrapTarget)
  const forMe = await e2ee.wrapBytesForPQ(e2ee.utf8ToBytes(root), vault.pqPub as PQPub)

  const { keys: existingKeys } = await api.keys(conversationId)
  const sessionVersion =
    Math.max(
      existingKeys.reduce((m, k) => Math.max(m, k.keyVersion), 0),
      get().roomKeys[conversationId]?.version ?? 0,
    ) + 1
  await api.postKeys(conversationId, {
    keys: [
      {
        forUserId: peer.id,
        wrappedKey: forPeer.wrappedKey,
        iv: forPeer.iv,
        keyVersion: sessionVersion,
        pqCt: forPeer.pqCt,
        wrapMode: 'PQ',
      },
      {
        forUserId: me.id,
        wrappedKey: forMe.wrappedKey,
        iv: forMe.iv,
        keyVersion: sessionVersion,
        pqCt: forMe.pqCt,
        wrapMode: 'PQ',
      },
    ],
  })

  const roomKeys = { ...get().roomKeys, [conversationId]: { keyB64: root, version: sessionVersion } }
  set({ roomKeys })
  persistRoomKeys(get().me?.id, roomKeys)
  get().pushToast('ok', 'PURE PQ SESSION ESTABLISHED [ML-KEM-1024 + ML-DSA-65]')
  return { seedB64: root, version: sessionVersion }
}

function toB64Raw(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i])
  return btoa(out)
}


/**
 * X3DH INITIATION (creator of a DIRECT conversation): fetch the peer's
 * prekey bundle, verify its identity-keyed signature, derive the root via
 * triple/quad-DH locally, publish the handshake row (public ephemeral +
 * transcript signature, wrapped under the authenticated static KEK) and a
 * device-recovery row carrying the root for MYSELF. The peer recomputes
 * the identical root from its own prekey privates on its next sync.
 */
/** Serialize initiateX3dh per conversation — see the single-flight note on
 *  getRatchetSeed; createDirect and the send path used to race each other
 *  into posting two independent handshakes. */
const initiateJobs = new Map<
  string,
  Promise<{ seedB64: string; version: number }>
>()

function initiateX3dhOnce(
  set: SetState,
  get: GetState,
  conversationId: string,
  peer: PublicUser,
): Promise<{ seedB64: string; version: number }> {
  const existing = initiateJobs.get(conversationId)
  if (existing) return existing
  const job = initiateX3dh(set, get, conversationId, peer).finally(() => {
    initiateJobs.delete(conversationId)
  })
  initiateJobs.set(conversationId, job)
  return job
}

async function initiateX3dh(
  set: SetState,
  get: GetState,
  conversationId: string,
  peer: PublicUser,
): Promise<{ seedB64: string; version: number }> {
  const { vault, me } = get()
  if (!vault || !me) throw new Error('[x3dh] NOT SIGNED IN')
  const bundle = await api.fetchPrekeys(peer.id)
  // PURE POST-QUANTUM: when both sides publish ML-KEM/ML-DSA material, the
  // session root is KEM-ONLY (no ECDH). Falls back to hybrid X3DH only for
  // legacy peers without PQ prekeys.
  if (bundle.pqSignedPrekey && peer.pqSigningPublicKey && vault.dsaPriv) {
    try {
      return await initiatePQKem(set, get, conversationId, peer, bundle)
    } catch {
      // A transient PQ handshake failure must never brick the chat — fall
      // back to the hybrid X3DH session (still PQ-confidential via ML-KEM).
    }
  }
  // DEFENSE IN DEPTH: a server build that returns the signed prekey JWK as
  // a raw JSON string (the 2026-12-30 bundle bug) must not silently break
  // the handshake — normalize the shape before any canonicalization.
  const signedPrekeyPub =
    typeof bundle.signedPrekey.pubJwk === 'string'
      ? (JSON.parse(bundle.signedPrekey.pubJwk) as ErJWK)
      : bundle.signedPrekey.pubJwk
  // ISA-004: the prekey bundle MUST be bound to the peer identity keys we
  // already know. Without this check a malicious server could substitute
  // its own bundle (identity/signing key + prekeys) and sit in the middle.
  if (!peer.publicIdentityKey || !peer.signingPublicKey) {
    throw new Error('[x3dh] peer identity keys unavailable — refusing handshake')
  }
  let bundleMatchesPeer = false
  try {
    bundleMatchesPeer =
      e2ee.canonicalJWK(bundle.identityKey) === e2ee.canonicalJWK(peer.publicIdentityKey) &&
      e2ee.canonicalJWK(bundle.signingKey) === e2ee.canonicalJWK(peer.signingPublicKey)
  } catch {
    bundleMatchesPeer = false
  }
  if (!bundleMatchesPeer) {
    throw new Error('[x3dh] PEER KEY MISMATCH — bundle identity differs from the directory identity')
  }
  const sigOk = await e2ee.verifyPrekey(
    bundle.signingKey,
    peer.id,
    bundle.signedPrekey.keyId,
    signedPrekeyPub,
    bundle.signedPrekey.signature,
  )
  if (!sigOk) throw new Error('[x3dh] peer prekey signature failed — refusing to establish session')

  const ek = await e2ee.generateEphemeralPair()
  // PQXDH: validate the peer's ML-KEM public key from the bundle — a
  // malformed/absent key degrades this session to classical-only (legacy
  // peer), NEVER to an error (compat path).
  const peerPQPub = e2ee.parsePQPub(
    typeof bundle.pqPubKey === 'string' ? bundle.pqPubKey : JSON.stringify(bundle.pqPubKey ?? null),
  )
  const { rootB64: root, pqCt } = await e2ee.x3dhInitiatorRoot(conversationId, {
    identityPrivJwk: vault.identityPrivJwk,
    ephemeral: ek,
    peerIdentityPubJwk: bundle.identityKey,
    peerSignedPrekeyPubJwk: signedPrekeyPub,
    peerOneTimePubJwk: bundle.oneTimePrekey?.pubJwk ?? null,
    peerPQPub,
  })

  // Handshake row → peer: public INIT payload only (EK_A + consumed prekey
  // ids + identity-signed transcript). The root is derivable by the peer
  // alone from its prekey privates.
  // PQXDH DOWNGRADE PROTECTION: when the session is post-quantum, the
  // transcript signature is v2 and BINDS the KEM ciphertext — a network
  // attacker who strips pqCt from the payload to force a classical-only
  // root breaks the signature and the responder refuses the row.
  const transcriptSig = pqCt
    ? await e2ee.signTranscript(vault.signingPrivJwk, 'UCXP-X3DH-INIT-v2', [
        conversationId,
        e2ee.canonicalJWK(ek.pubJwk),
        String(bundle.signedPrekey.keyId),
        bundle.oneTimePrekey ? String(bundle.oneTimePrekey.keyId) : '',
        pqCt,
      ])
    : await e2ee.signTranscript(vault.signingPrivJwk, 'UCXP-X3DH-INIT-v1', [
        conversationId,
        e2ee.canonicalJWK(ek.pubJwk),
        String(bundle.signedPrekey.keyId),
        bundle.oneTimePrekey ? String(bundle.oneTimePrekey.keyId) : '',
      ])
  const initPayload = e2ee.utf8ToBytes(
    JSON.stringify({
      t: 'X3DH-INIT',
      ek: ek.pubJwk,
      spkId: bundle.signedPrekey.keyId,
      opkId: bundle.oneTimePrekey?.keyId ?? null,
      sig: transcriptSig,
      // PQXDH: the KEM ciphertext — absent on legacy (v1) sessions.
      pqCt: pqCt ?? undefined,
    }),
  )
  // POST-QUANTUM HYBRID: the X3DH init payload is wrapped with the hybrid
  // KEK whenever the peer published an ML-KEM-1024 key — the session root
  // distribution then has the same must-break-both property as groups.
  const forPeer = await e2ee.wrapBytesFor(initPayload, vault.identityPrivJwk, peer.publicIdentityKey, conversationId, peer.pqPublicKey ?? null)
  // Recovery row → myself: the raw root, wrapped under BOTH private keys
  // (identity + signing, HKDF) so my own reloads can resume the session
  // without exposing it to a static-identity-only compromise (ISA-006).
  const forMe = await e2ee.wrapSelfSeed(
    root,
    vault.identityPrivJwk,
    vault.signingPrivJwk,
    conversationId,
  )
  // BUGFIX (session version collision): the handshake used to be posted at
  // a hardcoded v1. Re-initiating against a conversation that ALREADY had a
  // v1 (or v0 static) session produced TWO rows claiming v1 with DIFFERENT
  // roots — peers then ratcheted on unrelated seeds and every envelope
  // failed with "no session key" FOREVER. Version must be max+1.
  const { keys: existingKeys } = await api.keys(conversationId)
  const existingMax = existingKeys.reduce((m, k) => Math.max(m, k.keyVersion), 0)
  const sessionVersion = Math.max(existingMax, get().roomKeys[conversationId]?.version ?? 0) + 1
  await api.postKeys(conversationId, {
    keys: [
      { forUserId: peer.id, wrappedKey: forPeer.wrappedKey, iv: forPeer.iv, keyVersion: sessionVersion, pqCt: forPeer.pqCt },
      { forUserId: me.id, wrappedKey: forMe.wrappedKey, iv: forMe.iv, keyVersion: sessionVersion },
    ],
  })

  const roomKeys = { ...get().roomKeys, [conversationId]: { keyB64: root, version: sessionVersion } }
  set({ roomKeys })
  persistRoomKeys(get().me?.id, roomKeys)
  get().pushToast(
    'ok',
    pqCt ? 'PQXDH SESSION ESTABLISHED [OLM::TRIPLE-DH + ML-KEM-1024]' : 'X3DH SESSION ESTABLISHED [OLM::TRIPLE-DH]',
  )
  return { seedB64: root, version: sessionVersion }
}

/** Media key: dedicated HKDF domain for DIRECT, group key for GROUP.
 *  Cache ids track the peer key / room session version (see getConversationKey).
 *  `pinnedVersion` (GROUP only): media uploaded under a specific room session
 *  (kv pinned in the encrypted FILE/IMAGE metadata at send time) decrypts
 *  with THAT session's key — a roster-change rotation used to orphan every
 *  previously uploaded image/voice note ("decryption failed" on download). */
async function getMediaKey(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
  pinnedVersion?: number,
): Promise<CryptoKey | null> {
  const { vault, keyCache, me } = get()
  if (!vault || !me) return null
  try {
    if (conv.type === 'DIRECT') {
      const peer = conv.members.find((m) => m.id !== me.id) ?? conv.members[0]
      if (!peer) return null
      // ISA-006: new DIRECT media is encrypted under a key derived from the
      // CURRENT session seed (rotated on re-key), not the static identity
      // ECDH. Legacy media still decrypts through the fallback in loadMediaUrl.
      const seed = await getRatchetSeed(set, get, conv)
      if (!seed) return null
      const cacheId = `${conv.id}::media::s::v${seed.version}::${stableKeyHash(seed.seedB64)}::${stableKeyHash(peer.publicIdentityKey)}`
      const cached = keyCache[cacheId]
      if (cached) return cached
      const key = await e2ee.deriveMediaKeyFromSeed(seed.seedB64, conv.id)
      set({ keyCache: { ...get().keyCache, [cacheId]: key } })
      return key
    }
    // GROUP — pinned historical session first (older media), then the
    // current session (mirrors getConversationKey's adopt-or-rekey).
    if (typeof pinnedVersion === 'number' && Number.isFinite(pinnedVersion)) {
      const cacheId = `${conv.id}::media::g::v${pinnedVersion}`
      const cached = keyCache[cacheId]
      if (cached) return cached
      const current = get().roomKeys[conv.id]
      if (current && current.version === pinnedVersion) {
        const curKey = await e2ee.importGroupKey(current.keyB64)
        set({ keyCache: { ...get().keyCache, [cacheId]: curKey } })
        return curKey
      }
      const { keys } = await api.keys(conv.id)
      const mine = keys
        .filter((k) => k.forUserId === me.id && k.keyVersion === pinnedVersion)
        .sort((a, b) => b.keyVersion - a.keyVersion)
      for (const k of mine) {
        try {
          const keyB64 = await unwrapForMe(get, set, k, conv.id, vault.identityPrivJwk, vault.pqPriv ?? null)
          const key = await e2ee.importGroupKey(keyB64)
          set({ keyCache: { ...get().keyCache, [cacheId]: key } })
          return key
        } catch {
          /* sealed to an identity I no longer hold — try the next row */
        }
      }
      // Pinned session unrecoverable — fall through to the current key
      // (decryption will fail with a clear error rather than silently
      // corrupting the file).
    }
    // GROUP — content-key resolution first (this adopts or re-keys the
    // session), then bind the media cache to that exact session version.
    const groupKey = await getConversationKey(set, get, conv)
    if (!groupKey) return null
    const cacheId = `${conv.id}::media::g::v${get().roomKeys[conv.id]?.version ?? 0}`
    const cached = keyCache[cacheId]
    if (cached) return cached
    set({ keyCache: { ...get().keyCache, [cacheId]: groupKey } })
    return groupKey
  } catch {
    return null
  }
}

/** AUDIT F4 — sender-chain ceiling guard (was a permanent send brick).
 * RATCHET_MAX_INDEX is 65,536: the old code kept throwing "ratchet index out
 * of range" once the chain reached it — every send in that conversation
 * failed forever because the state never advanced and the seed never
 * rotated. Now, when a conversation's sender chain NEARS the ceiling, the
 * session is rotated FIRST (GROUP: fresh room key wrapped for the roster;
 * DIRECT: directRekey) and sealing continues on the new chain. */
const RATCHET_ROTATE_AT = e2ee.RATCHET_MAX_INDEX - 128
/** DIRECT session re-key interval (ISA-006): bound the lifetime of any one
 *  session seed so a later device compromise exposes at most the current
 *  short session, not the whole conversation. GROUP rotation stays at the
 *  ceiling because only room governors may publish new group versions. */
const RATCHET_ROTATE_AT_DIRECT = 2048
/** Conversations created before this instant may still use the legacy
 *  static-static root (v0); newer conversations require X3DH/PQXDH. */
const LEGACY_STATIC_ROOT_CUTOFF = Date.parse('2026-12-28T00:00:00Z')

async function resolveSealState(
  set: SetState,
  get: GetState,
  conv: ConversationDTO,
): Promise<{
  seed: { seedB64: string; version: number }
  st: import('@/lib/e2ee/core').RatchetState
  /** UCXP-ARMOR context — the independent L3 cipher domain. */
  armorCtx: import('@/lib/e2ee/core').ArmorCtx
}> {
  const { vault, me } = get()
  if (!vault || !me) throw new Error('NO CONTENT KEY')
  const seed = await getRatchetSeed(set, get, conv)
  if (!seed) throw new Error('NO CONTENT KEY')
  let st = get().ratchetOut[conv.id]
  if (!st || st.seedB64 !== seed.seedB64) st = e2ee.newRatchetState(seed.seedB64)

  const rotateAt = conv.type === 'DIRECT' ? RATCHET_ROTATE_AT_DIRECT : RATCHET_ROTATE_AT
  if (st.index >= rotateAt) {
    let next: { seedB64: string; version: number } | null = null
    if (conv.type === 'GROUP') {
      try {
        const groupKey = e2ee.generateGroupKey()
        const { keys } = await api.keys(conv.id)
        const maxRow = keys.reduce((m, k) => Math.max(m, k.keyVersion), 0)
        const version = Math.max(maxRow, conv.keyVersion, 1) + 1
        // AUDIT FIX (AUD-007): hybrid wraps on the ceiling rotation too.
        const wrapped: Array<{ forUserId: string; wrappedKey: string; iv: string; keyVersion: number; pqCt?: string; wrapMode?: 'PQ' | 'HYBRID' }> = []
        for (const member of conv.members) {
          try {
            const pqPub = member.id === me.id ? (vault.pqPub ?? null) : (member.pqPublicKey ?? null)
            const sealedKey = await e2ee.wrapKeyFor(groupKey, vault.identityPrivJwk, member.publicIdentityKey, conv.id, pqPub)
            wrapped.push({ forUserId: member.id, wrappedKey: sealedKey.wrappedKey, iv: sealedKey.iv, keyVersion: version, pqCt: sealedKey.pqCt })
          } catch {
            /* member key unreachable — the deadlock path re-keys them */
          }
        }
        if (wrapped.length > 0) {
          await api.postKeys(conv.id, { keys: wrapped })
          const roomKeys = { ...get().roomKeys, [conv.id]: { keyB64: groupKey, version } }
          set({ roomKeys })
          persistRoomKeys(me.id, roomKeys)
          get().pushToast('ok', `SESSION LIMIT — ROOM ROTATED TO v${version} [E2EE::MEGOLM]`)
          next = { seedB64: groupKey, version }
        }
      } catch {
        /* rotation publish failed — fall through; old chain still seals */
      }
    } else {
      next = await directRekey(set, get, conv, Math.max(conv.keyVersion, seed.version))
      if (next) get().pushToast('ok', 'SESSION LIMIT — DIRECT SESSION ROTATED [E2EE::OLM]')
    }
    if (next) st = e2ee.newRatchetState(next.seedB64)
  }
  // UCXP-MEGOLM-v4 armor context — computed AFTER any rotation so a
  // GROUP re-key arms the armor with the NEW session immediately.
  //   DIRECT → static ECDH domain (independent of the seed on purpose:
  //   the seed and the armor must be two separate compromises).
  //   GROUP  → session seed in the armor-only HKDF domain.
  const armorCtx: import('@/lib/e2ee/core').ArmorCtx =
    conv.type === 'GROUP'
      ? { kind: 'SEED', seedB64: st.seedB64 }
      : (() => {
          const peer = conv.members.find((m) => m.id !== me.id) ?? conv.members[0]
          if (!peer) throw new Error('NO CONTENT KEY')
          return { kind: 'PEER' as const, myPrivJwk: vault.identityPrivJwk, peerPubJwk: peer.publicIdentityKey }
        })()
  return { seed, st, armorCtx }
}

/** AUDIT F3 — per-conversation decrypt coordination (module-level, non-reactive). */
const decryptRetryAttempts: Record<string, number> = {}
const decryptInFlight: Record<string, boolean> = {}
/** Messages that arrived while a decrypt pass was running — drained in the same pass (AUDIT burst-loss fix). */
const decryptPending: Record<string, MessageDTO[]> = {}
/** Last successfully resolved seed per conversation — a CHANGE triggers one
 * re-decrypt pass over messages that are currently marked null ("locked"),
 * because a seed arriving later (X3DH adoption, rekey convergence) can
 * genuinely unlock bubbles that were poisoned by an earlier transient
 * seed-resolution failure. Genuinely locked messages simply fail again. */
const lastSeedByConv: Record<string, string> = {}

/**
 * AUD-PERF: ratchet cursors used to be sealed + written to storage once per
 * decrypted message (200 seals/writes on a 200-message open). Coalesce into
 * one latest-wins flush per burst.
 */
let ratchetPersistTimer: ReturnType<typeof setTimeout> | null = null
function scheduleRatchetPersist(get: GetState): void {
  if (!get().me?.id) return
  if (ratchetPersistTimer) clearTimeout(ratchetPersistTimer)
  ratchetPersistTimer = setTimeout(() => {
    ratchetPersistTimer = null
    const st = get()
    persistRatchetStates(st.me?.id, st.ratchetOut, st.ratchetIn)
  }, 400)
}

/**
 * UCXP-MEGOLM-v4 armor context for DECRYPT. DIRECT chats armor against the
 * SENDER's public identity key — taken straight from the message envelope
 * (the same identity the sender signed with), so a peer re-provisioning
 * never breaks the armor of messages sealed under it. GROUP rooms armor in
 * the session-seed domain.
 */
function armorCtxForDecrypt(
  get: GetState,
  conv: ConversationDTO,
  seedB64: string,
  m: MessageDTO,
): import('@/lib/e2ee/core').ArmorCtx | null {
  const { vault, me } = get()
  if (!vault || !me) return null
  if (conv.type === 'GROUP') return { kind: 'SEED', seedB64 }
  const peerPub =
    m.sender?.publicIdentityKey ??
    conv.members.find((x) => x.id !== me.id)?.publicIdentityKey
  if (!peerPub) return null
  return { kind: 'PEER', myPrivJwk: vault.identityPrivJwk, peerPubJwk: peerPub }
}

/** Fresh-roster armor retry — re-fetches the peer and rebuilds the PEER ctx
 *  (mirrors unwrapForMe's one-shot stale-identity recovery). */
async function armorCtxForDecryptFresh(
  get: GetState,
  set: SetState,
  conv: ConversationDTO,
  seedB64: string,
): Promise<import('@/lib/e2ee/core').ArmorCtx | null> {
  const { vault, me } = get()
  if (!vault || !me) return null
  if (conv.type === 'GROUP') return { kind: 'SEED', seedB64 }
  const peer = conv.members.find((x) => x.id !== me.id)
  if (!peer) return null
  const fresh = await api.getUser(peer.id)
  set((s) => ({ users: { ...s.users, [peer.id]: fresh as PublicUser } }))
  return { kind: 'PEER', myPrivJwk: vault.identityPrivJwk, peerPubJwk: fresh.publicIdentityKey }
}

/** Decrypt message plaintexts into the thread (signatures verified when present). */
async function decryptThread(
  set: SetState,
  get: GetState,
  conversationId: string,
  messages: MessageDTO[],
) {
  const conv = get().conversations.find((c) => c.id === conversationId)
  if (!conv) return
  const thread = get().threads[conversationId]
  if (!thread) return
  // Reentrancy guard: concurrent runs (retry timer + realtime arrival) would
  // double-persist ratchet cursors for the same envelopes.
  //
  // AUDIT FIX (burst-message loss): the old early-return DROPPED messages that
  // arrived while a decrypt pass was already running — two realtime messages
  // in quick succession meant the second stayed "Encrypted message" forever
  // (no queue, no retry). Late arrivals are now QUEUED and drained inside the
  // same pass's finally block, so nothing is ever silently skipped while the
  // double-persist protection stays intact.
  if (decryptInFlight[conversationId]) {
    const pending = decryptPending[conversationId] ?? (decryptPending[conversationId] = [])
    for (const m of messages) {
      if (!pending.some((p) => p.id === m.id)) pending.push(m)
    }
    return
  }
  decryptInFlight[conversationId] = true
  try {
    await decryptThreadInner(set, get, conversationId, messages)
    // Drain everything that queued up while this pass was running.
    for (let guard = 0; guard < 50; guard++) {
      const queued = decryptPending[conversationId]
      if (!queued || queued.length === 0) break
      decryptPending[conversationId] = []
      await decryptThreadInner(set, get, conversationId, queued)
    }
  } finally {
    decryptInFlight[conversationId] = false
    delete decryptPending[conversationId]
  }
}

async function decryptThreadInner(
  set: SetState,
  get: GetState,
  conversationId: string,
  messages: MessageDTO[],
) {
  const conv = get().conversations.find((c) => c.id === conversationId)
  if (!conv) return
  const thread = get().threads[conversationId]
  if (!thread) return
  // UCXP-MEGOLM-v2: v3 envelopes ride the ratchet; v1/v2 envelopes fall back
  // to the legacy conversation key (resolved LAZILY — only when a legacy
  // envelope actually appears, so pure-v3 threads skip the second key fetch).
  const seed = await getRatchetSeed(set, get, conv)
  let legacyKey: CryptoKey | null = null
  let legacyResolved = false
  const ensureLegacyKey = async (): Promise<CryptoKey | null> => {
    if (!legacyResolved) {
      legacyKey = await getConversationKey(set, get, conv)
      legacyResolved = true
    }
    return legacyKey
  }
  if (!seed) {
    const lk = await ensureLegacyKey()
    // AUDIT HIGH: the retry used to fire only when BOTH the ratchet seed and
    // the legacy key were unavailable. When the seed was transiently
    // unresolvable but the static key resolved, E4: ratchet envelopes were
    // forced through the legacy opener, threw, and were poisoned null
    // FOREVER. Retry whenever the batch actually needs a ratchet seed.
    const needsSeed = messages.some(
      (m) => m.kind !== 'SYSTEM' && e2ee.isRatchetEnvelope(m.ciphertext),
    )
    if (!lk || needsSeed) {
      // AUDIT F3 — a transient seed-resolution failure (network hiccup inside
      // resolveRoomEntry/adoptDirectSeed) used to permanently poison the WHOLE
      // batch as "UNABLE TO DECRYPT" with no retry. Now: leave the batch
      // untouched (renders as pending) and retry with backoff; only after the
      // bounded retries are exhausted do we mark the batch terminal-null.
      const attempt = (decryptRetryAttempts[conversationId] ?? 0) + 1
      decryptRetryAttempts[conversationId] = attempt
      if (attempt <= 3) {
        const delay = attempt === 1 ? 1500 : attempt === 2 ? 4000 : 9000
        setTimeout(() => {
          void decryptThread(set, get, conversationId, messages)
        }, delay)
      } else {
        decryptRetryAttempts[conversationId] = 0
        const plaintext: Record<string, null> = {}
        for (const m of messages) plaintext[m.id] = null
        set((s) => ({
          threads: {
            ...s.threads,
            [conversationId]: {
              ...s.threads[conversationId],
              plaintext: { ...s.threads[conversationId]?.plaintext, ...plaintext },
            },
          },
        }))
      }
      return
    }
  }
  decryptRetryAttempts[conversationId] = 0
  // AUDIT F3 — seed arrived/changed: one bounded re-decrypt pass over the
  // thread's currently-null messages (covers batches poisoned before the
  // X3DH seed was adopted). Locked-for-real messages just fail again.
  if (seed && lastSeedByConv[conversationId] !== seed.seedB64) {
    // AUDIT HIGH: the old `prev !== undefined` guard meant the FIRST seed
    // adoption for a conversation never re-decrypted messages that were
    // poisoned before it arrived (realtime messages landing in a seed-less
    // window stayed "Encrypted message" until a full reopen). Any seed
    // change now re-runs the currently-null bubbles; lastSeedByConv already
    // prevents loops.
    lastSeedByConv[conversationId] = seed.seedB64
    const cur = get().threads[conversationId]
    const nullIds = cur
      ? cur.messages.filter((m) => m.kind !== 'SYSTEM' && cur.plaintext[m.id] === null).map((m) => m.id)
      : []
    if (nullIds.length > 0) {
      const retryMsgs = cur.messages.filter((m) => nullIds.includes(m.id))
      setTimeout(() => {
        void decryptThread(set, get, conversationId, retryMsgs)
      }, 300)
    }
  }

  const updates: Record<string, string | null> = {}
  /** SECURITY (audit H-2): which messages had their sender signature VERIFIED
   *  before decryption. Unsigned (legacy) messages decrypt for back-compat
   *  but are surfaced as UNVERIFIED in the UI instead of silently trusted. */
  const verified: Record<string, boolean> = {}
  for (const m of messages) {
    if (m.kind === 'SYSTEM') {
      // BUGFIX: local security events (walk-by guard, screen shield…) carry
      // their real text in plaintext. A later decrypt pass used to overwrite
      // it with this generic placeholder, so the chat showed bare
      // "[SYSTEM EVENT]" pills. Keep the text that is already there.
      const existing = get().threads[conversationId]?.plaintext[m.id]
      updates[m.id] = existing && existing.trim() ? existing : '[SYSTEM EVENT]'
      verified[m.id] = true // system events carry no sender identity
      continue
    }
    try {
      // AUD-PERF: reconnect/focus/seed-change re-decrypt passes used to
      // re-verify and re-open EVERY message. Already-decrypted plaintext is
      // final unless it is null (locked) — carry it over and skip the work.
      const existingPlain = get().threads[conversationId]?.plaintext[m.id]
      if (typeof existingPlain === 'string' && existingPlain.length > 0) {
        updates[m.id] = existingPlain
        verified[m.id] = get().threads[conversationId]?.senderVerified?.[m.id] ?? false
        continue
      }
      if (m.signaturePq && m.sender?.pqSigningPublicKey) {
        // PURE POST-QUANTUM — ML-DSA-65 envelope signature. A PQ-signed
        // message NEVER falls back to ECDSA: an attacker who strips the PQ
        // signature must not be able to downgrade verification.
        verified[m.id] = await e2ee.verifyEnvelopePq(
          m.sender.pqSigningPublicKey as DSAPub,
          m.signaturePq,
          conversationId,
          m.iv,
          m.ciphertext,
        )
      } else if (m.signature && m.sender?.signingPublicKey) {
        const ok = await e2ee.verifyEnvelope(
          m.sender.signingPublicKey,
          m.signature,
          conversationId,
          m.iv,
          m.ciphertext,
        )
        // AUDIT CRITICAL: a failed signature used to null the message. Any
        // identity re-provision (reprovision / rotateKeys) replaces the
        // account's signing key, so EVERY prior message from that account
        // verified against the NEW key and failed — the whole history turned
        // into "Encrypted message" (the reported "messages don't show").
        // The envelope is still sealed to the room key: decrypt it and let
        // the UI show the UNVERIFIED chip instead of hiding the bubble.
        verified[m.id] = ok
      } else {
        // Unsigned: legacy back-compat path — decrypt but flag UNVERIFIED.
        verified[m.id] = false
      }
      // UCXP-MEGOLM-v4.1 composite open with ROTATION-SAFE history — the
      // current session seed first, then every seed this device has ever
      // held (plus GROUP sessions still wrapped for it server-side), so
      // history stays readable across roster rotations and re-keys.
      if (seed && e2ee.isRatchetEnvelope(m.ciphertext)) {
        const opened = await openCompositeWithHistory(set, get, conv, m, m.ciphertext, seed)
        if (opened) {
          set((s) => ({ ratchetIn: { ...s.ratchetIn, [opened.cursorId]: opened.cursor } }))
          scheduleRatchetPersist(get)
          updates[m.id] = opened.plaintext
        } else {
          console.warn('[ucxp-dbg] ratchet open returned null', conversationId, 'msg', m.id)
          updates[m.id] = null
        }
      } else {
        if (!seed) console.warn('[ucxp-dbg] NO session seed for conversation — cannot ratchet-open', conversationId, 'msg', m.id, 'isRatchetEnv:', e2ee.isRatchetEnvelope(m.ciphertext))
        const lk = await ensureLegacyKey()
        if (!lk) {
          updates[m.id] = null
        } else {
          updates[m.id] = await e2ee.openEnvelope(lk, m.iv, m.ciphertext, conversationId, m.senderId, m.kind)
        }
      }
    } catch {
      updates[m.id] = null
      verified[m.id] = false
    }
  }
  const cur = get().threads[conversationId]
  if (!cur) return
  set((s) => ({
    threads: {
      ...s.threads,
      [conversationId]: {
        ...s.threads[conversationId],
        plaintext: { ...s.threads[conversationId]?.plaintext, ...updates },
        senderVerified: { ...s.threads[conversationId]?.senderVerified, ...verified },
      },
    },
  }))

  // ── BURN-ACK processing (SUPER-APP: burn-after-read convergence) ──
  // A SIGNAL envelope {t:'burnack', targetId} tells the sender that a
  // BURN message was just opened by the reader. The sender's client
  // auto-retracts it (delete for everyone) after a short grace window,
  // so the message melts on BOTH sides without any server intelligence.
  for (const m of messages) {
    const plain = updates[m.id]
    if (m.kind !== 'SIGNAL' || plain == null) continue
    try {
      const sig = JSON.parse(plain) as { t?: string; targetId?: string }
      if (sig.t !== 'burnack' || typeof sig.targetId !== 'string') continue
      const key = `${m.id}|${sig.targetId}`
      if (processedBurnAcks.has(key)) continue
      const thread = get().threads[conversationId]
      const target = thread?.messages.find((x) => x.id === sig.targetId)
      if (!target || target.kind !== 'BURN' || target.senderId !== get().me?.id) continue
      processedBurnAcks.add(key)
      if (processedBurnAcks.size > 500) processedBurnAcks.clear()
      setTimeout(() => {
        void retractBurnMessage(set, get, conversationId, sig.targetId as string)
      }, 12_000)
    } catch {
      /* malformed signal — ignore */
    }
  }
}

// ── SUPER-APP WAVE helpers ──────────────────────────────────

/** Shared seal + sign + send path for every SUPER-APP envelope kind. */
async function sendSealedKind(
  set: SetState,
  get: GetState,
  kind: MessageKind,
  plainPayload: string,
  opts?: { ttlSeconds?: number; replyToId?: string | null; updateConvMeta?: boolean },
): Promise<boolean> {
  const { activeId, vault, me } = get()
  if (!activeId || !vault || !me) return false
  const conv = get().conversations.find((c) => c.id === activeId)
  if (!conv) return false
  try {
    // UCXP-MEGOLM-v2: the chain advances per envelope — the seed never
    // encrypts anything directly and concurrent devices stay isolated.
    // AUDIT F4: ceiling-aware seal state; resolveSealState also throws
    // NO CONTENT KEY when no seed can be resolved (the old duplicate
    // seed probe here caused a second key-fetch round-trip per send).
    const { st, armorCtx } = await resolveSealState(set, get, conv)
    const sealed = await e2ee.compositeSeal(st, plainPayload, activeId, me.id, kind, armorCtx)
    set({ ratchetOut: { ...get().ratchetOut, [activeId]: sealed.state } })
    persistRatchetStates(get().me?.id, get().ratchetOut, get().ratchetIn)
    const signature = await e2ee.signEnvelope(vault.signingPrivJwk, activeId, sealed.iv, sealed.ciphertext)
const signaturePq = vault.dsaPriv
  ? await e2ee.signEnvelopePq(vault.dsaPriv, activeId, sealed.iv, sealed.ciphertext)
  : null
    const { message } = await api.sendMessage(activeId, {
      kind,
      ciphertext: sealed.ciphertext,
      iv: sealed.iv,
      signature,
      signaturePq: signaturePq ?? undefined,
      ttlSeconds: opts?.ttlSeconds && opts.ttlSeconds > 0 ? opts.ttlSeconds : undefined,
      replyToId: opts?.replyToId ?? undefined,
    })
    appendMessage(set, get, activeId, message, plainPayload, opts?.updateConvMeta ?? true)
    rtMessage(activeId, message)
    logEnvelope(set, get, message, plainPayload.length)
    scheduleSelfDestruct(set, get, message)
    return true
  } catch {
    return false
  }
}

/** 12-hex-char collision-resistant id (poll/wallet envelope uid). */
function randomId12(): string {
  const bytes = new Uint8Array(6)
  globalThis.crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

/** Unbiased uniform integer in [0, n) via rejection sampling. */
function randomBelow(n: number): number {
  if (n <= 1) return 0
  const max = Math.floor(0x100000000 / n) * n
  const buf = new Uint32Array(1)
  let v = 0
  do {
    globalThis.crypto.getRandomValues(buf)
    v = buf[0]
  } while (v >= max)
  return v % n
}

/** SHA-256 of a canonical string → hex (provably-fair commit/verify). */
async function sha256HexInput(input: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(input) as unknown as ArrayBuffer,
  )
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** burnack ids already acted upon (idempotence across decrypt passes). */
const processedBurnAcks = new Set<string>()

/** Sender-side auto-retract of a BURN message after a burnack signal. */
async function retractBurnMessage(
  set: SetState,
  get: GetState,
  conversationId: string,
  messageId: string,
) {
  try {
    await api.deleteMessageEverywhere(conversationId, messageId)
  } catch {
    /* already gone — local removal still applies */
  }
  set((s) => {
    const thread = s.threads[conversationId]
    const patch: Partial<ErkamaState> = {}
    if (thread) {
      patch.threads = {
        ...s.threads,
        [conversationId]: {
          ...thread,
          messages: thread.messages.filter((m) => m.id !== messageId),
        },
      }
    }
    if (s.conversations.some((c) => c.lastMessage?.id === messageId)) {
      patch.conversations = s.conversations.map((c) =>
        c.lastMessage?.id === messageId ? { ...c, lastMessage: null } : c,
      )
    }
    return patch
  })
}

/** Append a message (optimistic or realtime), decrypting if possible. */
function appendMessage(
  set: SetState,
  get: GetState,
  conversationId: string,
  message: MessageDTO,
  knownPlaintext?: string,
  updateConvMeta = true,
) {
  set((s) => {
    const thread = s.threads[conversationId]
    if (!thread) return {}
    if (thread.messages.some((m) => m.id === message.id)) return {}
    const plaintext = { ...thread.plaintext }
    if (knownPlaintext !== undefined) plaintext[message.id] = knownPlaintext
    const messages = [...thread.messages, message]
    const patch: Partial<ErkamaState> = {
      threads: { ...s.threads, [conversationId]: { ...thread, messages, plaintext } },
    }
    if (updateConvMeta) {
      patch.conversations = s.conversations
        .map((c) =>
          c.id === conversationId
            ? { ...c, lastMessage: message, updatedAt: message.createdAt }
            : c,
        )
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    }
    return patch
  })
  if (knownPlaintext === undefined) {
    void decryptThread(set, get, conversationId, [message])
  }
}

// ── OPTIMISTIC-ECHO WAVE helpers ──────────────────────────────

/**
 * Replace a pending optimistic echo with the server's canonical DTO.
 * Carries the echo's local plaintext over to the real id so the bubble
 * never flashes un-decrypted; also fixes any conversation lastMessage
 * that still points at the echo.
 */
function replaceMessage(
  set: SetState,
  conversationId: string,
  echoId: string,
  real: MessageDTO,
): void {
  set((s) => {
    const thread = s.threads[conversationId]
    if (!thread) return {}
    if (!thread.messages.some((m) => m.id === echoId)) return {}
    const plaintext = { ...thread.plaintext }
    const local = plaintext[echoId]
    delete plaintext[echoId]
    if (local !== undefined) plaintext[real.id] = local
    const messages = thread.messages.map((m) => (m.id === echoId ? real : m))
    return {
      threads: { ...s.threads, [conversationId]: { ...thread, messages, plaintext } },
      conversations: s.conversations.map((c) =>
        c.lastMessage?.id === echoId ? { ...c, lastMessage: real } : c,
      ),
    }
  })
}

/** Flip a pending echo to the failed state (POST rejected / network died). */
function markEchoFailed(set: SetState, conversationId: string, echoId: string): void {
  set((s) => {
    const thread = s.threads[conversationId]
    if (!thread) return {}
    const messages = thread.messages.map((m) =>
      m.id === echoId ? { ...m, pending: false, failed: true } : m,
    )
    return { threads: { ...s.threads, [conversationId]: { ...thread, messages } } }
  })
}

/** Remove a local (echo) message + its plaintext — used by the retry path. */
function dropLocalMessage(set: SetState, conversationId: string, echoId: string): void {
  set((s) => {
    const thread = s.threads[conversationId]
    if (!thread) return {}
    const plaintext = { ...thread.plaintext }
    delete plaintext[echoId]
    const messages = thread.messages.filter((m) => m.id !== echoId)
    return { threads: { ...s.threads, [conversationId]: { ...thread, messages, plaintext } } }
  })
}

function logEnvelope(set: SetState, get: GetState, message: MessageDTO, bytes: number) {
  const env: CipherEnvelope = {
    id: message.id,
    conversationId: message.conversationId,
    fromUserId: message.senderId,
    iv: message.iv,
    ciphertext: message.ciphertext,
    bytes,
    algorithm: 'AES-256-GCM · ECDH P-256 → HKDF-SHA256',
    createdAt: Date.now(),
  }
  set((s) => ({ cipherLog: [...s.cipherLog, env].slice(-40) }))
}

function scheduleSelfDestruct(set: SetState, get: GetState, message: MessageDTO) {
  if (!message.expiresAt) return
  const delay = Math.max(0, new Date(message.expiresAt).getTime() - Date.now()) + 800
  setTimeout(() => {
    // Guard: after logout/lock/wipe the app is on the auth screen — the
    // old code still popped "SELF-DESTRUCT EXECUTED" toasts there.
    if (get().phase !== 'app') return
    set((s) => {
      const thread = s.threads[message.conversationId]
      const patch: Partial<ErkamaState> = {}
      if (thread) {
        patch.threads = {
          ...s.threads,
          [message.conversationId]: {
            ...thread,
            messages: thread.messages.filter((m) => m.id !== message.id),
          },
        }
      }
      if (s.conversations.some((c) => c.lastMessage?.id === message.id)) {
        patch.conversations = s.conversations.map((c) =>
          c.lastMessage?.id === message.id ? { ...c, lastMessage: null } : c,
        )
      }
      return patch
    })
    get().pushToast('info', 'SELF-DESTRUCT EXECUTED [TTL EXPIRED]')
  }, delay)
}
