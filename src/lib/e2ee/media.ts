// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — client-side metadata (EXIF/GPS) stripping.
// BROWSER ONLY: canvas-based re-encode — the image that gets encrypted
// is a FRESH re-rasterization carrying ZERO EXIF (camera model, GPS
// coordinates, timestamps, device fingerprints, orientation tags…).
// Falls back to the original bytes ONLY when re-encoding is impossible
// (exotic format / canvas unavailable) — never blocks a send.
// ─────────────────────────────────────────────────────────────

/** Re-encode an image file through a canvas, dropping every metadata tag.
 *  Returns the clean bytes + the output MIME (JPEG at 0.92 unless the
 *  source is PNG/GIF-safe-to-keep — PNG survives losslessly). */
export async function stripImageMetadata(
  file: File | Blob,
  sourceMime: string,
): Promise<{ bytes: ArrayBuffer; mime: string; stripped: boolean }> {
  try {
    const bitmap = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return { bytes: await file.arrayBuffer(), mime: sourceMime, stripped: false }
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    // Preserve PNG (screenshots, transparency) losslessly; everything else
    // re-encodes as JPEG — both paths drop every metadata block.
    const targetMime = sourceMime === 'image/png' || sourceMime === 'image/gif' ? 'image/png' : 'image/jpeg'
    const blob: Blob | null = await new Promise((resolve) => {
      canvas.toBlob((b) => resolve(b), targetMime, 0.92)
    })
    if (!blob || blob.size === 0) return { bytes: await file.arrayBuffer(), mime: sourceMime, stripped: false }
    return { bytes: await blob.arrayBuffer(), mime: targetMime, stripped: true }
  } catch {
    // Canvas unavailable or the format cannot be decoded — fail OPEN with
    // the original bytes (a send must never die on the privacy filter).
    return { bytes: await file.arrayBuffer(), mime: sourceMime, stripped: false }
  }
}

/** True when a send should run through the metadata stripper.
 *  AUDIT FIX (AUD-011): HEIC/HEIF and TIFF are classic GPS-bearing iPhone
 *  formats — they enter the strip path too (canvas may or may not decode
 *  them; the fail-open fallback still applies). */
export function isImageMime(mime: string): boolean {
  return /^image\/(png|jpeg|jpg|webp|gif|bmp|heic|heif|tiff|tif)$/i.test(mime)
}

/** Reduce a filename to a neutral, non-fingerprinting form:
 *  extension kept, everything else replaced with a random id. The
 *  plaintext payload only ever carries this neutral handle. */
export function neutralizeFileName(name: string | undefined | null): string {
  if (!name) return 'file'
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) : ''
  const id = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return ext ? `img-${id}.${ext}` : `img-${id}`
}
