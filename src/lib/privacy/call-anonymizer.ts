'use client'

// ─────────────────────────────────────────────────────────────
// LIVE-CALL FACE PRIVACY — real-time outgoing-video anonymizer.
//
// Interposes a canvas between the camera and WebRTC:
//   camera → hidden <video> → [detect + track + blur] → canvas
//   → canvas.captureStream() → RTCPeerConnection
//
// The RAW camera track is never added to any peer connection
// while this is active; peers only ever receive the processed
// canvas stream. Audio passes through untouched.
//
// FAIL-CLOSED: when enabled, if detection has not succeeded for
// a configurable window (default 1.5 s — model stall, GPU loss,
// tab throttling), the outgoing frame is replaced with an opaque
// cover frame. Privacy pauses rather than leaking a raw face.
// ─────────────────────────────────────────────────────────────

import {
  detectFacesInVideo,
  getVideoFaceDetector,
  FaceTracker,
  renderAnonymized,
  type AnonymizeOptions,
  type EngineState,
} from './face-engine'

export interface CallPrivacyOptions extends AnonymizeOptions {
  sensitivity: number
  /** Pause outgoing video when detection is stale (fail-closed). */
  failClosed: boolean
  /** ms without a successful detection before failing closed. */
  failClosedMs: number
}

export function defaultCallPrivacyOptions(): CallPrivacyOptions {
  return {
    mode: 'blur',
    strength: 6,
    sensitivity: 0.4,
    failClosed: true,
    failClosedMs: 1500,
    enabledIds: undefined,
    manualBoxes: [],
  }
}

export interface CallPrivacyStats {
  state: 'starting' | 'active' | 'degraded' | 'fail-closed' | 'stopped' | 'failed'
  engineState: EngineState
  engineError: string
  faceCount: number
  detectionFps: number
  renderFps: number
  lastDetectionAgoMs: number
  /** ids currently on screen (for manual selection UI) */
  faceIds: number[]
}

export interface CallAnonymizerHandle {
  /** The stream peers receive — video is the processed canvas, audio passthrough. */
  processedStream: MediaStream
  setOptions(opts: Partial<CallPrivacyOptions>): void
  /** Toggle anonymization of one tracked face (keep-visible exclusion). */
  toggleFace(id: number): void
  /** Add a manual box (normalized coords) — always anonymized. */
  addManualBox(box: { x: number; y: number; w: number; h: number }): void
  clearManualBoxes(): void
  stats(): CallPrivacyStats
  onStats(cb: (s: CallPrivacyStats) => void): () => void
  dispose(): void
}

const MAX_EDGE = 1280
const RENDER_FPS = 30

export async function attachCallAnonymizer(
  localStream: MediaStream,
  initial: CallPrivacyOptions,
): Promise<CallAnonymizerHandle> {
  const videoTrack = localStream.getVideoTracks()[0]
  if (!videoTrack) throw new Error('no video track to anonymize')

  let opts: CallPrivacyOptions = { ...initial, manualBoxes: [...(initial.manualBoxes ?? [])] }

  // hidden playback of the raw camera
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.autoplay = true
  video.style.position = 'fixed'
  video.style.opacity = '0'
  video.style.pointerEvents = 'none'
  video.style.width = '1px'
  video.style.height = '1px'
  video.srcObject = new MediaStream([videoTrack])
  document.body.appendChild(video)
  await video.play().catch(() => undefined)

  const settings = videoTrack.getSettings()
  let w = settings.width ?? (video.videoWidth || 640)
  let h = settings.height ?? (video.videoHeight || 480)
  if (Math.max(w, h) > MAX_EDGE) {
    const scale = MAX_EDGE / Math.max(w, h)
    w = Math.round(w * scale)
    h = Math.round(h * scale)
  }
  if (!w || !h) {
    w = 640
    h = 480
  }

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('canvas unavailable')

  // outgoing stream: canvas video + passthrough audio
  const processedStream = canvas.captureStream(RENDER_FPS)
  for (const t of localStream.getAudioTracks()) processedStream.addTrack(t)

  const tracker = new FaceTracker(20, 0.18)
  let state: CallPrivacyStats['state'] = 'starting'
  let engineState: EngineState = 'loading'
  let engineError = ''
  let faceIds: number[] = []
  let stopped = false
  let detector: Awaited<ReturnType<typeof getVideoFaceDetector>> | null = null
  let detectorBusy = false
  let lastDetectionAt = 0
  let detectionTimes: number[] = []
  let renderTimes: number[] = []
  let lastCoverFrame = false

  const statsListeners = new Set<(s: CallPrivacyStats) => void>()
  const emit = () => {
    const s: CallPrivacyStats = {
      state,
      engineState,
      engineError,
      faceCount: faceIds.length,
      detectionFps:
        detectionTimes.length === 0
          ? 0
          : Math.round(1000 / (detectionTimes.reduce((a, b) => a + b, 0) / detectionTimes.length)),
      renderFps:
        renderTimes.length === 0
          ? 0
          : Math.round(1000 / (renderTimes.reduce((a, b) => a + b, 0) / renderTimes.length)),
      lastDetectionAgoMs: lastDetectionAt ? performance.now() - lastDetectionAt : -1,
      faceIds: [...faceIds],
    }
    for (const fn of statsListeners) fn(s)
  }

  // boot detector
  try {
    detector = await getVideoFaceDetector()
    engineState = 'ready'
    state = 'active'
  } catch (err) {
    engineError = err instanceof Error ? err.message : String(err)
    engineState = 'failed'
    state = 'failed'
    // fail-closed default: no detector → cover frames forever
  }
  emit()

  const drawCoverFrame = (reason: string) => {
    ctx.save()
    ctx.fillStyle = '#0a0a0a'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#D71921'
    ctx.font = `bold ${Math.round(h / 24)}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.fillText('PRIVACY HOLD', w / 2, h / 2)
    ctx.font = `${Math.round(h / 42)}px ui-monospace, monospace`
    ctx.fillText(reason, w / 2, h / 2 + h / 16)
    ctx.restore()
  }

  const loop = () => {
    if (stopped) return
    const t0 = performance.now()

    // ── fail-closed gate (RENDER path) ──
    // BUG P2 FIX: detection runs UNCONDITIONALLY (it is on-device and
    // feeds only the tracker — it never reveals anything), while the
    // cover frame governs the outgoing RENDER. Previously detection was
    // gated behind `!mustCover`, which deadlocked: stale → cover → skip
    // detection → stale forever → PRIVACY HOLD never lifted.
    const detectionStale = !lastDetectionAt || performance.now() - lastDetectionAt > opts.failClosedMs
    const mustCover =
      engineState !== 'ready' || (opts.failClosed && detectionStale && state !== 'starting')
    if (mustCover) {
      if (engineState !== 'ready') {
        drawCoverFrame(engineState === 'failed' ? 'face detection unavailable' : 'loading face engine…')
      } else {
        drawCoverFrame('face tracking interrupted — video paused for privacy')
        state = 'fail-closed'
      }
      lastCoverFrame = true
    } else {
      lastCoverFrame = false
      if (state === 'fail-closed') state = 'active'
      // draw the anonymized frame
      const tracked = tracker.current()
      renderAnonymized(ctx, video, w, h, tracked, opts)
    }

    // async detection (never blocks render, runs even while covering)
    if (detector && !detectorBusy) {
      detectorBusy = true
      const d0 = performance.now()
      detectFacesInVideo(video, performance.now(), detector, { sensitivity: opts.sensitivity })
        .then((faces) => {
          tracker.update(faces)
          faceIds = tracker.current().map((f) => f.id)
          lastDetectionAt = performance.now()
          detectionTimes.push(performance.now() - d0)
          if (detectionTimes.length > 30) detectionTimes.shift()
          if (state === 'degraded' || state === 'starting') state = 'active'
        })
        .catch(() => undefined)
        .finally(() => {
          detectorBusy = false
        })
    }

    renderTimes.push(performance.now() - t0)
    if (renderTimes.length > 60) renderTimes.shift()
    if (detectionTimes.length > 0 && state === 'active' && performance.now() - lastDetectionAt > 800) {
      state = 'degraded'
    }
    emit()
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
  void lastCoverFrame

  return {
    processedStream,
    setOptions(next) {
      opts = { ...opts, ...next, manualBoxes: next.manualBoxes ?? opts.manualBoxes }
      if (next.failClosed === false) state = engineState === 'ready' ? 'active' : state
      emit()
    },
    toggleFace(id) {
      const set = new Set(opts.enabledIds ?? tracker.current().map((f) => f.id))
      if (set.has(id)) set.delete(id)
      else set.add(id)
      opts = { ...opts, enabledIds: set }
      emit()
    },
    addManualBox(box) {
      opts = { ...opts, manualBoxes: [...(opts.manualBoxes ?? []), box] }
      emit()
    },
    clearManualBoxes() {
      opts = { ...opts, manualBoxes: [] }
      emit()
    },
    stats(): CallPrivacyStats {
      return {
        state,
        engineState,
        engineError,
        faceCount: faceIds.length,
        detectionFps:
          detectionTimes.length === 0
            ? 0
            : Math.round(1000 / (detectionTimes.reduce((a, b) => a + b, 0) / detectionTimes.length)),
        renderFps:
          renderTimes.length === 0
            ? 0
            : Math.round(1000 / (renderTimes.reduce((a, b) => a + b, 0) / renderTimes.length)),
        lastDetectionAgoMs: lastDetectionAt ? performance.now() - lastDetectionAt : -1,
        faceIds: [...faceIds],
      }
    },
    onStats(cb) {
      statsListeners.add(cb)
      return () => {
        statsListeners.delete(cb)
      }
    },
    dispose() {
      stopped = true
      try {
        processedStream.getVideoTracks().forEach((t) => t.stop())
      } catch {
        /* noop */
      }
      try {
        video.srcObject = null
      } catch {
        /* noop */
      }
      video.remove()
    },
  }
}
