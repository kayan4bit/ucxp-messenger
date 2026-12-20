'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Cryptobox (Wire's per-device key store).
// localStorage-backed equivalent of Wire's Cryptobox: identity
// keypair, one-time prekeys, per-(peer, client) Proteus sessions
// and the decrypted local message cache. Everything the box
// persists stays on THIS device only.
// ─────────────────────────────────────────────────────────────

import { PREKEY_UPLOAD_COUNT } from './types'
import { wireApi } from './api'
import {
  LocalPreKeyStore,
  deserializeIdentity,
  deserializePreKey,
  encryptWithSession,
  generatePreKeys,
  initCrypto,
  identityFingerprint,
  newIdentity,
  preKeyBundleJSON,
  serializeIdentity,
  serializePreKey,
  sessionFromBundle,
  deserializeSession,
  serializeSession,
  deserializeEnvelope,
  sessionFromIncoming,
  decryptWithSession,
  type WireIdentity,
  type WireSession,
} from './crypto'
import type { ChatMessage, PreKeyJSON, WireRecipientsMap } from './types'

interface BoxData {
  clientId: string
  identity: string
  /** Prekey id -> base64 serialised private prekey (consumed = deleted). */
  prekeys: Record<number, string>
  /** `${conversationId}:${peerUserId}:${peerClientId}` -> base64 session. */
  sessions: Record<string, string>
  prekeyCursor: number
}

const MSG_CAP_PER_CONV = 400

function boxKey(userId: string): string {
  return `ucxp.box.${userId}`
}

function loadBox(userId: string): BoxData | null {
  try {
    const raw = localStorage.getItem(boxKey(userId))
    return raw ? (JSON.parse(raw) as BoxData) : null
  } catch {
    return null
  }
}

function saveBox(userId: string, box: BoxData): void {
  try {
    localStorage.setItem(boxKey(userId), JSON.stringify(box))
  } catch {}
}

export class Cryptobox {
  readonly userId: string
  readonly clientId: string
  private box: BoxData
  private identity: WireIdentity

  private constructor(userId: string, box: BoxData, identity: WireIdentity) {
    this.userId = userId
    this.box = box
    this.clientId = box.clientId
    this.identity = identity
  }

  /** Loads (or provisions + registers) this browser as a Wire client. */
  static async open(userId: string): Promise<Cryptobox> {
    await initCrypto()
    let box = loadBox(userId)
    if (!box) {
      box = {
        clientId: crypto.randomUUID(),
        identity: serializeIdentity(newIdentity()),
        prekeys: {},
        sessions: {},
        prekeyCursor: 1,
      }
      // Generate one-time prekeys and upload the signed public bundles.
      const identity = deserializeIdentity(box.identity)
      const start = box.prekeyCursor
      const prekeys = generatePreKeys(start, PREKEY_UPLOAD_COUNT)
      const bundles: PreKeyJSON[] = []
      for (const pk of prekeys) {
        box.prekeys[pk.key_id] = serializePreKey(pk)
        bundles.push(preKeyBundleJSON(identity, pk))
      }
      box.prekeyCursor = start + PREKEY_UPLOAD_COUNT
      await wireApi.registerClient({
        clientId: box.clientId,
        label: 'UCXP Web',
        identityPublic: identityFingerprint(identity),
        prekeys: bundles,
      })
      saveBox(userId, box)
    }
    // Wire clients rotate prekey bundles: top up when the local pool
    // runs low so peers can always establish fresh sessions.
    if (Object.keys(box.prekeys).length < 8) {
      try {
        const meIdentity = deserializeIdentity(box.identity)
        const fresh = generatePreKeys(box.prekeyCursor, PREKEY_UPLOAD_COUNT)
        const bundles: PreKeyJSON[] = []
        for (const pk of fresh) {
          box.prekeys[pk.key_id] = serializePreKey(pk)
          bundles.push(preKeyBundleJSON(meIdentity, pk))
        }
        box.prekeyCursor += PREKEY_UPLOAD_COUNT
        await wireApi.replenishPreKeys(box.clientId, bundles)
        saveBox(userId, box)
      } catch {
        // Replenishment is best-effort; the existing pool still works.
      }
    }
    const identity = deserializeIdentity(box.identity)
    return new Cryptobox(userId, box, identity)
  }

  static wipe(userId: string): void {
    try {
      localStorage.removeItem(boxKey(userId))
    } catch {}
  }

  get fingerprint(): string {
    return identityFingerprint(this.identity)
  }

  private persist(): void {
    saveBox(this.userId, this.box)
  }

  // ── Own prekey store (for decrypting session-opening messages) ──
  private preKeyStore(): LocalPreKeyStore {
    return new LocalPreKeyStore(
      id => {
        const b64 = this.box.prekeys[id]
        return b64 ? deserializePreKey(b64) : undefined
      },
      id => {
        // Wire semantics: consumed one-time keys are destroyed.
        delete this.box.prekeys[id]
        this.persist()
      },
    )
  }

  private sessionKey(conversationId: string, peerUserId: string, peerClientId: string): string {
    return `${conversationId}:${peerUserId}:${peerClientId}`
  }

  private loadSession(key: string): WireSession | null {
    const b64 = this.box.sessions[key]
    if (!b64) return null
    try {
      return deserializeSession(this.identity, b64)
    } catch {
      delete this.box.sessions[key]
      this.persist()
      return null
    }
  }

  private saveSession(key: string, session: WireSession): void {
    this.box.sessions[key] = serializeSession(session)
    this.persist()
  }

  /** Ensures a session with (peerUserId, peerClientId) exists in `conversationId`. */
  private async ensureSession(
    conversationId: string,
    peerUserId: string,
    peerClientId: string,
  ): Promise<{ session: WireSession; fresh: boolean }> {
    const key = this.sessionKey(conversationId, peerUserId, peerClientId)
    const existing = this.loadSession(key)
    if (existing) return { session: existing, fresh: false }
    const bundle = await wireApi.claimPreKey(peerUserId, peerClientId)
    const session = sessionFromBundle(this.identity, bundle.key)
    this.saveSession(key, session)
    return { session, fresh: true }
  }

  /**
   * Wire's send: one Proteus envelope per recipient client.
   * recipients = {userId: {clientId: {content, prekey}}}.
   */
  async encryptFor(
    conversationId: string,
    targets: Array<{ userId: string; clientId: string }>,
    plaintext: string,
  ): Promise<WireRecipientsMap> {
    const recipients: WireRecipientsMap = {}
    for (const t of targets) {
      const { session, fresh } = await this.ensureSession(conversationId, t.userId, t.clientId)
      const cipher = encryptWithSession(session, plaintext)
      this.saveSession(this.sessionKey(conversationId, t.userId, t.clientId), session)
      recipients[t.userId] ??= {}
      recipients[t.userId][t.clientId] = { content: cipher.payload, prekey: fresh }
    }
    return recipients
  }

  /** Decrypts an envelope addressed to THIS client; manages sessions. */
  async decrypt(
    envelope: { id: string; conversationId: string; senderUserId: string; senderClientId: string; payload: string; isPreKey: boolean },
  ): Promise<string> {
    const key = this.sessionKey(envelope.conversationId, envelope.senderUserId, envelope.senderClientId)
    const wireEnvelope = deserializeEnvelope(envelope.payload)
    let plaintext: Uint8Array
    const session = this.loadSession(key)
    if (!session) {
      const [newSession, bytes] = await sessionFromIncoming(this.identity, this.preKeyStore(), wireEnvelope)
      plaintext = bytes
      this.saveSession(key, newSession)
    } else {
      plaintext = await decryptWithSession(session, this.preKeyStore(), wireEnvelope)
      this.saveSession(key, session)
    }
    return new TextDecoder().decode(plaintext)
  }

  // ── Decrypted local message cache (Wire caches locally too) ──
  private msgKey(conversationId: string): string {
    return `ucxp.msgs.${this.userId}.${conversationId}`
  }

  readCache(conversationId: string): ChatMessage[] {
    try {
      const raw = localStorage.getItem(this.msgKey(conversationId))
      return raw ? (JSON.parse(raw) as ChatMessage[]) : []
    } catch {
      return []
    }
  }

  writeCache(conversationId: string, messages: ChatMessage[]): void {
    const capped = messages.slice(-MSG_CAP_PER_CONV)
    try {
      localStorage.setItem(this.msgKey(conversationId), JSON.stringify(capped))
    } catch {}
  }

  appendCache(conversationId: string, message: ChatMessage): ChatMessage[] {
    const list = this.readCache(conversationId)
    if (!list.some(m => m.id === message.id)) {
      list.push(message)
      list.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      this.writeCache(conversationId, list)
    }
    return list
  }

  clearCacheAll(): void {
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i)
        if (k?.startsWith(`ucxp.msgs.${this.userId}.`)) localStorage.removeItem(k)
      }
    } catch {}
  }
}
