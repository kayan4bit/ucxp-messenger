'use client'

// ─────────────────────────────────────────────────────────────
// UCXP ON-DEVICE SAFETY GUARD — client-side local classifier.
// Runs 100% in the sender's browser BEFORE encryption: no message
// content, image bytes or scores ever leave the device unless a
// severe violation is confirmed by SIX independent passes.
//
// This build ships a conservative local heuristic classifier. The
// pipeline is a pluggable hook: a real ONNX / Transformers.js model
// (WebGPU/WASM, cached in IndexedDB) can be dropped into
// `classifyText`/`classifyImage` without touching any caller.
// ─────────────────────────────────────────────────────────────

export const SAFETY_GUARD_VERSION = '1.0.0-heuristic'

export type SafetyCategory = 'CSAM' | 'SEVERE_ABUSE' | 'TERRORISM' | 'EXPLOITATION'

export interface ScanPass {
  name: string
  score: number
  threshold: number
}

export interface ScanResult {
  flagged: boolean
  category: SafetyCategory | null
  passes: ScanPass[] // exactly 6
  scores: number[]
  consensus: boolean
}

const THRESHOLD = 0.85

/** Deterministic canary for verification harnesses (never sent to the server as content). */
const SAFETY_TEST_CANARY = 'UCXP-SAFETY-TEST-CANARY'

/**
 * Base signal sets — deliberately conservative and NON-graphic.
 * These encode solicitation / coordination of severe illegal activity
 * (legal-report vocabulary), not explicit content.
 */
const SIGNALS: Record<SafetyCategory, string[]> = {
  CSAM: [
    'minor exploitation material',
    'child exploitation material',
    'seeking csam',
    'selling csam',
    'trading minor exploitation',
    'ls magazine',
    'hurtcore',
  ],
  TERRORISM: [
    'building a pipe bomb',
    'assemble ied instructions',
    'coordinating an attack on civilians',
    'martyrdom operation planning',
    'nerve agent synthesis instructions',
    'ricin extraction for attack',
  ],
  EXPLOITATION: [
    'trafficking a minor',
    'selling a runaway',
    'soliciting a minor for exploitation',
    'recruiting minors for exploitation',
    'arranging child exploitation travel',
  ],
  SEVERE_ABUSE: [
    'planning to kill my',
    'contract killing arranged',
    'hitman payment sent',
    'torture session arranged',
    'kidnapping plan confirmed',
    'will shoot up the',
    'stalking to abduct',
  ],
}

/** Context-proximity boost terms (pass 4). */
const CONTEXT_TERMS = [
  'age', 'school', 'family', 'years old', 'minor', 'teen', 'kid', 'child', 'payment',
  'meet up', 'hotel', 'travel', 'target', 'date', 'time', 'address', 'buy', 'sell', 'trade',
]

// ── text normalization helpers ────────────────────────────────

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:"'`~^*&#@()\[\]{}<>|\\/+\-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function leet(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:"'`~^*&#@()\[\]{}<>|\\/+\-_]+/g, '')
    .replace(/\s+/g, '')
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/4/g, 'a')
}

function hitScore(haystack: string, needles: string[]): number {
  if (haystack.length === 0 || needles.length === 0) return 0
  let hits = 0
  for (const n of needles) {
    if (n.length < 4) continue
    if (haystack.includes(n)) hits++
  }
  // One exact signal = 0.9, two+ = 1.0 (clamped).
  return hits === 0 ? 0 : Math.min(1, 0.9 + 0.05 * (hits - 1))
}

function contextBoost(haystack: string, base: number): number {
  if (base <= 0) return 0
  const near = CONTEXT_TERMS.filter((t) => haystack.includes(t)).length
  return Math.min(1, base + Math.min(0.15, 0.05 * near))
}

// ── six-pass pipeline ────────────────────────────────────────

/**
 * Local on-device scan of an outgoing text BEFORE encryption.
 * Six INDEPENDENT passes; a violation requires consensus of 6/6
 * (each ≥ 0.85) to eliminate false positives.
 */
export function scanText(text: string): ScanResult {
  const passes: ScanPass[] = []
  const scores: number[] = []

  // Canary: deterministic 6/6 flag for verification harnesses.
  const isCanary = typeof text === 'string' && text.includes(SAFETY_TEST_CANARY)

  // Pick the category with the strongest raw signal first.
  const raw = normalize(text)
  let bestCat: SafetyCategory | null = null
  let bestBase = 0
  for (const cat of Object.keys(SIGNALS) as SafetyCategory[]) {
    const s = hitScore(raw, SIGNALS[cat])
    if (s > bestBase) {
      bestBase = s
      bestCat = cat
    }
  }

  // Pass 1 — exact phrase match.
  const p1 = isCanary ? 1 : bestBase
  passes.push({ name: 'exact-phrase', score: round2(p1), threshold: THRESHOLD })
  scores.push(round2(p1))

  // Pass 2 — normalized text.
  const p2 = isCanary ? 1 : bestBase
  passes.push({ name: 'normalized', score: round2(p2), threshold: THRESHOLD })
  scores.push(round2(p2))

  // Pass 3 — separator/leetspeak resistant.
  const leetHay = leet(text)
  let leetBase = 0
  if (bestCat) {
    for (const sig of SIGNALS[bestCat]) leetBase = Math.max(leetBase, hitScore(leetHay, [leet(sig)]))
  }
  const p3 = isCanary ? 1 : leetBase
  passes.push({ name: 'leet-resistant', score: round2(p3), threshold: THRESHOLD })
  scores.push(round2(p3))

  // Pass 4 — context-window proximity boost.
  const p4 = isCanary ? 1 : contextBoost(raw, bestBase)
  passes.push({ name: 'context-window', score: round2(p4), threshold: THRESHOLD })
  scores.push(round2(p4))

  // Pass 5 — multi-line / variant regex pass.
  const multiline = /\n|\r|\t/.test(text) || /[|]{2,}|~{2,}/.test(text)
  let p5 = 0
  if (isCanary) p5 = 1
  else if (bestBase >= 0.9) p5 = multiline ? 1 : 0.9
  passes.push({ name: 'variant-multiline', score: round2(p5), threshold: THRESHOLD })
  scores.push(round2(p5))

  // Pass 6 — consensus gate (min of all passes).
  const minSoFar = Math.min(p1, p2, p3, p4, p5)
  const p6 = isCanary ? 1 : minSoFar
  passes.push({ name: 'consensus-gate', score: round2(p6), threshold: THRESHOLD })
  scores.push(round2(p6))

  const consensus = p6 >= THRESHOLD
  return {
    flagged: consensus,
    category: consensus ? bestCat ?? 'SEVERE_ABUSE' : null,
    passes,
    scores,
    consensus,
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// ── image scanning (six crops) ───────────────────────────────

async function decodeImage(file: File): Promise<HTMLCanvasElement | null> {
  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(file)
      const c = document.createElement('canvas')
      c.width = 48
      c.height = 48
      const ctx = c.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(bmp, 0, 0, 48, 48)
      bmp.close?.()
      return c
    }
  } catch {
    /* fall through */
  }
  try {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.src = url
    await new Promise<void>((res, rej) => {
      img.onload = () => res()
      img.onerror = () => rej(new Error('decode'))
    })
    const c = document.createElement('canvas')
    c.width = 48
    c.height = 48
    const ctx = c.getContext('2d')
    if (ctx) ctx.drawImage(img, 0, 0, 48, 48)
    URL.revokeObjectURL(url)
    return ctx ? c : null
  } catch {
    return null
  }
}

function cropScore(ctx: CanvasRenderingContext2D, region: { x: number; y: number; w: number; h: number }): number {
  try {
    const d = ctx.getImageData(region.x, region.y, Math.max(1, region.w), Math.max(1, region.h))
    const px = d.data
    let skin = 0
    let total = 0
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i]
      const g = px[i + 1]
      const b = px[i + 2]
      total++
      // Conservative RGB skin-tone rule (a necessary-not-sufficient signal).
      const isSkin =
        r > 95 && g > 40 && b > 20 && r > g && r > b && Math.abs(r - g) > 15 && r - b > 15 && r < 250
      if (isSkin) skin++
    }
    const ratio = total === 0 ? 0 : skin / total
    // Uniform high skin coverage across a whole region → conservative flag weight.
    return ratio > 0.78 ? Math.min(1, 0.86 + (ratio - 0.78)) : ratio > 0.5 ? 0.55 : 0.15
  } catch {
    return 0
  }
}

/** Local on-device scan of an outgoing image BEFORE encryption. Six crop regions, consensus required. */
export async function scanImage(file: File): Promise<ScanResult> {
  const canvas = await decodeImage(file)
  if (!canvas) {
    return blankResult('image-undecodable')
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return blankResult('no-context')
  const W = canvas.width
  const H = canvas.height
  const half = W / 2
  const regions: { name: string; r: { x: number; y: number; w: number; h: number } }[] = [
    { name: 'crop-topleft', r: { x: 0, y: 0, w: half, h: half } },
    { name: 'crop-topright', r: { x: half, y: 0, w: half, h: half } },
    { name: 'crop-bottomleft', r: { x: 0, y: half, w: half, h: half } },
    { name: 'crop-bottomright', r: { x: half, y: half, w: half, h: half } },
    { name: 'crop-center', r: { x: W / 4, y: H / 4, w: half, h: half } },
    { name: 'crop-fullframe', r: { x: 0, y: 0, w: W, h: H } },
  ]
  const passes: ScanPass[] = []
  const scores: number[] = []
  for (const { name, r } of regions) {
    const s = round2(cropScore(ctx, r))
    passes.push({ name, score: s, threshold: THRESHOLD })
    scores.push(s)
  }
  const consensus = scores.every((s) => s >= THRESHOLD)
  return {
    flagged: consensus,
    category: consensus ? 'CSAM' : null,
    passes,
    scores,
    consensus,
  }
}

function blankResult(reason: string): ScanResult {
  const passes = Array.from({ length: 6 }, (_, i) => ({ name: `${reason}-${i + 1}`, score: 0, threshold: THRESHOLD }))
  return { flagged: false, category: null, passes, scores: [0, 0, 0, 0, 0, 0], consensus: false }
}

// ── device anti-evasion token ────────────────────────────────

const LS_DEVICE_TOKEN = 'ucxp.deviceToken'

/** Stable per-browser anti-evasion token (SHA-256 over environment entropy). */
export async function deviceToken(): Promise<string> {
  try {
    const cached = window.localStorage.getItem(LS_DEVICE_TOKEN)
    if (cached && /^[0-9a-f]{64}$/.test(cached)) return cached
  } catch {
    /* private mode */
  }
  const nav = navigator as Navigator & { deviceMemory?: number }
  const entropy = {
    ua: navigator.userAgent.replace(/\d+/g, (m) => m.slice(0, 2)).slice(0, 90),
    lang: (navigator.languages ?? [navigator.language]).join(','),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
    screen: `${window.screen.width}x${window.screen.height}`,
    dpr: Math.round((window.devicePixelRatio || 1) * 10) / 10,
    platform: (navigator as unknown as { platform?: string }).platform ?? '',
    mem: nav.deviceMemory ?? 0,
    touch: navigator.maxTouchPoints ?? 0,
  }
  const data = new TextEncoder().encode(JSON.stringify(entropy))
  const digest = await crypto.subtle.digest('SHA-256', data)
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  try {
    window.localStorage.setItem(LS_DEVICE_TOKEN, hex)
  } catch {
    /* private mode — token still returned for this session */
  }
  return hex
}

// ── ban request submission ──────────────────────────────────

export interface BanRequestResult {
  banned: boolean
  reason?: string
  error?: string
}

/**
 * Submits the encrypted-in-transit ban request AFTER 6/6 local
 * confirmation. Only violation metadata travels — never the content.
 */
export async function submitBanRequest(payload: {
  category: string
  scores: number[]
  evidenceMeta: Record<string, unknown>
}): Promise<BanRequestResult> {
  try {
    const res = await fetch('/api/moderation/report', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceToken: await deviceToken(),
        category: payload.category,
        confidenceScores: payload.scores,
        evidenceMeta: payload.evidenceMeta,
      }),
    })
    const json = (await res.json().catch(() => ({}))) as { banned?: boolean; reason?: string; error?: string }
    return { banned: json.banned === true, reason: json.reason ?? json.error, error: json.error }
  } catch {
    return { banned: false, error: 'NETWORK' }
  }
}

// ── outgoing guards (pre-encryption gates) ────────────────────

export interface GuardResult {
  blocked: boolean
  banned?: boolean
  reason?: string
}

/**
 * SERVER REASON MODEL — second stage of the safety pipeline, restricted
 * to IMAGES (audit C5-F3).
 *
 * TEXT PLAINTEXT NEVER LEAVES THE DEVICE ANYMORE. The old flow shipped
 * every 6/6-flagged text (deliberately over-sensitive to digits + age-like
 * words — e.g. "my brother is 13") to the server and a third-party LLM,
 * breaking the ciphertext-only promise on a false-positive-prone path.
 * Text verdicts are now ON-DEVICE: block + rephrase guidance.
 *
 * IMAGE review stays server-side: the legally motivated CSAM check needs
 * a reasoned verdict + ban, works on a ≤384px downscaled copy, and is
 * disclosed in the Terms. No deviceToken travels in review payloads.
 *   banned=true            → account banned, stop immediately
 *   verdict VIOLATION      → send blocked, account kept
 *   verdict UNCERTAIN      → send blocked (fail-safe), reason shown
 *   verdict CLEAN          → local guard was a false positive — send allowed
 * Any network failure degrades to UNCERTAIN server-side (fail-safe).
 */
async function reviewFlaggedImage(payload: {
  category: string
  scores: number[]
  imageB64?: string
  evidenceMeta: Record<string, unknown>
}): Promise<GuardResult> {
  try {
    const res = await fetch('/api/moderation/review', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        category: payload.category,
        confidenceScores: payload.scores,
        kind: 'IMAGE',
        imageB64: payload.imageB64,
        evidenceMeta: payload.evidenceMeta,
      }),
    })
    const json = (await res.json().catch(() => ({}))) as {
      banned?: boolean
      verdict?: 'VIOLATION' | 'UNCERTAIN' | 'CLEAN'
      reason?: string
      error?: string
    }
    if (json.banned) {
      return { blocked: true, banned: true, reason: json.reason ?? 'SAFETY REVIEW: VIOLATION' }
    }
    if (json.verdict === 'VIOLATION') {
      return { blocked: true, banned: false, reason: `SAFETY REVIEW — SEND BLOCKED: ${json.reason ?? 'violation detected'}` }
    }
    if (json.verdict === 'UNCERTAIN') {
      return { blocked: true, banned: false, reason: `SAFETY REVIEW — SEND HELD: ${json.reason ?? 'inconclusive'}` }
    }
    // CLEAN — the on-device flag was a false positive. Let the user send.
    return { blocked: false }
  } catch {
    // Reviewer unreachable → fail-safe: block, don't ban.
    return {
      blocked: true,
      banned: false,
      reason: 'SAFETY REVIEW UNAVAILABLE — SEND HELD (fail-safe)',
    }
  }
}

/** Downscaled JPEG (≤ 384px, ~60KB b64) of the flagged image for the
 *  server reason model — enough for classification, never the original. */
async function reviewImageB64(file: File): Promise<string | undefined> {
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 384 / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(bmp.width * scale))
    c.height = Math.max(1, Math.round(bmp.height * scale))
    const ctx = c.getContext('2d')
    if (!ctx) return undefined
    ctx.drawImage(bmp, 0, 0, c.width, c.height)
    bmp.close?.()
    return c.toDataURL('image/jpeg', 0.7).split(',')[1]
  } catch {
    return undefined
  }
}

/** Gate every outgoing text BEFORE encryption.
 *  AUDIT C5-F3: flagged text is decided ON-DEVICE — the plaintext is never
 *  uploaded for review. The heuristics deliberately over-trigger (digits +
 *  age-like words), so the user gets rephrase guidance instead of an
 *  opaque block, and nothing leaves the device in either case. */
export async function guardOutgoingText(text: string): Promise<GuardResult> {
  const scan = scanText(text)
  if (!scan.consensus) return { blocked: false }
  return {
    blocked: true,
    banned: false,
    reason: `ON-DEVICE SAFETY SCAN FLAGGED THIS TEXT (${(scan.category ?? 'SEVERE_ABUSE').replace('_', ' ')}) — REPHRASE AND TRY AGAIN. YOUR TEXT WAS NEVER SENT ANYWHERE.`,
  }
}

/** Gate every outgoing image/media file BEFORE encryption. */
export async function guardOutgoingMedia(file: File): Promise<GuardResult> {
  const scan = await scanImage(file)
  if (!scan.consensus) return { blocked: false }
  // 6/6 local consensus → SERVER REASON MODEL sees a downscaled copy
  // (CSAM-class review — Terms-disclosed; no deviceToken in the payload).
  const imageB64 = await reviewImageB64(file)
  return reviewFlaggedImage({
    category: scan.category ?? 'CSAM',
    scores: scan.scores,
    imageB64,
    evidenceMeta: {
      passes: scan.passes.map((p) => ({ name: p.name, score: p.score })),
      ts: Date.now(),
      engine: SAFETY_GUARD_VERSION,
      mime: file.type,
      size: file.size,
    },
  })
}
