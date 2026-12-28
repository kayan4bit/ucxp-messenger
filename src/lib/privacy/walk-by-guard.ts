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
//      denied / permission prompt ignored for 12 s) the guard
//      reports 'error' and stops — it never silently pretends
//      to protect.
//   4. Camera LED stays ON while the guard runs — there is no way
//      (and no attempt) to hide camera use from the user.
//
// SEAT-TRACKED HEURISTIC (v4 — fixes "the guard still blocks ME").
// v3 stopped cold-start, seat-churn and return veils, but one
// self-veiling path remained: EVERY tracker-id churn / cold-start
// miss / long absence funnels into the lone-face adoption track,
// and while that probation runs the user is counted as a
// "bystander" — 1.5–4 s of being blocked from their own screen,
// repeatedly (headline complaint: "it thinks I am the bystander").
//
//   v4 PATH 4 — ACTIVE SOLO EXEMPTION (the fix): the veil's threat
//   model is "someone ELSE can see the screen". A person who is
//   the ONLY face in frame AND is producing SUSTAINED input on
//   this device (≥ 2 keydown/pointer/wheel events inside the last
//   3 s — typing, scrolling, clicking; a passer-by never does
//   this) is the operator of the machine. Veiling the screen from
//   the person driving the keyboard is security theater, so v4
//   does not veil that person at all: the solo face re-locks its
//   seat the moment it has survived the phantom debounce. The
//   evidence bar is the same "a snoop who just sat down does not
//   type" assumption v3 already used for ADOPT_ACTIVE_MS — and a
//   snoop WITH the keyboard has already beaten the screen anyway.
//
// Kept from v3:
//   PATH 1 — COLD START: while no seat was ever registered, the
//   first LONE face seen within COLD_START_MS of arming is the
//   user (they toggled this switch from this keyboard); v4
//   widens the window 12 s → 18 s for slow WASM/camera warmup.
//   PATH 2 — SEAT INHERITANCE: a fresh id where the seat just was
//   (lean broke the tracker match) inherits the seat instantly.
//   PATH 3 — FAST SELF-HEAL: probation shortens while the person
//   is demonstrably interacting with this device.
//   • TRACKED SEATS, not frozen boxes — residents follow the user
//     freely through the tracker.
//   • WALK-BY = a NEW id appearing alongside the residents, with
//     a 2-sighting phantom debounce (~1.2 s) so single-poll boxes
//     from posters / reflections never trigger anything.
//   • HONEST LIMITS: detection cannot tell twins apart, and a
//     lone silent (non-interacting) face is eventually trusted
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
  /**
   * While veiled with a lone-face re-lock running: approximate ms
   * until the seat re-locks and the veil lifts (UI countdown).
   * Absent when the veil is waiting for the frame to clear instead.
   */
  relockMs?: number
}

const POLL_MS = 600 // detection cadence — low power
const SETTLE_MS = 2200 // frame must be CLEAR this long before the veil lifts
const BASELINE_MS = 4000 // startup window that registers present faces as the user
/** A lone face must keep its tracker id this long (continuous) to be adopted as the user. */
const ADOPT_MS = 4000
/** Fast-track adoption while the person is actively using THIS device. */
const ADOPT_ACTIVE_MS = 1500
/** User input (keydown / pointer / wheel) counts as "actively using" for this long. */
const ACTIVITY_FRESH_MS = 3000
/**
 * v4 ACTIVE SOLO EXEMPTION bar: input events required inside ACTIVITY_FRESH_MS
 * before a lone face counts as "the operator is here, typing" (a single stray
 * click is not enough; sustained typing is).
 */
const ACTIVITY_BURST_EVENTS = 2
/** Camera open must resolve within this window or the guard fails visibly. */
const CAMERA_START_TIMEOUT_MS = 12000
/** Lone-face registration cap after arming while no seat was EVER seen (detector warmup rescue). */
const COLD_START_MS = 18000
/** A fresh id may inherit a dead seat within this window of the seat's last sighting. */
const SEAT_INHERIT_WINDOW_MS = 12000
/** Normalized center distance for seat inheritance. */
const SEAT_INHERIT_DIST = 0.5
/** Seat-inheritance area ratio bounds (same face, different distance). */
const SEAT_INHERIT_AREA_MIN = 0.35
const SEAT_INHERIT_AREA_MAX = 2.8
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
  private relockMs: number | undefined = undefined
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
  /** Current lone-face adoption candidate + its (monotonic) deadline. */
  private adoptId = -1
  private adoptSince = 0
  private adoptDeadline = 0
  /** True once ANY seat has ever been registered this session. */
  private everSeated = false
  /** Last box + time a resident seat was actually seen (for inheritance). */
  private seatBox: { x: number; y: number; w: number; h: number } | null = null
  private seatAt = 0
  /** The resident id that owns the current seatBox (ghost-pruned on inheritance). */
  private seatId = -1
  /** Arm timestamp (cold-start window anchor). */
  private startedAt = 0
  /** Timestamp of the last user input on THIS device (adoption fast-track). */
  private lastUserActivity = 0
  /**
   * v4: recent input-event timestamps (ring, capped) — lets the guard tell
   * "the operator is typing right now" (a burst) from "someone touched the
   * mouse once". Timestamps ONLY, no input data, torn down with the guard.
   */
  private activityEvents: number[] = []
  private activityListenersInstalled = false

  private readonly onUserActivity = () => {
    const now = Date.now()
    this.lastUserActivity = now
    this.activityEvents.push(now)
    if (this.activityEvents.length > 32) this.activityEvents.shift()
  }

  onState(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.snapshot())
    return () => {
      this.listeners.delete(fn)
    }
  }

  private snapshot(): GuardStatus {
    return { state: this.state, detail: this.detail, faces: this.faces, relockMs: this.relockMs }
  }

  private set(state: GuardState, detail = ''): void {
    this.state = state
    this.detail = detail
    if (state !== 'veiled') this.relockMs = undefined
    const snap = this.snapshot()
    for (const l of this.listeners) l(snap)
  }

  isRunning(): boolean {
    return this.running
  }

  /**
   * Live countdown for the veil UI: ms left until a lone face re-locks
   * its seat, or null when the veil is waiting on the frame clearing.
   * Safe to poll from a render loop; costs nothing.
   */
  relockInMs(): number | null {
    if (this.state !== 'veiled' || this.adoptId < 0) return null
    const left = this.adoptDeadline - Date.now()
    return left > 0 ? left : 0
  }

  async start(onBystander?: () => void, onClear?: () => void): Promise<void> {
    if (this.running) return
    this.running = true
    this.startedAt = Date.now()
    this.baselineUntil = this.startedAt + BASELINE_MS
    this.clearSince = 0
    this.adoptId = -1
    this.adoptSince = 0
    this.adoptDeadline = 0
    this.inFlight = false
    this.lastVideoTs = 0
    this.everSeated = false
    this.seatBox = null
    this.seatAt = 0
    this.seatId = -1
    this.lastUserActivity = 0
    this.activityEvents = []
    this.tracker.reset()
    this.residents.clear()
    this.streaks.clear()
    this.bystanderCb = onBystander ?? null
    this.clearCb = onClear ?? null
    this.installActivityListeners()
    this.set('starting')

    try {
      // Low-resolution, user-facing camera — the guard only needs
      // enough pixels for BlazeFace; smaller = less power + faster.
      // A visible 12 s cap keeps a never-answered permission prompt
      // from parking the guard in 'starting' forever — it fails
      // honestly instead. If the camera answer arrives after the
      // timeout, its tracks are stopped immediately (no zombie cam).
      const openCamera = navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 5 } },
        audio: false,
      })
      let camTimer: ReturnType<typeof setTimeout> | undefined
      try {
        this.stream = await Promise.race([
          openCamera,
          new Promise<never>((_, reject) => {
            camTimer = setTimeout(
              () => reject(new Error('CAMERA PERMISSION PROMPT NEVER ANSWERED (12 s)')),
              CAMERA_START_TIMEOUT_MS,
            )
          }),
        ])
      } finally {
        if (camTimer) clearTimeout(camTimer)
      }
      // Late answer (after a timeout rejection): close what opened.
      openCamera.then((late) => {
        if (late !== this.stream) for (const track of late.getTracks()) track.stop()
      }, () => {})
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
    this.removeActivityListeners()
    this.tracker.reset()
    this.residents.clear()
    this.streaks.clear()
    this.adoptId = -1
    this.adoptSince = 0
    this.adoptDeadline = 0
    this.everSeated = false
    this.seatBox = null
    this.seatAt = 0
    this.seatId = -1
    this.baselineUntil = 0
    this.clearSince = 0
    this.inFlight = false
    this.running = false
    this.faces = 0
    this.relockMs = undefined
    this.bystanderCb = null
    this.clearCb = null
    this.lastUserActivity = 0
    this.activityEvents = []
  }

  /**
   * Keyboard / pointer / wheel signals — the strongest "it's me"
   * evidence available without recognition. Listeners are passive,
   * capture-phase, store a timestamp ONLY, and are torn down with
   * the guard. No input data is recorded anywhere.
   */
  private installActivityListeners(): void {
    if (this.activityListenersInstalled || typeof window === 'undefined') return
    window.addEventListener('keydown', this.onUserActivity, { passive: true, capture: true })
    window.addEventListener('pointerdown', this.onUserActivity, { passive: true, capture: true })
    window.addEventListener('wheel', this.onUserActivity, { passive: true, capture: true })
    this.activityListenersInstalled = true
  }

  private removeActivityListeners(): void {
    if (!this.activityListenersInstalled || typeof window === 'undefined') return
    window.removeEventListener('keydown', this.onUserActivity, true)
    window.removeEventListener('pointerdown', this.onUserActivity, true)
    window.removeEventListener('wheel', this.onUserActivity, true)
    this.activityListenersInstalled = false
  }

  /** Activity fast-track applies while input is this fresh. */
  private activityIsFresh(now: number): boolean {
    return now - this.lastUserActivity <= ACTIVITY_FRESH_MS
  }

  /**
   * v4: a SUSTAINED input burst (typing / scrolling) — ≥ ACTIVITY_BURST_EVENTS
   * events inside the freshness window. One stray click is not a burst; a
   * person composing a message is.
   */
  private activityBurst(now: number): boolean {
    let events = 0
    for (let i = this.activityEvents.length - 1; i >= 0; i--) {
      if (now - this.activityEvents[i] > ACTIVITY_FRESH_MS) break
      events++
    }
    return events >= ACTIVITY_BURST_EVENTS
  }

  /** Register a tracked id as a resident seat (the user). */
  private registerSeat(t: TrackedFace, now: number): void {
    this.residents.add(t.id)
    this.everSeated = true
    this.seatBox = t.box
    this.seatAt = now
    this.seatId = t.id
  }

  /** Lift the veil right now (used by every re-lock path: adoption, inheritance, exemption). */
  private liftVeil(detail: string): void {
    this.clearSince = 0
    this.set('watching', detail)
    this.clearCb?.()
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

    // ── Seat telemetry BEFORE any early return, so inheritance
    // always knows where the user's seat was last actually seen.
    for (const t of present) {
      if (this.residents.has(t.id)) {
        this.seatBox = t.box
        this.seatAt = now
        this.everSeated = true
      }
    }

    // ── Startup window: whoever is present at arm time is the user.
    // No veiling during this window (mirrors v1 semantics).
    if (now < this.baselineUntil) {
      for (const t of present) this.registerSeat(t, now)
      return
    }

    // ── v3 PATH 1 — COLD-START RESCUE: the detector warmed up after
    // the baseline clock expired (WASM load, slow camera, user
    // looked away for the first seconds). While NO seat was EVER
    // registered, the first LONE face seen within COLD_START_MS of
    // arming is the user — they are sitting at the device that
    // just toggled this guard on. No veil. A crowd that arrives
    // instead (2+ faces) is NOT registered — it falls through to
    // the bystander path and veils, exactly as before.
    if (!this.everSeated && present.length === 1 && now - this.startedAt <= COLD_START_MS) {
      const lone = present[0]
      // Phantom debounce still applies — single-poll boxes (posters,
      // reflections) never get a seat. While the candidate is still
      // on its first sighting we simply DO NOT VEIL: with zero
      // seats and one face there is no "user + stranger" pair yet.
      if ((this.streaks.get(lone.id) ?? 0) >= BYSTANDER_SIGHTINGS) {
        this.registerSeat(lone, now)
      }
      return
    }

    // ── v3 PATH 2 — SEAT INHERITANCE: a fresh id appearing where the
    // seat just was (a lean / stand / stretch broke the tracker's
    // IoU match) is the same person returning to their position.
    // Inherit the seat immediately — no veil, no probation. Bounds
    // on both center distance and area ratio keep walk-bys (small,
    // edge-of-frame, far) from stealing a seat.
    if (this.seatBox && now - this.seatAt <= SEAT_INHERIT_WINDOW_MS) {
      for (const t of present) {
        if (this.residents.has(t.id)) continue
        if ((this.streaks.get(t.id) ?? 0) < BYSTANDER_SIGHTINGS) continue
        if (WalkByGuard.sameSeat(t.box, this.seatBox)) {
          // The old seat id is gone from the live frame (it is at
          // best a grace-period ghost): the new id at the same spot is
          // the same person — retire the ghost, hand over the seat.
          if (
            this.seatId >= 0 &&
            this.seatId !== t.id &&
            !present.some((p) => p.id === this.seatId)
          ) {
            this.residents.delete(this.seatId)
          }
          this.registerSeat(t, now)
          // If the veil was about this face alone, it is now the
          // user's own seat again — lift immediately.
          if (this.state === 'veiled') {
            const others = present.some(
              (p) =>
                !this.residents.has(p.id) &&
                (this.streaks.get(p.id) ?? 0) >= BYSTANDER_SIGHTINGS,
            )
            if (!others) this.liftVeil('SEAT RE-LOCKED')
          }
        }
      }
    }

    // ── v4 PATH 4 — ACTIVE SOLO EXEMPTION: the ONE face in frame is
    // the person SUSTAINED-driving this device (typing / scrolling
    // right now). They are the operator, not a bystander: do not
    // veil them, and re-lock their seat immediately once the
    // phantom debounce has passed. This is the fix for "the guard
    // thinks I am the bystander and blocks me" — id churn, coming
    // back from away, or a slow detector warm-up now land here
    // instead of in a 1.5–4 s veil. Evidence bar (see header):
    // a passer-by produces zero input; someone WITH the keyboard
    // already controls the machine, so the veil would only block
    // its own operator.
    {
      const solo =
        present.length === 1 && !this.residents.has(present[0].id) && this.activityBurst(now)
          ? present[0]
          : null
      if (solo) {
        // v4b — SEAT-ALIGNED INSTANT RE-LOCK: the phantom debounce
        // (2 sightings ≈ 1.2 s) left one residual self-veil window:
        // id churn while the user is typing veiled them for ~1.2 s
        // before PATH 4 could re-lock. A face at the USER'S OWN SEAT
        // POSITION while a sustained input burst is running is the
        // operator by the same "a passer-by never types" evidence
        // bar — a bystander cannot drive this keyboard AND sit in
        // the user's chair simultaneously. First sighting re-locks.
        const debounced = (this.streaks.get(solo.id) ?? 0) >= BYSTANDER_SIGHTINGS
        const seatAligned =
          this.seatBox !== null &&
          now - this.seatAt <= SEAT_INHERIT_WINDOW_MS &&
          WalkByGuard.sameSeat(solo.box, this.seatBox)
        if (debounced || seatAligned) {
          this.registerSeat(solo, now)
          this.adoptId = -1
          this.adoptSince = 0
          this.adoptDeadline = 0
          if (this.state === 'veiled') this.liftVeil('SEAT RE-LOCKED — ACTIVE OPERATOR')
        }
      }
    }

    // ── Lone-face adoption: a single NON-resident face that holds
    // its id alone in frame becomes the user. v3 fast-tracks the
    // probation while the person is actively using THIS device.
    // (v4's active-solo exemption above already re-locks SUSTAINED
    // input immediately; this track now serves the quiet sitter —
    // e.g. the user reading without typing — and any genuinely
    // idle stranger gets veiled for its full probation, as designed.)
    const lone = present.length === 1 && !this.residents.has(present[0].id) ? present[0] : null
    if (lone) {
      const window = this.activityIsFresh(now) ? ADOPT_ACTIVE_MS : ADOPT_MS
      if (this.adoptId === lone.id) {
        // Monotonic deadline: activity can only shorten it.
        const deadline = this.adoptSince + window
        this.adoptDeadline = this.adoptDeadline ? Math.min(this.adoptDeadline, deadline) : deadline
        if (now - this.adoptSince >= window || now >= this.adoptDeadline) {
          this.adoptId = -1
          this.registerSeat(lone, now)
          // If the veil was about this lone face, it is now trusted:
          // lift immediately instead of making the user wait out
          // the settle window too.
          if (this.state === 'veiled') this.liftVeil('SEAT RE-LOCKED')
        }
      } else {
        this.adoptId = lone.id
        this.adoptSince = now
        this.adoptDeadline = now + window
      }
    } else {
      this.adoptId = -1
      this.adoptSince = 0
      this.adoptDeadline = 0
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
      } else if (this.adoptId >= 0 && this.adoptDeadline > 0) {
        // Publish a live countdown for the veil UI (update BEFORE the
        // snapshot push so listeners see the new value).
        const left = Math.max(0, this.adoptDeadline - now)
        if (left !== this.relockMs) {
          this.relockMs = left
          this.set('veiled', this.detail)
        }
      }
    } else {
      if (!this.clearSince) this.clearSince = now
      if (this.state === 'veiled' && now - this.clearSince >= SETTLE_MS) {
        this.set('watching')
        this.clearCb?.()
      }
    }
  }

  /**
   * Seat-inheritance geometry: same face, same chair, new tracker id.
   * Center distance is normalized euclidean (0..1 across the frame
   * diagonal axis space); area ratio bounds tolerate leaning in and
   * sitting back without letting a distant walk-by inherit.
   */
  private static sameSeat(
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number },
  ): boolean {
    const acx = a.x + a.w / 2
    const acy = a.y + a.h / 2
    const bcx = b.x + b.w / 2
    const bcy = b.y + b.h / 2
    const dist = Math.hypot(acx - bcx, acy - bcy)
    if (dist > SEAT_INHERIT_DIST) return false
    const areaA = a.w * a.h
    const areaB = b.w * b.h
    if (areaB <= 0) return false
    const ratio = areaA / areaB
    return ratio >= SEAT_INHERIT_AREA_MIN && ratio <= SEAT_INHERIT_AREA_MAX
  }
}

export const walkByGuard = new WalkByGuard()
