'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Wire Proteus cryptography wrapper.
// Real Wire code under the hood: `@wireapp/proteus` (GPL-3.0,
// Wire Swiss GmbH) implements Wire's Proteus protocol — the
// Axolotl-style double-ratchet E2EE used by Wire. The server
// never touches anything in this file; it only ever stores the
// opaque base64 blobs produced here.
// ─────────────────────────────────────────────────────────────

import * as proteus from '@wireapp/proteus'
import type { PreKeyJSON } from './types'

let inited = false

/** Must be awaited before any proteus call (sodium.ready). */
export async function initCrypto(): Promise<void> {
  if (!inited) {
    await proteus.init()
    inited = true
  }
}

// ── ArrayBuffer <-> base64 ───────────────────────────────────
export function bufToB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}

export function b64ToBuf(b64: string): ArrayBuffer {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes.buffer as ArrayBuffer
}

export function utf8ToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

export function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes)
}

// ── Identity ─────────────────────────────────────────────────
export type WireIdentity = proteus.keys.IdentityKeyPair

export function newIdentity(): WireIdentity {
  return new proteus.keys.IdentityKeyPair()
}

export function serializeIdentity(identity: WireIdentity): string {
  return bufToB64(identity.serialise())
}

export function deserializeIdentity(b64: string): WireIdentity {
  return proteus.keys.IdentityKeyPair.deserialise(b64ToBuf(b64))
}

/** Public fingerprint hex of the identity key (Wire key transparency fingerprint). */
export function identityFingerprint(identity: WireIdentity): string {
  return identity.public_key.fingerprint()
}

// ── PreKeys ──────────────────────────────────────────────────
export type WirePreKey = proteus.keys.PreKey

export function generatePreKeys(start: number, count: number): WirePreKey[] {
  return proteus.keys.PreKey.generate_prekeys(start, count)
}

export function serializePreKey(pk: WirePreKey): string {
  return bufToB64(pk.serialise())
}

export function deserializePreKey(b64: string): WirePreKey {
  return proteus.keys.PreKey.deserialise(b64ToBuf(b64))
}

/** The {id,key} bundle uploaded to the server (Wire prekey API shape). */
export function preKeyBundleJSON(identity: WireIdentity, pk: WirePreKey): PreKeyJSON {
  return proteus.keys.PreKeyBundle.signed(identity, pk).serialised_json()
}

// ── Sessions (double ratchet) ────────────────────────────────
export type WireSession = proteus.session.Session
export type WireEnvelope = proteus.message.Envelope

export function sessionFromBundle(identity: WireIdentity, bundleKeyB64: string): WireSession {
  const bundle = proteus.keys.PreKeyBundle.deserialise(b64ToBuf(bundleKeyB64))
  return proteus.session.Session.init_from_prekey(identity, bundle)
}

export function serializeSession(session: WireSession): string {
  return bufToB64(session.serialise())
}

export function deserializeSession(identity: WireIdentity, b64: string): WireSession {
  return proteus.session.Session.deserialise(identity, b64ToBuf(b64))
}

export interface CipherResult {
  /** base64 serialised Proteus Envelope. */
  payload: string
  /** true when this was the session-opening PreKeyMessage. */
  prekey: boolean
}

export function encryptWithSession(session: WireSession, plaintext: string): CipherResult {
  const envelope = proteus.session.Session.encrypt(session, plaintext)
  const prekey = envelope.message instanceof proteus.message.PreKeyMessage
  return { payload: bufToB64(envelope.serialise()), prekey }
}

export function deserializeEnvelope(b64: string): WireEnvelope {
  return proteus.message.Envelope.deserialise(b64ToBuf(b64))
}

/** Local prekey store — Wire deletes consumed one-time keys. */
export class LocalPreKeyStore extends proteus.session.PreKeyStore {
  constructor(
    private loadFn: (id: number) => WirePreKey | undefined,
    private deleteFn: (id: number) => void,
  ) {
    super()
  }
  async load_prekey(prekeyId: number): Promise<WirePreKey | undefined> {
    return this.loadFn(prekeyId)
  }
  async delete_prekey(prekeyId: number): Promise<number> {
    this.deleteFn(prekeyId)
    return prekeyId
  }
}

/** First incoming message for a session: builds the session AND decrypts. */
export async function sessionFromIncoming(
  identity: WireIdentity,
  store: LocalPreKeyStore,
  envelope: WireEnvelope,
): Promise<[WireSession, Uint8Array]> {
  return proteus.session.Session.init_from_message(identity, store, envelope)
}

export async function decryptWithSession(
  session: WireSession,
  store: LocalPreKeyStore,
  envelope: WireEnvelope,
): Promise<Uint8Array> {
  return session.decrypt(store, envelope)
}

/** Fingerprint of a remote identity, given a prekey bundle key. */
export function bundleFingerprint(bundleKeyB64: string): string {
  const bundle = proteus.keys.PreKeyBundle.deserialise(b64ToBuf(bundleKeyB64))
  return bundle.identity_key.fingerprint()
}

// Dev/support diagnostic bridge — exposes the Wire crypto engine on
// window so the running bundle can be probed from the console.
if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__ucxpCrypto = {
    proteus,
    initCrypto,
    newIdentity,
    generatePreKeys,
    preKeyBundleJSON,
    sessionFromBundle,
    serializeSession,
    deserializeSession,
    encryptWithSession,
    decryptWithSession,
    deserializeEnvelope,
    sessionFromIncoming,
    deserializeIdentity,
    deserializePreKey,
    LocalPreKeyStore,
  }
}
