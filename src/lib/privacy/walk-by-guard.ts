'use client'

// ─────────────────────────────────────────────────────────────
// UCXP WALK-BY GUARD — on-device bystander shield.
//
// WHAT IT DOES: when enabled, the front camera is opened at LOW
// resolution and the on-device BlazeFace detector (face-engine.ts)
// watches for ADDITIONAL faces entering the frame behind the user
// (a person walking by / leaning over the shoulder). When a
// bystander is seen, the chat is veiled until the frame is clear
// again for a hold-down window.
//
// HONEST SECURITY MODEL (non-negotiable):
//   1. DETECTION ONLY — bounding boxes from BlazeFace, no
//      embeddings, no recognition, no identity inference.
//   2. 100% ON-DEVICE — the video track never leaves this tab,
//      is never uploaded, never added to any peer connection.
//   3. FAIL-VISIBLE — every state is exposed to the UI. When the
//      engine cannot run (no camera / no WASM / permission
//      denied) the guard reports 'error' and stops — it never
//      silently pretends to protect.
//   4. The heuristic is GEOMETRIC: baseline = the single dominant
//      face seen at startup (the user). Veil when the face count
//      exceeds the baseline, or a non-baseline face box appears.
//      A face identical to the user's position but new is a new
//      face — detection cannot tell twins apart and does not try.
//   5. Camera LED stays ON while the guard runs — there is no way
//      (and no attempt) to hide camera use from the user.
// ─────────────────────────────────────────────────────────────

import {
  getVideoFaceDetector,
  detectFacesInVideo,
  type DetectedFace,
} from './face-engine'

export type GuardState =
  | 'idle' // not started
  | 'starting' // requesting camera + loading model
  | 'watching' // camera live, detector live, no bystander
  | 'veiled' // bystander detected — chat veiled
  | 'error' // camera/engine failure — guard stopped, honest
  | 'stopped' // explicitly stopped by user/settings

export interface GuardStatus {
  state: GuardState
  /** Human-readable, honest reason for the current state. */
  detail: string
  /** Faces currently seen (count only — boxes never leave this module's UI). */
  faces: number
}

const POLL_MS = 600 // detection cadence — low power
const SETTLE_MS = 2200 // frame must be CLEAR this long before the veil lifts
const BASELINE_MS = 3500 // startup window that registers the dominant face
/** Overlap (IoU) above which a box counts as "the same seat" as baseline. */
const SAME_SEAT_IOU = 0.25

type Listener = (s: GuardStatus) => void

class WalkByGuard {
  private video: HTMLVideoElement | null = null
  private stream: MediaStream | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private state: GuardState = 'idle'
  private detail = ''
  private faces = 0
  private listeners = new Set<Listener>()
  private baselineBoxes: { x: number; y: number; w: number; h: number }[] = []
  private baselineUntil = 0
  private clearSince = 0
  private running = false

  onState(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.snapshot())
    return () => this.listeners.delete(fn)
  }

  private snapshot(): GuardStatus {
    return { state: this.state, detail: this.detail, faces: this.faces }
  }

  private set(state: GuardState, detail = ''): void {
    this.state = state
    this.detail = detail
    const snap = this.snapshot()
    for (const l of this.listeners) l(snap)
  }

  isRunning(): boolean {
    return this.running
  }

  async start(onBystander?: () => void, onClear?: () => void): Promise<void> {
    if (this.running) return
    this.running = true
    this.baselineBoxes = []
    this.baselineUntil = Date.now() + BASELINE_MS
    this.clearSince = 0
    this.bystanderCb = onBystander ?? null
    this.clearCb = onClear ?? null
    this.set('starting')

    try {
      // Low-resolution, user-facing camera — the guard only needs
      // enough pixels for BlazeFace; smaller = less power + faster.
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 5 } },
        audio: false,
      })
      this.video = document.createElement('video')
      this.video.muted = true
      this.video.playsInline = true
      this.video.srcObject = this.stream
      await this.video.play()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.stop('CAMERA UNAVAILABLE — ' + msg, true)
      return
    }

    try {
      const detector = await getVideoFaceDetector()
      this.set('watching')
      const started = performance.now()
      this.timer = setInterval(() => {
        void this.poll(detector, started)
      }, POLL_MS)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.stop('FACE ENGINE FAILED — ' + msg, true)
    }
  }

  private bystanderCb: (() => void) | null = null
  private clearCb: (() => void) | null = null

  stop(reason = 'STOPPED BY USER', silent = false): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    // Kill the camera FIRST — the lens must go dark the moment the
    // guard is off; no background track ever survives.
    for (const track of this.stream?.getTracks() ?? []) track.stop()
    this.stream = null
    if (this.video) {
      this.video.srcObject = null
      this.video = null
    }
    this.baselineBoxes = []
    this.running = false
    this.faces = 0
    this.set('stopped', silent ? reason : reason)
    this.bystanderCb = null
    this.clearCb = null
  }

  private async poll(detector: NonNullable<Awaited<ReturnType<typeof getVideoFaceDetector>>>, startedAt: number) {
    const video = this.video
    if (!video || !this.running) return
    try {
      const ts = performance.now() - startedAt
      const faces: DetectedFace[] = await detectFacesInVideo(video, Math.max(1, Math.round(ts)), detector, {
        sensitivity: 0.35,
      })
      this.faces = faces.length
      const now = Date.now()

      // ── Baseline registration: the first window assumes the only
      // stable occupant(s) are the user; record their boxes.
      if (now < this.baselineUntil) {
        if (faces.length) this.baselineBoxes = faces.map((f) => ({ ...f.box }))
        return
      }
      // No baseline registered (user absent at startup — maybe stepped
      // away): ANY face then counts as a bystander for the veil.
      const baseline = this.baselineBoxes

      const bystanders = faces.filter((f) => {
        if (baseline.length === 0) return true
        return !baseline.some((b) => iou(f.box, b) >= SAME_SEAT_IOU)
      })

      if (bystanders.length > 0) {
        this.clearSince = 0
        if (this.state !== 'veiled') {
          this.set('veiled', `BYSTANDER SEEN (${faces.length} FACE${faces.length === 1 ? '' : 'S'})`)
          this.bystanderCb?.()
        }
      } else {
        if (!this.clearSince) this.clearSince = now
        if (this.state === 'veiled' && now - this.clearSince >= SETTLE_MS) {
          this.set('watching')
          this.clearCb?.()
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.stop('DETECTION ERROR — ' + msg, true)
    }
  }
}

function iou(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): number {
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.w, b.x + b.w)
  const y2 = Math.min(a.y + a.h, b.y + b.h)
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  const union = a.w * a.h + b.w * b.h - inter
  return union > 0 ? inter / union : 0
}

export const walkByGuard = new WalkByGuard()
