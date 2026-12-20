'use client'

// ─────────────────────────────────────────────────────────────
// METADATA PRIVACY — inspect & strip EXIF/GPS/identifiers.
//
// Parses the actual container bytes (JPEG APPn segments, PNG
// chunks, WebP RIFF boxes) to tell the user EXACTLY what
// identifying metadata an image carries BEFORE it is shared.
// Stripping re-encodes through a canvas, which rebuilds the
// image from raw pixels — the output is guaranteed to contain
// only pixel data (no EXIF, no GPS, no ICC, no timestamps,
// no hidden chunks, no device identifiers).
// ─────────────────────────────────────────────────────────────

export interface MetaFinding {
  /** short machine id, e.g. 'gps' */
  id: string
  /** human label, e.g. 'GPS coordinates' */
  label: string
  /** what was found, e.g. '52.3676° N, 4.9041° E' */
  detail: string
  severity: 'high' | 'medium' | 'info'
}

export interface MetaReport {
  container: 'JPEG' | 'PNG' | 'WEBP' | 'OTHER' | 'UNKNOWN'
  findings: MetaFinding[]
  byteSize: number
  width: number
  height: number
}

// ── JPEG ─────────────────────────────────────────────────────

function exifGpsToDeg(
  values: number[],
  ref: string | undefined,
): string | undefined {
  if (values.length < 3) return undefined
  const d = values[0] + values[1] / 60 + values[2] / 3600
  const hemi = ref === 'S' || ref === 'W' ? '-' : ''
  return `${d.toFixed(5)}° ${ref ?? ''}`.trim().replace('°  ', `°${hemi ? hemi : ''} `)
}

const TIFF_TYPES: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8,
}

function parseTiff(
  view: DataView,
  tiffStart: number,
  findings: MetaFinding[],
): void {
  const le = view.getUint16(tiffStart) === 0x4949 // 'II'
  const g16 = (o: number) => view.getUint16(o, le)
  const g32 = (o: number) => view.getUint32(o, le)
  const ifd0 = tiffStart + g32(tiffStart + 4)
  const subOffsets: { start: number; name: string }[] = []

  const readIfd = (ifd: number, name: string, isGps: boolean): void => {
    if (ifd <= tiffStart || ifd + 2 > view.byteLength) return
    const count = g16(ifd)
    for (let i = 0; i < count && i < 512; i++) {
      const e = ifd + 2 + i * 12
      if (e + 12 > view.byteLength) return
      const tag = g16(e)
      const type = g16(e + 2)
      const n = g32(e + 4)
      const unit = TIFF_TYPES[type] ?? 1
      const total = unit * n
      const valOff = total > 4 ? tiffStart + g32(e + 8) : e + 8
      const ascii = (off: number, len: number): string => {
        let s = ''
        for (let k = 0; k < len - 1 && off + k < view.byteLength; k++) {
          const c = view.getUint8(off + k)
          if (c === 0) break
          s += String.fromCharCode(c)
        }
        return s.trim()
      }
      if (isGps) {
        if (tag === 2 && type === 5) {
          const vals = [g32(valOff) / g32(valOff + 4), g32(valOff + 8) / g32(valOff + 12), g32(valOff + 16) / g32(valOff + 20)]
          const ref = findings.find((f) => f.id === 'gps-lat-ref')?.detail
          findings.push({ id: 'gps', label: 'GPS latitude', detail: `${exifGpsToDeg(vals, ref) ?? 'present'}`, severity: 'high' })
        } else if (tag === 4 && type === 5) {
          const vals = [g32(valOff) / g32(valOff + 4), g32(valOff + 8) / g32(valOff + 12), g32(valOff + 16) / g32(valOff + 20)]
          findings.push({ id: 'gps', label: 'GPS longitude', detail: `${exifGpsToDeg(vals, undefined) ?? 'present'}`, severity: 'high' })
        } else if (tag === 1) {
          findings.push({ id: 'gps-lat-ref', label: 'GPS reference', detail: ascii(valOff, n), severity: 'high' })
        } else if (tag === 3) {
          findings.push({ id: 'gps-lon-ref', label: 'GPS reference', detail: ascii(valOff, n), severity: 'high' })
        } else if (tag === 6) {
          findings.push({ id: 'gps-alt', label: 'GPS altitude', detail: `${type === 5 ? g32(valOff) / g32(valOff + 4) : view.getInt16(valOff, le)} m`, severity: 'high' })
        }
        continue
      }
      switch (tag) {
        case 271: // Make
          findings.push({ id: 'make', label: 'Camera make', detail: ascii(valOff, n), severity: 'medium' }); break
        case 272: // Model
          findings.push({ id: 'model', label: 'Camera model', detail: ascii(valOff, n), severity: 'medium' }); break
        case 305: // Software
          findings.push({ id: 'software', label: 'Software', detail: ascii(valOff, n), severity: 'medium' }); break
        case 306: // DateTime
          findings.push({ id: 'datetime', label: 'Capture date/time', detail: ascii(valOff, n), severity: 'medium' }); break
        case 315: // Artist
          findings.push({ id: 'artist', label: 'Artist / author', detail: ascii(valOff, n), severity: 'high' }); break
        case 33432: // Copyright
          findings.push({ id: 'copyright', label: 'Copyright', detail: ascii(valOff, n), severity: 'info' }); break
        case 33434: // ExposureTime
          findings.push({ id: 'exposure', label: 'Exposure data', detail: 'present', severity: 'info' }); break
        case 34855: // ISOSpeed
          findings.push({ id: 'iso', label: 'ISO sensitivity', detail: 'present', severity: 'info' }); break
        case 36867: // DateTimeOriginal
          findings.push({ id: 'datetime-original', label: 'Original capture time', detail: ascii(valOff, n), severity: 'medium' }); break
        case 34665: // ExifIFD pointer
          subOffsets.push({ start: tiffStart + g32(valOff), name: 'exif' }); break
        case 34853: // GPSIFD pointer
          subOffsets.push({ start: tiffStart + g32(valOff), name: 'gps' }); break
      }
      // Device identifiers: owner name / body serial / lens type (42032/42033/42083)
      if (tag === 42032 || tag === 42033 || tag === 42083) {
        findings.push({ id: 'serial', label: 'Device identifiers', detail: 'present', severity: 'high' })
      }
    }
    const next = g32(ifd + 2 + count * 12)
    if (next !== 0 && name === 'ifd0') {
      subOffsets.push({ start: tiffStart + next, name: 'thumbnail' })
    }
  }

  readIfd(ifd0, 'ifd0', false)
  let guard = 0
  while (subOffsets.length && guard++ < 8) {
    const s = subOffsets.pop()!
    readIfd(s.start, s.name, s.name === 'gps')
  }
}

function inspectJpeg(view: DataView, findings: MetaFinding[]): { w: number; h: number } {
  let off = 2
  let w = 0
  let h = 0
  while (off < view.byteLength - 4) {
    const marker = view.getUint16(off)
    if ((marker & 0xff00) !== 0xff00) break
    const mtype = marker & 0xff
    if (mtype === 0xd8 || mtype === 0x01 || (mtype >= 0xd0 && mtype <= 0xd7)) {
      off += 2
      continue
    }
    if (mtype === 0xda) break // SOS — start of scan, no more metadata
    const size = view.getUint16(off + 2)
    if (mtype === 0xe1) {
      // APP1: Exif or XMP
      let tag = ''
      for (let k = 0; k < 4; k++) tag += String.fromCharCode(view.getUint8(off + 4 + k))
      if (tag === 'Exif') {
        const tiffStart = off + 10
        if (tiffStart + 8 <= view.byteLength) parseTiff(view, tiffStart, findings)
      } else if (tag.startsWith('<') || tag === 'http') {
        findings.push({ id: 'xmp', label: 'XMP metadata', detail: 'embedded XML metadata present', severity: 'medium' })
      }
    } else if (mtype === 0xe2) {
      findings.push({ id: 'icc', label: 'ICC color profile', detail: 'embedded color profile', severity: 'info' })
    } else if (mtype === 0xed) {
      findings.push({ id: 'iptc', label: 'IPTC / Photoshop data', detail: 'APP13 metadata block present', severity: 'medium' })
    } else if (mtype === 0xfe) {
      let c = ''
      for (let k = 0; k < Math.min(80, size - 2); k++) c += String.fromCharCode(view.getUint8(off + 4 + k))
      if (c) findings.push({ id: 'comment', label: 'Embedded comment', detail: c.slice(0, 60), severity: 'medium' })
    } else if (mtype >= 0xc0 && mtype <= 0xcf && mtype !== 0xc4 && mtype !== 0xc8 && mtype !== 0xcc) {
      h = view.getUint16(off + 5)
      w = view.getUint16(off + 7)
    }
    off += 2 + size
  }
  return { w, h }
}

// ── PNG ──────────────────────────────────────────────────────

function inspectPng(view: DataView, findings: MetaFinding[]): { w: number; h: number } {
  const w = view.getUint32(16)
  const h = view.getUint32(20)
  let off = 8
  const text = (start: number, len: number): string => {
    let s = ''
    for (let k = 0; k < len && start + k < view.byteLength; k++) {
      const c = view.getUint8(start + k)
      if (c < 32 || c > 126) break
      s += String.fromCharCode(c)
    }
    return s
  }
  while (off + 8 <= view.byteLength) {
    const len = view.getUint32(off)
    const type = text(off + 4, 4)
    if (type === 'IHDR' || type === 'IDAT' || type === 'IEND' || type === 'PLTE' || type.startsWith('s')) {
      // structural chunks — no personal data
    } else if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
      const kw = text(off + 8, 32)
      findings.push({
        id: `png-text-${kw}`,
        label: `PNG text chunk (${kw || 'unnamed'})`,
        detail: 'text metadata embedded',
        severity: kw.toLowerCase().includes('author') || kw.toLowerCase().includes('copyright') ? 'high' : 'medium',
      })
    } else if (type === 'eXIf') {
      findings.push({ id: 'png-exif', label: 'EXIF block', detail: 'embedded EXIF present', severity: 'high' })
      if (off + 8 + 8 < view.byteLength) parseTiff(view, off + 8, findings)
    } else if (type === 'tIME') {
      findings.push({ id: 'png-time', label: 'Modification time', detail: 'timestamp chunk present', severity: 'medium' })
    } else if (type.length === 4 && /[a-zA-Z]{4}/.test(type)) {
      // any other ancillary chunk
      findings.push({ id: `png-${type}`, label: `PNG ${type} chunk`, detail: 'ancillary data block', severity: 'info' })
    }
    off += 12 + len
  }
  return { w, h }
}

// ── WEBP ─────────────────────────────────────────────────────

function inspectWebp(view: DataView, findings: MetaFinding[]): { w: number; h: number } {
  // find EXIF / XMP chunks by scanning for the fourcc markers
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  const find = (needle: string): number => {
    outer: for (let i = 12; i < bytes.length - 4; i++) {
      for (let k = 0; k < 4; k++) {
        if (bytes[i + k] !== needle.charCodeAt(k)) continue outer
      }
      return i
    }
    return -1
  }
  if (find('EXIF') >= 0) findings.push({ id: 'webp-exif', label: 'EXIF block', detail: 'embedded EXIF present', severity: 'high' })
  if (find('XMP ') >= 0) findings.push({ id: 'webp-xmp', label: 'XMP metadata', detail: 'embedded XMP present', severity: 'medium' })
  if (find('ICCP') >= 0) findings.push({ id: 'webp-icc', label: 'ICC profile', detail: 'embedded color profile', severity: 'info' })
  // dims from VP8/VP8L header — heuristic
  let w = 0
  let h = 0
  if (bytes.length > 30) {
    w = view.getUint16(26, true) & 0x3fff
    h = view.getUint16(28, true) & 0x3fff
  }
  return { w, h }
}

// ── public API ───────────────────────────────────────────────

export async function inspectImageMeta(file: File | Blob): Promise<MetaReport> {
  const buf = await file.arrayBuffer()
  const view = new DataView(buf)
  const findings: MetaFinding[] = []
  let container: MetaReport['container'] = 'UNKNOWN'
  let dims = { w: 0, h: 0 }

  if (view.byteLength > 4 && view.getUint16(0) === 0xffd8) {
    container = 'JPEG'
    dims = inspectJpeg(view, findings)
  } else if (view.byteLength > 8 && view.getUint32(0) === 0x89504e47) {
    container = 'PNG'
    dims = inspectPng(view, findings)
  } else if (view.byteLength > 12 && view.getUint32(0) === 0x52494646) {
    container = 'WEBP'
    dims = inspectWebp(view, findings)
  } else if (file.type.startsWith('image/')) {
    container = 'OTHER'
  }

  return {
    container,
    findings,
    byteSize: view.byteLength,
    width: dims.w,
    height: dims.h,
  }
}

/**
 * Rebuild the image from raw pixels through a canvas.
 * The output blob contains ONLY pixel data — every metadata
 * container (EXIF/GPS/ICC/XMP/IPTC/comments) is dropped by
 * construction. `maxEdge` protects memory on huge inputs
 * (0 = keep native resolution).
 */
export async function stripImageMeta(
  file: File | Blob,
  opts: { maxEdge?: number; type?: string; quality?: number } = {},
): Promise<Blob> {
  const maxEdge = opts.maxEdge ?? 0
  const type = opts.type ?? 'image/jpeg'
  const quality = opts.quality ?? 0.92
  const bitmap = await createImageBitmap(file)
  let w = bitmap.width
  let h = bitmap.height
  if (maxEdge > 0 && Math.max(w, h) > maxEdge) {
    const scale = maxEdge / Math.max(w, h)
    w = Math.round(w * scale)
    h = Math.round(h * scale)
  }
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('encode failed'))),
      type,
      quality,
    )
  })
}
