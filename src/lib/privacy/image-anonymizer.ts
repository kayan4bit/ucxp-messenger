'use client'

// ─────────────────────────────────────────────────────────────
// IMAGE ANONYMIZATION PIPELINE — used by the FaceEditor UI.
// The ORIGINAL file is never mutated; the anonymized version is
// a fresh canvas re-encode (which also guarantees full metadata
// removal — see meta-strip.ts).
// ─────────────────────────────────────────────────────────────

import {
  detectFacesInImage,
  renderAnonymized,
  type AnonymizeOptions,
  type DetectedFace,
} from './face-engine'

export interface ImageAnonymizeWork {
  file: File
  bitmap: ImageBitmap
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  faces: DetectedFace[]
}

export async function prepareImage(file: File): Promise<ImageAnonymizeWork> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('canvas unavailable')
  return { file, bitmap, canvas, ctx, faces: [] }
}

export async function runDetection(
  work: ImageAnonymizeWork,
  sensitivity: number,
): Promise<DetectedFace[]> {
  work.faces = await detectFacesInImage(work.bitmap, { sensitivity })
  return work.faces
}

export function redraw(
  work: ImageAnonymizeWork,
  options: AnonymizeOptions,
): void {
  renderAnonymized(work.ctx, work.bitmap, work.bitmap.width, work.bitmap.height, work.faces, options)
}

/**
 * Export the current canvas state as a new File.
 * Canvas re-encode ⇒ zero metadata in the output.
 */
export async function exportImage(
  work: ImageAnonymizeWork,
  name: string,
  type = 'image/jpeg',
  quality = 0.92,
): Promise<File> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    work.canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('encode failed'))),
      type,
      quality,
    )
  })
  const base = name.replace(/\.[a-z0-9]+$/i, '')
  const ext = type === 'image/png' ? '.png' : type === 'image/webp' ? '.webp' : '.jpg'
  return new File([blob], `${base}-private${ext}`, { type })
}
