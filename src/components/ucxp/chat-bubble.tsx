'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — message bubble (Apple×Google design).
// Renders decrypted plaintext only; ciphertext/iv stay opaque.
// Outgoing = accent fill (white text), incoming = soft surface.
// WhatsApp-style reply quotes + swipe-less reply action button.
// TTL bubbles carry a live decay bar.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { format } from 'date-fns'
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCheck,
  Clock,
  Coins,
  Dices,
  Download,
  Droplets,
  EyeOff,
  FileText,
  Flame,
  Lock,
  Mic,
  Play,
  Reply,
  Trash2,
  Unlock,
  Wallet,
} from 'lucide-react'
import type { ConversationType, MessageDTO } from '@/lib/contracts'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { useLightbox } from '@/lib/lightbox-store'
import {
  decryptFileStream,
  formatBytes,
} from '@/lib/e2ee/file-crypto'
import { DotSpinner, ErAvatar, ErkBadge, NDotText } from './primitives'

/** WCAG relative luminance of a #rrggbb hex — decides ink color on top of
 *  the sender's accent fill (audit C2-F2): LIGHT accents (yellow, lime…)
 *  get near-black text, DARK accents keep white. Threshold 0.45. */
function textOnAccent(hex: string): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!m) return '#ffffff'
  const v = parseInt(m[1], 16)
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  const L =
    0.2126 * lin((v >> 16) & 255) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255)
  return L > 0.45 ? '#0a0a0a' : '#ffffff'
}

interface ImageMeta {
  caption?: string
  mime?: string
  name?: string
  /** VIEW-ONCE flag (set in the encrypted envelope by the sender). */
  viewOnce?: boolean
}

function parseImageMeta(plaintext: string | null | undefined): ImageMeta | null {
  if (typeof plaintext !== 'string' || plaintext.length === 0) return null
  try {
    return JSON.parse(plaintext) as ImageMeta
  } catch {
    return null
  }
}

/** FILE envelope metadata — mirrors the IMAGE envelope shape, plus the file's chunk-IV base. */
interface FileMeta {
  t?: string
  name?: string
  size?: number
  mime?: string
  iv?: string
  /** GROUP room-session version the media bytes were sealed under (kv pin). */
  kv?: number
  /** Voice-note envelope extras. */
  durationMs?: number
  wave?: number[]
}

function parseFileMeta(plaintext: string | null | undefined, kind: MessageDTO['kind']): FileMeta | null {
  if (typeof plaintext !== 'string' || plaintext.length === 0) return null
  try {
    const obj = JSON.parse(plaintext) as FileMeta
    if (kind === 'FILE') return obj
    if (obj && obj.t === 'file') return obj
    return null
  } catch {
    return null
  }
}

// ── SUPER-APP WAVE sealed payloads (plaintext JSON, `t`-discriminated) ──

interface InkPayload {
  t: 'ink'
  text: string
}

interface CapsulePayload {
  t: 'capsule'
  text: string
  unlockAt: string
}

interface BurnPayload {
  t: 'burn'
  text: string
}

interface PollPayload {
  t: 'poll'
  qid: string
  question: string
  options: string[]
}

interface RollPayload {
  t: 'roll'
  game: 'coin' | 'dice'
  sides: number
  value: number
  salt: string
  commit: string
}

interface IouPayload {
  t: 'iou'
  uid?: string
  op: 'add' | 'settle'
  amountCents: number
  currency?: string
  who: 'me' | 'them'
  note?: string
}

/** Tolerant sealed-payload parser: JSON.parse + `{t}` discriminator check. */
function parseKindPayload<T extends { t: string }>(
  plaintext: string | null | undefined,
  t: T['t'],
): T | null {
  if (typeof plaintext !== 'string' || plaintext.length === 0) return null
  try {
    const obj = JSON.parse(plaintext) as { t?: string }
    if (!obj || typeof obj !== 'object' || obj.t !== t) return null
    return obj as unknown as T
  } catch {
    return null
  }
}

/** 'HH:MM:SS' — '2D 03:04:05' once the countdown runs past one day. */
function formatCapsuleRemain(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(total / 86400)
  const h = Math.floor((total % 86400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const two = (n: number) => String(n).padStart(2, '0')
  return d > 0 ? `${d}D ${two(h)}:${two(m)}:${two(s)}` : `${two(h)}:${two(m)}:${two(s)}`
}

// BURN melt ledger — client-local, per user: messageId → 1 (melted). A
// reload NEVER resurrects melted text from the server ciphertext.
function readMeltedMap(userId: string | null | undefined): Record<string, number> {
  if (!userId || typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(`erkama.melted.${userId}`)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {}
  } catch {
    return {}
  }
}

function writeMelted(userId: string | null | undefined, messageId: string): void {
  if (!userId || typeof window === 'undefined') return
  try {
    const map = readMeltedMap(userId)
    map[messageId] = 1
    window.localStorage.setItem(`erkama.melted.${userId}`, JSON.stringify(map))
  } catch {
    /* private mode — melt lives in memory only */
  }
}

/** Melt countdown for incoming BURN messages (seconds after first reveal). */
const BURN_MELT_SECONDS = 10

/** ≤ 8 MB: try the store's inline media decrypt path (JSON MediaDTO) first. */
const INLINE_SMALL_FILE_BYTES = 8 * 1024 * 1024

// ── E2EE VOICE NOTE PLAYER (WhatsApp-style) ──────────────────
// Voice notes ride kind FILE with a sealed {t:'voice'} envelope. They now
// render as a real playable bubble — tap-to-play, waveform, duration,
// speed toggle — instead of a generic file-download card. The audio bytes
// ride the same decrypt path as images (loadMediaUrl → MediaDTO →
// decryptBytes with the kv-pinned session key).
function VoiceBody({
  message,
  meta,
  filled,
  onDownload,
  dlBusy,
}: {
  message: MessageDTO
  meta: FileMeta | null
  filled: boolean
  onDownload: () => void
  dlBusy: boolean
}) {
  const { t } = useI18n()
  const [url, setUrl] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const [playing, setPlaying] = React.useState(false)
  const [pos, setPos] = React.useState(0)
  const [rate, setRate] = React.useState(1)
  const audioRef = React.useRef<HTMLAudioElement | null>(null)
  const waveRef = React.useRef<HTMLDivElement | null>(null)

  const durationMs = Math.max(0, meta?.durationMs ?? 0)
  const wave = (meta?.wave ?? []).slice(0, 48)

  const playEl = async (el: HTMLAudioElement | null) => {
    if (!el) return
    try {
      el.playbackRate = rate
      await el.play()
      setPlaying(true)
    } catch {
      setPlaying(false)
    }
  }

  const toggle = async () => {
    if (playing) {
      audioRef.current?.pause()
      setPlaying(false)
      return
    }
    let target = url
    if (!target) {
      // C3-F19 — a tap while `failed` RE-ATTEMPTS the decrypt (failed only
      // parked the player; it never disabled it permanently).
      setLoading(true)
      setFailed(false)
      try {
        const u = await useErkama.getState().loadMediaUrl(message.id)
        if (u) {
          target = u
          setUrl(u)
        } else {
          setFailed(true)
        }
      } catch {
        setFailed(true)
      } finally {
        setLoading(false)
      }
    }
    if (!target) return
    // The <audio> element mounts one render after setUrl — wait a frame,
    // then start playback from the freshly-mounted ref.
    requestAnimationFrame(() => void playEl(audioRef.current))
  }

  // C3-F18 — map a click/keyboard position on the waveform to a seek.
  const seekToMs = (ms: number) => {
    const audio = audioRef.current
    if (!audio || durationMs <= 0) return
    const clamped = Math.min(durationMs, Math.max(0, ms))
    audio.currentTime = clamped / 1000
    setPos(clamped)
  }

  const seekFromPointer = (clientX: number) => {
    const el = waveRef.current
    if (!el || durationMs <= 0) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    seekToMs(frac * durationMs)
  }

  const onWaveKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      seekToMs(pos - 2000)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      seekToMs(pos + 2000)
    }
  }

  const cycleRate = () => {
    const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1
    setRate(next)
    if (audioRef.current) audioRef.current.playbackRate = next
  }

  const fmt = (ms: number) => {
    const s = Math.max(0, Math.round(ms / 1000))
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  }

  const shownDuration = durationMs > 0 ? fmt(durationMs) : 'voice'

  return (
    <div className="w-full min-w-0 max-w-full sm:min-w-[260px]">
      <div
        className={`flex items-center gap-2.5 rounded-xl p-2.5 ${
          filled ? 'bg-black/20' : 'bg-erk/8'
        }`}
      >
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={loading}
          aria-label={playing ? t('voice.pause') : t('voice.play')}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all active:scale-95 ${
            filled ? 'bg-white/20 text-white hover:bg-white/30' : 'bg-erk/12 text-erk-fg hover:bg-erk/20'
          } disabled:cursor-wait disabled:opacity-70`}
        >
          {loading ? (
            <DotSpinner className={filled ? 'text-white' : 'text-erk'} />
          ) : playing ? (
            <span aria-hidden className="flex items-end gap-[3px]">
              <span className="h-[11px] w-[3.5px] rounded-full bg-current" />
              <span className="h-[11px] w-[3.5px] rounded-full bg-current" />
            </span>
          ) : (
            <Play size={18} className="ml-0.5" aria-hidden />
          )}
        </button>
        <div className="min-w-0 flex-1">
          {/* waveform — progress fills the played portion. C3-F18: the strip
              is an interactive seek slider (click x → currentTime, ←/→ ±2s). */}
          <div
            ref={waveRef}
            role="slider"
            aria-label="SEEK VOICE NOTE"
            aria-valuemin={0}
            aria-valuemax={durationMs}
            aria-valuenow={Math.round(pos)}
            tabIndex={0}
            onClick={(e) => seekFromPointer(e.clientX)}
            onKeyDown={onWaveKeyDown}
            className="flex h-7 cursor-pointer items-center gap-[2.5px] outline-none focus-visible:ring-1 focus-visible:ring-erk-red"
          >
            {(() => {
              const bars = wave.length > 0 ? wave : Array.from({ length: 28 }, () => 30)
              const progress = durationMs > 0 ? Math.min(1, Math.max(0, pos / durationMs)) : 0
              return bars.map((h, i) => {
                const played = bars.length > 0 && i / bars.length <= progress
                return (
                  <span
                    key={i}
                    className={`w-[3px] shrink-0 rounded-full transition-colors ${
                      played ? 'bg-erk-red' : filled ? 'bg-white/45' : 'bg-erk-dim/50'
                    }`}
                    style={{ height: `${Math.max(12, Math.min(100, h)) * 0.26}px` }}
                  />
                )
              })
            })()}
          </div>
          <div className="mt-0.5 flex items-center gap-2">
            <span className={`text-[11px] font-semibold ${filled ? 'text-white/85' : 'text-erk-dim'}`}>
              {shownDuration}
            </span>
            <button
              type="button"
              onClick={cycleRate}
              title={t('voice.speed')}
              aria-label={t('voice.speed')}
              className={`rounded-full px-1.5 py-px text-[10px] font-bold ${
                filled ? 'bg-white/20 text-white' : 'bg-erk/12 text-erk'
              }`}
            >
              {rate}x
            </button>
            <Mic size={12} className={filled ? 'text-white/60' : 'text-erk-dim/70'} aria-hidden />
          </div>
        </div>
        <button
          type="button"
          onClick={onDownload}
          disabled={dlBusy}
          title={t('bubble.downloadDecrypt')}
          aria-label={t('bubble.downloadDecrypt')}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
            filled ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-erk/10 text-erk-dim hover:bg-erk/20 hover:text-erk'
          } disabled:cursor-wait`}
        >
          <Download size={15} aria-hidden />
        </button>
      </div>
      {url ? (
        <audio
          ref={audioRef}
          src={url}
          preload="none"
          onEnded={() => {
            setPlaying(false)
            setPos(durationMs)
          }}
          onTimeUpdate={(e) => setPos(e.currentTarget.currentTime * 1000)}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
          className="hidden"
        />
      ) : null}
      {failed ? (
        <div className="mt-1.5 flex items-center gap-2 text-[11px] font-semibold text-erk-red">
          <span>{t('bubble.mediaFailed')}</span>
          <button
            type="button"
            onClick={() => void toggle()}
            disabled={loading}
            className="font-ndot rounded-full border border-erk-red/50 px-2 py-0.5 text-[9px] tracking-[0.14em] text-erk-red transition-colors hover:bg-erk-red/10 disabled:cursor-wait disabled:opacity-60"
          >
            RETRY
          </button>
        </div>
      ) : null}
    </div>
  )
}

// PERF (audit F-10): the bubble is memoized — every keystroke in the
// composer used to re-render the ENTIRE visible thread. The comparator
// ignores the per-message callback closures (recreated each render but
// semantically bound to the same message id) and compares content only.
function ChatBubbleInner({
  message,
  plaintext,
  isOwn,
  senderName,
  senderAccent,
  senderAvatar,
  showSender,
  peerReadAt,
  convType,
  replyQuote,
  onReply,
  onDeleteEveryone,
  deleteArmed,
  onDeleteMe,
  deleteBusy,
  senderVerified = true,
  onRetryMessage,
  onContextMenu,
}: {
  message: MessageDTO
  plaintext: string | null | undefined
  isOwn: boolean
  senderName: string
  senderAccent: string
  senderAvatar?: string | null
  showSender: boolean
  peerReadAt: string | null
  convType: ConversationType
  /** Resolved quoted message (WhatsApp-style reply), null = normal message. */
  replyQuote?: { name: string; preview: string } | null
  /** Wire up the reply action (composer quote bar). */
  onReply?: () => void
  /** Delete for everyone — sender's own messages only (server retracts the row). */
  onDeleteEveryone?: () => void
  /** C3-F16 — delete-for-everyone arm is LIVE on this message ('TAP AGAIN TO CONFIRM'). */
  deleteArmed?: boolean
  /** Delete for me — client-local hide of this message on this device. */
  onDeleteMe?: () => void
  /** Retract in flight — disables the delete-for-everyone control. */
  deleteBusy?: boolean
  /** SECURITY (audit H-2): false = no Ed25519 sender signature on this
   *  message (legacy) — rendered with an UNVERIFIED SENDER chip so the
   *  recipient never silently trusts unattributed content. */
  senderVerified?: boolean
  /** OPTIMISTIC-ECHO WAVE — tap handler for a FAILED own message: the pane
   *  passes a stable callback that re-runs the full send pipeline. */
  onRetryMessage?: (messageId: string) => void
  /** LIQUID GLASS — right-click / long-press opens the floating glass
   *  message menu (Reply / Copy / Delete). The pane owns the menu state;
   *  the bubble only forwards the pointer event. */
  onContextMenu?: (e: React.MouseEvent) => void
}) {
  const { t } = useI18n()
  const myUserId = useErkama((s) => s.me?.id)
  const openLightbox = useLightbox((s) => s.open)
  // ── TTL live countdown ──
  const [now, setNow] = React.useState(() => Date.now())
  const hasTtl = !!message.ttlSeconds && !!message.expiresAt
  React.useEffect(() => {
    if (!hasTtl) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [hasTtl])

  const remaining = message.expiresAt
    ? Math.max(0, Math.ceil((new Date(message.expiresAt).getTime() - now) / 1000))
    : null
  const decayPct =
    hasTtl && remaining !== null && message.ttlSeconds
      ? Math.max(0, Math.min(100, (remaining / message.ttlSeconds) * 100))
      : 0

  // ── IMAGE media decryption ──
  const [url, setUrl] = React.useState<string | null>(null)
  const [mediaLoading, setMediaLoading] = React.useState(false)
  const [mediaFailed, setMediaFailed] = React.useState(false)
  // C3-F19 — attempt counter: bumping it re-runs the decrypt effect after a
  // failure (retry affordance under the failed image).
  const [mediaAttempt, setMediaAttempt] = React.useState(0)

  // ── VIEW-ONCE ── decrypted envelope may carry viewOnce:true. Until tapped,
  // the media is NEVER fetched/decrypted; after a single view the object URL
  // is revoked and the consumption marker persists locally (localStorage),
  // so a reload can never resurrect the image from the server ciphertext.
  const earlyMeta = message.kind === 'IMAGE' ? parseImageMeta(plaintext) : null
  const isViewOnce = earlyMeta?.viewOnce === true
  const viewOnceKey = `ucxp.viewonce.${message.id}`
  const [viewOnceConsumed, setViewOnceConsumed] = React.useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    try {
      return window.localStorage.getItem(viewOnceKey) === '1'
    } catch {
      return false
    }
  })
  const [viewOnceOpen, setViewOnceOpen] = React.useState(false)
  const [viewOnceCountdown, setViewOnceCountdown] = React.useState<number | null>(null)
  const viewOnceUrlRef = React.useRef<string | null>(null)

  const consumeViewOnce = () => {
    if (viewOnceUrlRef.current) {
      URL.revokeObjectURL(viewOnceUrlRef.current)
      viewOnceUrlRef.current = null
    }
    setUrl(null)
    setViewOnceOpen(false)
    setViewOnceCountdown(null)
    setViewOnceConsumed(true)
    try {
      window.localStorage.setItem(viewOnceKey, '1')
    } catch {
      /* private mode: in-memory only */
    }
  }

  // View-once auto-wipe countdown (one look, then memory zeroing).
  React.useEffect(() => {
    if (!viewOnceOpen) return
    setViewOnceCountdown(8)
    const timer = setInterval(() => {
      setViewOnceCountdown((c) => {
        if (c === null) return null
        if (c <= 1) {
          clearInterval(timer)
          consumeViewOnce()
          return null
        }
        return c - 1
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [viewOnceOpen])

  const openViewOnce = async () => {
    if (viewOnceConsumed || viewOnceOpen || mediaLoading) return
    setMediaLoading(true)
    setMediaFailed(false)
    try {
      const u = await useErkama.getState().loadMediaUrl(message.id)
      if (u) {
        viewOnceUrlRef.current = u
        setUrl(u)
        setViewOnceOpen(true)
      } else {
        setMediaFailed(true)
      }
    } finally {
      setMediaLoading(false)
    }
  }

  React.useEffect(() => {
    if (message.kind !== 'IMAGE' || !message.mediaId) return
    // Envelope still decrypting — WAIT: the decrypted payload decides whether
    // this is view-once media, which must never auto-load.
    if (plaintext === undefined) return
    // VIEW-ONCE: hold decryption until the user explicitly taps.
    if (isViewOnce) return
    let alive = true
    setMediaLoading(true)
    setMediaFailed(false)
    setUrl(null)
    useErkama
      .getState()
      .loadMediaUrl(message.id)
      .then((u) => {
        if (!alive) return
        if (u) setUrl(u)
        else setMediaFailed(true)
      })
      .finally(() => {
        if (alive) setMediaLoading(false)
      })
    return () => {
      alive = false
    }
  }, [message.kind, message.mediaId, message.id, isViewOnce, plaintext, mediaAttempt])

  // C3-F19 — second-chance image decrypt: reset failure and re-run.
  const retryMedia = () => {
    setMediaFailed(false)
    setMediaAttempt((n) => n + 1)
  }

  // ── FILE download + decrypt (5 GB disk-backed pipeline) ──
  const [dlPct, setDlPct] = React.useState<number | null>(null)
  const [dlFailed, setDlFailed] = React.useState(false)
  // BUGFIX (voice note download): the generic catch swallowed the REAL
  // reason (wrong session key / media deleted / unknown size) and showed a
  // bare "File decryption failed". The actual error is now surfaced so the
  // failure is actionable.
  const [dlError, setDlError] = React.useState<string | null>(null)
  const fileMeta = parseFileMeta(plaintext, message.kind)

  const downloadFile = async () => {
    const mediaId = message.mediaId
    if (!mediaId || dlPct !== null) return
    const meta = fileMeta
    const name = meta?.name ?? 'ucxp-file.bin'
    const mime = meta?.mime || 'application/octet-stream'
    const total = message.media?.size ?? meta?.size ?? 0
    setDlFailed(false)
    setDlError(null)
    setDlPct(0)
    try {
      let blob: Blob | null = null
      // ≤ 8 MB: reuse the store's inline media decrypt (api.media JSON → store
      // media key), mirroring the IMAGE flow — works for inline MediaDTO assets.
      if (total > 0 && total <= INLINE_SMALL_FILE_BYTES) {
        const inline = await useErkama.getState().loadMediaUrl(message.id).catch(() => null)
        if (inline) {
          const r = await fetch(inline)
          if (r.ok) blob = await r.blob()
        }
      }
      if (!blob) {
        // Disk-backed asset: raw encrypted byte stream + counter-style chunk
        // decrypt. Inline (JSON MediaDTO) assets are detected inside
        // decryptFileStream and decrypted through the DTO path (audit C1-F2
        // — voice notes were carved as stream bytes and "failed").
        const key = await useErkama.getState().resolveMediaKey(message.conversationId, meta?.kv)
        if (!key) {
          // AUDIT C3-F20: no key = no download. Saving raw ciphertext was
          // useless and confusing ("decryption failed" reports).
          throw new Error('NO DECRYPTION KEY — REOPEN THIS CHAT OR ASK A MEMBER TO RE-SEND')
        }
        blob = await decryptFileStream(
          `/api/media/${mediaId}`,
          key,
          meta?.iv ?? '',
          total,
          (done, t) => setDlPct(t > 0 ? Math.floor((done / t) * 100) : 0),
          undefined,
          mime,
        )
      }
      const objectUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = objectUrl
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
      setDlPct(null)
    } catch (err) {
      setDlPct(null)
      setDlFailed(true)
      setDlError(
        err instanceof Error && err.message
          ? err.message
          : 'UNKNOWN DECRYPT FAILURE',
      )
    }
  }

  // ── SYSTEM messages: centered quiet chip ──
  if (message.kind === 'SYSTEM') {
    return (
      <div className="erk-fade-up flex w-full justify-center px-6 py-1.5">
        <span className="rounded-full bg-erk/8 px-3 py-1 text-[11px] font-medium text-erk-dim">
          {typeof plaintext === 'string' && plaintext.length > 0 ? plaintext : t('bubble.systemEvent')}
        </span>
      </div>
    )
  }

  const meta = message.kind === 'IMAGE' ? parseImageMeta(plaintext) : null
  const isFile = message.kind === 'FILE' || (message.kind === 'IMAGE' && fileMeta !== null)
  const showViewOnceShield = isViewOnce && message.kind === 'IMAGE'
  const isRead = !!peerReadAt && message.createdAt <= peerReadAt
  // Outgoing bubbles are filled with the caller's accent; incoming are soft surfaces.
  const filled = isOwn && plaintext !== null
  // FIGMA look — plain TEXT outgoing bubbles use the soft ACCENT TINT
  // (.lg-bubble-out paints it from the theme token) with ink text;
  // special kinds (voice, ink, capsule…) keep the solid accent fill.
  const solidFill = filled && message.kind !== 'TEXT'

  const quote =
    replyQuote && message.replyToId ? (
      <div
        className={`mb-1.5 flex items-stretch overflow-hidden rounded-xl ${
          solidFill ? 'bg-black/20' : 'bg-erk/10'
        }`}
      >
        <span className="w-[3px] shrink-0" style={{ background: senderAccent }} aria-hidden />
        <span className="min-w-0 flex-1 px-2.5 py-1.5">
          <span
            className="block text-[11px] font-bold leading-tight"
            style={{ color: solidFill ? textOnAccent(senderAccent) : senderAccent }}
          >
            {replyQuote.name}
          </span>
          <span
            className={`block truncate text-[12px] leading-tight ${
              solidFill ? 'text-white/80' : 'text-erk-dim'
            }`}
          >
            {replyQuote.preview || t('bubble.encryptedMessage')}
          </span>
        </span>
      </div>
    ) : null

  let content: React.ReactNode
  if (plaintext === null) {
    content = (
      <div className="flex flex-col items-start gap-1.5">
        <span className="text-[13px] font-semibold text-erk-red">{t('bubble.undecryptable')}</span>
        <ErkBadge tone="red">E2EE · LOCKED</ErkBadge>
      </div>
    )
  } else if (plaintext === undefined) {
    content = (
      <span className={`text-[13px] ${filled ? 'text-white/70' : 'text-erk-dim'}`}>{t('bubble.decrypting')}</span>
    )
  } else if (isFile) {
    const dlBusy = dlPct !== null
    const isVoice = fileMeta?.t === 'voice'
    content = isVoice ? (
      <VoiceBody
        message={message}
        meta={fileMeta}
        filled={filled}
        onDownload={() => void downloadFile()}
        dlBusy={dlBusy}
      />
    ) : (
      <div className="w-full min-w-0 max-w-full sm:min-w-[240px]">
        <button
          type="button"
          onClick={() => void downloadFile()}
          disabled={dlBusy}
          title={t('bubble.downloadDecrypt')}
          aria-label={`${t('bubble.downloadDecrypt')} ${fileMeta?.name ?? ''}`}
          className={`flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition-all active:scale-[0.98] ${
            filled ? 'bg-black/20 hover:bg-black/30' : 'bg-erk/8 hover:bg-erk/14'
          } disabled:cursor-wait`}
        >
          <span
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
              filled ? 'bg-white/20 text-white' : 'bg-erk/12 text-erk-fg'
            }`}
          >
            <FileText size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span
              className={`block truncate text-[14px] font-semibold ${filled ? 'text-white' : 'text-erk-fg'}`}
            >
              {fileMeta?.name ?? t('bubble.encryptedFile')}
            </span>
            <span className={`block truncate text-[11px] ${filled ? 'text-white/70' : 'text-erk-dim'}`}>
              {formatBytes(fileMeta?.size ?? message.media?.size ?? 0)} ·{' '}
              {(fileMeta?.mime ?? 'file').split('/').pop()?.toUpperCase()}
            </span>
            {dlBusy ? (
              <span className="mt-1.5 block">
                <span className="block h-1 w-full overflow-hidden rounded-full bg-erk/20">
                  <span
                    className="block h-full rounded-full bg-erk-red transition-[width]"
                    style={{ width: `${dlPct}%` }}
                  />
                </span>
                <span className={`mt-1 block text-[10px] ${filled ? 'text-white/70' : 'text-erk-dim'}`}>
                  {t('bubble.decryptingPct', { pct: dlPct })}
                </span>
              </span>
            ) : null}
          </span>
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
              filled ? 'bg-white/20 text-white' : 'bg-erk/12 text-erk-fg'
            }`}
          >
            <Download size={16} />
          </span>
        </button>
        {dlFailed ? (
          <div className="mt-1.5 text-[11px] font-semibold text-erk-red">
            {t('bubble.fileFailed')}
            {dlError ? <span className="mt-0.5 block font-medium opacity-80">{dlError}</span> : null}
          </div>
        ) : null}
      </div>
    )
  } else if (message.kind === 'IMAGE') {
    // VIEW-ONCE shield: single tap decrypts + reveals for 8s, then wipes.
    if (showViewOnceShield && viewOnceConsumed) {
      content = (
        <div
          className={`flex h-[120px] w-[240px] max-w-full flex-col items-center justify-center gap-1.5 rounded-xl ${
            filled ? 'bg-black/20' : 'bg-erk/8'
          }`}
        >
          <EyeOff size={20} className={filled ? 'text-white/60' : 'text-erk-dim'} aria-hidden />
          <span className={`text-[12px] font-bold tracking-wide ${filled ? 'text-white/70' : 'text-erk-dim'}`}>
            {t('bubble.viewed')}
          </span>
          <span className={`text-[10px] ${filled ? 'text-white/50' : 'text-erk-dim/70'}`}>
            {t('bubble.viewOnceNote')}
          </span>
        </div>
      )
    } else if (showViewOnceShield && !viewOnceOpen) {
      content = (
        <button
          type="button"
          onClick={() => void openViewOnce()}
          disabled={mediaLoading}
          className={`flex h-[180px] w-[260px] max-w-full flex-col items-center justify-center gap-2 rounded-xl transition-all active:scale-[0.98] ${
            filled ? 'bg-black/25 hover:bg-black/35' : 'bg-erk/12 hover:bg-erk/20'
          } disabled:cursor-wait`}
          aria-label={t('bubble.viewOnce')}
        >
          {mediaLoading ? (
            <>
              <DotSpinner className={filled ? 'text-white/70' : 'text-erk-dim'} />
              <span className={`text-[12px] ${filled ? 'text-white/70' : 'text-erk-dim'}`}>
                {t('bubble.decrypting')}
              </span>
            </>
          ) : (
            <>
              <EyeOff size={24} className={filled ? 'text-white/80' : 'text-erk'} aria-hidden />
              <span className={`text-[13px] font-bold tracking-wide ${filled ? 'text-white' : 'text-erk-fg'}`}>
                {t('bubble.viewOnce')}
              </span>
              <span className={`text-[10.5px] ${filled ? 'text-white/60' : 'text-erk-dim'}`}>
                {t('bubble.viewOnceHint')}
              </span>
            </>
          )}
        </button>
      )
    } else
    content = (
      <div>
        {mediaLoading ? (
          <div
            className={`flex h-[180px] w-[260px] max-w-full items-center justify-center gap-2 rounded-xl ${
              filled ? 'bg-black/20' : 'bg-erk/8'
            }`}
          >
            <DotSpinner className={filled ? 'text-white/70' : 'text-erk-dim'} />
            <span className={`text-[12px] ${filled ? 'text-white/70' : 'text-erk-dim'}`}>{t('bubble.decrypting')}</span>
          </div>
        ) : url ? (
          showViewOnceShield && viewOnceOpen ? (
            <div className="relative inline-block">
              <img
                src={url}
                className="max-h-72 w-auto max-w-full object-contain rounded-xl"
                alt={meta?.name ?? t('bubble.encryptedImage')}
              />
              {viewOnceCountdown !== null ? (
                <span className="absolute end-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-bold text-white">
                  {viewOnceCountdown}s
                </span>
              ) : null}
            </div>
          ) : (
            <button
              type="button"
              className="block cursor-zoom-in rounded-xl"
              onClick={() =>
                openLightbox({
                  url,
                  name: meta?.name ?? null,
                  caption: meta?.caption ?? null,
                  senderName: senderName ?? null,
                  sentAt: format(new Date(message.createdAt), 'HH:mm'),
                })
              }
              aria-label={t('bubble.previewImage')}
            >
              <img
                src={url}
                className="max-h-72 w-auto max-w-full object-contain rounded-xl"
                alt={meta?.name ?? t('bubble.encryptedImage')}
              />
            </button>
          )
        ) : mediaFailed ? (
          <div className="flex items-center gap-2 text-[12px] font-semibold text-erk-red">
            <span>{t('bubble.mediaFailed')}</span>
            <button
              type="button"
              onClick={retryMedia}
              disabled={mediaLoading}
              className="font-ndot rounded-full border border-erk-red/50 px-2 py-0.5 text-[9px] tracking-[0.14em] text-erk-red transition-colors hover:bg-erk-red/10 disabled:cursor-wait disabled:opacity-60"
            >
              RETRY
            </button>
          </div>
        ) : null}
        {meta?.caption ? (
          <p className={`mt-1.5 text-[14px] leading-snug ${filled ? 'text-white/95' : 'text-erk-fg'}`}>
            {meta.caption}
          </p>
        ) : null}
      </div>
    )
  } else if (message.kind === 'INK') {
    const ink = parseKindPayload<InkPayload>(plaintext, 'ink')
    content = ink ? (
      <InkBody text={ink.text} own={isOwn} filled={filled} />
    ) : (
      <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{plaintext}</div>
    )
  } else if (message.kind === 'CAPSULE') {
    content = <CapsuleBody plaintext={plaintext} filled={filled} />
  } else if (message.kind === 'BURN') {
    content = (
      <BurnBody
        messageId={message.id}
        plaintext={plaintext}
        own={isOwn}
        filled={filled}
        myUserId={myUserId}
      />
    )
  } else if (message.kind === 'POLL') {
    content = (
      <PollBody
        plaintext={plaintext}
        conversationId={message.conversationId}
        filled={filled}
        isOwnPoll={message.senderId === myUserId}
        authorId={message.senderId}
      />
    )
  } else if (message.kind === 'ROLL') {
    content = <RollBody plaintext={plaintext} filled={filled} />
  } else if (message.kind === 'IOU') {
    content = <IouBody plaintext={plaintext} own={isOwn} filled={filled} />
  } else {
    content = (
      <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{plaintext}</div>
    )
  }

  // Group chats: avatar column next to incoming bubbles.
  const showAvatarCol = !isOwn && convType === 'GROUP'

  return (
    <div
      className={`erk-fade-up group flex w-full items-end gap-2 ${isOwn ? 'justify-end' : 'justify-start'}`}
      onContextMenu={onContextMenu}
    >
      {showAvatarCol ? (
        showSender ? (
          <span className="mb-1 shrink-0">
            <ErAvatar name={senderName} accent={senderAccent} avatar={senderAvatar} size={30} />
          </span>
        ) : (
          <span className="w-[30px] shrink-0" aria-hidden />
        )
      ) : null}

      {/* message actions — reply + delete (visible on hover / always on touch) */}
      {onReply || onDeleteEveryone || onDeleteMe ? (
        <div className="mb-1 flex shrink-0 flex-col items-center gap-1 self-center">
          {onReply ? (
            <button
              type="button"
              onClick={onReply}
              aria-label={t('common.reply')}
              title={t('common.reply')}
              className="flex h-7 w-7 items-center justify-center rounded-full text-erk-dim opacity-0 transition-opacity hover:bg-erk/10 hover:text-erk focus:opacity-100 group-hover:opacity-100 md:opacity-0 md:group-hover:opacity-100 max-md:opacity-100"
            >
              <Reply size={15} />
            </button>
          ) : null}
          {onDeleteEveryone ? (
            <button
              type="button"
              onClick={onDeleteEveryone}
              disabled={deleteBusy}
              aria-label={deleteArmed ? t('bubble.tapAgain') : t('bubble.deleteEveryone')}
              title={deleteArmed ? t('bubble.tapAgain') : t('bubble.deleteEveryone')}
              className={`flex h-7 w-7 items-center justify-center rounded-full transition-opacity ${
                deleteArmed
                  ? 'bg-erk-red/15 text-erk-red opacity-100'
                  : 'text-erk-red/80 opacity-0 hover:bg-erk-red/10 hover:text-erk-red focus:opacity-100 group-hover:opacity-100 md:opacity-0 md:group-hover:opacity-100 max-md:opacity-100'
              } disabled:opacity-40`}
            >
              {deleteBusy ? <DotSpinner className="text-erk-red" /> : <Trash2 size={15} />}
            </button>
          ) : null}
          {/* C3-F16 — armed hint — AUDIT C3: now i18n (was hardcoded English). */}
          {deleteArmed ? (
            <span className="font-ndot w-max text-[8px] leading-tight tracking-[0.14em] text-erk-red">
              {t('bubble.tapAgain')}
            </span>
          ) : null}
          {onDeleteMe ? (
            <button
              type="button"
              onClick={onDeleteMe}
              aria-label={t('bubble.deleteMe')}
              title={t('bubble.deleteMe')}
              className="flex h-7 w-7 items-center justify-center rounded-full text-erk-dim opacity-0 transition-opacity hover:bg-erk/10 hover:text-erk focus:opacity-100 group-hover:opacity-100 md:opacity-0 md:group-hover:opacity-100 max-md:opacity-100"
            >
              <EyeOff size={15} />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* The action column (reply/delete, ~36px incl. gap) always occupies
          layout space — on mobile the icons are always visible, so the
          bubble must shrink by that width or the row overflows the pane
          and the icons get clipped at the edge. */}
      <div className="max-w-[calc(80%-36px)] md:max-w-[68%]">
        {showSender && !isOwn && convType === 'GROUP' ? (
          <div className="mb-1 flex items-baseline gap-2 pl-1">
            <span className="text-[12px] font-bold" style={{ color: senderAccent }}>
              {senderName}
            </span>
            {/* C2-F16: timestamp lives in the in-bubble meta row only — no
                duplicate HH:mm next to the sender name. */}
          </div>
        ) : null}
        {/* SECURITY (audit H-2): unsigned messages are UNVERIFIED — visible chip. */}
        {!isOwn && !senderVerified && plaintext !== null ? (
          <div className="mb-0.5 flex items-center gap-1 pl-1">
            <span className="font-ndot border border-erk-red/50 px-1.5 py-0.5 text-[8px] tracking-[0.18em] text-erk-red">
              UNVERIFIED SENDER
            </span>
          </div>
        ) : null}
        <div
          onClick={
            message.failed && onRetryMessage
              ? () => onRetryMessage(message.id)
              : undefined
          }
          role={message.failed && onRetryMessage ? 'button' : undefined}
          title={message.failed ? 'NOT DELIVERED — TAP TO RETRY' : undefined}
          className={`relative overflow-hidden break-words px-3.5 py-2.5 ${
            message.failed
              ? 'lg-bubble-in rounded-2xl rounded-br-md border border-erk-red/60 text-erk-fg'
              : plaintext === null
              ? 'lg-bubble-in rounded-2xl border border-erk-red/50'
              : isOwn
                ? message.kind === 'TEXT'
                  ? 'lg-bubble-out rounded-2xl rounded-br-md text-erk-fg'
                  : 'lg-bubble-out rounded-2xl rounded-br-md text-white'
                : 'lg-bubble-in rounded-2xl rounded-bl-md text-erk-fg'
          } ${message.pending ? 'opacity-60' : ''} ${
            message.failed && onRetryMessage ? 'cursor-pointer' : ''
          }`}
          style={solidFill ? { background: senderAccent, color: textOnAccent(senderAccent) } : undefined}
        >
          {quote}
          {content}

          {/* meta row */}
          <div
            className={`mt-1 flex items-center justify-end gap-1.5 text-[10.5px] font-medium ${
              solidFill ? 'text-white/75' : 'text-erk-dim'
            }`}
          >
            {message.ttlSeconds && remaining !== null ? (
              <span className={solidFill ? 'text-white' : 'text-erk-red'}>
                {remaining > 0 ? `${remaining}s` : t('bubble.expiring')}
              </span>
            ) : null}
            <span>{format(new Date(message.createdAt), 'HH:mm')}</span>
            {/* OPTIMISTIC-ECHO WAVE — delivery ticks:
                pending → clock (server ack in flight)
                failed  → alert (tap bubble to retry)
                else    → single check (delivered) / double check (read) */}
            {isOwn ? (
              message.failed ? (
                <AlertCircle
                  key="failed"
                  size={13}
                  aria-label="not delivered"
                  className="text-erk-red"
                />
              ) : message.pending ? (
                <Clock
                  key="pending"
                  size={13}
                  aria-label="sending"
                  className="animate-pulse"
                />
              ) : isRead ? (
                <CheckCheck
                  key="read"
                  size={13}
                  aria-label={t('bubble.read')}
                  className="lg-receipt"
                  style={solidFill ? { color: textOnAccent(senderAccent) } : undefined}
                />
              ) : (
                <Check key="sent" size={13} aria-label={t('bubble.sent')} />
              )
            ) : null}
            {message.failed ? (
              <span className="font-ndot tracking-[0.14em] text-erk-red">NOT DELIVERED</span>
            ) : null}
          </div>

          {/* self-destruct decay bar */}
          {hasTtl ? (
            <div className="absolute bottom-0 left-0 h-[3px] w-full rounded-b-2xl bg-black/15">
              <div
                className="h-full rounded-full bg-erk-red transition-[width] duration-1000 ease-linear"
                style={{ width: `${decayPct}%` }}
              />
            </div>
          ) : null}
        </div>

        {/* tiny E2EE trust chip under the bubble */}
        {plaintext !== null && plaintext !== undefined && !isFile && message.kind !== 'IMAGE' ? (
          <div className="mt-1 px-1">
            <span className="text-[9.5px] font-semibold text-erk-dim/70">
              {message.signature ? 'E2EE · signed' : 'E2EE'}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════
// SUPER-APP WAVE bubble renderers — every kind below decrypts to a
// `{t}`-discriminated JSON payload sealed inside a normal envelope.
// The relay only ever saw ciphertext; all interaction is client-local.
// ═══════════════════════════════════════════════════════════════

// ── INK: hold-to-reveal secret text ──────────────────────────

function InkBody({ text, own, filled }: { text: string; own: boolean; filled: boolean }) {
  const { t } = useI18n()
  // Own ink is always readable; incoming ink reveals while pointer is held.
  const [revealed, setRevealed] = React.useState<boolean>(own)
  const kbTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => {
    return () => {
      if (kbTimerRef.current) clearTimeout(kbTimerRef.current)
    }
  }, [])

  const holdStart = () => setRevealed(true)
  const holdEnd = () => setRevealed(false)

  // Keyboard: Enter/Space reveals for 2.5s.
  const keyReveal = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    if (kbTimerRef.current) clearTimeout(kbTimerRef.current)
    setRevealed(true)
    kbTimerRef.current = setTimeout(() => setRevealed(false), 2500)
  }

  const holdProps: React.HTMLAttributes<HTMLDivElement> = own
    ? {}
    : {
        tabIndex: 0,
        role: 'button',
        'aria-label': t('ink.hold'),
        onPointerDown: holdStart,
        onPointerUp: holdEnd,
        onPointerLeave: holdEnd,
        onPointerCancel: holdEnd,
        onKeyDown: keyReveal,
      }

  return (
    <div className="relative min-w-[150px] select-none" {...holdProps}>
      {/* key-swap remount → subtle flash on reveal / re-seal */}
      <span
        key={revealed ? 'ink-open' : 'ink-sealed'}
        className={`erk-fade-up block whitespace-pre-wrap break-words text-[15px] leading-[1.45] transition-[filter] duration-200 ${
          revealed ? 'blur-none' : 'blur-md'
        }`}
      >
        {text}
      </span>
      {!revealed ? (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-full bg-black/60 px-2.5 py-1 text-[9.5px] font-semibold tracking-[0.14em] text-white">
            {t('ink.hold')}
          </span>
        </span>
      ) : null}
      {own ? (
        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-black/20 px-2 py-0.5 text-[8.5px] text-white/85">
          <Droplets size={9} aria-hidden />
          <NDotText className="tracking-[0.2em]" weight={700}>
            {t('preview.ink')}
          </NDotText>
        </span>
      ) : null}
    </div>
  )
}

// ── CAPSULE: sealed until unlockAt, live countdown while locked ──

function CapsuleBody({ plaintext, filled }: { plaintext: string | null; filled: boolean }) {
  const { t } = useI18n()
  const payload = React.useMemo(() => parseKindPayload<CapsulePayload>(plaintext, 'capsule'), [plaintext])
  const [now, setNow] = React.useState(() => Date.now())
  const unlockAt = payload ? new Date(payload.unlockAt).getTime() : Number.NaN
  const locked = Number.isFinite(unlockAt) && now < unlockAt

  // The countdown interval ONLY runs while the capsule is sealed.
  React.useEffect(() => {
    if (!locked) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [locked])

  if (!payload) {
    return <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{plaintext}</div>
  }

  if (locked) {
    return (
      <div
        className={`flex min-w-[210px] items-center gap-2.5 rounded-xl px-3 py-2.5 ${
          filled ? 'bg-black/20' : 'bg-erk/8'
        }`}
      >
        <Lock size={16} className="erk-blink shrink-0 text-erk-red" aria-hidden />
        <div className="min-w-0">
          <NDotText
            as="div"
            className={`truncate text-[10px] tracking-[0.14em] ${filled ? 'text-white' : 'text-erk-fg'}`}
            weight={700}
          >
            {t('capsule.locked', { time: format(new Date(unlockAt), 'MMM d · HH:mm') })}
          </NDotText>
          <span className={`block text-[11px] tabular-nums ${filled ? 'text-white/80' : 'text-erk-dim'}`}>
            {t('capsule.unlockIn', { time: formatCapsuleRemain(Math.max(0, unlockAt - now)) })}
          </span>
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{payload.text}</div>
      <span
        className={`mt-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[8.5px] ${
          filled ? 'bg-black/20 text-white/85' : 'bg-erk/10 text-erk-dim'
        }`}
      >
        <Unlock size={9} aria-hidden />
        <NDotText className="tracking-[0.18em]" weight={700}>
          {t('preview.capsule')}
        </NDotText>
      </span>
    </div>
  )
}

// ── BURN: melts for the reader 10s after the first reveal ─────

function BurnBody({
  messageId,
  plaintext,
  own,
  filled,
  myUserId,
}: {
  messageId: string
  plaintext: string | null
  own: boolean
  filled: boolean
  myUserId: string | undefined
}) {
  const { t } = useI18n()
  const payload = React.useMemo(() => parseKindPayload<BurnPayload>(plaintext, 'burn'), [plaintext])
  // MELTED persistence — checked at init so a reload stays melted.
  const [melted, setMelted] = React.useState<boolean>(() => {
    if (own) return false
    return !!readMeltedMap(myUserId)[messageId]
  })
  const [revealed, setRevealed] = React.useState(false)
  const [meltIn, setMeltIn] = React.useState<number | null>(null)
  const ackSentRef = React.useRef(false)
  const meltTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null)
  const meltEndRef = React.useRef(0)

  React.useEffect(() => {
    return () => {
      if (meltTimerRef.current) clearInterval(meltTimerRef.current)
    }
  }, [])

  const reveal = () => {
    if (own || melted || revealed) return
    setRevealed(true)
    // First reveal → fire-and-forget burnack SIGNAL (sender melts too).
    if (!ackSentRef.current) {
      ackSentRef.current = true
      void useErkama.getState().sendBurnAck(messageId)
    }
    meltEndRef.current = Date.now() + BURN_MELT_SECONDS * 1000
    setMeltIn(BURN_MELT_SECONDS)
    if (meltTimerRef.current) clearInterval(meltTimerRef.current)
    meltTimerRef.current = setInterval(() => {
      const left = Math.ceil((meltEndRef.current - Date.now()) / 1000)
      if (left <= 0) {
        if (meltTimerRef.current) {
          clearInterval(meltTimerRef.current)
          meltTimerRef.current = null
        }
        setMelted(true)
        writeMelted(myUserId, messageId)
        setMeltIn(0)
        return
      }
      setMeltIn(left)
    }, 250)
  }

  const keyReveal = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      reveal()
    }
  }

  // MELTED wins over everything — never resurrect text.
  if (melted) {
    return (
      <div
        className={`flex h-[84px] w-[200px] flex-col items-center justify-center gap-1.5 rounded-xl opacity-50 ${
          filled ? 'bg-black/20' : 'bg-erk/8'
        }`}
        aria-label={t('burn.melted')}
      >
        <Flame size={18} className="text-erk-red" aria-hidden />
        <NDotText className="text-[10px] tracking-[0.24em] text-erk-dim" weight={700}>
          {t('burn.melted')}
        </NDotText>
      </div>
    )
  }

  if (!payload) {
    return <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{plaintext}</div>
  }

  // Own burn: readable forever, no melt.
  if (own) {
    return (
      <div>
        <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{payload.text}</div>
        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-black/20 px-2 py-0.5 text-[8.5px] text-white/85">
          <Flame size={9} aria-hidden />
          <NDotText className="tracking-[0.16em]" weight={700}>
            {t('burn.note')}
          </NDotText>
        </span>
      </div>
    )
  }

  if (!revealed) {
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={t('burn.tapHold')}
        onPointerDown={reveal}
        onKeyDown={keyReveal}
        className={`flex h-[96px] w-[220px] cursor-pointer select-none flex-col items-center justify-center gap-1.5 rounded-xl outline-none transition-all active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-erk-red/50 ${
          filled ? 'bg-black/20' : 'bg-erk/8'
        }`}
      >
        <EyeOff size={20} className={filled ? 'text-white/80' : 'text-erk'} aria-hidden />
        <NDotText
          className={`text-[10.5px] tracking-[0.14em] ${filled ? 'text-white' : 'text-erk-fg'}`}
          weight={700}
        >
          {t('burn.tapHold')}
        </NDotText>
        <span className={`text-[9.5px] ${filled ? 'text-white/60' : 'text-erk-dim/80'}`}>
          {t('burn.note')}
        </span>
      </div>
    )
  }

  return (
    <div className="min-w-[180px]">
      <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{payload.text}</div>
      <div
        className={`mt-1.5 flex items-center gap-1 text-[10px] font-bold ${
          filled ? 'text-white' : 'text-erk-red'
        }`}
      >
        <Flame size={11} aria-hidden />
        {t('burn.meltIn', { secs: meltIn ?? BURN_MELT_SECONDS })}
      </div>
    </div>
  )
}

// ── POLL: live tally over sealed VOTE envelopes (latest per sender wins) ──

function PollBody({
  plaintext,
  conversationId,
  filled,
  isOwnPoll = false,
  authorId,
}: {
  plaintext: string | null
  conversationId: string
  filled: boolean
  /** Viewer is the poll AUTHOR — they may close voting (metadata-grade SIGNAL). */
  isOwnPoll?: boolean
  /** Poll author id — pollclose SIGNALs are honored ONLY from this sender. */
  authorId?: string
}) {
  const { t } = useI18n()
  const myId = useErkama((s) => s.me?.id)
  const threadMessages = useErkama((s) => s.threads[conversationId]?.messages)
  const threadPlaintext = useErkama((s) => s.threads[conversationId]?.plaintext)
  const [busyVote, setBusyVote] = React.useState(false)
  const payload = React.useMemo(() => parseKindPayload<PollPayload>(plaintext, 'poll'), [plaintext])

  const tally = React.useMemo(() => {
    const counts: number[] = payload && Array.isArray(payload.options) ? payload.options.map(() => 0) : []
    const latest = new Map<string, number>()
    let closed = false
    if (!payload || !threadMessages || !threadPlaintext) return { counts, latest, total: 0, closed }
    for (const m of threadMessages) {
      const raw = threadPlaintext[m.id]
      if (typeof raw !== 'string') continue
      if (m.kind === 'SIGNAL') {
        // Poll-close protocol signal ({t:'pollclose', qid}) — freeze voting.
        // Author-enforced: SIGNALs from OTHER senders are ignored (signed
        // envelopes make the sender server-truth; a rogue client cannot
        // freeze someone else's poll).
        try {
          const sig = JSON.parse(raw) as { t?: string; qid?: string }
          if (
            sig &&
            sig.t === 'pollclose' &&
            sig.qid === payload.qid &&
            (authorId === undefined || m.senderId === authorId)
          )
            closed = true
        } catch {
          /* malformed signal */
        }
        continue
      }
      if (m.kind !== 'VOTE') continue
      try {
        const v = JSON.parse(raw) as { t?: string; qid?: string; optionIdx?: number }
        if (!v || v.t !== 'vote' || v.qid !== payload.qid) continue
        const idx = v.optionIdx
        if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= payload.options.length) {
          continue
        }
        latest.set(m.senderId, idx) // latest vote per sender wins (revote = change)
      } catch {
        /* malformed vote envelope */
      }
    }
    for (const idx of latest.values()) counts[idx] += 1
    return { counts, latest, total: latest.size, closed }
  }, [payload, threadMessages, threadPlaintext])

  if (!payload || !Array.isArray(payload.options) || payload.options.length === 0) {
    // Guard: unknown / malformed poll → fall back to the raw payload text.
    return <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{plaintext}</div>
  }

  const myVote = myId ? tally.latest.get(myId) : undefined

  const vote = async (idx: number) => {
    if (tally.closed || busyVote) return
    setBusyVote(true)
    try {
      await useErkama.getState().sendVote(payload.qid, idx)
    } finally {
      setBusyVote(false)
    }
  }

  const closePoll = async () => {
    if (tally.closed || busyVote) return
    setBusyVote(true)
    try {
      await useErkama.getState().sendPollClose(payload.qid)
    } finally {
      setBusyVote(false)
    }
  }

  return (
    <div className="min-w-[220px]">
      <div className={`text-[14.5px] font-bold leading-snug ${filled ? 'text-white' : 'text-erk-fg'}`}>
        {payload.question}
      </div>
      <div className="mt-2 flex flex-col gap-1.5">
        {payload.options.map((opt, idx) => {
          const n = tally.counts[idx] ?? 0
          const pct = tally.total > 0 ? Math.round((n / tally.total) * 100) : 0
          const mine = myVote === idx
          return (
            <button
              key={idx}
              type="button"
              onClick={() => void vote(idx)}
              disabled={tally.closed}
              aria-pressed={mine}
              className={`relative flex min-h-[44px] w-full items-center overflow-hidden rounded-lg border px-2.5 py-1.5 text-left transition-all active:scale-[0.99] ${
                mine ? 'border-erk-red/70' : filled ? 'border-white/25' : 'border-erk-line'
              } ${tally.closed ? 'cursor-default' : ''}`}
            >
              <span
                className={`absolute inset-y-0 left-0 ${mine ? 'bg-erk-red/30' : 'bg-erk/20'}`}
                style={{ width: `${pct}%` }}
                aria-hidden
              />
              <span
                className={`relative z-10 min-w-0 flex-1 truncate text-[13px] font-semibold ${
                  filled ? 'text-white' : 'text-erk-fg'
                }`}
              >
                {opt}
              </span>
              {/* INTERACTIVE: mark MY vote so a revote is never a guess. */}
              {mine ? (
                <Check
                  size={13}
                  aria-hidden
                  className={`relative z-10 mr-1 shrink-0 ${filled ? 'text-white' : 'text-erk-red'}`}
                />
              ) : null}
              <span
                className={`relative z-10 ml-1 shrink-0 text-[11px] font-bold tabular-nums ${
                  filled ? 'text-white/85' : 'text-erk-dim'
                }`}
              >
                {n}
              </span>
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className={`text-[11px] font-bold ${filled ? 'text-white/90' : 'text-erk'}`}>
          {t('poll.voters', { n: tally.total })}
        </span>
        {tally.closed ? (
          <span className={`text-[9.5px] font-bold tracking-wide ${filled ? 'text-white/80' : 'text-erk-red'}`}>
            {t('poll.closed')}
          </span>
        ) : (
          <span className={`text-[9.5px] font-semibold ${filled ? 'text-white/60' : 'text-erk-dim/80'}`}>
            {t('poll.tapToVote')}
          </span>
        )}
      </div>
      {/* Poll governance — the AUTHOR can freeze voting; every client
          renders the frozen tally from the sealed SIGNAL envelope. */}
      {isOwnPoll && !tally.closed ? (
        <button
          type="button"
          onClick={() => void closePoll()}
          disabled={busyVote}
          className={`mt-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed text-[10px] font-bold tracking-wide transition-colors ${
            filled
              ? 'border-white/30 text-white/80 hover:border-white/60'
              : 'border-erk-line text-erk-dim hover:border-erk-red/60 hover:text-erk-red'
          }`}
        >
          <BarChart3 size={12} aria-hidden />
          {t('poll.close')}
        </button>
      ) : null}
    </div>
  )
}

// ── ROLL: provably fair coin / dice with SHA-256 commit check ──

function RollBody({ plaintext, filled }: { plaintext: string | null; filled: boolean }) {
  const { t } = useI18n()
  const payload = React.useMemo(() => parseKindPayload<RollPayload>(plaintext, 'roll'), [plaintext])
  const [verify, setVerify] = React.useState<'idle' | 'busy' | 'ok' | 'bad'>('idle')

  const runVerify = async () => {
    if (!payload || verify === 'busy') return
    setVerify('busy')
    try {
      // commit = SHA-256(`${salt}|${value}`) — recomputed locally.
      const data = new TextEncoder().encode(`${payload.salt}|${payload.value}`)
      const digest = await globalThis.crypto.subtle.digest('SHA-256', data)
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
      setVerify(hex.toLowerCase() === payload.commit.toLowerCase() ? 'ok' : 'bad')
    } catch {
      setVerify('bad')
    }
  }

  if (!payload) {
    return <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{plaintext}</div>
  }

  const isCoin = payload.game === 'coin'
  const resultLabel = isCoin
    ? payload.value === 0
      ? t('roll.heads')
      : t('roll.tails')
    : String(payload.value)

  return (
    <div className="min-w-[210px]">
      <div className="flex items-center gap-3">
        <span
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
            filled ? 'bg-black/20 text-white' : 'bg-erk/10 text-erk-red'
          }`}
        >
          {isCoin ? <Coins size={22} aria-hidden /> : <Dices size={22} aria-hidden />}
        </span>
        <div className="min-w-0">
          {isCoin ? (
            <NDotText
              as="div"
              className={`text-[20px] leading-tight tracking-[0.08em] ${filled ? 'text-white' : 'text-erk-fg'}`}
              weight={800}
            >
              {resultLabel}
            </NDotText>
          ) : (
            <div className="flex items-baseline gap-1.5">
              <span className={`text-[22px] font-extrabold leading-none ${filled ? 'text-white' : 'text-erk-fg'}`}>
                {payload.value}
              </span>
              <span className="text-[11px] font-bold text-erk-dim">D{payload.sides ?? 6}</span>
            </div>
          )}
          <span className={`block text-[11px] ${filled ? 'text-white/80' : 'text-erk-dim'}`}>
            {t('roll.played', { value: payload.value })}
          </span>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void runVerify()}
          disabled={verify === 'busy'}
          className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-[10px] font-bold tracking-[0.14em] transition-colors disabled:opacity-50 ${
            filled
              ? 'border-white/40 text-white hover:bg-white/15'
              : 'border-erk-line text-erk-dim hover:border-erk-dim/60 hover:text-erk'
          }`}
        >
          {verify === 'busy' ? <DotSpinner /> : null}
          {t('roll.verify')}
        </button>
        {verify === 'ok' ? (
          <NDotText className="text-[9.5px] tracking-[0.12em] text-erk" weight={700}>
            {t('roll.verifyOk')}
          </NDotText>
        ) : null}
        {verify === 'bad' ? (
          <NDotText className="text-[9.5px] tracking-[0.12em] text-erk-red" weight={700}>
            {t('roll.verifyBad')}
          </NDotText>
        ) : null}
      </div>
    </div>
  )
}

// ── IOU: E2EE wallet ledger entry ────────────────────────────

function IouBody({ plaintext, own, filled }: { plaintext: string | null; own: boolean; filled: boolean }) {
  const { t } = useI18n()
  const payload = React.useMemo(() => parseKindPayload<IouPayload>(plaintext, 'iou'), [plaintext])

  if (!payload || typeof payload.amountCents !== 'number' || !Number.isFinite(payload.amountCents)) {
    return <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{plaintext}</div>
  }

  const currency = typeof payload.currency === 'string' && payload.currency ? payload.currency : ''
  const amount = `${(payload.amountCents / 100).toFixed(2)}${currency ? ` ${currency}` : ''}`
  const isSettle = payload.op === 'settle'
  // Direction is relative to the SENDER: who='me' = "I (sender) owe the peer".
  const dirKey = isSettle
    ? null
    : own
      ? payload.who === 'me'
        ? 'wallet.youOwe'
        : 'wallet.owesYou'
      : payload.who === 'me'
        ? 'wallet.owesYou'
        : 'wallet.youOwe'

  return (
    <div className="min-w-[190px]">
      <div className="flex items-center gap-3">
        <span
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
            filled ? 'bg-black/20 text-white' : isSettle ? 'bg-erk-red/12 text-erk-red' : 'bg-erk/10 text-erk-fg'
          }`}
        >
          {isSettle ? <CheckCheck size={20} aria-hidden /> : <Wallet size={20} aria-hidden />}
        </span>
        <div className="min-w-0">
          {isSettle ? (
            <NDotText
              as="div"
              className={`text-[13px] tracking-wide ${filled ? 'text-white' : 'text-erk-fg'}`}
              weight={800}
            >
              {t('wallet.paid', { amount })}
            </NDotText>
          ) : (
            <>
              <div className="flex items-baseline gap-1.5">
                <span className={`text-[20px] font-extrabold leading-none ${filled ? 'text-white' : 'text-erk-fg'}`}>
                  {(payload.amountCents / 100).toFixed(2)}
                </span>
                {currency ? <span className="text-[11px] font-bold text-erk-dim">{currency}</span> : null}
              </div>
              {dirKey ? (
                <NDotText className="mt-1 block text-[9.5px] tracking-[0.12em] text-erk-red" weight={700}>
                  {t(dirKey, { amount })}
                </NDotText>
              ) : null}
            </>
          )}
        </div>
      </div>
      {payload.note ? (
        <p className={`mt-2 text-[12px] leading-snug ${filled ? 'text-white/85' : 'text-erk-dim'}`}>
          {payload.note}
        </p>
      ) : null}
    </div>
  )
}

// Memoized export — see the comparator contract comment above ChatBubbleInner.
const ChatBubble = React.memo(
  ChatBubbleInner,
  (prev, next) =>
    prev.message.id === next.message.id &&
    prev.message.ciphertext === next.message.ciphertext &&
    prev.message.pending === next.message.pending &&
    prev.message.failed === next.message.failed &&
    prev.plaintext === next.plaintext &&
    prev.isOwn === next.isOwn &&
    prev.senderName === next.senderName &&
    prev.senderAccent === next.senderAccent &&
    prev.senderAvatar === next.senderAvatar &&
    prev.showSender === next.showSender &&
    prev.peerReadAt === next.peerReadAt &&
    prev.convType === next.convType &&
    prev.replyQuote?.name === next.replyQuote?.name &&
    prev.replyQuote?.preview === next.replyQuote?.preview &&
    prev.deleteBusy === next.deleteBusy &&
    prev.deleteArmed === next.deleteArmed &&
    prev.senderVerified === next.senderVerified,
)
export default ChatBubble
