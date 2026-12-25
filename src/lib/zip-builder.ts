// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — minimal ZIP writer (pure Node, zero deps).
//
// Why: the downloadable release package is built LIVE at request
// time (current database + current vault + packaged source) on a
// locked-down container that has no `zip` binary and no archiver
// npm package. This writer implements the STORE method (no
// compression) which is fully spec-compliant and needs nothing
// beyond Buffer + zlib.crc32? — even crc32 is table-implemented
// here so no imports at all.
//
// Entries are limited to what the release actually contains
// (source archive blob, sqlite db + wal/shm, vault files, docs).
// A store-mode zip of those (~6-10 MB) is small and streams fine.
// ─────────────────────────────────────────────────────────────

/** CRC-32 (IEEE 802.3) — table-driven, no imports. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer, seed = 0): number {
  let c = (seed ^ 0xffffffff) >>> 0
  for (let i = 0; i < buf.length; i++) {
    c = (CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)) >>> 0
  }
  return (c ^ 0xffffffff) >>> 0
}

export interface ZipEntryInput {
  /** Path inside the archive — forward slashes, no leading slash. */
  name: string
  data: Buffer
  /** Stored mtime (default: now). */
  mtime?: Date
}

/**
 * Build a complete ZIP archive (STORE method) and return it as a Buffer.
 * Layout: [local file header + data]*, central directory, EOCD.
 */
export function buildZip(entries: ZipEntryInput[]): Buffer {
  const chunks: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    if (nameBuf.length > 0xffff) throw new Error(`zip: entry name too long: ${entry.name}`)
    if (entry.data.length > 0xffffffff) {
      throw new Error(`zip: entry too large for store method: ${entry.name}`)
    }
    const mtime = entry.mtime ?? new Date()
    const crc = crc32(entry.data)
    const { time, date } = dosDateTime(mtime)

    // Local file header (30 bytes + name)
    const lfh = Buffer.alloc(30)
    lfh.writeUInt32LE(0x04034b50, 0) // signature
    lfh.writeUInt16LE(20, 4) // version needed (2.0 — deflate/store)
    lfh.writeUInt16LE(0, 6) // flags (0x0800 for UTF-8 names)
    lfh.writeUInt16LE(0x0800, 6) // UTF-8 name flag
    lfh.writeUInt16LE(0, 8) // method STORE
    lfh.writeUInt16LE(time, 10)
    lfh.writeUInt16LE(date, 12)
    lfh.writeUInt32LE(crc, 14)
    lfh.writeUInt32LE(entry.data.length, 18) // compressed size
    lfh.writeUInt32LE(entry.data.length, 22) // uncompressed size
    lfh.writeUInt16LE(nameBuf.length, 26)
    lfh.writeUInt16LE(0, 28) // extra length
    chunks.push(lfh, nameBuf, entry.data)

    // Central directory record (46 bytes + name)
    const cdr = Buffer.alloc(46)
    cdr.writeUInt32LE(0x02014b50, 0)
    cdr.writeUInt16LE(20, 4) // version made by (2.0)
    cdr.writeUInt16LE(20, 6) // version needed
    cdr.writeUInt16LE(0x0800, 8) // flags: UTF-8
    cdr.writeUInt16LE(0, 10) // method STORE
    cdr.writeUInt16LE(time, 12)
    cdr.writeUInt16LE(date, 14)
    cdr.writeUInt32LE(crc, 16)
    cdr.writeUInt32LE(entry.data.length, 20)
    cdr.writeUInt32LE(entry.data.length, 24)
    cdr.writeUInt16LE(nameBuf.length, 28)
    cdr.writeUInt16LE(0, 30) // extra
    cdr.writeUInt16LE(0, 32) // comment
    cdr.writeUInt16LE(0, 34) // disk number
    cdr.writeUInt16LE(0, 36) // internal attrs
    cdr.writeUInt32LE(0, 38) // external attrs
    cdr.writeUInt32LE(offset, 42) // local header offset
    central.push(Buffer.concat([cdr, nameBuf]))

    offset += 30 + nameBuf.length + entry.data.length
  }

  const centralBuf = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4) // disk
  eocd.writeUInt16LE(0, 6) // cd disk
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16) // cd offset
  eocd.writeUInt16LE(0, 20) // comment

  return Buffer.concat([...chunks, centralBuf, eocd])
}

function dosDateTime(d: Date): { time: number; date: number } {
  const time =
    ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() / 2) & 0x1f)
  const date =
    (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f)
  return { time, date }
}
