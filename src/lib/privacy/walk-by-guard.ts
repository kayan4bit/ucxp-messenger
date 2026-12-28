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
//   4. Camera LED stays ON while the guard runs — there is no way
//      (and no attempt) to hide camera use from the user.
//
// SEAT-TRACKED HEURISTIC (v2 — fixes "guard treats the user as a
// bystander"). The v1 heuristic froze the user's face box during
// the first 3.5 s and veiled ANY face that drifted from it. Any
// natural movement — leaning, standing up, sitting back down,
// a slow detector at startup — made the GUARD VEIL THE USER, and
// there was no recovery path. v2 is geometric + temporal and
// self-healing instead:
//
//   • TRACKED SEATS, not frozen boxes. Faces get stable tracker
//     ids across polls (FaceTracker). The ids present at arm
//     time are registered as "residents" (the user's seats). A
//     resident id follows the user freely — move, lean, change
//     distance — no veil, because identity persists through
//     the tracker, not through a frozen rectangle.
//   • WALK-BY = a NEW id appearing alongside (or after) the
//     residents. A face needs two consecutive poll sightings
//     (≈1.2 s) before it veils — single-poll phantom boxes from
//     posters / reflections never trigger anything.
//   • SELF-HEALING ADOPTION. A single face that keeps its id and
//     stays alone in frame for ADOPT_MS becomes a resident. This
//     is what rescues the user: seat lost (baseline empty),
//     user returns from away, or simply moves so much the
//     tracker re-issues an id — worst case is a ~4 s veil, then
//     the seat re-locks and the veil lifts. It can NEVER lock
//     the user out permanently like v1 did.
//   • HONEST LIMITS: detection cannot tell twins apart, cannot
//     tell "the user returned" from "a stranger sat down while
//     the user is away" — the lone persistent face is trusted
//     after the probation window. Multiple non-resident faces
//     always veil and never auto-adopt.
// ─────────────────────────────────────────────────────────────

import {
  getVideoFaceDetector,
  detectFacesInVideo,
  FaceTracker,
  type DetectedFace,
  type TrackedFace,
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
const BASELINE_MS = 4000 // startup window that registers present faces as the user
/** A lone face must keep its tracker id this long (continuous) to be adopted as the user. */
const ADOPT_MS = 4000
/** Consecutive poll sightings before a face counts as a bystander (kills phantom boxes). */
const BYSTANDER_SIGHTINGS = 2
/** Tracker match forgiveness — lower keeps the user's id through faster movement. */
const TRACKER_IOU = 0.2
/** Polls a lost face survives as a ghost before its id (and seat) dies: ≈9 s. */
const TRACKER_GRACE_FRAMES = 15

type Listener = (s: GuardStatus) => void

class WalkByGuard {
  private video: HTMLVideoElement | null = null
  private stream: MediaStream | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private state: GuardState = 'idle'
  private detail = ''
  private faces = 0
  private listeners = new Set<Listener>()
  private baselineUntil = 0
  private clearSince = 0
  private running = false
  private inFlight = false
  private lastVideoTs = 0

  /** Temporal tracker: stable face ids across polls. */
  private tracker = new FaceTracker(TRACKER_GRACE_FRAMES, TRACKER_IOU)
  /** Tracked ids presumed to be the user ("seats"). */
  private residents = new Set<number>()
  /** Consecutive-sighting streaks per tracked id (for phantom debounce). */
  private streaks = new Map<number, number>()
  /** Current lone-face adoption candidate + when it was first seen alone. */
  private adoptId = -1
  private adoptSince = 0

  onState(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.snapshot())
    return () => {
      this.listeners.delete(fn)
    }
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
    this.baselineUntil = Date.now() + BASELINE_MS
    this.clearSince = 0
    this.adoptId = -1
    this.adoptSince = 0
    this.inFlight = false
    this.lastVideoTs = 0
    this.tracker.reset()
    this.residents.clear()
    this.streaks.clear()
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
      this.fail('CAMERA UNAVAILABLE — ' + msg)
      return
    }

    try {
      const detector = await getVideoFaceDetector()
      this.set('watching')
      this.timer = setInterval(() => {
        void this.poll(detector)
      }, POLL_MS)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.fail('FACE ENGINE FAILED — ' + msg)
    }
  }

  private bystanderCb: (() => void) | null = null
  private clearCb: (() => void) | null = null

  stop(reason = 'STOPPED BY USER'): void {
    this.teardown()
    if (this.state !== 'stopped' && this.state !== 'idle') this.set('stopped', reason)
  }

  /** Fail-visible teardown: stop everything and surface WHY (never a silent 'stopped'). */
  private fail(reason: string): void {
    this.teardown()
    this.set('error', reason)
  }

  private teardown(): void {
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
    this.tracker.reset()
    this.residents.clear()
    this.streaks.clear()
    this.adoptId = -1
    this.baselineUntil = 0
    this.clearSince = 0
    this.inFlight = false
    this.running = false
    this.faces = 0
    this.bystanderCb = null
    this.clearCb = null
  }

  private async poll(detector: NonNullable<Awaited<ReturnType<typeof getVideoFaceDetector>>>) {
    const video = this.video
    if (!video || !this.running || this.inFlight) return
    this.inFlight = true
    try {
      // MediaPipe needs strictly increasing timestamps per frame.
      this.lastVideoTs = Math.max(this.lastVideoTs + 1, Math.round(performance.now()))
      const faces: DetectedFace[] = await detectFacesInVideo(video, this.lastVideoTs, detector, {
        sensitivity: 0.4,
      })
      this.evaluate(faces)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.fail('DETECTION ERROR — ' + msg)
    } finally {
      this.inFlight = false
    }
  }

  /** Pure decision logic, separated so the math stays auditable. */
  private evaluate(faces: DetectedFace[]) {
    const now = Date.now()
    const tracked = this.tracker.update(faces)
    // Faces actually matched THIS poll (ghosts in grace period don't count).
    const present: TrackedFace[] = tracked.filter((t) => t.age === 0)

    this.faces = present.length

    // Bookkeeping: drop seats/streaks whose ids died, count streaks.
    const liveIds = new Set(tracked.map((t) => t.id))
    for (const id of this.residents) if (!liveIds.has(id)) this.residents.delete(id)
    for (const id of this.streaks.keys()) if (!liveIds.has(id)) this.streaks.delete(id)
    for (const t of present) this.streaks.set(t.id, (this.streaks.get(t.id) ?? 0) + 1)

    // ── Startup window: whoever is present at arm time is the user.
    // No veiling during this window (mirrors v1 semantics).
    if (now < this.baselineUntil) {
      for (const t of present) this.residents.add(t.id)
      return
    }

    // ── Lone-face adoption: a single NON-resident face that holds
    // its id alone in frame for ADOPT_MS becomes the user. This is
    // the self-healing path that ends "the guard blocked me".
    const lone = present.length === 1 && !this.residents.has(present[0].id) ? present[0] : null
    if (lone) {
      if (this.adoptId === lone.id) {
        if (now - this.adoptSince >= ADOPT_MS) {
          this.residents.add(lone.id)
          this.adoptId = -1
          // If the veil was about this lone face, it is now trusted:
          // lift immediately instead of making the user wait out
          // the settle window too.
          if (this.state === 'veiled') {
            this.clearSince = 0
            this.set('watching', 'SEAT RE-LOCKED')
            this.clearCb?.()
          }
        }
      } else {
        this.adoptId = lone.id
        this.adoptSince = now
      }
    } else {
      this.adoptId = -1
    }

    // ── Walk-by decision: present faces that are not residents and
    // have survived the phantom debounce.
    const bystanders = present.filter(
      (t) => !this.residents.has(t.id) && (this.streaks.get(t.id) ?? 0) >= BYSTANDER_SIGHTINGS,
    )

    if (bystanders.length > 0) {
      this.clearSince = 0
      if (this.state !== 'veiled') {
        this.set(
          'veiled',
          `BYSTANDER SEEN (${this.faces} FACE${this.faces === 1 ? '' : 'S'} IN FRAME)`,
        )
        this.bystanderCb?.()
      }
    } else {
      if (!this.clearSince) this.clearSince = now
      if (this.state === 'veiled' && now - this.clearSince >= SETTLE_MS) {
        this.set('watching')
        this.clearCb?.()
      }
    }
  }
}

export const walkByGuard = new WalkByGuard()
