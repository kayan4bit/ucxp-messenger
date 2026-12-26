// ─────────────────────────────────────────────────────────────
// UCXP TEAMS — END-TO-END ENCRYPTION (client-side crypto).
//
// Trust model (mirrors the personal messenger's password-sealed vault):
//
//   MEMBER KEY   every member owns a P-256 ECDH key pair generated on the
//                device. The private key is stored server-side ONLY as
//                AES-256-GCM ciphertext under a key derived from the
//                member's password (PBKDF2-SHA256, 310k iterations), so a
//                new device recovers it from the password alone and the
//                server never sees it.
//
//   CHANNEL KEY  one random 256-bit key per workspace and per EPOCH. The
//                manager's device ECIES-seals it to every member's public
//                key (TeamKeyWrap rows). The server stores only wraps.
//                Removing or suspending a member rotates to a new epoch
//                that is sealed only to the remaining members.
//
//   MESSAGES     AES-256-GCM under the channel key with the AAD bound to
//                team | conversation | epoch, so a ciphertext can never be
//                replayed into another channel or epoch. The server stores
//                ciphertext only (bodyFormat 'e2ee-v1'); retention / TTL
//                policies still apply to the ciphertext lifetime.
//
// Everything here runs in the browser via WebCrypto. Nothing in this file
// is ever imported by a server route for decryption — the server has no
// path to a channel key.
// ─────────────────────────────────────────────────────────────

export interface TeamKeyPair {
  pubJwk: JsonWebKey
  privKey: CryptoKey
}

export interface TeamKeyWrapDTO {
  epoch: number
  ephPub: string
  iv: string
  ct: string
}

export interface TeamKeysPayload {
  currentEpoch: number
  role: 'MANAGER' | 'MEMBER'
  memberId: string
  hasPublicKey: boolean
  wraps: TeamKeyWrapDTO[]
  /** ACTIVE members that still lack a wrap for the current epoch. */
  unwrappedMembers: Array<{ id: string; displayName: string; hasPublicKey: boolean }>
  members: Array<{ id: string; displayName: string; hasPublicKey: boolean; status: string }>
}

const ALG = { name: 'ECDH', namedCurve: 'P-256' }
const PBKDF2_ITERATIONS = 310_000

const subtle = () => {
  if (typeof globalThis.crypto?.subtle !== 'object') {
    throw new Error('WEB CRYPTO UNAVAILABLE — A SECURE (HTTPS) CONTEXT IS REQUIRED')
  }
  return globalThis.crypto.subtle
}

const te = new TextEncoder()
const td = new TextDecoder()

function toB64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n)
  globalThis.crypto.getRandomValues(out)
  return out
}

// ── member key pair ──────────────────────────────────────────

export async function generateTeamKeyPair(): Promise<TeamKeyPair> {
  const s = subtle()
  const pair = (await s.generateKey(ALG, true, ['deriveBits'])) as CryptoKeyPair
  const pubJwk = await s.exportKey('jwk', pair.publicKey)
  delete (pubJwk as Record<string, unknown>).key_ops
  delete (pubJwk as Record<string, unknown>).ext
  return { pubJwk, privKey: pair.privateKey }
}

/** Password → AES wrapping key (PBKDF2-SHA256). */
async function passwordWrappingKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const s = subtle()
  const base = await s.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey'])
  return s.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/**
 * Seal the member's private key under the password.
 * Returns the three server-stored strings (never the private key itself).
 */
export async function wrapTeamPrivateKey(
  privKey: CryptoKey,
  password: string,
): Promise<{ privWrapped: string; privSalt: string }> {
  const s = subtle()
  const privJwk = await s.exportKey('jwk', privKey)
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const kek = await passwordWrappingKey(password, salt)
  const ct = await s.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, kek, te.encode(JSON.stringify(privJwk)))
  return { privWrapped: `${toB64(iv)}|${toB64(new Uint8Array(ct))}`, privSalt: toB64(salt) }
}

/** Open the password-sealed private key. Throws on a wrong password. */
export async function unwrapTeamPrivateKey(
  privWrapped: string,
  privSalt: string,
  password: string,
): Promise<CryptoKey> {
  const s = subtle()
  const [ivB64, ctB64] = privWrapped.split('|')
  if (!ivB64 || !ctB64) throw new Error('KEY WRAP MALFORMED')
  const kek = await passwordWrappingKey(password, fromB64(privSalt))
  const pt = await s.decrypt(
    { name: 'AES-GCM', iv: fromB64(ivB64) as BufferSource },
    kek,
    fromB64(ctB64) as BufferSource,
  )
  const jwk = JSON.parse(td.decode(pt)) as JsonWebKey
  // Extractable: the private key must be re-exportable so a password change
  // can re-seal it under the new password (wrapTeamPrivateKey). The key is
  // browser memory either way — the sealed blob + password were both here.
  return s.importKey('jwk', jwk, ALG, true, ['deriveBits'])
}

// ── channel key + ECIES wraps ────────────────────────────────

export function generateChannelKey(): Uint8Array {
  return randomBytes(32)
}

async function importPub(pubJwk: JsonWebKey): Promise<CryptoKey> {
  return subtle().importKey(
    'jwk',
    { kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x, y: pubJwk.y },
    ALG,
    false,
    [],
  )
}

async function ecdhAes(priv: CryptoKey, pub: CryptoKey): Promise<CryptoKey> {
  const s = subtle()
  const bits = await s.deriveBits({ name: 'ECDH', public: pub }, priv, 256)
  const base = await s.importKey('raw', bits, 'HKDF', false, ['deriveKey'])
  return s.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: te.encode('ucxp-team-wrap-v1') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** ECIES-seal the channel key to one member's public key. */
export async function wrapChannelKeyFor(
  channelKey: Uint8Array,
  memberPubJwk: JsonWebKey,
): Promise<TeamKeyWrapDTO & { epoch: number }> {
  const s = subtle()
  const eph = (await s.generateKey(ALG, true, ['deriveBits'])) as CryptoKeyPair
  const aes = await ecdhAes(eph.privateKey, await importPub(memberPubJwk))
  const iv = randomBytes(12)
  const ct = await s.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, aes, channelKey as BufferSource)
  const ephJwk = await s.exportKey('jwk', eph.publicKey)
  delete (ephJwk as Record<string, unknown>).key_ops
  delete (ephJwk as Record<string, unknown>).ext
  return { epoch: 0, ephPub: JSON.stringify(ephJwk), iv: toB64(iv), ct: toB64(new Uint8Array(ct)) }
}

/** Open one wrap with the member's private key → the raw channel key. */
export async function openChannelKeyWrap(privKey: CryptoKey, wrap: TeamKeyWrapDTO): Promise<Uint8Array> {
  const s = subtle()
  const aes = await ecdhAes(privKey, await importPub(JSON.parse(wrap.ephPub) as JsonWebKey))
  const pt = await s.decrypt(
    { name: 'AES-GCM', iv: fromB64(wrap.iv) as BufferSource },
    aes,
    fromB64(wrap.ct) as BufferSource,
  )
  return new Uint8Array(pt)
}

export function channelKeyToB64(key: Uint8Array): string {
  return toB64(key)
}
export function channelKeyFromB64(s: string): Uint8Array {
  const k = fromB64(s)
  if (k.length !== 32) throw new Error('CHANNEL KEY LENGTH INVALID')
  return k
}

// ── message bodies ───────────────────────────────────────────

export interface SealedTeamBody {
  bodyFormat: 'e2ee-v1'
  body: string
  keyEpoch: number
}

function aad(teamId: string, conversationId: string, epoch: number): Uint8Array {
  return te.encode(`ucxp-team-v1|${teamId}|${conversationId}|${epoch}`)
}

async function channelAesKey(channelKey: Uint8Array): Promise<CryptoKey> {
  return subtle().importKey('raw', channelKey as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptTeamMessage(
  channelKey: Uint8Array,
  teamId: string,
  conversationId: string,
  epoch: number,
  plaintext: string,
): Promise<SealedTeamBody> {
  const s = subtle()
  const key = await channelAesKey(channelKey)
  const iv = randomBytes(12)
  const ct = await s.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad(teamId, conversationId, epoch) as BufferSource },
    key,
    te.encode(plaintext),
  )
  return { bodyFormat: 'e2ee-v1', body: `${toB64(iv)}|${toB64(new Uint8Array(ct))}`, keyEpoch: epoch }
}

export async function decryptTeamMessage(
  channelKey: Uint8Array,
  teamId: string,
  conversationId: string,
  epoch: number,
  body: string,
): Promise<string> {
  const s = subtle()
  const [ivB64, ctB64] = body.split('|')
  if (!ivB64 || !ctB64) throw new Error('CIPHERTEXT MALFORMED')
  const key = await channelAesKey(channelKey)
  const pt = await s.decrypt(
    {
      name: 'AES-GCM',
      iv: fromB64(ivB64) as BufferSource,
      additionalData: aad(teamId, conversationId, epoch) as BufferSource,
    },
    key,
    fromB64(ctB64) as BufferSource,
  )
  return td.decode(pt)
}

// ── session cache (in-memory only — nothing secret hits storage) ──

/** Channel keys by epoch for the signed-in workspace. Memory only:
 *  cleared on sign-out/unlock; re-derived from the wrap + password. */
const channelKeys = new Map<number, Uint8Array>()
let sessionPrivateKey: CryptoKey | null = null

export const teamCryptoSession = {
  setPrivateKey(k: CryptoKey) {
    sessionPrivateKey = k
  },
  getPrivateKey() {
    return sessionPrivateKey
  },
  hasKey(epoch: number) {
    return channelKeys.has(epoch)
  },
  setKey(epoch: number, key: Uint8Array) {
    channelKeys.set(epoch, key)
  },
  getKey(epoch: number) {
    return channelKeys.get(epoch) ?? null
  },
  /** The highest epoch we hold (the one new messages are sealed with). */
  currentKey() {
    let best = -1
    for (const e of channelKeys.keys()) if (e > best) best = e
    return best >= 0 ? (channelKeys.get(best) ?? null) : null
  },
  currentEpoch() {
    let best = -1
    for (const e of channelKeys.keys()) if (e > best) best = e
    return best
  },
  clear() {
    channelKeys.clear()
    sessionPrivateKey = null
  },
}
