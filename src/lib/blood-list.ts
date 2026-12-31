// Blood-powered conversation list engine for the website.
//
// The filtering, search and ordering rules live in `blood-site/src/main.blood`
// and compile to `public/blood/ucxp-list.wasm`. The browser loads that module
// once and sends the visible list through it. If WebAssembly or the fetch
// fails (old browser, offline cache, server render), the same rules run in
// TypeScript below so the list keeps working.

export type BloodListMode = 0 | 1 | 2 | 3

export const BLOOD_LIST_MODES: Record<string, BloodListMode> = {
  all: 0,
  unread: 1,
  groups: 2,
  archived: 3,
}

export interface BloodListRecord {
  /** Conversation title, already lowercased by the caller. */
  name: string
  /** bit 0 archived, bit 1 pinned, bit 2 group */
  flags: number
  unread: number
  /** updatedAt in milliseconds; 0 when the date is not valid */
  updatedAt: number
}

export interface BloodListEngine {
  readonly kind: 'blood-wasm'
  readonly version: number
  filter(records: BloodListRecord[], query: string, mode: BloodListMode): number[]
  /** Indexes of texts that contain the query (case-insensitive substring). */
  search(texts: string[], query: string): number[]
}

export const BLOOD_ENGINE_VERSION = 4

interface BloodExports {
  memory: WebAssembly.Memory
  blood_alloc?: (size: number, align: number) => number
  blood_free?: (ptr: number, size: number) => void
  ucxp_filter?: (
    recordsPtr: number,
    recordsLen: number,
    queryPtr: number,
    queryLen: number,
    mode: number,
    outPtr: number,
    outLen: number,
  ) => number
  ucxp_search?: (
    recordsPtr: number,
    recordsLen: number,
    queryPtr: number,
    queryLen: number,
    outPtr: number,
    outLen: number,
  ) => number
  ucxp_version?: () => number
  __wasm_call_ctors?: () => void
}

const U64_MASK = BigInt('0xffffffffffffffff')
const BIG_ZERO = BigInt(0)

export const LIST_FLAG_ARCHIVED = 1
export const LIST_FLAG_PINNED = 2
export const LIST_FLAG_GROUP = 4

/**
 * Reference implementation with the same rules as the Blood module.
 * Used for SSR, as a fallback, and in the equality test.
 */
export function filterListIndexes(
  records: BloodListRecord[],
  query: string,
  mode: BloodListMode,
): number[] {
  const q = query.trim().toLowerCase()
  const matches: number[] = []
  for (let i = 0; i < records.length; i++) {
    const r = records[i]
    const archived = (r.flags & LIST_FLAG_ARCHIVED) !== 0
    const group = (r.flags & LIST_FLAG_GROUP) !== 0
    if (mode === 3) {
      if (!archived) continue
    } else if (archived) {
      continue
    } else if (mode === 1) {
      if (!(r.unread > 0)) continue
    } else if (mode === 2) {
      if (!group) continue
    }
    if (q && !r.name.includes(q)) continue
    matches.push(i)
  }
  // Array.prototype.sort is stable (ES2019), so equal rows keep input order.
  matches.sort((a, b) => {
    const pa = (records[a].flags & LIST_FLAG_PINNED) !== 0 ? 1 : 0
    const pb = (records[b].flags & LIST_FLAG_PINNED) !== 0 ? 1 : 0
    if (pa !== pb) return pb - pa
    return records[b].updatedAt - records[a].updatedAt
  })
  return matches
}

/**
 * Reference text search with the same rules as the Blood module.
 * Used for SSR, as a fallback, and in the equality test.
 */
export function searchIndexes(texts: readonly string[], query: string): number[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const out: number[] = []
  for (let i = 0; i < texts.length; i++) {
    if (texts[i].toLowerCase().includes(q)) out.push(i)
  }
  return out
}

/** Build records for the Blood engine from plain list data. */
export function toBloodListRecords(
  rows: Array<{
    id: string
    title: string
    isGroup: boolean
    unread: number
    updatedAt: string
  }>,
  archived: readonly string[],
  pinned: readonly string[],
): BloodListRecord[] {
  const archiveSet = new Set(archived)
  const pinSet = new Set(pinned)
  return rows.map((row) => {
    const ms = new Date(row.updatedAt).getTime()
    let flags = 0
    if (archiveSet.has(row.id)) flags |= LIST_FLAG_ARCHIVED
    if (pinSet.has(row.id)) flags |= LIST_FLAG_PINNED
    if (row.isGroup) flags |= LIST_FLAG_GROUP
    return {
      name: row.title.toLowerCase(),
      flags,
      unread: Math.max(0, Math.min(0xffffffff, Math.trunc(row.unread) || 0)),
      updatedAt: Number.isFinite(ms) ? Math.max(0, Math.trunc(ms)) : 0,
    }
  })
}

/** Wrap an instantiated WASM module in the list-engine interface. */
export function createBloodListEngine(instance: WebAssembly.Instance): BloodListEngine | null {
  const e = instance.exports as unknown as BloodExports
  if (
    !(e.memory instanceof WebAssembly.Memory) ||
    typeof e.blood_alloc !== 'function' ||
    typeof e.blood_free !== 'function' ||
    typeof e.ucxp_filter !== 'function' ||
    typeof e.ucxp_search !== 'function'
  ) {
    return null
  }
  e.__wasm_call_ctors?.()
  const version = typeof e.ucxp_version === 'function' ? e.ucxp_version() >>> 0 : 0
  const encoder = new TextEncoder()

  return {
    kind: 'blood-wasm',
    version,
    filter(records, query, mode) {
      if (records.length === 0) return []
      const q = encoder.encode(query.trim().toLowerCase())
      const encoded: Uint8Array[] = []
      let recordsLen = 0
      for (const r of records) {
        const name = encoder.encode(r.name)
        const rec = new Uint8Array(4 + name.length + 16)
        const view = new DataView(rec.buffer)
        view.setUint32(0, name.length, true)
        rec.set(name, 4)
        view.setUint32(4 + name.length, r.flags >>> 0, true)
        view.setUint32(8 + name.length, r.unread >>> 0, true)
        const ms = Number.isFinite(r.updatedAt)
          ? BigInt(Math.max(0, Math.trunc(r.updatedAt))) & U64_MASK
          : BIG_ZERO
        view.setBigUint64(12 + name.length, ms, true)
        encoded.push(rec)
        recordsLen += rec.length
      }
      const outLen = Math.max(4, records.length * 4)
      const qLen = Math.max(1, q.length)
      const recPtr = e.blood_alloc!(recordsLen, 8) >>> 0
      const qPtr = e.blood_alloc!(qLen, 8) >>> 0
      const outPtr = e.blood_alloc!(outLen, 8) >>> 0
      if (!recPtr || !qPtr || !outPtr) {
        if (recPtr) e.blood_free!(recPtr, recordsLen)
        if (qPtr) e.blood_free!(qPtr, qLen)
        if (outPtr) e.blood_free!(outPtr, outLen)
        throw new Error('Blood list engine could not allocate memory')
      }
      try {
        // One view after all allocations: memory.grow above may detach old views.
        const heap = new Uint8Array(e.memory.buffer)
        let at = recPtr
        for (const rec of encoded) {
          heap.set(rec, at)
          at += rec.length
        }
        heap.set(q, qPtr)
        const count = e.ucxp_filter!(
          recPtr,
          recordsLen,
          qPtr,
          q.length,
          mode,
          outPtr,
          outLen,
        )
        const found = Math.min(count >>> 0, records.length)
        const words = new Uint32Array(e.memory.buffer, outPtr, found)
        return Array.from(words)
      } finally {
        e.blood_free!(recPtr, recordsLen)
        e.blood_free!(qPtr, qLen)
        e.blood_free!(outPtr, outLen)
      }
    },
    search(texts, query) {
      const q = encoder.encode(query.trim().toLowerCase())
      if (texts.length === 0 || q.length === 0) return []
      const encoded: Uint8Array[] = []
      let recordsLen = 0
      for (const text of texts) {
        const bytes = encoder.encode(text.toLowerCase())
        const rec = new Uint8Array(4 + bytes.length)
        new DataView(rec.buffer).setUint32(0, bytes.length, true)
        rec.set(bytes, 4)
        encoded.push(rec)
        recordsLen += rec.length
      }
      const outLen = Math.max(4, texts.length * 4)
      const recPtr = e.blood_alloc!(recordsLen, 8) >>> 0
      const qPtr = e.blood_alloc!(q.length, 8) >>> 0
      const outPtr = e.blood_alloc!(outLen, 8) >>> 0
      if (!recPtr || !qPtr || !outPtr) {
        if (recPtr) e.blood_free!(recPtr, recordsLen)
        if (qPtr) e.blood_free!(qPtr, q.length)
        if (outPtr) e.blood_free!(outPtr, outLen)
        throw new Error('Blood search engine could not allocate memory')
      }
      try {
        // One view after all allocations: memory.grow above may detach old views.
        const heap = new Uint8Array(e.memory.buffer)
        let at = recPtr
        for (const rec of encoded) {
          heap.set(rec, at)
          at += rec.length
        }
        heap.set(q, qPtr)
        const count = e.ucxp_search!(recPtr, recordsLen, qPtr, q.length, outPtr, outLen)
        const found = Math.min(count >>> 0, texts.length)
        const words = new Uint32Array(e.memory.buffer, outPtr, found)
        return Array.from(words)
      } finally {
        e.blood_free!(recPtr, recordsLen)
        e.blood_free!(qPtr, q.length)
        e.blood_free!(outPtr, outLen)
      }
    },
  }
}

let enginePromise: Promise<BloodListEngine | null> | null = null

/** Load and cache the website's Blood WebAssembly engine. Browser only. */
export function loadBloodListEngine(url = '/blood/ucxp-list.wasm'): Promise<BloodListEngine | null> {
  if (typeof window === 'undefined' || typeof WebAssembly === 'undefined') {
    return Promise.resolve(null)
  }
  if (!enginePromise) {
    enginePromise = (async () => {
      try {
        const res = await fetch(url, { cache: 'force-cache' })
        if (!res.ok) return null
        const bytes = await res.arrayBuffer()
        const { instance } = await WebAssembly.instantiate(bytes, {})
        const engine = createBloodListEngine(instance)
        if (!engine || engine.version !== BLOOD_ENGINE_VERSION) return null
        return engine
      } catch {
        enginePromise = null
        return null
      }
    })()
  }
  return enginePromise
}
