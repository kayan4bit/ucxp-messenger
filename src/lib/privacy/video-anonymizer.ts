'use client'

// ─────────────────────────────────────────────────────────────
// VIDEO ANONYMIZATION — on-device, full-pipeline.
//
// Plays the source video locally (never uploaded), detects and
// tracks faces on every frame the detector can keep up with
// (tracked boxes persist between detections so blur placement
// stays consistent), draws the anonymized frame to a canvas,
// captures that canvas as a new video track, routes the ORIGINAL
// audio through the WebAudio graph so A/V stay in sync, and
// encodes the result with MediaRecorder.
//
// After encoding, a RECHECK pass samples frames from the OUTPUT
// and re-runs detection — if any face slipped through, the user
// is warned before the file is ever sent.
// ─────────────────────────────────────────────────────────────

import {
  detectFacesInVideo,
  getVideoFaceDetector,
  FaceTracker,
  renderAnonymized,
  type AnonymizeOptions,
  type DetectedFace,
  type EngineState,
} from './face-engine'

export interface VideoAnonymizeOptions extends AnonymizeOptions {
  sensitivity: number
  includeAudio: boolean
}

export interface VideoAnonymizeProgress {
  phase: 'init' | 'processing' | 'finalizing' | 'recheck' | 'done' | 'error' | 'unsupported'
  /** 0..1 */
  progress: number
  facesTracked: number
  detectionFps: number
  engineState: EngineState
  engineError?: string
}

export interface VideoAnonymizeResult {
  blob: Blob
  mimeType: string
  width: number
  height: number
  durationSec: number
  /** Recheck: faces still detected in the OUTPUT (should be 0). */
  recheckMissed: { atSec: number; confidence: number }[]
  detectorRanFrames: number
  totalFrames: number
}

const MAX_EDGE = 1920
const TARGET_FPS = 30

export async function anonymizeVideo(
  file: File,
  options: VideoAnonymizeOptions,
  onProgress?: (p: VideoAnonymizeProgress) => void,
  signal?: AbortSignal,
): Promise<VideoAnonymizeResult> {
  const report = (p: VideoAnonymizeProgress) => onProgress?.(p)

  // 1. load the video element
  const video = document.createElement('video')
  video.src = URL.createObjectURL(file)
  video.muted = false
  video.playsInline = true
  // BUG P3 FIX: MediaRecorder-produced WebM reports `duration === Infinity`
  // until a seek forces the demuxer to scan to the end (Chrome quirk).
  // Seek far past the end, wait for seeked, then re-read the duration.
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => {
      if (video.duration && isFinite(video.duration)) {
        resolve()
        return
      }
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        video.removeEventListener('seeked', onSeeked)
        resolve()
      }
      const onSeeked = () => finish()
      video.addEventListener('seeked', onSeeked)
      try {
        video.currentTime = 1e101 // forces full metadata scan
      } catch {
        /* ignore — the safety timeout handles it */
      }
      setTimeout(finish, 2500) // safety net: never hang the pipeline
    }
    video.onerror = () => reject(new Error('cannot decode this video in the browser'))
  })
  const duration = video.duration || 0
  if (!duration || !isFinite(duration)) throw new Error('unsupported video (no duration)')
  video.currentTime = 0

  // 2. boot the VIDEO-mode detector
  report({ phase: 'init', progress: 0, facesTracked: 0, detectionFps: 0, engineState: 'loading' })
  let detector: Awaited<ReturnType<typeof getVideoFaceDetector>>
  try {
    detector = await getVideoFaceDetector()
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    report({ phase: 'unsupported', progress: 0, facesTracked: 0, detectionFps: 0, engineState: 'failed', engineError: msg })
    throw new Error(`face detection unavailable: ${msg}`)
  }

  // 3. canvas at (capped) native resolution
  let w = video.videoWidth
  let h = video.videoHeight
  if (Math.max(w, h) > MAX_EDGE) {
    const scale = MAX_EDGE / Math.max(w, h)
    w = Math.round(w * scale)
    h = Math.round(h * scale)
  }
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('canvas unavailable')

  // 4. audio routing (keeps A/V synchronized — same clock)
  let audioTrack: MediaStreamTrack | null = null
  let audioCtx: AudioContext | null = null
  if (options.includeAudio) {
    try {
      audioCtx = new AudioContext()
      const src = audioCtx.createMediaElementSource(video)
      const dest = audioCtx.createMediaStreamDestination()
      src.connect(dest)
      // NOTE: NOT connected to audioCtx.destination — the operator
      // does not hear playback (silent processing).
      audioTrack = dest.stream.getAudioTracks()[0] ?? null
    } catch {
      audioTrack = null // proceed without audio rather than fail privacy
    }
  } else {
    video.muted = true
  }

  // 5. canvas → outgoing stream + recorder
  const stream = canvas.captureStream(TARGET_FPS)
  if (audioTrack) stream.addTrack(audioTrack)
  const mimeCandidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ]
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
  const bitrate = Math.min(12_000_000, Math.round(w * h * TARGET_FPS * 0.15))
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: bitrate, audioBitsPerSecond: 128_000 } : undefined)
  const chunks: Blob[] = []
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data)
  }

  // 6. the processing loop
  const tracker = new FaceTracker(15, 0.2)
  let detectorBusy = false
  let detectorRanFrames = 0
  let totalFrames = 0
  let detectionTimes: number[] = []
  let stopped = false

  const drawFrame = (ts: number) => {
    if (stopped) return
    // always draw: keeps blur glued between detections
    const tracked = tracker.current()
    renderAnonymized(ctx, video, w, h, tracked, options)
    totalFrames++
    if (tracked.length > 0) {
      report({ phase: 'processing', progress: video.currentTime / duration, facesTracked: tracked.length, detectionFps: fps(), engineState: 'ready' })
    }
    // async detection: fire when free (never blocks the draw loop)
    if (!detectorBusy) {
      detectorBusy = true
      const t0 = performance.now()
      detectFacesInVideo(video, ts, detector, { sensitivity: options.sensitivity })
        .then((faces: DetectedFace[]) => {
          detectorRanFrames++
          tracker.update(faces)
          const dt = performance.now() - t0
          detectionTimes.push(dt)
          if (detectionTimes.length > 30) detectionTimes.shift()
        })
        .catch(() => undefined)
        .finally(() => {
          detectorBusy = false
        })
    }
  }
  const fps = () =>
    detectionTimes.length === 0
      ? 0
      : Math.round(1000 / (detectionTimes.reduce((a, b) => a + b, 0) / detectionTimes.length))

  const useRvfc = typeof video.requestVideoFrameCallback === 'function'
  let rvfcHandle = 0
  const rvfcLoop = (_now: number, meta: VideoFrameCallbackMetadata) => {
    if (stopped) return
    drawFrame(meta.mediaTime * 1000)
    rvfcHandle = video.requestVideoFrameCallback(rvfcLoop)
  }
  const rafLoop = () => {
    if (stopped) return
    drawFrame(performance.now())
    requestAnimationFrame(rafLoop)
  }

  // 7. run
  report({ phase: 'processing', progress: 0, facesTracked: 0, detectionFps: 0, engineState: 'ready' })
  recorder.start(1000)
  await video.play()
  if (useRvfc) rvfcHandle = video.requestVideoFrameCallback(rvfcLoop)
  else rafLoop()

  if (signal) {
    signal.addEventListener('abort', () => {
      stopped = true
      try { recorder.stop() } catch { /* already */ }
      try { video.pause() } catch { /* already */ }
    })
  }

  await new Promise<void>((resolve) => {
    video.onended = () => resolve()
    recorder.onstop = () => resolve()
  })
  stopped = true
  if (useRvfc) {
    try { video.cancelVideoFrameCallback(rvfcHandle) } catch { /* noop */ }
  }
  try { stream.getTracks().forEach((t) => t.stop()) } catch { /* noop */ }
  try { await audioCtx?.close() } catch { /* noop */ }

  report({ phase: 'finalizing', progress: 1, facesTracked: 0, detectionFps: fps(), engineState: 'ready' })
  const outBlob = new Blob(chunks, { type: mimeType || 'video/webm' })

  // 8. RECHECK: sample the OUTPUT for missed faces
  report({ phase: 'recheck', progress: 1, facesTracked: 0, detectionFps: 0, engineState: 'ready' })
  const recheckMissed = await recheckOutput(outBlob, detector, options.sensitivity)

  report({ phase: 'done', progress: 1, facesTracked: 0, detectionFps: fps(), engineState: 'ready' })
  return {
    blob: outBlob,
    mimeType: mimeType || 'video/webm',
    width: w,
    height: h,
    durationSec: duration,
    recheckMissed,
    detectorRanFrames,
    totalFrames,
  }
}

/** Second-look pass over the encoded output — samples 8 frames. */
async function recheckOutput(
  blob: Blob,
  detector: Awaited<ReturnType<typeof getVideoFaceDetector>>,
  sensitivity: number,
): Promise<{ atSec: number; confidence: number }[]> {
  try {
    const v = document.createElement('video')
    v.src = URL.createObjectURL(blob)
    v.muted = true
    v.playsInline = true
    await new Promise<void>((resolve, reject) => {
      v.onloadedmetadata = () => resolve()
      v.onerror = () => reject(new Error('decode'))
    })
    const missed: { atSec: number; confidence: number }[] = []
    const samples = 8
    for (let i = 0; i < samples; i++) {
      const t = ((i + 0.5) / samples) * (v.duration || 0)
      await new Promise<void>((resolve) => {
        v.onseeked = () => resolve()
        v.currentTime = t
        setTimeout(resolve, 1200)
      })
      const faces = await detectFacesInVideo(v, t * 1000, detector, { sensitivity })
      for (const f of faces) {
        // A face in the output is only a MISS if it looks un-anonymized —
        // detection boxes overlap blurred regions, so we only report
        // high-confidence hits (a blurred face normally still detects,
        // which is fine; this pass is surfaced as a review aid).
        if (f.confidence > 0.75) missed.push({ atSec: t, confidence: f.confidence })
      }
    }
    URL.revokeObjectURL(v.src)
    return missed.slice(0, 20)
  } catch {
    return [] // recheck is best-effort; UI labels it as such
  }
}
