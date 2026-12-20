'use client'

// ─────────────────────────────────────────────────────────────
// UCXP FACE PRIVACY ENGINE — on-device AI face DETECTION.
//
// PRINCIPLES (non-negotiable):
//  1. DETECTION, never recognition. The BlazeFace model outputs
//     bounding boxes + 6 keypoints ONLY. There are NO embeddings,
//     NO identity inference, NO biometric profiles, NO stored
//     faces. Faces are anonymous geometry that lives for the
//     lifetime of one editing session / call and then vanishes.
//  2. 100% ON-DEVICE. The WASM runtime + model are self-hosted
//     from /mediapipe (no CDN, no network calls — the CSP stays
//     locked to 'self'). Nothing about your images or camera
//     ever leaves the device for analysis.
//  3. FAIL-VISIBLE. Every engine state is reported to the UI so
//     privacy indicators never claim protection that is not
//     actually running (fail-closed is enforced by callers).
// ─────────────────────────────────────────────────────────────

import type {
  FaceDetector as MpFaceDetector,
  FaceDetectorResult,
} from '@mediapipe/tasks-vision'

export type EngineState =
  | 'idle' // not initialized yet
  | 'loading' // wasm + model downloading/compiling
  | 'ready' // detector live
  | 'failed' // load or runtime error (detection unavailable)
  | 'unsupported' // no WASM / no required API

export interface DetectedFace {
  /** Stable id within the session (tracker-maintained for video). */
  id: number
  /** Normalized 0..1 box relative to source dimensions. */
  box: { x: number; y: number; w: number; h: number }
  /** 0..1 model confidence. */
  confidence: number
  /** true when the box was placed by the user, not the model. */
  manual: boolean
}

export interface DetectOptions {
  /** 0..1 — lower finds more small / distant / side / partial faces at the cost of false positives. */
  sensitivity?: number
}

export interface AnonymizeOptions {
  mode: 'blur' | 'pixelate' | 'solid'
  /** 1..10 — blur radius / pixelation scale multiplier. */
  strength: number
  /** Face ids that get anonymized (absent = all). */
  enabledIds?: Set<number>
  /** Extra user-drawn boxes (normalized). Always anonymized. */
  manualBoxes?: { x: number; y: number; w: number; h: number }[]
}

const MODEL_PATH = '/mediapipe/blaze_face_short_range.tflite'
const WASM_PATH = '/mediapipe/wasm'

let enginePromise: Promise<MpFaceDetector> | null = null
let engineState: EngineState = 'idle'
let engineError = ''
const stateListeners = new Set<(s: EngineState, err: string) => void>()

export function faceEngineState(): { state: EngineState; error: string } {
  return { state: engineState, error: engineError }
}

export function onFaceEngineState(fn: (s: EngineState, err: string) => void): () => void {
  stateListeners.add(fn)
  return () => {
    stateListeners.delete(fn)
  }
}

function setState(s: EngineState, err = ''): void {
  engineState = s
  engineError = err
  for (const fn of stateListeners) fn(s, err)
}

function wasmSupported(): boolean {
  try {
    return (
      typeof WebAssembly === 'object' &&
      typeof WebAssembly.instantiate === 'function' &&
      typeof WebAssembly.compileStreaming === 'function'
    )
  } catch {
    return false
  }
}

// Dynamic import so the MediaPipe bundle stays OUT of the main chunk.
type MpModule = typeof import('@mediapipe/tasks-vision')
let mpModule: MpModule | null = null
async function loadMp(): Promise<MpModule> {
  if (!mpModule) mpModule = await import('@mediapipe/tasks-vision')
  return mpModule
}

/** Lazily boots the shared detector (IMAGE running mode). Idempotent. */
export function getFaceDetector(): Promise<MpFaceDetector> {
  if (enginePromise) return enginePromise
  if (!wasmSupported()) {
    setState('unsupported', 'WebAssembly is not available in this browser.')
    return Promise.reject(new Error('face-engine unsupported'))
  }
  setState('loading')
  enginePromise = (async () => {
    const mp = await loadMp()
    const vision = await mp.FilesetResolver.forVisionTasks(WASM_PATH)
    try {
      const detector = await mp.FaceDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
        runningMode: 'IMAGE',
        // Low floor: we surface per-face confidence and warn on low values
        // instead of silently dropping hard faces (side/partial/small).
        minDetectionConfidence: 0.2,
      })
      setState('ready')
      return detector
    } catch {
      // GPU delegate can fail on some drivers — fall back to CPU.
      const detector = await mp.FaceDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'CPU' },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.2,
      })
      setState('ready')
      return detector
    }
  })().catch((err: unknown) => {
    enginePromise = null
    const msg = err instanceof Error ? err.message : String(err)
    setState('failed', msg)
    throw err
  })
  return enginePromise
}

// ── DETECTION ────────────────────────────────────────────────

interface RawDetection {
  box: { x: number; y: number; w: number; h: number }
  score: number
}

function toNormalized(
  dets: RawDetection[],
  srcW: number,
  srcH: number,
  sensitivity: number,
): DetectedFace[] {
  const out: DetectedFace[] = []
  for (const d of dets) {
    if (d.score < sensitivity) continue
    out.push({
      id: -1, // assigned by caller / tracker
      box: {
        x: Math.max(0, d.box.x / srcW),
        y: Math.max(0, d.box.y / srcH),
        w: Math.min(1, d.box.w / srcW),
        h: Math.min(1, d.box.h / srcH),
      },
      confidence: d.score,
      manual: false,
    })
  }
  return out
}

function rawFromResult(res: FaceDetectorResult): RawDetection[] {
  return (res.detections ?? [])
    .filter((d) => d.boundingBox)
    .map((d) => ({
      box: {
        x: d.boundingBox!.originX,
        y: d.boundingBox!.originY,
        w: d.boundingBox!.width,
        h: d.boundingBox!.height,
      },
      score: d.categories?.[0]?.score ?? 0,
    }))
}

/** Detect faces in a still image / canvas. Runs on the shared IMAGE-mode detector. */
export async function detectFacesInImage(
  source: HTMLImageElement | HTMLCanvasElement | ImageBitmap | OffscreenCanvas,
  opts: DetectOptions = {},
): Promise<DetectedFace[]> {
  const sensitivity = opts.sensitivity ?? 0.4
  const srcW = 'naturalWidth' in source ? source.naturalWidth : source.width
  const srcH = 'naturalHeight' in source ? source.naturalHeight : source.height
  if (!srcW || !srcH) return []
  const detector = await getFaceDetector()
  const res = detector.detect(source as HTMLCanvasElement) as FaceDetectorResult
  const faces = toNormalized(rawFromResult(res), srcW, srcH, sensitivity)
  faces.forEach((f, i) => (f.id = i + 1))
  return faces
}

/** Detect faces in the CURRENT frame of a video element (VIDEO running mode). */
export async function detectFacesInVideo(
  video: HTMLVideoElement,
  timestampMs: number,
  detector: MpFaceDetector,
  opts: DetectOptions = {},
): Promise<DetectedFace[]> {
  const sensitivity = opts.sensitivity ?? 0.4
  if (!video.videoWidth || !video.videoHeight) return []
  const res = detector.detectForVideo(video, timestampMs) as FaceDetectorResult
  const faces = toNormalized(rawFromResult(res), video.videoWidth, video.videoHeight, sensitivity)
  faces.forEach((f, i) => (f.id = i + 1))
  return faces
}

/** A dedicated VIDEO-mode detector instance (call + video pipelines). */
export async function getVideoFaceDetector(): Promise<MpFaceDetector> {
  if (!wasmSupported()) {
    setState('unsupported', 'WebAssembly is not available in this browser.')
    return Promise.reject(new Error('face-engine unsupported'))
  }
  setState('loading')
  try {
    const mp = await loadMp()
    const vision = await mp.FilesetResolver.forVisionTasks(WASM_PATH)
    try {
      const detector = await mp.FaceDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.2,
      })
      setState('ready')
      return detector
    } catch {
      const detector = await mp.FaceDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'CPU' },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.2,
      })
      setState('ready')
      return detector
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    setState('failed', msg)
    throw err
  }
}

// ── TEMPORAL TRACKER (video + live calls) ────────────────────
// Greedy IoU matching keeps stable ids across frames so a blur
// stays GLUED to the same person (no flicker), faces that briefly
// drop (occlusion / fast motion) keep their blur for a short
// grace period, and people entering/leaving get fresh ids.

export interface TrackedFace extends DetectedFace {
  /** frames since last matched by the model */
  age: number
}

export class FaceTracker {
  private nextId = 1
  private tracked: TrackedFace[] = []
  private maxAge: number
  private iouThreshold: number

  constructor(maxAgeFrames = 15, iouThreshold = 0.25) {
    this.maxAge = maxAgeFrames
    this.iouThreshold = iouThreshold
  }

  /** Feed a new detection frame; returns the live tracked set (matched + aged). */
  update(detections: DetectedFace[]): TrackedFace[] {
    const used = new Set<number>()
    for (const t of this.tracked) {
      let best = -1
      let bestIou = this.iouThreshold
      for (let i = 0; i < detections.length; i++) {
        if (used.has(i)) continue
        const iou = FaceTracker.iou(t.box, detections[i].box)
        if (iou > bestIou) {
          bestIou = iou
          best = i
        }
      }
      if (best >= 0) {
        const d = detections[best]
        used.add(best)
        t.box = d.box
        t.confidence = d.confidence
        t.age = 0
      } else {
        t.age++
      }
    }
    // New arrivals (people entering the frame)
    for (let i = 0; i < detections.length; i++) {
      if (used.has(i)) continue
      const d = detections[i]
      this.tracked.push({ ...d, id: this.nextId++, age: 0 })
    }
    // Departures: drop after the grace period (person left the frame)
    this.tracked = this.tracked.filter((t) => t.age <= this.maxAge)
    return [...this.tracked]
  }

  /** Faces currently believed on screen (including grace-period ghosts). */
  current(): TrackedFace[] {
    return [...this.tracked]
  }

  reset(): void {
    this.tracked = []
    this.nextId = 1
  }

  private static iou(
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number },
  ): number {
    const x1 = Math.max(a.x, b.x)
    const y1 = Math.max(a.y, b.y)
    const x2 = Math.min(a.x + a.w, b.x + b.w)
    const y2 = Math.min(a.y + a.h, b.y + b.h)
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
    const union = a.w * a.h + b.w * b.h - inter
    return union <= 0 ? 0 : inter / union
  }
}

// ── ANONYMIZATION RENDERING ──────────────────────────────────
// Draws the source with the selected faces made unidentifiable.
// The box is EXPANDED beyond the raw detection (hairline, chin,
// ears) so identifying facial features are fully covered.

const BOX_PAD = 0.34 // expand each axis by 34% of box size (covers chin/hairline)

export function expandedBox(
  b: { x: number; y: number; w: number; h: number },
  pad = BOX_PAD,
): { x: number; y: number; w: number; h: number } {
  const cx = b.x + b.w / 2
  const cy = b.y + b.h / 2
  const w = Math.min(1, b.w * (1 + pad * 2))
  const h = Math.min(1, b.h * (1 + pad * 2))
  return {
    x: Math.max(0, cx - w / 2),
    y: Math.max(0, cy - h / 2),
    w,
    h,
  }
}

let scratchCanvas: HTMLCanvasElement | null = null
function getScratch(): HTMLCanvasElement {
  if (!scratchCanvas) scratchCanvas = document.createElement('canvas')
  return scratchCanvas
}

/**
 * Render `source` into `ctx` with anonymized regions.
 * Source pixel dimensions must match the ctx backing store.
 */
export function renderAnonymized(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  faces: DetectedFace[],
  options: AnonymizeOptions,
): void {
  // 1. base frame
  ctx.save()
  ctx.filter = 'none'
  ctx.drawImage(source, 0, 0, srcW, srcH)
  ctx.restore()

  const active = faces.filter((f) => !options.enabledIds || options.enabledIds.has(f.id))
  const boxes = [...active.map((f) => f.box), ...(options.manualBoxes ?? [])]
  if (boxes.length === 0) return

  // 2. per-region anonymization
  const strength = Math.max(1, Math.min(10, options.strength))
  for (const rawBox of boxes) {
    const b = expandedBox(rawBox)
    const px = Math.round(b.x * srcW)
    const py = Math.round(b.y * srcH)
    const pw = Math.max(8, Math.round(b.w * srcW))
    const ph = Math.max(8, Math.round(b.h * srcH))

    if (options.mode === 'solid') {
      ctx.save()
      ctx.fillStyle = '#0a0a0a'
      ctx.fillRect(px, py, pw, ph)
      ctx.restore()
      continue
    }

    if (options.mode === 'pixelate') {
      // Downscale the region to a tiny canvas, then upscale with
      // smoothing off — classic mosaic censor.
      const factor = Math.max(2, strength * 4)
      const tw = Math.max(1, Math.round(pw / factor))
      const th = Math.max(1, Math.round(ph / factor))
      const sc = getScratch()
      sc.width = tw
      sc.height = th
      const sctx = sc.getContext('2d')
      if (!sctx) continue
      sctx.clearRect(0, 0, tw, th)
      sctx.drawImage(source, px, py, pw, ph, 0, 0, tw, th)
      ctx.save()
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(sc, 0, 0, tw, th, px, py, pw, ph)
      ctx.restore()
      continue
    }

    // blur: strong gaussian on the region only, composited back.
    // Round the region so it reads as a face mask, not a data glitch.
    // CHROMIUM QUIRK (privacy bug P1): ctx.filter blur SILENTLY DEGRADES
    // above ~130px radius — Skia's large-sigma approximation preserves
    // edges, so max strength blurred LESS than mid strength (measured:
    // radius 216px → edge energy 0.70 ≈ sharp; 130px → 0.23 = blurred).
    // Fix: never ask for a single pass above the verified-reliable 120px;
    // higher targets compound extra passes on the canvas itself instead.
    const target = Math.max(4, Math.round((Math.min(pw, ph) / 12) * strength))
    const per = Math.min(120, target)
    const passes = target <= 120 ? 1 : Math.min(3, 1 + Math.ceil((target - 120) / 110))
    ctx.save()
    ctx.beginPath()
    const cx = px + pw / 2
    const cy = py + ph / 2
    ctx.ellipse(cx, cy, pw / 2, ph / 2, 0, 0, Math.PI * 2)
    ctx.clip()
    for (let k = 0; k < passes; k++) {
      ctx.filter = `blur(${per}px)`
      ctx.drawImage(ctx.canvas, 0, 0)
    }
    ctx.restore()
  }
}

/** True when at least one detected face has low model confidence. */
export function hasLowConfidence(faces: DetectedFace[], threshold = 0.55): boolean {
  return faces.some((f) => !f.manual && f.confidence < threshold)
}
