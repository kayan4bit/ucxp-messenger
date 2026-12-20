'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — chunked E2EE file engine (up to 5 GB).
// BROWSER ONLY (WebCrypto; needs a secure context). Files are
// sealed chunk-by-chunk with AES-256-GCM under the conversation
// MEDIA key — the exact key domain the store already uses for
// IMAGE media (DIRECT: ECDH+HKDF "ERKAMA-MEDIA-KEY-v1"; GROUP:
// the Megolm-style group key) — so a 5 GB payload never has to
// fit one crypto call or one heap buffer:
//   · one random 12-byte base IV per file;
//   · chunk i uses baseIV XOR i in the last 4 bytes (GCM
//     counter-style → a unique IV per chunk);
//   · each ≤4 MiB slice is sealed separately (≤ CHUNK_BYTES+16
//     tag) and POSTed as raw opaque bytes; the server appends
//     them to a disk-backed file that survives restarts.
// Decryption mirrors it over the raw binary stream served by
// GET /api/media/<id> (X-Erk-Iv header carries the base IV for
// disk-backed assets).
//
// Key resolution helpers (contentKeyFor / mediaKeyFor) replicate
// the store's PRIVATE getConversationKey/getMediaKey semantics
// using only public e2ee primitives + store state slices — the
// store module itself stays untouched.
// ─────────────────────────────────────────────────────────────

import { api } from '@/lib/api'
import { CHUNK_BYTES, MAX_UPLOAD_BYTES } from '@/lib/contracts'
import type { ConversationDTO, PublicUser } from '@/lib/contracts'
import {
  decryptBytes,
  deriveConversationKey,
  deriveMediaKey,
  fromB64,
  importGroupKey,
  toB64,
  unwrapWrappedKey,
} from './core'
import type { Vault } from './vault'

export { CHUNK_BYTES, MAX_UPLOAD_BYTES } from '@/lib/contracts'

/** AES-GCM authentication tag length (bytes), appended to every chunk ciphertext. */
const GCM_TAG_BYTES = 16

// ── internal primitives ─────────────────────────────────────

/** Lazy WebCrypto access — importing this module must never throw (SSR-safe). */
function getSubtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c || !c.subtle) {
    throw new Error('[file-crypto] Web Crypto API unavailable — E2EE needs a browser secure context (https/localhost).')
  }
  return c.subtle
}

/** TS ≥5.7 lib.dom BufferSource bridge (identical to core.ts — buffers here are always ArrayBuffer-backed). */
function bs(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return b as unknown as Uint8Array<ArrayBuffer>
}

function abortError(): Error {
  const e = new Error('UPLOAD ABORTED')
  e.name = 'AbortError'
  return e
}

/**
 * Per-chunk IV: copy of the file's base IV with the chunk index XORed
 * into the last 4 bytes (big-endian, GCM counter-style). Distinct
 * indices ⇒ distinct IVs ⇒ every AES-GCM invocation under the same
 * media key uses a unique nonce.
 */
function chunkIv(baseIv: Uint8Array, index: number): Uint8Array<ArrayBuffer> {
  const iv = new Uint8Array(12)
  iv.set(baseIv)
  const n = index >>> 0
  iv[8] ^= (n >>> 24) & 0xff
  iv[9] ^= (n >>> 16) & 0xff
  iv[10] ^= (n >>> 8) & 0xff
  iv[11] ^= n & 0xff
  return iv
}

/** Plain-text length of chunk `i` for a file of `totalSize` bytes. */
function plainLenOf(totalSize: number, index: number): number {
  return Math.min(CHUNK_BYTES, totalSize - index * CHUNK_BYTES)
}

// ── room-key resolution (mirrors the store's private helpers) ──

/** Store slices needed to derive conversation/media keys without touching the store module. */
export interface KeySources {
  vault: Vault | null
  meId: string | null
  /** CryptoKey cache — same entries the store populates (`convId` and `convId::media`). */
  keyCache: Record<string, CryptoKey>
  /** Persisted group room keys (`erkama.roomkeys` in localStorage). */
  roomKeys: Record<string, { keyB64: string; version: number }>
  /** Directory cache for wrapped-key senders (avoids a user fetch when warm). */
  users?: Record<string, PublicUser>
}

function directPeer(conv: ConversationDTO, meId: string | null): PublicUser | null {
  return conv.members.find((m) => m.id !== meId) ?? conv.members[0] ?? null
}

/**
 * GROUP key material: persisted room key first, then the wrapped-key
 * unwrap flow (api.keys → newest keyVersion → ECDH-unwrap), exactly like
 * the store's private getConversationKey GROUP branch — minus persistence.
 */
async function groupKeyB64(conv: ConversationDTO, src: KeySources): Promise<string | null> {
  const entry = src.roomKeys[conv.id]
  if (entry) return entry.keyB64
  if (!src.vault) return null
  try {
    const { keys } = await api.keys(conv.id)
    if (keys.length === 0) return null
    keys.sort((a, b) => b.keyVersion - a.keyVersion)
    const top = keys[0]
    let from = src.users?.[top.fromUserId]
    if (!from) from = await api.getUser(top.fromUserId)
    return await unwrapWrappedKey(top.wrappedKey, top.iv, src.vault.identityPrivJwk, from.publicIdentityKey, conv.id)
  } catch {
    return null
  }
}

/**
 * Content key for a conversation (message envelopes: TEXT/IMAGE/FILE
 * metadata ciphertexts). DIRECT: ECDH+HKDF "ERKAMA-CONV-KEY-v1";
 * GROUP: the group key. Mirrors store-internal getConversationKey.
 */
export async function contentKeyFor(conv: ConversationDTO, src: KeySources): Promise<CryptoKey | null> {
  if (!src.vault || !src.meId) return null
  const cached = src.keyCache[conv.id]
  if (cached) return cached
  try {
    if (conv.type === 'DIRECT') {
      const peer = directPeer(conv, src.meId)
      if (!peer) return null
      return await deriveConversationKey(src.vault.identityPrivJwk, peer.publicIdentityKey, conv.id)
    }
    const b64 = await groupKeyB64(conv, src)
    if (!b64) return null
    return await importGroupKey(b64)
  } catch {
    return null
  }
}

/**
 * Media key for a conversation (image/file BYTES). DIRECT: domain-separated
 * HKDF "ERKAMA-MEDIA-KEY-v1"; GROUP: the group key itself. Mirrors
 * store-internal getMediaKey — FILE payloads use the same key domain as
 * IMAGE payloads so the two flows stay interoperable.
 */
export async function mediaKeyFor(conv: ConversationDTO, src: KeySources): Promise<CryptoKey | null> {
  if (!src.vault || !src.meId) return null
  const mediaCacheId = `${conv.id}::media`
  if (src.keyCache[mediaCacheId]) return src.keyCache[mediaCacheId]
  try {
    if (conv.type === 'DIRECT') {
      const peer = directPeer(conv, src.meId)
      if (!peer) return null
      return await deriveMediaKey(src.vault.identityPrivJwk, peer.publicIdentityKey, conv.id)
    }
    // GROUP: media key IS the conversation group key.
    if (src.keyCache[conv.id]) return src.keyCache[conv.id]
    const b64 = await groupKeyB64(conv, src)
    if (!b64) return null
    return await importGroupKey(b64)
  } catch {
    return null
  }
}

// ── chunked encryption ─────────────────────────────────────

/** One sealed slice of the file: AES-GCM ciphertext (incl. 16-byte tag). */
export interface EncryptedFileChunk {
  index: number
  /** Plaintext byte count of this slice (cipher length = plainBytes + 16). */
  plainBytes: number
  cipher: ArrayBuffer
}

export interface FileEncryptOptions {
  /** Fires after each sealed slice: (encrypted bytes so far, total). */
  onProgress?: (bytesDone: number, total: number) => void
  /** Throwing mid-file: checked before every slice. */
  signal?: AbortSignal
}

export interface FileEncryptionStream {
  /** base64 of the file's random 12-byte base IV (chunk IVs derive from it). */
  iv: string
  totalSize: number
  chunkCount: number
  /** Sealed slices, produced lazily — only one chunk ever sits in memory. */
  stream: AsyncGenerator<EncryptedFileChunk, void, void>
}

/**
 * Memory-safe 5 GB pipeline core: slices the File on disk (File.slice is
 * lazy — the browser streams each ≤4 MiB slice from disk on demand),
 * seals it under the media key with a counter-derived IV and yields it.
 * The uploader POSTs each chunk as it arrives, so peak heap usage is
 * O(CHUNK_BYTES) regardless of file size.
 */
export function encryptFileChunks(file: File, roomKey: CryptoKey, opts: FileEncryptOptions = {}): FileEncryptionStream {
  const totalSize = file.size
  const chunkCount = totalSize > 0 ? Math.ceil(totalSize / CHUNK_BYTES) : 0
  const baseIv = new Uint8Array(12)
  getSubtle() // fail fast outside a browser secure context
  globalThis.crypto.getRandomValues(baseIv)

  async function* gen(): AsyncGenerator<EncryptedFileChunk, void, void> {
    for (let index = 0; index < chunkCount; index++) {
      if (opts.signal?.aborted) throw abortError()
      const start = index * CHUNK_BYTES
      const end = Math.min(start + CHUNK_BYTES, totalSize)
      // file.slice() is lazy: only this slice is read from disk right now.
      const plain = await file.slice(start, end).arrayBuffer()
      const cipher = await getSubtle().encrypt({ name: 'AES-GCM', iv: chunkIv(baseIv, index) }, roomKey, plain)
      opts.onProgress?.(end, totalSize)
      yield { index, plainBytes: end - start, cipher }
    }
  }

  return { iv: toB64(baseIv), totalSize, chunkCount, stream: gen() }
}

/**
 * Array-based convenience wrapper (spec shape): drains the streaming core
 * into memory. Fine for small/medium files; for the multi-GB pipeline use
 * {@link encryptFileChunks} directly so chunks ship while they are sealed.
 */
export async function encryptFile(
  file: File,
  roomKey: CryptoKey,
  onProgress?: (bytesDone: number, total: number) => void,
): Promise<{ iv: string; chunks: ArrayBuffer[]; totalSize: number }> {
  const enc = encryptFileChunks(file, roomKey, { onProgress })
  const chunks: ArrayBuffer[] = []
  for await (const chunk of enc.stream) chunks.push(chunk.cipher)
  return { iv: enc.iv, chunks, totalSize: enc.totalSize }
}

// ── chunked decryption ─────────────────────────────────────

/** Decrypt ONE sealed chunk (≤ CHUNK_BYTES+16) with its counter-derived IV. */
export async function decryptChunk(
  chunkCipher: ArrayBuffer,
  roomKey: CryptoKey,
  baseIv: Uint8Array,
  index: number,
): Promise<ArrayBuffer> {
  return getSubtle().decrypt({ name: 'AES-GCM', iv: bs(chunkIv(baseIv, index)) }, roomKey, chunkCipher)
}

/**
 * Streaming download + decrypt of a disk-backed asset.
 * `GET /api/media/<id>` returns the raw encrypted byte stream
 * (X-Erk-Iv header = file base IV, X-Erk-Storage: disk). Chunks are
 * carved deterministically (plainLen + 16 tag each), decrypted one at
 * a time and assembled into a Blob — >2 GB files accumulate chunk
 * Blobs (browser can page those to disk) instead of heap ArrayBuffers.
 * `roomKey === null` ⇒ THROWS (audit C3-F20 — never deliver raw ciphertext;
 * callers surface the actionable error instead). Inline (JSON MediaDTO)
 * assets are detected by Content-Type and decrypted through decryptBytes
 * (audit C1-F2 — the old code carved JSON text as a ciphertext stream).
 */
export async function decryptFileStream(
  url: string,
  roomKey: CryptoKey | null,
  ivB64: string,
  totalSize: number,
  onProgress?: (bytesDone: number, total: number) => void,
  signal?: AbortSignal,
  mimeType?: string,
): Promise<Blob> {
  // AUDIT C3-F20: downloading raw ciphertext with no key produced a
  // useless opaque file (the reported "decryption failed" voice-note
  // downloads). Without a key there is nothing useful to deliver — fail
  // loudly with an actionable message instead.
  if (!roomKey) throw new Error('NO DECRYPTION KEY — REOPEN THIS CHAT OR ASK A MEMBER TO RE-SEND')
  if (totalSize <= 0) throw new Error('UNKNOWN FILE SIZE — METADATA MISSING')
  const res = await fetch(url, { credentials: 'same-origin', signal })
  if (!res.ok) throw new Error(`MEDIA FETCH FAILED (HTTP ${res.status})`)

  // AUDIT C1-F2: inline assets (every voice note and small file) answer
  // GET /api/media/<id> with a JSON MediaDTO — NOT a byte stream. The old
  // code carved the JSON text as ciphertext → GCM failure. Branch on the
  // content type and decrypt through the MediaDTO path instead.
  const contentType = res.headers.get('Content-Type') ?? ''
  if (contentType.includes('application/json')) {
    const dto = (await res.json().catch(() => null)) as {
      iv?: string
      ciphertext?: string
    } | null
    if (!dto?.iv || !dto.ciphertext) {
      throw new Error('MEDIA PAYLOAD MALFORMED (INLINE ASSET)')
    }
    const bytes = await decryptBytes(roomKey, dto.iv, dto.ciphertext)
    onProgress?.(bytes.byteLength, bytes.byteLength)
    return new Blob([bytes], { type: mimeType ?? 'application/octet-stream' })
  }

  const headerIv = res.headers.get('X-Erk-Iv') ?? ''
  const useIv = ivB64 || headerIv
  if (!useIv) {
    // AUDIT C1-F2: never silently save raw bytes when the base IV is
    // unknown — decryption of the stream is impossible without it.
    throw new Error('MISSING BASE IV — CANNOT DECRYPT THIS FILE')
  }
  const baseIv = fromB64(useIv)
  const key: CryptoKey = roomKey // narrowed — captured by the carve closure
  const chunkCount = Math.ceil(totalSize / CHUNK_BYTES)

  const parts: BlobPart[] = []
  const pending: Array<Uint8Array<ArrayBufferLike>> = []
  let pendingBytes = 0
  let index = 0
  let plainDone = 0

  /** Pull exactly `n` bytes off the pending buffer (caller guarantees availability). */
  function take(n: number): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(n)
    let off = 0
    while (off < n) {
      const seg = pending.shift()
      if (seg === undefined) break
      const want = Math.min(seg.length, n - off)
      out.set(want === seg.length ? seg : seg.subarray(0, want), off)
      off += want
      if (want < seg.length) pending.unshift(seg.subarray(want))
    }
    pendingBytes -= n
    return out
  }

  /** Carve + decrypt every chunk that is fully available in the buffer. */
  async function carve(): Promise<void> {
    while (index < chunkCount) {
      const need = plainLenOf(totalSize, index) + GCM_TAG_BYTES
      if (pendingBytes < need) return
      const cipher = take(need)
      const plain = await decryptChunk(cipher.buffer as ArrayBuffer, key, baseIv, index)
      // >2 GB: accumulate as chunk Blobs so the heap never holds the whole file.
      if (totalSize > 2 * 1024 * 1024 * 1024) parts.push(new Blob([plain]))
      else parts.push(plain)
      plainDone += plain.byteLength
      onProgress?.(plainDone, totalSize)
      index++
    }
  }

  if (res.body) {
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value && value.length > 0) {
        pending.push(value as Uint8Array<ArrayBufferLike>)
        pendingBytes += value.length
        await carve()
      }
      if (signal?.aborted) throw abortError()
    }
  } else {
    // No ReadableStream support — buffer the whole encrypted body, then carve.
    const buf = new Uint8Array(await res.arrayBuffer())
    pending.push(buf)
    pendingBytes = buf.length
    await carve()
  }
  await carve()

  if (index < chunkCount) throw new Error('ENCRYPTED STREAM TRUNCATED')
  if (plainDone !== totalSize || pendingBytes !== 0) throw new Error('FILE SIZE MISMATCH AFTER DECRYPT')
  return new Blob(parts, { type: mimeType || 'application/octet-stream' })
}

// ── formatting ──────────────────────────────────────────────

/** Human byte formatting, e.g. `1.4 MB`, `4.7 GB`, `912 B`. */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const UNITS = ['B', 'KB', 'MB', 'GB'] as const
  let v = n
  let u = 0
  while (v >= 1024 && u < UNITS.length - 1) {
    v /= 1024
    u++
  }
  const text = u === 0 ? String(Math.round(v)) : v.toFixed(1)
  return `${text} ${UNITS[u]}`
}
