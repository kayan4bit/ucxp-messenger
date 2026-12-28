'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — Web Audio synth engine.
//
// Every sound in the app is SYNTHESIZED at runtime with the
// Web Audio API (oscillators + noise buffers + envelopes).
// ZERO audio assets are shipped — nothing to download, nothing
// to fingerprint, and every ringtone/notification is a tiny
// deterministic recipe.
//
// Nothing-flavored sound design:
//   glyph     — soft two-tone blip (the default message ping)
//   dot-pulse — short 2 kHz ticks (dot-matrix clocking)
//   redalert  — urgent 3× square 880/660 bursts (red UI alarm,
//               deliberately NOT a siren scream)
//   ghost     — low airy sine pad with vibrato
//   doto      — playful 5-step arpeggio
//   cipher    — rapid 16-step tick pattern
//   heartbeat — two thump pairs
//   cylon     — LFO frequency sweep (the scanning red eye)
// ─────────────────────────────────────────────────────────────

import type { SoundId } from '@/lib/contracts'

// ── REAL sample engine (/sounds/real/*.mp3) ────────────────
// A shipped pack of warm, studio-tuned recordings (additive-synthesis
// masters rendered offline). Decoded once into AudioBuffers and cached.
// If the network or decode fails we fall back to the synth twin below —
// audio is best-effort and must never break a call flow.

const REAL_SAMPLES: Record<string, { path: string; loopMs: number; fallback: SoundId }> = {
  'real-ping': { path: '/sounds/real/ping.mp3', loopMs: 700, fallback: 'glyph' },
  'real-chime': { path: '/sounds/real/chime.mp3', loopMs: 1300, fallback: 'doto' },
  'real-ring': { path: '/sounds/real/ring.mp3', loopMs: 2100, fallback: 'redalert' },
  'real-alarm': { path: '/sounds/real/alarm.mp3', loopMs: 1400, fallback: 'redalert' },
  'real-pop': { path: '/sounds/real/pop.mp3', loopMs: 250, fallback: 'dot-pulse' },
  'real-swoosh': { path: '/sounds/real/swoosh.mp3', loopMs: 600, fallback: 'cylon' },
}

const realBufferCache = new Map<string, AudioBuffer | null>()

async function loadRealBuffer(id: string): Promise<AudioBuffer | null> {
  if (realBufferCache.has(id)) return realBufferCache.get(id) ?? null
  const spec = REAL_SAMPLES[id]
  if (!spec) return null
  const ac = ensureAudioCtx()
  if (!ac) return null
  try {
    const res = await fetch(spec.path, { cache: 'force-cache' })
    if (!res.ok) throw new Error(String(res.status))
    const buf = await ac.decodeAudioData(await res.arrayBuffer())
    realBufferCache.set(id, buf)
    return buf
  } catch {
    realBufferCache.set(id, null) // negative cache — don't retry every play
    return null
  }
}

function playRealBuffer(buf: AudioBuffer, volume: number): void {
  const ac = ensureAudioCtx()
  if (!ac) return
  try {
    const src = ac.createBufferSource()
    src.buffer = buf
    const g = ac.createGain()
    g.gain.value = MASTER_VOLUME * Math.max(0, Math.min(1, volume))
    src.connect(g)
    g.connect(ac.destination)
    src.start()
  } catch {
    // best-effort
  }
}

function isRealSound(id: SoundId): boolean {
  return typeof id === 'string' && id.startsWith('real-')
}

// ── AudioContext lifecycle ─────────────────────────────────

let ctx: AudioContext | null = null
let unlocked = false

/**
 * Lazily create (and resume) the shared AudioContext.
 * Browsers start AudioContexts in a `suspended` state until a
 * user gesture happens — `resume()` is attempted on every call
 * and a one-time global pointer/key listener finishes the unlock.
 */
export function ensureAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null // SSR guard
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!ctx) ctx = new Ctor()
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  if (!unlocked) {
    unlocked = true
    // Finish the autoplay-policy unlock on the first real gesture.
    const unlock = () => {
      if (ctx?.state === 'suspended') void ctx.resume().catch(() => {})
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
  }
  return ctx
}

/** Master volume multiplier (0..1) — every recipe routes through this. */
const MASTER_VOLUME = 0.9

function master(ac: AudioContext, volume: number): GainNode {
  const g = ac.createGain()
  g.gain.value = MASTER_VOLUME * Math.max(0, Math.min(1, volume))
  g.connect(ac.destination)
  return g
}

// ── Tiny synth building blocks ─────────────────────────────

interface ToneOpts {
  /** oscillator type */
  type?: OscillatorType
  /** frequency (Hz) */
  freq: number
  /** start offset inside the recipe (seconds) */
  at?: number
  /** duration (seconds) */
  dur: number
  /** peak gain 0..1 */
  gain?: number
  /** attack ramp (seconds) */
  attack?: number
  /** exponential release (seconds) */
  release?: number
  /** detune in cents */
  detune?: number
}

function tone(ac: AudioContext, dest: AudioNode, o: ToneOpts): void {
  const t0 = ac.currentTime + (o.at ?? 0)
  const osc = ac.createOscillator()
  osc.type = o.type ?? 'sine'
  osc.frequency.value = o.freq
  if (o.detune) osc.detune.value = o.detune
  const g = ac.createGain()
  const peak = o.gain ?? 0.22
  const attack = o.attack ?? 0.004
  // exponentialRamp can't hit 0 — clamp to a whisper then stop.
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + (o.release ?? o.dur))
  osc.connect(g)
  g.connect(dest)
  osc.start(t0)
  osc.stop(t0 + attack + (o.release ?? o.dur) + 0.05)
}

interface SweepOpts {
  type?: OscillatorType
  from: number
  to: number
  at?: number
  dur: number
  gain?: number
}

/** Frequency sweep (cylon / scan sounds). */
function sweep(ac: AudioContext, dest: AudioNode, o: SweepOpts): void {
  const t0 = ac.currentTime + (o.at ?? 0)
  const osc = ac.createOscillator()
  osc.type = o.type ?? 'triangle'
  osc.frequency.setValueAtTime(o.from, t0)
  osc.frequency.linearRampToValueAtTime(o.to, t0 + o.dur)
  const g = ac.createGain()
  const peak = o.gain ?? 0.2
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.03)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur)
  osc.connect(g)
  g.connect(dest)
  osc.start(t0)
  osc.stop(t0 + o.dur + 0.05)
}

/** White-noise buffer (airy textures / thump air). */
function noise(ac: AudioContext, dest: AudioNode, at: number, dur: number, bandpassHz: number, gainPeak: number): void {
  const t0 = ac.currentTime + at
  const len = Math.max(1, Math.floor(ac.sampleRate * dur))
  const buf = ac.createBuffer(1, len, ac.sampleRate)
  const ch = buf.getChannelData(0)
  for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1
  const src = ac.createBufferSource()
  src.buffer = buf
  const bp = ac.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = bandpassHz
  bp.Q.value = 1.2
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(gainPeak, t0 + 0.05)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
  src.connect(bp)
  bp.connect(g)
  g.connect(dest)
  src.start(t0)
  src.stop(t0 + dur + 0.05)
}

/** Vibrato-modulated oscillator (ghost pad). */
function vibratoPad(ac: AudioContext, dest: AudioNode, at: number, dur: number, freq: number, gainPeak: number): void {
  const t0 = ac.currentTime + at
  const osc = ac.createOscillator()
  osc.type = 'sine'
  osc.frequency.value = freq
  const lfo = ac.createOscillator()
  lfo.type = 'sine'
  lfo.frequency.value = 5.2
  const lfoGain = ac.createGain()
  lfoGain.gain.value = 4 // ±4 Hz vibrato
  lfo.connect(lfoGain)
  lfoGain.connect(osc.frequency)
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(gainPeak, t0 + 0.25)
  g.gain.setValueAtTime(gainPeak, t0 + dur - 0.5)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
  osc.connect(g)
  g.connect(dest)
  osc.start(t0)
  lfo.start(t0)
  osc.stop(t0 + dur + 0.05)
  lfo.stop(t0 + dur + 0.05)
}

// ── The recipes ─────────────────────────────────────────────

/**
 * Recipe duration + suggested ring loop period (ms) per sound.
 * LOOP = recipe duration + breathing gap, used by startRingtone().
 * Only the SYNTH family lives here — 'real-*' samples are handled by the
 * buffer engine above, 'none' is silence and 'custom' is the user upload.
 */
type SynthSoundId = Exclude<SoundId, 'none' | 'custom' | keyof typeof REAL_SAMPLES>

const RECIPES: Record<
  SynthSoundId,
  { dur: number; loop: number; play: (ac: AudioContext, out: GainNode) => void }
> = {
  // soft two-tone blip — the default notification ping
  'glyph': {
    dur: 0.30,
    loop: 700,
    play: (ac, out) => {
      tone(ac, out, { type: 'sine', freq: 880, dur: 0.09, gain: 0.16 })
      tone(ac, out, { type: 'sine', freq: 660, at: 0.11, dur: 0.12, gain: 0.13 })
    },
  },
  // short 2 kHz ticks — dot-matrix clocking
  'dot-pulse': {
    dur: 0.32,
    loop: 600,
    play: (ac, out) => {
      for (let i = 0; i < 3; i++) {
        tone(ac, out, { type: 'square', freq: 2000, at: i * 0.1, dur: 0.028, gain: 0.05, release: 0.03 })
      }
    },
  },
  // urgent 3× square 880/660 bursts — a red UI alarm, NOT a siren scream
  'redalert': {
    dur: 0.95,
    loop: 1900,
    play: (ac, out) => {
      for (let b = 0; b < 3; b++) {
        const at = b * 0.30
        tone(ac, out, { type: 'square', freq: 880, at, dur: 0.09, gain: 0.12, release: 0.05 })
        tone(ac, out, { type: 'square', freq: 660, at: at + 0.12, dur: 0.09, gain: 0.12, release: 0.05 })
      }
    },
  },
  // low airy sine pad with vibrato
  'ghost': {
    dur: 1.30,
    loop: 2400,
    play: (ac, out) => {
      vibratoPad(ac, out, 0, 1.3, 108, 0.14)
      vibratoPad(ac, out, 0, 1.3, 108.9, 0.09) // gentle detune shimmer
      noise(ac, out, 0.08, 1.1, 420, 0.02)
    },
  },
  // playful 5-step arpeggio
  'doto': {
    dur: 0.52,
    loop: 900,
    play: (ac, out) => {
      const steps = [523.25, 659.25, 783.99, 1046.5, 1318.5]
      steps.forEach((f, i) => {
        tone(ac, out, { type: 'triangle', freq: f, at: i * 0.095, dur: 0.07, gain: 0.14, release: 0.08 })
      })
    },
  },
  // rapid 16-step tick pattern — deterministic pseudo-random ticks
  'cipher': {
    dur: 0.64,
    loop: 1100,
    play: (ac, out) => {
      for (let i = 0; i < 16; i++) {
        // fixed pattern (same every time — a recognizable signature)
        const f = 1400 + ((i * 631) % 11) * 90
        tone(ac, out, { type: 'square', freq: f, at: i * 0.04, dur: 0.018, gain: 0.045, release: 0.018 })
      }
    },
  },
  // two thump pairs — sub-bass heart
  'heartbeat': {
    dur: 1.10,
    loop: 2100,
    play: (ac, out) => {
      for (let p = 0; p < 2; p++) {
        const at = p * 0.52
        tone(ac, out, { type: 'sine', freq: 58, at, dur: 0.02, gain: 0.5, release: 0.14 })
        noise(ac, out, at, 0.06, 150, 0.05)
        tone(ac, out, { type: 'sine', freq: 52, at: at + 0.18, dur: 0.02, gain: 0.36, release: 0.16 })
        noise(ac, out, at + 0.18, 0.05, 120, 0.04)
      }
    },
  },
  // LFO-style sweep — the scanning red eye
  'cylon': {
    dur: 1.00,
    loop: 1800,
    play: (ac, out) => {
      sweep(ac, out, { type: 'triangle', from: 240, to: 960, dur: 0.48, gain: 0.13 })
      sweep(ac, out, { type: 'triangle', from: 960, to: 240, at: 0.48, dur: 0.48, gain: 0.13 })
    },
  },
}

// ── Custom ringtone (user-uploaded, device-local ONLY) ──────
// The user can import any audio file; it is decoded with the
// Web Audio API (decodeAudioData) and persisted as base64 in
// localStorage on THIS DEVICE — it is never uploaded to the
// server, so it stays on the machine that imported it.

const CUSTOM_KEY = 'erkama.customRingtone'
const CUSTOM_MAX_BYTES = 3 * 1024 * 1024 // 3 MB raw → ~4 MB base64 in localStorage

export interface CustomRingtoneMeta {
  name: string
  durationSec: number
}

let customBuffer: AudioBuffer | null = null
let customMeta: CustomRingtoneMeta | null = null

/** Metadata of the currently loaded custom ringtone (null = none). */
export function getCustomRingtoneMeta(): CustomRingtoneMeta | null {
  return customMeta
}

function b64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes.buffer
}

/**
 * Restore the persisted custom ringtone from this device.
 * Call once at app boot; a corrupt blob is dropped automatically.
 */
export async function restoreCustomRingtone(): Promise<CustomRingtoneMeta | null> {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(CUSTOM_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { name?: string; b64?: string }
    if (!parsed?.b64 || !parsed.name) return null
    const ac = ensureAudioCtx()
    if (!ac) return null
    customBuffer = await ac.decodeAudioData(b64ToArrayBuffer(parsed.b64))
    customMeta = { name: parsed.name, durationSec: customBuffer.duration }
    return customMeta
  } catch {
    customBuffer = null
    customMeta = null
    try {
      window.localStorage.removeItem(CUSTOM_KEY)
    } catch {
      // storage unavailable — nothing else to do
    }
    return null
  }
}

export type CustomRingtoneError =
  | 'TOO_LARGE'
  | 'UNSUPPORTED_AUDIO'
  | 'STORAGE_FULL'
  | 'AUDIO_UNAVAILABLE'
  | 'READ_FAILED'

/**
 * Import a user audio file as the custom ringtone. Decoded via the
 * Web Audio API; persisted device-locally (never leaves the machine).
 * Throws a CustomRingtoneError string on failure.
 */
export async function importCustomRingtone(file: File): Promise<CustomRingtoneMeta> {
  if (file.size > CUSTOM_MAX_BYTES) throw new Error('TOO_LARGE')
  const ac = ensureAudioCtx()
  if (!ac) throw new Error('AUDIO_UNAVAILABLE')

  let buf: AudioBuffer
  try {
    buf = await ac.decodeAudioData(await file.arrayBuffer())
  } catch {
    throw new Error('UNSUPPORTED_AUDIO')
  }

  const b64: string = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      const comma = url.indexOf(',')
      resolve(comma >= 0 ? url.slice(comma + 1) : '')
    }
    reader.onerror = () => reject(new Error('READ_FAILED'))
    reader.readAsDataURL(file)
  })
  if (!b64) throw new Error('READ_FAILED')

  try {
    window.localStorage.setItem(
      CUSTOM_KEY,
      JSON.stringify({ name: file.name, mime: file.type || 'audio/mpeg', b64 }),
    )
  } catch {
    throw new Error('STORAGE_FULL')
  }

  customBuffer = buf
  customMeta = { name: file.name, durationSec: buf.duration }
  return customMeta
}

/** Remove the custom ringtone from memory + this device. */
export function clearCustomRingtone(): void {
  customBuffer = null
  customMeta = null
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(CUSTOM_KEY)
    } catch {
      // ignore
    }
  }
}

/** One-shot playback of the custom buffer (no-op when none loaded). */
function playCustomBuffer(volume: number): void {
  if (!customBuffer) return
  const ac = ensureAudioCtx()
  if (!ac) return
  try {
    const src = ac.createBufferSource()
    src.buffer = customBuffer
    const g = ac.createGain()
    g.gain.value = MASTER_VOLUME * Math.max(0, Math.min(1, volume))
    src.connect(g)
    g.connect(ac.destination)
    src.start()
  } catch {
    // audio is best-effort
  }
}

/** Gapless looping playback of the custom buffer. Returns a stop handle. */
function startCustomRingtoneLoop(volume: number): () => void {
  const ac = ensureAudioCtx()
  if (!ac || !customBuffer) return () => {}
  try {
    const src = ac.createBufferSource()
    src.buffer = customBuffer
    src.loop = true
    const g = ac.createGain()
    g.gain.value = MASTER_VOLUME * Math.max(0, Math.min(1, volume))
    src.connect(g)
    g.connect(ac.destination)
    src.start()
    return () => {
      try {
        src.stop()
      } catch {
        // already stopped
      }
      try {
        src.disconnect()
      } catch {
        // ignore
      }
      try {
        g.disconnect()
      } catch {
        // ignore
      }
    }
  } catch {
    return () => {}
  }
}

// ── Public API ─────────────────────────────────────────────

/** One-shot playback of a registered sound id. 'none' is silence. */
export function playSound(id: SoundId, opts?: { volume?: number }): void {
  if (!id || id === 'none') return
  if (id === 'custom') {
    playCustomBuffer(opts?.volume ?? 0.9)
    return
  }
  if (isRealSound(id)) {
    void loadRealBuffer(id).then((buf) => {
      if (buf) playRealBuffer(buf, opts?.volume ?? 0.9)
      else playSound(REAL_SAMPLES[id]?.fallback ?? 'glyph', opts)
    })
    return
  }
  const ac = ensureAudioCtx()
  if (!ac) return
  const recipe = RECIPES[id]
  if (!recipe) return
  try {
    const out = master(ac, opts?.volume ?? 0.9)
    recipe.play(ac, out)
  } catch {
    // audio is best-effort — never let it break a call flow
  }
}

/** Looping ringtone. Returns a stop handle (idempotent). */
export function startRingtone(id: SoundId, opts?: { volume?: number }): () => void {
  if (!id || id === 'none') return () => {}
  if (id === 'custom') return startCustomRingtoneLoop(opts?.volume ?? 0.8)
  // REAL pack: gapless native looping of the decoded buffer.
  if (isRealSound(id)) {
    const spec = REAL_SAMPLES[id]
    let stopped = false
    let stopBuffer: (() => void) | null = null
    void loadRealBuffer(id).then((buf) => {
      if (stopped) return
      if (!buf) {
        stopBuffer = startRingtone(spec?.fallback ?? 'redalert', opts)
        return
      }
      const ac = ensureAudioCtx()
      if (!ac) return
      try {
        const src = ac.createBufferSource()
        src.buffer = buf
        src.loop = true
        const g = ac.createGain()
        g.gain.value = MASTER_VOLUME * Math.max(0, Math.min(1, opts?.volume ?? 0.8))
        src.connect(g)
        g.connect(ac.destination)
        src.start()
        stopBuffer = () => {
          try {
            src.stop()
          } catch {
            // already stopped
          }
          try {
            src.disconnect()
          } catch {
            // ignore
          }
          try {
            g.disconnect()
          } catch {
            // ignore
          }
        }
      } catch {
        // fall through silent — audio is best-effort
      }
    })
    return () => {
      stopped = true
      stopBuffer?.()
    }
  }
  const recipe = RECIPES[id]
  if (!recipe) return () => {}
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const tick = () => {
    if (stopped) return
    playSound(id, opts)
    timer = setTimeout(tick, recipe.loop)
  }
  tick()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}

/** UI picker catalog — labels in ndot uppercase style. */
export const SOUND_CATALOG: Array<{ id: SoundId; label: string; blurb: string }> = [
  { id: 'none', label: 'SILENT', blurb: 'No sound at all — pure quiet mode.' },
  { id: 'real-ping', label: 'REAL PING', blurb: 'Recorded-style glass blip — warm, soft, unmistakable. Default.' },
  { id: 'real-chime', label: 'REAL CHIME', blurb: 'Three ascending bell tones — success and join sparkle.' },
  { id: 'real-ring', label: 'REAL RING', blurb: 'Classic double-burst telephone ring for incoming calls.' },
  { id: 'real-alarm', label: 'REAL ALARM', blurb: 'Urgent smoothed two-tone pulse — the attention grabber.' },
  { id: 'real-pop', label: 'REAL POP', blurb: 'Tiny sub-pop — sent-message tick and UI taps.' },
  { id: 'real-swoosh', label: 'REAL SWOOSH', blurb: 'Airy filtered sweep — transitions and reveals.' },
  { id: 'glyph', label: 'GLYPH', blurb: 'Synth two-tone blip — the zero-asset classic.' },
  { id: 'dot-pulse', label: 'DOT PULSE', blurb: 'Short 2 kHz synth ticks — dot-matrix clocking.' },
  { id: 'redalert', label: 'RED ALERT', blurb: 'Urgent 3× synth square bursts. The red UI alarm.' },
  { id: 'ghost', label: 'GHOST', blurb: 'Low airy synth pad with slow vibrato.' },
  { id: 'doto', label: 'DOTO', blurb: 'Playful five-step synth arpeggio.' },
  { id: 'cipher', label: 'CIPHER', blurb: 'Rapid 16-step synth tick pattern.' },
  { id: 'heartbeat', label: 'HEARTBEAT', blurb: 'Two sub-bass thump pairs.' },
  { id: 'cylon', label: 'CYLON', blurb: 'Scanning synth sweep — the red eye.' },
  { id: 'custom', label: 'CUSTOM', blurb: 'Your uploaded audio — decoded + looped by the Web Audio API, stored only on this device.' },
]

/**
 * Fire the message-notification sound.
 * `backgroundOnly: true` → only when the tab is hidden (used when a
 * message arrives while the user is elsewhere). Respects 'none'.
 */
export function notifyIncomingMessage(
  soundId: SoundId,
  opts?: { backgroundOnly?: boolean; volume?: number },
): void {
  if (opts?.backgroundOnly && typeof document !== 'undefined' && !document.hidden) return
  if (!soundId || soundId === 'none') return
  playSound(soundId, { volume: opts?.volume ?? 0.8 })
  vibratePattern('message')
}

// ── Haptics ────────────────────────────────────────────────

export type VibrateKind = 'ring' | 'message' | 'join' | 'end'

const VIBRATE_PATTERNS: Record<VibrateKind, number[]> = {
  ring: [420, 180, 420, 180, 420], // triple long buzz — incoming call
  message: [60], // single tick
  join: [50, 60, 50], // short triple
  end: [180], // single dismiss
}

/** Mobile haptics via navigator.vibrate where available. No-op on desktop. */
export function vibratePattern(kind: VibrateKind): void {
  if (typeof navigator === 'undefined') return
  const nav = navigator as Navigator & { vibrate?: (pattern: number | number[]) => boolean }
  if (typeof nav.vibrate !== 'function') return
  try {
    nav.vibrate(VIBRATE_PATTERNS[kind])
  } catch {
    // ignore — vibration is a bonus, never a requirement
  }
}

/** Ask for desktop-notification permission (call on a user gesture). */
export async function primeNotifications(): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  try {
    return (await Notification.requestPermission()) === 'granted'
  } catch {
    return false
  }
}
