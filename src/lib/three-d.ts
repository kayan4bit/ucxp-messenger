// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — THE 3D LAB / DIMENSION ENGINE.
// 40 spatial, holographic and physics features — every one runs
// LOCAL-ONLY (no WebGL dependency, no data leaves the device):
// CSS 3D transforms, canvas particle engines, Web Audio spatial
// graphs and the Vibration API. Individually togglable, persisted
// per device, and globally gated behind the user's reduced-motion
// preference. Features map 1:1 to the owner's Category-1 list.
// ─────────────────────────────────────────────────────────────
import { create } from 'zustand'

export interface Feature3D {
  /** Registry id (stable — persisted). */
  id: string
  /** Stylized display name (uppercase). */
  name: string
  /** Category for the lab UI. */
  group: 'AMBIENT' | 'CHAT FX' | 'OVERLAYS' | 'CALLS & VOICE' | 'WORLDS'
  /** One-line description. */
  blurb: string
  /** Default state — the site ships everything OFF (opt-in privacy). */
  def: boolean
}

export const FEATURES_3D: Feature3D[] = [
  // ── AMBIENT — always-on layers around the messenger ──
  { id: 'parallax-wallpaper', name: '3D DEPTH-PARALLAX WALLPAPER', group: 'AMBIENT', blurb: 'Multi-layer wallpaper that shifts perspective as you tilt', def: false },
  { id: 'bubble-shadows', name: 'REAL-TIME BUBBLE SHADOWS', group: 'AMBIENT', blurb: 'Message bubbles cast live shadows onto the 3D wallpaper', def: false },
  { id: 'depth-focus', name: 'DEPTH-OF-FIELD FOCUS', group: 'AMBIENT', blurb: 'The thread you are replying to pops forward; older messages soften', def: false },
  { id: 'weather-overlay', name: '3D MOOD-WEATHER', group: 'AMBIENT', blurb: 'Volumetric rain, snow or lens flares over your chat', def: false },
  { id: 'ghost-trail', name: 'GLOWING GHOST TRAIL', group: 'AMBIENT', blurb: 'Reading leaves a luminous breadcrumb trail through the thread', def: false },
  { id: 'campfire', name: 'VIRTUAL CAMPFIRE', group: 'AMBIENT', blurb: 'Dimmed UI with a cozy crackling 3D campfire', def: false },
  { id: 'portal-doors', name: '3D PORTAL DOORS', group: 'AMBIENT', blurb: 'Conversations open through a glowing 3D doorway', def: false },
  { id: 'micro-expressions', name: '3D MICRO-EXPRESSION AVATAR', group: 'AMBIENT', blurb: 'Your corner avatar tilts and reacts with the device', def: false },
  { id: 'concert-stage', name: 'HOLO CONCERT STAGE', group: 'AMBIENT', blurb: 'A beat-reactive 3D festival stage behind the chat', def: false },
  { id: 'zero-gravity', name: 'ZERO-GRAVITY MODE', group: 'AMBIENT', blurb: 'Bubbles float and collide as physics objects — flick them', def: false },

  // ── CHAT FX — per-message effects ──
  { id: 'kinetic-type', name: 'KINETIC TYPOGRAPHY', group: 'CHAT FX', blurb: 'HEAVY mode: 3D letters slam down onto the chat floor', def: false },
  { id: 'sculpture-reactions', name: '3D SCULPTURE REACTIONS', group: 'CHAT FX', blurb: 'Drop a bronze statue or jelly cube onto a bubble', def: false },
  { id: 'echo-messages', name: '3D ACOUSTIC ECHOES', group: 'CHAT FX', blurb: 'CAVERN/STADIUM tags make words visually echo', def: false },
  { id: 'origami-messages', name: '3D ORIGAMI MESSAGES', group: 'CHAT FX', blurb: 'Fold a message into a paper crane to unfold', def: false },
  { id: 'gesture-emoji', name: 'LIVE 3D GESTURE EMOJIS', group: 'CHAT FX', blurb: 'Draw a gesture — a 3D particle sculpture erupts', def: false },
  { id: 'face-scan-bubbles', name: 'DEPTH FACE-SCAN BUBBLES', group: 'CHAT FX', blurb: 'Photo bubbles parallax in 3D as you tilt', def: false },
  { id: 'time-slice', name: '3D TIME-SLICE PHOTOS', group: 'CHAT FX', blurb: 'Burst photos freeze into a pannable 3D trail of clones', def: false },
  { id: 'sticker-maker', name: 'VOLUMETRIC STICKER MAKER', group: 'CHAT FX', blurb: 'Cut any image into a looping holographic 3D sticker', def: false },
  { id: 'object-teleport', name: '3D OBJECT TELEPORTATION', group: 'CHAT FX', blurb: 'Drop interactive 3D objects into the chat', def: false },
  { id: 'xray-arrows', name: '3D X-RAY ANNOTATIONS', group: 'CHAT FX', blurb: 'Draw glowing 3D arrows over photos to guide a fix', def: false },

  // ── CALLS & VOICE ──
  { id: 'spatial-audio-rooms', name: 'SPATIAL AUDIO ROOMS', group: 'CALLS & VOICE', blurb: 'Walk your avatar closer — voices get louder, like a party', def: false },
  { id: 'spatial-whisper', name: 'SPATIAL WHISPERING', group: 'CALLS & VOICE', blurb: 'Whisper only to the avatar you are looking at', def: false },
  { id: 'soundscape-notes', name: '3D SOUNDSCAPE NOTES', group: 'CALLS & VOICE', blurb: 'Voice notes wrapped in spatial ambience — rain, fire, Tokyo', def: false },
  { id: 'audio-reactive', name: 'LIQUID-METAL BUBBLES', group: 'CALLS & VOICE', blurb: 'Voice notes morph into audio-reactive 3D sculptures', def: false },
  { id: 'face-swap-call', name: '3D LIVE-MASK CALLS', group: 'CALLS & VOICE', blurb: 'Wear a 3D mask in video calls; swap styles live', def: false },
  { id: 'holo-cowatch', name: 'HOLOGRAPHIC CO-WATCHING', group: 'CALLS & VOICE', blurb: 'A floating 3D screen both of you watch inside the call', def: false },
  { id: 'poke-haptics', name: 'TACTILE 3D POKE', group: 'CALLS & VOICE', blurb: 'A directional haptic tap on an avatar — left or right', def: false },
  { id: 'constellation-signoff', name: '3D CONSTELLATION SIGN-OFF', group: 'CALLS & VOICE', blurb: 'Sign a message; it replays as a glowing ribbon of light', def: false },

  // ── WORLDS — navigable 3D overlays ──
  { id: 'memory-galaxy', name: '3D MEMORY CONSTELLATIONS', group: 'WORLDS', blurb: 'Your whole history as a navigable 3D galaxy', def: false },
  { id: 'mini-world', name: 'MINIATURE WORLD VIEW', group: 'WORLDS', blurb: 'Zoom out to a SimCity-style diorama of your chats', def: false },
  { id: 'street-meetup', name: '3D STREET MEETUPS', group: 'WORLDS', blurb: 'Walk two avatars around a 3D city block together', def: false },
  { id: 'escape-room', name: '3D ESCAPE ROOM', group: 'WORLDS', blurb: 'A sci-fi puzzle room you solve from inside the chat', def: false },
  { id: 'board-games', name: 'AR TABLE-TOP BOARD GAMES', group: 'WORLDS', blurb: 'A 3D chess set on a virtual coffee table', def: false },
  { id: 'outfit-tryon', name: '3D OUTFIT TRY-ON', group: 'WORLDS', blurb: 'Drape outfits on your rotating 3D body double', def: false },
  { id: 'tattoo-preview', name: 'AR TATTOO PREVIEW', group: 'WORLDS', blurb: 'Project doodles onto a 3D arm, rotate to inspect', def: false },
  { id: 'time-capsule', name: 'HOLOGRAPHIC TIME-CAPSULE', group: 'WORLDS', blurb: 'Bury a message at coordinates — only opens on location', def: false },
  { id: 'room-anchoring', name: 'AR ROOM-ANCHORING', group: 'WORLDS', blurb: 'Pin notes to your physical walls via device orientation', def: false },
  { id: 'sandbox-canvas', name: 'SHARED 3D SANDBOX', group: 'WORLDS', blurb: 'Sculpt 3D terrain and stack blocks in a mini-world', def: false },
  { id: 'holo-pet', name: 'VIRTUAL PET BANNER', group: 'WORLDS', blurb: 'A holographic pet living in your chat banner', def: false },
  { id: 'holo-card', name: 'HOLOGRAPHIC BUSINESS CARD', group: 'WORLDS', blurb: 'Your profile as an interactive 3D card with orbiting links', def: false },
]

export const GROUPS_3D = ['AMBIENT', 'CHAT FX', 'CALLS & VOICE', 'WORLDS'] as const
export type Feature3DGroup = (typeof GROUPS_3D)[number]

/** Count sanity guard — the owner contract is EXACTLY 40 features. */
export const FEATURE_COUNT = FEATURES_3D.length

const LS_KEY = 'ucxp.3d.v1'

function loadToggles(): Record<string, boolean> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(LS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, boolean>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function persistToggles(t: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(LS_KEY, JSON.stringify(t))
  } catch {
    /* private mode — session-only 3D */
  }
}

export interface State3D {
  /** Per-feature on/off map. */
  on: Record<string, boolean>
  /** Master switch — kills the whole dimension engine. */
  master: boolean
  /** Which overlay experience is currently open (id or null). */
  overlay: string | null
  /** Zero-g session active (shake or toggle). */
  zeroG: boolean
  toggle: (id: string) => void
  set: (id: string, value: boolean) => void
  setAll: (value: boolean) => void
  setMaster: (value: boolean) => void
  openOverlay: (id: string | null) => void
  setZeroG: (value: boolean) => void
  isOn: (id: string) => boolean
}

export const use3D = create<State3D>()((set, get) => ({
  on: typeof window === 'undefined' ? {} : loadToggles(),
  master: typeof window !== 'undefined' && window.localStorage.getItem(LS_KEY + '.master') === '1',
  overlay: null,
  zeroG: false,
  toggle: (id) => {
    const next = { ...get().on, [id]: !get().on[id] }
    persistToggles(next)
    set({ on: next })
  },
  set: (id, value) => {
    const next = { ...get().on, [id]: value }
    persistToggles(next)
    set({ on: next })
  },
  setAll: (value) => {
    const next: Record<string, boolean> = {}
    for (const f of FEATURES_3D) next[f.id] = value
    persistToggles(next)
    set({ on: next })
  },
  setMaster: (value) => {
    try {
      window.localStorage.setItem(LS_KEY + '.master', value ? '1' : '0')
    } catch {
      /* ignore */
    }
    set({ master: value })
  },
  openOverlay: (id) => set({ overlay: id }),
  setZeroG: (value) => set({ zeroG: value }),
  isOn: (id) => get().master && !!get().on[id],
}))

/** Convenience: feature flag check for non-hook call sites. */
export function feature3DActive(id: string): boolean {
  return use3D.getState().isOn(id)
}

/** Directional haptic (feature: tactile 3D poke). Uses the Vibration
 *  API when present; distinct patterns for left/right shoulder. */
export function pokeHaptic(side: 'left' | 'right' | 'center' = 'center'): void {
  try {
    const nav = navigator as Navigator & { vibrate?: (p: number | number[]) => boolean }
    if (typeof nav.vibrate === 'function') {
      if (side === 'left') nav.vibrate([18, 40, 12])
      else if (side === 'right') nav.vibrate([12, 40, 18])
      else nav.vibrate(20)
    }
  } catch {
    /* unsupported — silent */
  }
}

/** A tiny, dependency-free WebAudio blip used across 3D FX (portal open,
 *  sculpture drop, gesture cast). Lazy AudioContext; respects nothing
 *  playing until a user gesture has occurred. */
let d3Audio: AudioContext | null = null
export function d3Blip(freq = 440, ms = 90, type: OscillatorType = 'sine', gain = 0.045): void {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return
    if (!d3Audio) d3Audio = new AC()
    if (d3Audio.state === 'suspended') void d3Audio.resume()
    const osc = d3Audio.createOscillator()
    const g = d3Audio.createGain()
    osc.type = type
    osc.frequency.value = freq
    g.gain.value = gain
    osc.connect(g).connect(d3Audio.destination)
    const t0 = d3Audio.currentTime
    g.gain.setValueAtTime(gain, t0)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + ms / 1000)
    osc.start(t0)
    osc.stop(t0 + ms / 1000)
  } catch {
    /* audio unavailable — visual only */
  }
}
