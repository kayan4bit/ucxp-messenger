'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — active conversation pane (Apple×Google UI):
// blurred header with avatar + presence, encrypted history with
// custom bubbles, WhatsApp-style reply bar + send previews,
// TTL composer pill. Plaintext never leaves the zustand store.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { format, formatDistanceToNow } from 'date-fns'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  BarChart3,
  CalendarClock,
  Camera,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Copy,
  Dices,
  Droplets,
  EyeOff,
  FileUp,
  Flame,
  Hourglass,
  ImageIcon,
  ImagePlay,
  LayoutGrid,
  LogOut,
  Mic,
  Plus,
  Reply,
  Search,
  Send,
  Settings2,
  Sparkles,
  ShieldCheck,
  Square,
  Trash2,
  UserMinus,
  UserPlus,
  Wallet,
  X,
  Pencil,
} from 'lucide-react'
import { useErkama } from '@/lib/store'
import { api } from '@/lib/api'
import { useI18n } from '@/lib/i18n'
import { FaceEditor } from '@/components/privacy/face-editor'
import { VideoPrivacyModal } from '@/components/privacy/video-privacy-modal'
import { guardText, redactSpans, type TextGuardResult } from '@/lib/privacy/pii-guard'
import * as e2ee from '@/lib/e2ee/core'
import { rtMessage } from '@/lib/realtime'
import {
  MAX_UPLOAD_BYTES,
  type CipherEnvelope,
  type ConversationDTO,
  type MessageDTO,
  type PublicUser,
} from '@/lib/contracts'
import {
  encryptFileChunks,
  formatBytes,
} from '@/lib/e2ee/file-crypto'
import {
  DotSpinner,
  ErAvatar,
  ErkBadge,
  ErkButton,
  ErkInput,
  ErkSectionTitle,
  NDotText,
} from './primitives'
import { GlassContextMenu, Sheen, useSpecular } from '@/components/glass/glass'
import ChatBubble from './chat-bubble'
import CallLauncher from './call-launcher'
import GifPicker from './gif-picker'

const TTL_OPTIONS: Array<{ v: number; l: string }> = [
  { v: 0, l: 'Off' },
  { v: 30, l: '30s' },
  { v: 60, l: '1m' },
  { v: 300, l: '5m' },
]

const TEXTAREA_MAX_H = 120

/** C3-F16 — delete-for-everyone arm window (auto-disarm). */
const DELETE_ARM_MS = 4000

// Voice note hard cap — opus ≈ 1 MB/min, well under the 8 MB seal limit.
const VOICE_MAX_MS = 120_000

// TIME CAPSULE unlock presets — resolved to an absolute epoch when picked.
const CAPSULE_PRESETS: Array<{ label: string; ms: number }> = [
  { label: '30 MIN', ms: 30 * 60_000 },
  { label: '1 HOUR', ms: 60 * 60_000 },
  { label: '6 HOURS', ms: 6 * 60 * 60_000 },
  { label: '24 HOURS', ms: 24 * 60 * 60_000 },
  { label: '1 WEEK', ms: 7 * 24 * 60 * 60_000 },
]

/** SEND LATER — next occurrence of a wall-clock time (today, or tomorrow
 *  if that time already passed). Used by the schedule presets. */
function nextClockAt(h: number, m: number): number {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** datetime-local value format for the custom schedule picker. */
function dtLocalValue(ts: number): string {
  return format(new Date(ts), "yyyy-MM-dd'T'HH:mm")
}

/** Tray pill styling — glass material; UCXP-red accents while in flight. */
function trayPillClass(active: boolean): string {
  return `lg-glass-btn flex h-11 w-[84px] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl disabled:opacity-40 ${
    active
      ? 'lg-glass-danger text-white'
      : 'text-erk-dim hover:!text-erk'
  }`
}

// ── per-conversation draft persistence (client-local, survives reloads) ──
// SECURITY (audit 6-b #3): drafts are PLAINTEXT unsent messages. The old
// single GLOBAL key leaked the previous account's unsent messages to the
// next login on a shared device, and logout never wiped it. Now the map is
// scoped per user (mirroring the roomkeys F-6 namespacing) and cleared on
// logout/deleteAccount (see store.ts).
const DRAFTS_LS_BASE = 'ucxp.drafts'
const DRAFTS_LS_LEGACY_GLOBAL = 'ucxp.drafts'

function draftsKey(): string | null {
  const uid = useErkama.getState().me?.id
  return uid ? `${DRAFTS_LS_BASE}.${uid}` : null
}

function loadDraftsMap(): Record<string, string> {
  if (typeof window === 'undefined') return {}
  const key = draftsKey()
  if (!key) return {}
  try {
    const raw = window.localStorage.getItem(key)
    if (raw) return JSON.parse(raw) as Record<string, string>
    // One-time migration: adopt the pre-audit GLOBAL blob as THIS user's
    // map (the writer was whichever account was last logged in), then
    // remove the shared key so no later account can read it.
    const legacy = window.localStorage.getItem(DRAFTS_LS_LEGACY_GLOBAL)
    if (legacy) {
      try {
        const parsed = JSON.parse(legacy) as Record<string, string>
        if (parsed && typeof parsed === 'object') {
          window.localStorage.setItem(key, legacy)
        }
      } catch {
        /* corrupt — drop below */
      }
      window.localStorage.removeItem(DRAFTS_LS_LEGACY_GLOBAL)
    }
    return {}
  } catch {
    return {}
  }
}

function saveDraftsMap(map: Record<string, string>): void {
  const key = draftsKey()
  if (!key) return
  try {
    window.localStorage.setItem(key, JSON.stringify(map))
  } catch {
    /* storage full / private mode — drafts stay in memory */
  }
}

// ── C3-F15 — delete-for-me persistence (per user, client-local) ──
// Hidden message ids survive reloads: key `ucxp.hidden.<userId>` holds a
// JSON array (newest last), capped at 2000 entries with FIFO trim. Logout
// wipe is owned by the store (its panic wipe sweeps every 'ucxp.'-prefixed
// key) — store.ts itself is untouched by this feature.
const HIDDEN_LS_BASE = 'ucxp.hidden'
const HIDDEN_LS_CAP = 2000

function loadHiddenForMe(userId: string | null | undefined): Set<string> {
  if (!userId || typeof window === 'undefined') return new Set()
  try {
    const raw = window.localStorage.getItem(`${HIDDEN_LS_BASE}.${userId}`)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((v): v is string => typeof v === 'string'))
  } catch {
    return new Set()
  }
}

function persistHiddenForMe(userId: string | null | undefined, ids: Set<string>): void {
  if (!userId || typeof window === 'undefined') return
  try {
    const arr = Array.from(ids)
    // FIFO trim — keep the NEWEST 2000 ids.
    const trimmed = arr.length > HIDDEN_LS_CAP ? arr.slice(arr.length - HIDDEN_LS_CAP) : arr
    window.localStorage.setItem(`${HIDDEN_LS_BASE}.${userId}`, JSON.stringify(trimmed))
  } catch {
    /* storage full / private mode — hidden set stays in memory */
  }
}

// ── 5 GB chunked E2EE file uploads (disk-backed) ─────────────

type UploadPhase = 'encrypting' | 'uploading' | 'finalizing' | 'done' | 'error'

interface UploadPanelState {
  phase: UploadPhase
  pct: number
  name: string
  size: number
}

const PHASE_KEY: Record<UploadPhase, string> = {
  encrypting: 'upload.encrypting',
  uploading: 'upload.uploading',
  finalizing: 'upload.finalizing',
  done: 'toast.sent',
  error: 'upload.failed',
}

/** Initial attempt + 2 retries per chunk on transient failures. */
const CHUNK_RETRIES = 2

function abortError(): Error {
  const e = new Error('UPLOAD ABORTED')
  e.name = 'AbortError'
  return e
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

/**
 * Raw octet-stream chunk POST with abort — mirrors api.uploadChunk's exact wire
 * format but adds an AbortSignal (api.uploadChunk has no signal parameter and
 * api.ts is off-limits, so the twin lives here).
 */
async function postChunk(uploadId: string, n: number, chunk: ArrayBuffer, signal: AbortSignal): Promise<void> {
  const res = await fetch(`/api/media/chunk?uploadId=${uploadId}&n=${n}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: chunk,
    signal,
  })
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(data?.error ?? `CHUNK ${n} REJECTED (HTTP ${res.status})`)
  }
  await res.json().catch(() => undefined)
}

/** Sequential chunk POST with retry ×2 (short backoff between attempts). */
async function postChunkWithRetry(
  uploadId: string,
  n: number,
  chunk: ArrayBuffer,
  signal: AbortSignal,
): Promise<void> {
  let lastErr: unknown = new Error('CHUNK UPLOAD FAILED')
  for (let attempt = 0; attempt <= CHUNK_RETRIES; attempt++) {
    if (signal.aborted) throw abortError()
    try {
      await postChunk(uploadId, n, chunk, signal)
      return
    } catch (err) {
      if (isAbortError(err)) throw err
      lastErr = err
      if (attempt < CHUNK_RETRIES) await new Promise((r) => setTimeout(r, 350 * (attempt + 1)))
    }
  }
  throw lastErr
}

/** Mirrors the store's private appendMessage + logEnvelope + scheduleSelfDestruct for FILE envelopes. */
function appendFileMessage(conversationId: string, message: MessageDTO, knownPlaintext: string, bytes: number) {
  useErkama.setState((s) => {
    const thread = s.threads[conversationId]
    if (!thread || thread.messages.some((m) => m.id === message.id)) return {}
    const env: CipherEnvelope = {
      id: message.id,
      conversationId: message.conversationId,
      fromUserId: message.senderId,
      iv: message.iv,
      ciphertext: message.ciphertext,
      bytes,
      algorithm: 'AES-256-GCM · ECDH P-256 → HKDF-SHA256',
      createdAt: Date.now(),
    }
    return {
      threads: {
        ...s.threads,
        [conversationId]: {
          ...thread,
          messages: [...thread.messages, message],
          plaintext: { ...thread.plaintext, [message.id]: knownPlaintext },
        },
      },
      conversations: s.conversations
        .map((c) =>
          c.id === conversationId ? { ...c, lastMessage: message, updatedAt: message.createdAt } : c,
        )
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
      cipherLog: [...s.cipherLog, env].slice(-40),
    }
  })
  rtMessage(conversationId, message)
  if (message.expiresAt) scheduleFileSelfDestruct(message)
}

/** TTL self-destruct (mirrors the store's private scheduler for FILE messages). */
function scheduleFileSelfDestruct(message: MessageDTO) {
  const delay = Math.max(0, new Date(message.expiresAt as string).getTime() - Date.now()) + 800
  setTimeout(() => {
    useErkama.setState((s) => {
      const thread = s.threads[message.conversationId]
      const patch: Record<string, unknown> = {}
      if (thread) {
        patch.threads = {
          ...s.threads,
          [message.conversationId]: {
            ...thread,
            messages: thread.messages.filter((m) => m.id !== message.id),
          },
        }
      }
      if (s.conversations.some((c) => c.lastMessage?.id === message.id)) {
        patch.conversations = s.conversations.map((c) =>
          c.lastMessage?.id === message.id ? { ...c, lastMessage: null } : c,
        )
      }
      return patch
    })
    useErkama.getState().pushToast('info', 'SELF-DESTRUCT EXECUTED [TTL EXPIRED]')
  }, delay)
}

/** Retract a message from the local thread state (mirrors the store's
 *  TTL self-destruct patch — store.ts is off-limits, this is the twin). */
function removeMessageLocal(conversationId: string, messageId: string) {
  useErkama.setState((s) => {
    const thread = s.threads[conversationId]
    const patch: Record<string, unknown> = {}
    if (thread) {
      patch.threads = {
        ...s.threads,
        [conversationId]: {
          ...thread,
          messages: thread.messages.filter((m) => m.id !== messageId),
        },
      }
    }
    if (s.conversations.some((c) => c.lastMessage?.id === messageId)) {
      patch.conversations = s.conversations.map((c) =>
        c.lastMessage?.id === messageId ? { ...c, lastMessage: null } : c,
      )
    }
    return patch
  })
}

/** Downsample a raw mic-level series into ≤48 waveform buckets (mean). */
function downsampleWave(raw: number[], buckets = 48): number[] {
  if (raw.length === 0) return []
  const out: number[] = []
  const step = raw.length / buckets
  for (let i = 0; i < buckets; i++) {
    const lo = Math.floor(i * step)
    const hi = Math.max(lo + 1, Math.floor((i + 1) * step))
    let sum = 0
    for (let j = lo; j < hi; j++) sum += raw[j] ?? 0
    out.push(Math.max(2, Math.min(100, Math.round(sum / (hi - lo)))))
  }
  return out
}

/**
 * Reply-preview label for the SUPER-APP WAVE kinds. Sealed payloads are
 * identified by their `t` discriminator — the SECRET TEXT of ink / capsule /
 * burn messages NEVER leaks into a reply preview, only the kind label does.
 * Falls back to the message kind when the plaintext is not decrypted yet.
 */
function previewForKind(
  kind: MessageDTO['kind'],
  plaintext: string | null | undefined,
  tr: (key: string, vars?: Record<string, string | number>) => string,
): string | null {
  if (typeof plaintext === 'string' && plaintext.length > 0) {
    try {
      const obj = JSON.parse(plaintext) as { t?: string }
      if (obj && typeof obj === 'object') {
        if (obj.t === 'ink') return tr('preview.ink')
        if (obj.t === 'capsule') return tr('preview.capsule')
        if (obj.t === 'burn') return tr('preview.burn')
        if (obj.t === 'poll') return tr('preview.poll')
        if (obj.t === 'roll') return tr('preview.roll')
        if (obj.t === 'iou') return tr('preview.iou')
        if (obj.t === 'voice') return 'VOICE'
      }
    } catch {
      /* plain text body */
    }
  }
  switch (kind) {
    case 'INK':
      return tr('preview.ink')
    case 'CAPSULE':
      return tr('preview.capsule')
    case 'BURN':
      return tr('preview.burn')
    case 'POLL':
      return tr('preview.poll')
    case 'ROLL':
      return tr('preview.roll')
    case 'IOU':
      return tr('preview.iou')
    default:
      return null
  }
}

/** Running E2EE-wallet totals (in cents) for the logged-in user. */
interface WalletTotals {
  iOwe: number
  theyOwe: number
  currency: string | null
}

/**
 * Wallet balance math — pure view-level aggregation over the decrypted
 * thread (store.ts untouched). `who` is relative to each envelope's SENDER
 * (who='me' = "I, the sender, owe the peer"); op='settle' always pays down
 * what the SENDER owes, whoever that is.
 */
function computeWalletTotals(
  messages: MessageDTO[],
  plaintext: Record<string, string | null>,
  meId: string | undefined,
): WalletTotals {
  const totals: WalletTotals = { iOwe: 0, theyOwe: 0, currency: null }
  if (!meId) return totals
  for (const m of messages) {
    if (m.kind !== 'IOU') continue
    const raw = plaintext[m.id]
    if (typeof raw !== 'string') continue
    let p: { t?: string; op?: string; amountCents?: number; currency?: string; who?: string }
    try {
      p = JSON.parse(raw)
    } catch {
      continue
    }
    if (!p || typeof p !== 'object' || p.t !== 'iou') continue
    if (typeof p.amountCents !== 'number' || !Number.isFinite(p.amountCents)) continue
    const amt = p.amountCents
    const who = p.who === 'them' ? 'them' : 'me'
    if (typeof p.currency === 'string' && p.currency.length > 0) {
      totals.currency = totals.currency ?? p.currency
    }
    if (p.op === 'settle') {
      if (m.senderId === meId) totals.iOwe = Math.max(0, totals.iOwe - amt)
      else totals.theyOwe = Math.max(0, totals.theyOwe - amt)
    } else if (m.senderId === meId) {
      if (who === 'me') totals.iOwe += amt
      else totals.theyOwe += amt
    } else if (who === 'me') {
      totals.theyOwe += amt
    } else {
      totals.iOwe += amt
    }
  }
  return totals
}

/** Cents → "12.50 EUR". */
function formatCents(cents: number, currency: string): string {
  return `${(cents / 100).toFixed(2)} ${currency}`
}

/** Resolved quoted-message preview for the reply UI. */
function resolveQuote(
  thread: { messages: MessageDTO[]; plaintext: Record<string, string | null> } | undefined,
  replyToId: string | null | undefined,
  users: Record<string, { displayName: string }>,
  tr: (key: string, vars?: Record<string, string | number>) => string,
) {
  if (!replyToId || !thread) return null
  const quoted = thread.messages.find((m) => m.id === replyToId)
  if (!quoted) return null
  const name = quoted.senderId ? (users[quoted.senderId]?.displayName ?? quoted.sender?.displayName ?? 'Unknown') : 'Unknown'
  let preview = thread.plaintext[quoted.id] ?? quoted.sender?.displayName ?? null
  if (typeof preview === 'string') {
    // SUPER-APP WAVE kinds → kind label only (secret text never leaks).
    const sealedPreview = previewForKind(quoted.kind, preview, tr)
    if (sealedPreview) {
      preview = sealedPreview
    } else {
      try {
        const meta = JSON.parse(preview) as { caption?: string; name?: string }
        if (meta && typeof meta === 'object') preview = meta.caption ?? meta.name ?? tr('bubble.attachment')
      } catch {
        /* plain text */
      }
    }
  } else {
    preview =
      previewForKind(quoted.kind, preview, tr) ??
      (quoted.kind === 'IMAGE'
        ? tr('bubble.photo')
        : quoted.kind === 'FILE'
          ? tr('bubble.file')
          : tr('bubble.encryptedMessage'))
  }
  return { name, preview: preview.length > 90 ? `${preview.slice(0, 88)}…` : preview }
}

export default function ChatPane({
  onBack,
  onOpenVerify,
  scopeOpen,
  onToggleScope,
  onOpenSettings,
  embedded = false,
}: {
  onBack: () => void
  onOpenVerify: (memberIds: string[]) => void
  scopeOpen: boolean
  onToggleScope: () => void
  onOpenSettings: () => void
  /** Embedded in the FIGMA shell — the shell-view supplies the glass
   *  panel, so this pane renders transparent (no own lg-panel sheet). */
  embedded?: boolean
}) {
  const activeId = useErkama((s) => s.activeId)
  const conversations = useErkama((s) => s.conversations)
  const threads = useErkama((s) => s.threads)
  const users = useErkama((s) => s.users)
  const presence = useErkama((s) => s.presence)
  const typing = useErkama((s) => s.typing)
  const peerRead = useErkama((s) => s.peerRead)
  const verified = useErkama((s) => s.verified)
  const me = useErkama((s) => s.me)
  const closeConversation = useErkama((s) => s.closeConversation)
  const openConversation = useErkama((s) => s.openConversation)
  const sendText = useErkama((s) => s.sendText)
  const editText = useErkama((s) => s.editText)
  const sendImage = useErkama((s) => s.sendImage)
  const setTyping = useErkama((s) => s.setTyping)
  const { t } = useI18n()

  // ── profile drawer + message retraction state ──
  const [profileOpen, setProfileOpen] = React.useState(false)
  /** Delete-for-me: message ids hidden from this thread view, client-local only. */
  const [hiddenForMe, setHiddenForMe] = React.useState<Set<string>>(new Set())
  const [deletingId, setDeletingId] = React.useState<string | null>(null)
  // C3-F16 — armed delete-for-everyone target (inline two-step confirm).
  const [armedDeleteId, setArmedDeleteId] = React.useState<string | null>(null)
  const armTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  // C3-F12 — jump-to-latest visibility (rAF-throttled scroll tracking).
  const [showJump, setShowJump] = React.useState(false)
  const jumpRafRef = React.useRef(0)
  const meId = me?.id ?? null
  // C3-F15 — load the persisted hidden set on mount / user change.
  React.useEffect(() => {
    setHiddenForMe(loadHiddenForMe(meId))
  }, [meId])

  const conv = activeId ? conversations.find((c) => c.id === activeId) : undefined
  const thread = activeId ? threads[activeId] : undefined
  const other = conv?.type === 'DIRECT' ? (conv.members.find((m) => m.id !== me?.id) ?? conv.members[0]) : undefined
  const memberIds = conv ? conv.members.filter((m) => m.id !== me?.id).map((m) => m.id) : []
  const convTyping = activeId ? typing[activeId] : undefined
  const isTyping = !!convTyping && Object.keys(convTyping).length > 0

  // ── composer state ──
  const [draft, setDraft] = React.useState('')
  // AI drafting is opt-in per deployment: /api/ai/status decides whether the
  // control exists at all, so an unconfigured host never shows a dead button.
  const [aiEnabled, setAiEnabled] = React.useState(false)
  const [aiBusy, setAiBusy] = React.useState(false)
  React.useEffect(() => {
    let alive = true
    fetch('/api/ai/status', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d?.enabled) setAiEnabled(true) })
      .catch(() => {})
    return () => { alive = false }
  }, [])
  const [selectedTtl, setSelectedTtl] = React.useState(0)
  const [imgBusy, setImgBusy] = React.useState(false)
  const [upload, setUpload] = React.useState<UploadPanelState | null>(null)
  const [replyTo, setReplyTo] = React.useState<{ id: string; name: string; preview: string } | null>(null)
  // Rewrite-in-progress: the composer becomes the editor for this message.
  const [editing, setEditing] = React.useState<{ id: string } | null>(null)
  // BUGFIX (audit F-7): in-flight send lock — during the network round-trip
  // every extra Enter used to fire a second identical message. A ref (not
  // state) because the guard must be synchronous inside the async handler.
  const sendingRef = React.useRef(false)
  // ── WhatsApp-style send preview (image + caption before sending) ──
  const [previewFile, setPreviewFile] = React.useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null)
  // ── FACE PRIVACY GATE — every image attachment routes through the
  // on-device face editor (detect → blur → strip metadata) when enabled.
  const [faceEditFile, setFaceEditFile] = React.useState<File | null>(null)
  const privacyClient = useErkama((s) => s.privacyClient)
  const [caption, setCaption] = React.useState('')
  const [gifOpen, setGifOpen] = React.useState(false)
  // VIEW-ONCE toggle for the outgoing image preview.
  const [viewOnce, setViewOnce] = React.useState(false)
  // ── SUPER-APP WAVE composer tools ──
  const [toolsOpen, setToolsOpen] = React.useState(false)
  const [capsuleOpen, setCapsuleOpen] = React.useState(false)
  const [pollOpen, setPollOpen] = React.useState(false)
  const [rollOpen, setRollOpen] = React.useState(false)
  const [walletOpen, setWalletOpen] = React.useState(false)
  // SEND LATER — composer tool + outbox sheet.
  const [scheduleOpen, setScheduleOpen] = React.useState(false)
  const [scheduledOpen, setScheduledOpen] = React.useState(false)
  // In-thread search over the DECRYPTED plaintext cache (client-local).
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [searchQ, setSearchQ] = React.useState('')
  const [searchIdx, setSearchIdx] = React.useState(0)
  const [searchHitId, setSearchHitId] = React.useState<string | null>(null)
  /** Tray pill send-in-flight highlight (INK / BURN seal the draft directly). */
  const [kindBusy, setKindBusy] = React.useState<'ink' | 'burn' | null>(null)
  // ── E2EE voice notes (mic → sealed FILE envelope) ──
  const [recording, setRecording] = React.useState(false)
  const [recMs, setRecMs] = React.useState(0)
  const recRef = React.useRef<MediaRecorder | null>(null)
  const recChunksRef = React.useRef<Blob[]>([])
  const recWaveRef = React.useRef<number[]>([])
  // ── TEXT PRIVACY GUARD — PII / phishing findings on the current draft.
  // Shown as a pre-send confirmation; REDACT strips the flagged spans.
  const [piiResult, setPiiResult] = React.useState<TextGuardResult | null>(null)
  const piiTextRef = React.useRef('')
  // ── VIDEO PRIVACY — on-device face anonymization before upload.
  const [videoPrivacyFile, setVideoPrivacyFile] = React.useState<File | null>(null)
  // ── LIQUID GLASS MESSAGE MENU — right-click / long-press on a bubble
  // opens the floating glass context menu (Reply / Copy text / Delete).
  // `msgMenu` holds ONLY ids + coordinates: the item actions below are
  // rebuilt every render against the freshest thread state (same pattern
  // as the sidebar's conversation menu — no stale closures).
  const [msgMenu, setMsgMenu] = React.useState<{ x: number; y: number; msgId: string } | null>(
    null,
  )
  const recStartRef = React.useRef(0)
  const recCancelRef = React.useRef(false)
  const recTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null)
  const recStreamRef = React.useRef<MediaStream | null>(null)
  const audioCtxRef = React.useRef<AudioContext | null>(null)
  const taRef = React.useRef<HTMLTextAreaElement | null>(null)
  const fileRef = React.useRef<HTMLInputElement | null>(null)
  const bigFileRef = React.useRef<HTMLInputElement | null>(null)
  const uploadAbortRef = React.useRef<AbortController | null>(null)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const lastTypingRef = React.useRef(0)
  const typingStopRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  // New conversation: restore persisted draft + seed TTL selector from settings.
  React.useEffect(() => {
    setDraft(activeId ? loadDraftsMap()[activeId] ?? '' : '')
    setReplyTo(null)
    setPreviewFile(null)
    setPreviewUrl(null)
    setCaption('')
    setGifOpen(false)
    // SUPER-APP WAVE: tools/dialogs never survive a conversation switch.
    setToolsOpen(false)
    setCapsuleOpen(false)
    setPollOpen(false)
    setRollOpen(false)
    setWalletOpen(false)
    setScheduleOpen(false)
    setScheduledOpen(false)
    setSearchOpen(false)
    setSearchQ('')
    setSearchIdx(0)
    setSearchHitId(null)
    setKindBusy(null)
    // C3-F16 — the arm never survives a conversation switch.
    if (armTimerRef.current) {
      clearTimeout(armTimerRef.current)
      armTimerRef.current = null
    }
    setArmedDeleteId(null)
    // Mid-recording switch: cancel the capture — sendVoice seals to
    // get().activeId, which by now points at the NEW conversation.
    if (recRef.current) stopRecording(false)
    lastTypingRef.current = 0
    if (typingStopRef.current) {
      clearTimeout(typingStopRef.current)
      typingStopRef.current = null
    }
    setSelectedTtl(me?.settings.defaultTtl ?? 0)
  }, [activeId, me?.settings.defaultTtl])

  // Unmount: stop pending typing timer + abort any in-flight 5 GB pipeline
  // + release the mic / audio graph (voice notes never outlive the pane).
  React.useEffect(() => {
    return () => {
      if (typingStopRef.current) clearTimeout(typingStopRef.current)
      uploadAbortRef.current?.abort()
      uploadAbortRef.current = null
      // C3-F16 — never leave the arm timer running past the pane.
      if (armTimerRef.current) clearTimeout(armTimerRef.current)
      armTimerRef.current = null
      try {
        if (recRef.current && recRef.current.state === 'recording') {
          recCancelRef.current = true
          recRef.current.stop()
        }
      } catch {
        /* recorder already gone */
      }
      if (recTimerRef.current) clearInterval(recTimerRef.current)
      recStreamRef.current?.getTracks().forEach((tr) => tr.stop())
      recStreamRef.current = null
      void audioCtxRef.current?.close().catch(() => undefined)
      audioCtxRef.current = null
    }
  }, [])

  // Auto-scroll to newest signal — C3-F12: the old code force-scrolled on
  // EVERY msgCount change, yanking users who were reading up-thread back to
  // the bottom. Now it only sticks to the bottom when the reader is already
  // near it OR the newest message is their own.
  const msgCount = thread?.messages.length ?? 0
  const lastMsgId = thread?.messages.length
    ? thread.messages[thread.messages.length - 1].id
    : null
  React.useEffect(() => {
    const el = scrollRef.current
    if (!el || !activeId) return
    const lastMsg = useErkama.getState().threads[activeId]?.messages.slice(-1)[0]
    const isOwnLast = !!lastMsg && lastMsg.senderId === me?.id
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (nearBottom || isOwnLast) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [activeId, msgCount, lastMsgId, me?.id])

  // C3-F12 — bottom-proximity tracking: passive scroll listener throttled by
  // requestAnimationFrame drives the JUMP TO LATEST pill.
  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = () => {
      if (jumpRafRef.current) return
      jumpRafRef.current = requestAnimationFrame(() => {
        jumpRafRef.current = 0
        setShowJump(el.scrollHeight - el.scrollTop - el.clientHeight >= 120)
      })
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    return () => {
      el.removeEventListener('scroll', update)
      if (jumpRafRef.current) cancelAnimationFrame(jumpRafRef.current)
      jumpRafRef.current = 0
    }
  }, [activeId])

  const jumpToLatest = () => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  const handleTyping = () => {
    const t = Date.now()
    if (t - lastTypingRef.current > 2500) {
      lastTypingRef.current = t
      setTyping(true)
    }
    if (typingStopRef.current) clearTimeout(typingStopRef.current)
    typingStopRef.current = setTimeout(() => {
      lastTypingRef.current = 0
      setTyping(false)
    }, 3000)
  }

  const resizeTextarea = () => {
    const el = taRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, TEXTAREA_MAX_H)}px`
  }

  // ── message retraction (delete for me / for everyone) ──

  const hideForMe = (messageId: string) => {
    setHiddenForMe((prev) => {
      const next = new Set(prev)
      next.add(messageId)
      // C3-F15 — persist immediately (per user, FIFO-capped in the writer).
      persistHiddenForMe(meId, next)
      return next
    })
    useErkama.getState().pushToast('info', t('toast.deletedMe'))
  }

  const deleteForEveryone = async (m: MessageDTO) => {
    if (!activeId || deletingId) return
    setDeletingId(m.id)
    try {
      // api.deleteMessageEverywhere already sends { mode: 'EVERYONE' }.
      await api.deleteMessageEverywhere(activeId, m.id)
      removeMessageLocal(activeId, m.id)
      useErkama.getState().pushToast('ok', t('toast.deletedEveryone'))
    } catch (err) {
      useErkama
        .getState()
        .pushToast('error', err instanceof Error ? err.message : 'DELETE FAILED')
    } finally {
      setDeletingId(null)
    }
  }

  // C3-F16 — inline two-step arm: the first tap flips the item into
  // 'TAP AGAIN TO CONFIRM' (armed state + timestamp); the second tap inside
  // the window executes, and the arm auto-disarms after 4s.
  const requestDeleteForEveryone = (m: MessageDTO) => {
    if (armedDeleteId === m.id) {
      if (armTimerRef.current) {
        clearTimeout(armTimerRef.current)
        armTimerRef.current = null
      }
      setArmedDeleteId(null)
      void deleteForEveryone(m)
      return
    }
    setArmedDeleteId(m.id)
    if (armTimerRef.current) clearTimeout(armTimerRef.current)
    armTimerRef.current = setTimeout(() => {
      armTimerRef.current = null
      setArmedDeleteId(null)
    }, DELETE_ARM_MS)
  }

  /** LIQUID GLASS MESSAGE MENU — shared reply starter for the hover
   *  action and the right-click glass menu (single source of truth). */
  const startReplyFor = (m: MessageDTO) => {
    const th = thread
    if (!th) return
    const senderUser = users[m.senderId]
    const name = senderUser?.displayName ?? m.sender?.displayName ?? t('bubble.unknown')
    // SUPER-APP WAVE kinds → kind label only (secret text never leaks).
    const sealedPreview = previewForKind(m.kind, th.plaintext[m.id], t)
    let preview = sealedPreview ?? th.plaintext[m.id] ?? ''
    if (!sealedPreview) {
      try {
        const meta = JSON.parse(preview) as { caption?: string; name?: string }
        if (meta && typeof meta === 'object')
          preview = meta.caption ?? meta.name ?? t('bubble.attachment')
      } catch {
        /* plain text */
      }
      if (!preview)
        preview =
          m.kind === 'IMAGE'
            ? t('bubble.photo')
            : m.kind === 'FILE'
              ? t('bubble.file')
              : t('bubble.encryptedMessage')
    }
    setReplyTo({ id: m.id, name, preview: preview.slice(0, 90) })
    taRef.current?.focus()
  }

  /** Start rewriting one of my own TEXT messages: seed the composer with the
   *  decrypted body and switch send into edit mode. */
  const startEditFor = (m: MessageDTO) => {
    const th = thread
    if (!th || m.senderId !== me?.id || m.kind !== 'TEXT') return
    const text = th.plaintext[m.id]
    if (!text) {
      useErkama.getState().pushToast('error', t('bubble.decrypting'))
      return
    }
    setEditing({ id: m.id })
    setReplyTo(null)
    setDraft(text)
    taRef.current?.focus()
  }

  const cancelEdit = () => {
    setEditing(null)
    setDraft('')
  }

  /** LIQUID GLASS MESSAGE MENU — copy the decrypted text of a text-like
   *  message to the clipboard (device-local only; ciphertext never copied). */
  const copyMessageText = (m: MessageDTO) => {
    const th = thread
    if (!th) return
    const text = th.plaintext[m.id]
    if (!text) return
    void navigator.clipboard
      .writeText(text)
      .then(() => useErkama.getState().pushToast('ok', t('toast.copied')))
      .catch(() => useErkama.getState().pushToast('error', 'COPY FAILED'))
  }

  /** Shared cleanup after any successful draft-consuming send (TEXT/INK/BURN/CAPSULE). */
  const clearDraftAfterSend = () => {
    setDraft('')
    setReplyTo(null)
    // Draft consumed — clear the persisted copy.
    if (activeId) {
      const map = loadDraftsMap()
      delete map[activeId]
      saveDraftsMap(map)
    }
    if (taRef.current) taRef.current.style.height = 'auto'
    if (typingStopRef.current) {
      clearTimeout(typingStopRef.current)
      typingStopRef.current = null
    }
    lastTypingRef.current = 0
  }

  const doSend = async () => {
    const text = draft.trim()
    if (!text || upload) return
    if (sendingRef.current) return // audit F-7: one send in flight
    // ── PRIVACY: on-device PII / phishing guard BEFORE sealing.
    if (privacyClient.piiGuard) {
      const guard = guardText(text)
      if (guard.risk !== 'clean') {
        piiTextRef.current = text
        setPiiResult(guard)
        return
      }
    }
    sendingRef.current = true
    try {
      if (editing) {
        const rewritten = await editText(editing.id, text)
        if (!rewritten) return
        setEditing(null)
        clearDraftAfterSend()
        return
      }
      // Await the result: on an encryption failure the draft is KEPT so the
      // user can retry instead of losing the message silently.
      const sent = await sendText(text, selectedTtl, replyTo?.id ?? undefined)
      if (!sent) return
      clearDraftAfterSend()
    } finally {
      sendingRef.current = false
    }
  }

  /** PII guard: send the redacted version of the draft. */
  const sendRedacted = async () => {
    const text = piiTextRef.current
    const result = piiResult
    setPiiResult(null)
    if (!text || !result) return
    const spans = result.pii.filter((p) => p.span).map((p) => p.span as [number, number])
    const redacted = redactSpans(text, spans)
    if (!redacted.trim()) return
    sendingRef.current = true
    try {
      const sent = await sendText(redacted, selectedTtl, replyTo?.id ?? undefined)
      if (sent) clearDraftAfterSend()
    } finally {
      sendingRef.current = false
    }
  }

  /** PII guard: explicit user override — send the original text. */
  const doSendForce = async () => {
    const text = piiTextRef.current
    setPiiResult(null)
    if (!text) return
    sendingRef.current = true
    try {
      const sent = await sendText(text, selectedTtl, replyTo?.id ?? undefined)
      if (sent) clearDraftAfterSend()
    } finally {
      sendingRef.current = false
    }
  }

  // ── SUPER-APP WAVE: seal the current draft as INK / BURN ──
  const sendDraftAsKind = async (
    send: (text: string, replyToId: string | null) => Promise<boolean>,
    kindLabel: string,
  ) => {
    const text = draft.trim()
    // BUGFIX ("ink and burn are grayed out"): the pills were DISABLED on an
    // empty draft — users read that as a broken feature. They are now always
    // tappable and explain what they need instead of silently dimming.
    if (!text) {
      useErkama.getState().pushToast('info', `TYPE A MESSAGE FIRST — ${kindLabel} SEALS YOUR DRAFT`)
      taRef.current?.focus()
      return
    }
    if (upload) {
      useErkama.getState().pushToast('info', 'WAIT FOR THE UPLOAD TO FINISH')
      return
    }
    if (sendingRef.current) return // audit F-7: one send in flight
    sendingRef.current = true
    try {
      const sent = await send(text, replyTo?.id ?? null)
      if (!sent) return
      clearDraftAfterSend()
    } finally {
      sendingRef.current = false
    }
  }

  const sendInkDraft = async () => {
    if (kindBusy) return
    setKindBusy('ink')
    try {
      await sendDraftAsKind((text, replyId) => useErkama.getState().sendInk(text, selectedTtl, replyId), 'INK')
    } finally {
      setKindBusy(null)
    }
  }

  const sendBurnDraft = async () => {
    if (kindBusy) return
    setKindBusy('burn')
    try {
      await sendDraftAsKind((text, replyId) => useErkama.getState().sendBurn(text, replyId), 'BURN')
    } finally {
      setKindBusy(null)
    }
  }

  // ── WhatsApp-style send preview (image) ──
  const openImagePreview = (file: File) => {
    // PRIVACY: animate GIFs can't go through the canvas pipeline without
    // killing the animation — they pass through (already metadata-light
    // from the proxy); still images route through the face editor.
    const isAnimated = file.type === 'image/gif'
    if (!isAnimated && privacyClient.imageFaceGuard) {
      setFaceEditFile(file)
      return
    }
    setPreviewFile(file)
    setCaption('')
    setViewOnce(false)
    try {
      setPreviewUrl(URL.createObjectURL(file))
    } catch {
      setPreviewUrl(null)
    }
  }

  const onFaceEditDone = (out: File | null) => {
    const src = faceEditFile
    setFaceEditFile(null)
    if (!out || !src) return
    setPreviewFile(out)
    setCaption('')
    setViewOnce(false)
    try {
      setPreviewUrl(URL.createObjectURL(out))
    } catch {
      setPreviewUrl(null)
    }
  }

  const closePreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPreviewUrl(null)
    setPreviewFile(null)
    setCaption('')
  }

  const sendPreviewImage = async () => {
    if (!previewFile || imgBusy) return
    setImgBusy(true)
    try {
      const sent = await sendImage(previewFile, caption.trim(), selectedTtl, replyTo?.id ?? undefined, viewOnce)
      if (sent) {
        setReplyTo(null)
        closePreview()
      }
    } finally {
      setImgBusy(false)
    }
  }

  // ── 5 GB chunked E2EE file pipeline ──────────────────────

  const cancelUpload = () => {
    uploadAbortRef.current?.abort()
    uploadAbortRef.current = null
    setUpload(null)
    useErkama.getState().pushToast('info', t('toast.uploadAborted'))
  }

  // ESC aborts the in-flight upload (AbortController stops fetches; the
  // encrypt generator halts on its next chunk boundary).
  React.useEffect(() => {
    if (!upload || upload.phase === 'done' || upload.phase === 'error') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelUpload()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [upload])

  const runFileUpload = async (file: File, ttlSeconds: number) => {
    const convId = activeId
    const conv = convId ? conversations.find((c) => c.id === convId) : undefined
    const vault = useErkama.getState().vault
    if (!convId || !conv || !vault) return

    const ac = new AbortController()
    uploadAbortRef.current = ac
    setUpload({ phase: 'encrypting', pct: 0, name: file.name, size: file.size })

    try {
      // Version-aware key resolution straight from the store (single source
      // of truth — handles room re-keys, identity re-provisioning, stale caches).
      const st = useErkama.getState()
      const mediaKey = await st.resolveMediaKey(convId) // FILE bytes — same key domain as IMAGE media
      const contentKey = await st.resolveContentKey(convId) // metadata envelope — same as every message
      if (!mediaKey || !contentKey) throw new Error('NO CONTENT KEY')

      // Encrypt + upload interleaved, one 4 MiB slice at a time — peak heap
      // stays O(CHUNK_BYTES) for a 5 GB payload. Overall progress weights
      // the two stages 50/50: seal 0→50 %, transmit 50→100 %.
      const enc = encryptFileChunks(file, mediaKey, { signal: ac.signal })
      const { uploadId } = await api.uploadInit({ size: enc.totalSize, chunkCount: enc.chunkCount })

      let encryptedBytes = 0
      let uploadedBytes = 0
      for await (const chunk of enc.stream) {
        if (ac.signal.aborted) throw abortError()
        await postChunkWithRetry(uploadId, chunk.index, chunk.cipher, ac.signal)
        encryptedBytes += chunk.plainBytes
        uploadedBytes += chunk.plainBytes
        const pct = Math.floor(((encryptedBytes + uploadedBytes) / (2 * enc.totalSize)) * 100)
        setUpload((u) => (u ? { ...u, phase: 'uploading', pct: Math.min(99, pct) } : u))
      }

      setUpload((u) => (u ? { ...u, phase: 'finalizing', pct: 100 } : u))
      const fin = await api.uploadFinalize({
        uploadId,
        iv: enc.iv,
        size: enc.totalSize,
        chunkCount: enc.chunkCount,
      })

      // FILE envelope: a tiny E2EE metadata ciphertext — exactly how IMAGE
      // messages carry {caption, mime, name}. The message iv stays the
      // metadata envelope IV (store decryptThread depends on it); the file's
      // base IV rides inside the metadata AND in the server's X-Erk-Iv
      // header for the disk-backed stream.
      const metaPlain = JSON.stringify({
        t: 'file',
        name: file.name,
        size: file.size,
        mime: file.type || 'application/octet-stream',
        iv: enc.iv,
      })
      // v2 envelope: AAD-bound metadata + conversation-bound signature.
      const sealed = await e2ee.sealEnvelope(contentKey, metaPlain, convId, me?.id ?? '', 'FILE')
      const signature = await e2ee.signEnvelope(vault.signingPrivJwk, convId, sealed.iv, sealed.ciphertext)
      const { message } = await api.sendMessage(convId, {
        kind: 'FILE',
        ciphertext: sealed.ciphertext,
        iv: sealed.iv,
        signature,
        mediaId: fin.id,
        ttlSeconds: ttlSeconds > 0 ? ttlSeconds : undefined,
        replyToId: replyTo?.id ?? undefined,
      })
      appendFileMessage(convId, message, metaPlain, file.size)
      setReplyTo(null)

      setUpload({ phase: 'done', pct: 100, name: file.name, size: file.size })
      useErkama
        .getState()
        .pushToast('ok', t('toast.fileSent', { size: formatBytes(file.size) }))
      window.setTimeout(() => setUpload(null), 2000)
    } catch (err) {
      if (isAbortError(err)) return
      setUpload((u) => (u ? { ...u, phase: 'error' } : null))
      useErkama.getState().pushToast('error', t('toast.uploadFailed'))
    } finally {
      if (uploadAbortRef.current === ac) uploadAbortRef.current = null
    }
  }

  const onBigFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || imgBusy || upload) return
    if (file.size > MAX_UPLOAD_BYTES) {
      useErkama.getState().pushToast('error', t('toast.fileTooBig'))
      return
    }
    if (file.size < 1) {
      useErkama.getState().pushToast('error', t('toast.emptyFile'))
      return
    }
    // PRIVACY: video attachments route through the on-device face
    // anonymization pipeline (opt-out via the Privacy Center).
    if (file.type.startsWith('video/') && privacyClient.videoFaceGuard) {
      setVideoPrivacyFile(file)
      return
    }
    void runFileUpload(file, selectedTtl)
  }

  const onVideoPrivacyDone = (out: File | null) => {
    setVideoPrivacyFile(null)
    if (!out) return
    void runFileUpload(out, selectedTtl)
  }

  // ── E2EE VOICE NOTES (mic → sealed FILE envelope) ────────────
  // When the draft is empty the mic replaces the send button (WhatsApp
  // pattern). Audio rides the FILE pipeline: the relay sees an opaque
  // blob + sealed metadata — never a waveform.

  const releaseMic = () => {
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current)
      recTimerRef.current = null
    }
    recStreamRef.current?.getTracks().forEach((tr) => tr.stop())
    recStreamRef.current = null
    void audioCtxRef.current?.close().catch(() => undefined)
    audioCtxRef.current = null
  }

  const stopRecording = (send: boolean) => {
    const rec = recRef.current
    if (!rec) return
    recCancelRef.current = !send
    try {
      if (rec.state === 'recording') rec.stop()
    } catch {
      releaseMic()
      recRef.current = null
      setRecording(false)
      setRecMs(0)
    }
  }

  const startRecording = async () => {
    if (recording || imgBusy || upload) return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      useErkama.getState().pushToast('error', t('chat.voiceUnsupported'))
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      recStreamRef.current = stream
      recChunksRef.current = []
      recWaveRef.current = []
      recCancelRef.current = false
      recStartRef.current = Date.now()
      setRecMs(0)
      setRecording(true)
      // Live mic-level sampling → waveform bars (client-local; the series
      // is sealed INSIDE the envelope — the relay never sees the shape).
      try {
        const ctx = new AudioContext()
        audioCtxRef.current = ctx
        const src = ctx.createMediaStreamSource(stream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        src.connect(analyser)
        const buf = new Uint8Array(analyser.frequencyBinCount)
        recTimerRef.current = setInterval(() => {
          analyser.getByteTimeDomainData(buf)
          let sum = 0
          for (let i = 0; i < buf.length; i++) {
            const d = buf[i] - 128
            sum += d * d
          }
          const rms = Math.sqrt(sum / buf.length)
          // RMS ∈ [0,128] → normalized 2..100 waveform bar.
          recWaveRef.current.push(Math.max(2, Math.min(100, Math.round((rms / 128) * 280))))
          const ms = Date.now() - recStartRef.current
          setRecMs(ms)
          if (ms >= VOICE_MAX_MS) stopRecording(true) // hard cap: auto-send
        }, 100)
      } catch {
        // Analyser unavailable — timer-only fallback with a synthetic level.
        recTimerRef.current = setInterval(() => {
          recWaveRef.current.push(30)
          const ms = Date.now() - recStartRef.current
          setRecMs(ms)
          if (ms >= VOICE_MAX_MS) stopRecording(true)
        }, 100)
      }
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : ''
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
      recRef.current = rec
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) recChunksRef.current.push(e.data)
      }
      rec.onstop = async () => {
        const ms = Date.now() - recStartRef.current
        const blob = new Blob(recChunksRef.current, { type: rec.mimeType || 'audio/webm' })
        const cancelled = recCancelRef.current
        const wave = downsampleWave(recWaveRef.current)
        const ttl = selectedTtl
        const replyId = replyTo?.id ?? null
        releaseMic()
        recRef.current = null
        setRecording(false)
        setRecMs(0)
        if (cancelled) return
        if (ms < 500 || blob.size === 0) {
          useErkama.getState().pushToast('info', t('chat.voiceTooShort'))
          return
        }
        const sent = await useErkama.getState().sendVoice(blob, ms, wave, ttl, replyId)
        if (sent) setReplyTo(null)
      }
      rec.start(100)
    } catch {
      releaseMic()
      recRef.current = null
      setRecording(false)
      setRecMs(0)
      useErkama.getState().pushToast('error', t('chat.voiceDenied'))
    }
  }

  // ── SEND LATER outbox + in-thread search (hooks BEFORE the early return —
  // rules-of-hooks: these selectors must run on every render) ──
  const scheduled = useErkama((s) => s.scheduled)
  const scheduledForConv = React.useMemo(
    () =>
      activeId
        ? scheduled.filter((s) => s.convId === activeId).sort((a, b) => a.sendAt - b.sendAt)
        : [],
    [scheduled, activeId],
  )
  // Search runs over the DECRYPTED plaintext cache; hidden-for-me and
  // metadata-grade envelopes are excluded exactly like the visible list.
  const searchHits = React.useMemo(() => {
    const q = searchQ.trim().toLowerCase()
    if (!searchOpen || !q || !thread) return []
    return thread.messages
      .filter(
        (m) =>
          !hiddenForMe.has(m.id) &&
          m.kind !== 'REACTION' &&
          m.kind !== 'VOTE' &&
          m.kind !== 'SIGNAL' &&
          (thread.plaintext[m.id] ?? '').toLowerCase().includes(q),
      )
      .map((m) => m.id)
  }, [searchOpen, searchQ, thread, hiddenForMe])

  // ── empty state (no active channel) ──
  if (!activeId || !conv) {
    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {!embedded ? <div className="lg-panel absolute inset-0 z-0 md:rounded-3xl" aria-hidden /> : null}
        <div className="relative z-[1] flex min-h-0 flex-1 flex-col items-center justify-center gap-5 px-6 text-center">
          <ErAvatar name="UCXP" accent="var(--erk-red)" size={64} />
          <div>
            <NDotText className="text-[20px] font-bold text-erk-bright" weight={800}>
              {t('chat.pickConversation')}
            </NDotText>
            <p className="mx-auto mt-2 max-w-sm text-[14px] leading-relaxed text-erk-dim">
              {t('chat.pickHint')}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <ErkBadge>E2EE</ErkBadge>
            <ErkBadge>MEGOLM</ErkBadge>
            <ErkBadge>SAS VERIFY</ErkBadge>
          </div>
        </div>
      </div>
    )
  }

  const title =
    conv.type === 'DIRECT' ? (other?.displayName ?? t('sidebar.direct')) : (conv.name ?? t('sidebar.group'))
  const accent = conv.type === 'DIRECT' ? (other?.accent ?? 'var(--erk-red)') : (me?.accent ?? 'var(--erk-red)')
  const headerAvatar = conv.type === 'DIRECT' ? other?.avatar : null
  const peerReadAt = conv.type === 'DIRECT' ? (peerRead[conv.id] ?? null) : null
  const messages = thread?.messages ?? []
  // C3-F28 — thread-load-failure detection. The store records NO error field
  // (openConversation just sets loading:false with an empty message array on
  // failure), so failures are derived here: the conversation meta still
  // carries lastMessage — the server KNOWS the thread is non-empty — while
  // the local thread is empty and not loading. Conversations that
  // legitimately have zero messages have lastMessage === null → true empty
  // state.
  const threadLoadFailed =
    !!thread && !thread.loading && messages.length === 0 && !!conv.lastMessage
  // Delete-for-me is a view-level filter (store.ts untouched).
  // Metadata-grade envelopes never render as bubbles: REACTION (aggregate
  // pills), VOTE (poll tallies) and SIGNAL (burnack protocol) are data.
  const visibleMessages = messages.filter(
    (m) =>
      !hiddenForMe.has(m.id) &&
      m.kind !== 'REACTION' &&
      m.kind !== 'VOTE' &&
      m.kind !== 'SIGNAL',
  )
  const isGroup = conv.type === 'GROUP'

  const jumpToHit = (idx: number) => {
    if (searchHits.length === 0) return
    const i = ((idx % searchHits.length) + searchHits.length) % searchHits.length
    setSearchIdx(i)
    const id = searchHits[i]
    setSearchHitId(id)
    document.getElementById(`msg-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  // Draft a reply from the last few visible lines. The plaintext is already
  // decrypted in this tab; it is handed to our own server, which forwards it
  // to the deployment's provider. Nothing is stored on either side.
  const draftWithAi = async () => {
    if (aiBusy) return
    setAiBusy(true)
    try {
      const recent = visibleMessages
        .slice(-6)
        .map((m) => {
          const who = m.senderId === me?.id ? 'me' : users[m.senderId]?.displayName ?? 'them'
          const body = thread?.plaintext[m.id] ?? ''
          return body ? `${who}: ${body}` : ''
        })
        .filter(Boolean)
        .join('\n')
      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: recent
            ? `Conversation so far:\n${recent}\n\nDraft my next reply.`
            : 'Draft a short, friendly opening message.',
          tone: 'warm and concise',
        }),
      })
      if (!res.ok) return
      const data = (await res.json()) as { text?: string }
      if (typeof data.text === 'string' && data.text) setDraft(data.text)
    } catch {
      // Silent: the composer keeps whatever the user typed.
    } finally {
      setAiBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* LIQUID GLASS sheet — the backdrop material lives on a SIBLING
          layer so its backdrop-filter never becomes a containing block
          for the fixed-position overlays rendered below (GIF picker,
          FaceEditor, PII guard, image preview — the “QR doesn't work”
          lesson from the settings sheet). Embedded mode (FIGMA shell)
          inherits the shell-view panel instead. */}
      {!embedded ? <div className="lg-panel absolute inset-0 z-0 md:rounded-3xl" aria-hidden /> : null}

      {/* conversation switch spring — header + thread + composer enter
          as one glass sheet when the active chat changes */}
      <motion.div
        key={conv.id}
        className="relative z-[1] flex min-h-0 flex-1 flex-col"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 340, damping: 32 }}
      >
      {/* ── header (glass bar, rounded avatar, call buttons) ── */}
      <div className="hairline-b flex h-16 shrink-0 items-center gap-2.5 bg-[color-mix(in_srgb,var(--erk-bg)_38%,transparent)] px-4 backdrop-blur-xl md:px-5">
        <button
          type="button"
          onClick={() => {
            onBack()
            closeConversation()
          }}
          aria-label="Back"
          className="lg-glass-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-erk md:hidden"
        >
          <ArrowLeft size={19} />
        </button>
        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          aria-label={`${title} — ${t('common.settings')}`}
          title={title}
        >
          <ErAvatar name={title} accent={accent} avatar={headerAvatar} size={42} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-[16px] font-bold text-erk-bright">{title}</span>
              {conv.type === 'DIRECT' && other && verified[other.id] ? (
                <ErkBadge tone="white">{t('verified.badge')}</ErkBadge>
              ) : null}
            </div>
            {isTyping ? (
              <div className="flex items-center gap-1.5">
                <span className="typing-dot inline-block h-[5px] w-[5px] rounded-full bg-erk-accent" />
                <span className="typing-dot inline-block h-[5px] w-[5px] rounded-full bg-erk-accent" />
                <span className="typing-dot inline-block h-[5px] w-[5px] rounded-full bg-erk-accent" />
                <span className="text-[12px] font-semibold text-erk-accent">{t('common.typing')}</span>
              </div>
            ) : isGroup ? (
              <span className="block truncate text-[12px] text-erk-dim">
                {t('chat.membersEncrypted', { count: conv.members.length })}
              </span>
            ) : presence[other?.id ?? ''] ? (
              <span className="block truncate text-[12px] font-semibold text-erk-accent">{t('common.online')}</span>
            ) : (
              <span className="block truncate text-[12px] text-erk-dim">
                {t('chat.lastSeen', {
                  time: other?.lastSeenAt
                    ? formatDistanceToNow(new Date(other.lastSeenAt), { addSuffix: true })
                    : t('chat.lastSeenUnknown'),
                })}
              </span>
            )}
          </div>
        </button>
        <div className="flex shrink-0 items-center gap-2">
          {/* in-thread search over decrypted plaintext (client-local) */}
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v)
              setSearchQ('')
              setSearchIdx(0)
              setSearchHitId(null)
            }}
            title={t('search.open')}
            aria-label={t('search.open')}
            aria-expanded={searchOpen}
            className={`lg-glass-btn flex h-10 w-10 items-center justify-center rounded-full ${
              searchOpen ? 'lg-glass-danger text-white' : 'text-erk'
            }`}
          >
            <Search size={16} />
          </button>
          {/* call actions — single CallLauncher (audio + video + quality, busy-guarded) */}
          <CallLauncher conversationId={conv.id} />
          <button
            type="button"
            onClick={() => onOpenVerify(memberIds)}
            title="Key verification"
            aria-label="Key verification"
            className="lg-glass-btn hidden h-10 w-10 items-center justify-center rounded-full text-erk sm:flex"
          >
            <ShieldCheck size={17} />
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className="lg-glass-btn hidden h-10 w-10 items-center justify-center rounded-full text-erk sm:flex"
          >
            <Settings2 size={17} />
          </button>
        </div>
      </div>

      {/* ── in-thread search bar (replaces the scheduled strip while open) ── */}
      {searchOpen ? (
        <div className="hairline-b flex h-11 shrink-0 items-center gap-2 px-4 md:px-5">
          <Search size={14} className="shrink-0 text-erk-dim" aria-hidden />
          <input
            autoFocus
            value={searchQ}
            onChange={(e) => {
              setSearchQ(e.target.value)
              setSearchIdx(0)
              setSearchHitId(null)
            }}
            onKeyDown={(e) => {
              // OFF-BY-ONE GUARD: the very first Enter (no hit selected
              // yet) jumps to hit #1 — not to hit #2.
              if (e.key === 'Enter')
                jumpToHit(searchHitId === null ? searchIdx : searchIdx + (e.shiftKey ? -1 : 1))
              if (e.key === 'Escape') {
                setSearchOpen(false)
                setSearchQ('')
                setSearchHitId(null)
              }
            }}
            placeholder={t('search.placeholder')}
            aria-label={t('search.placeholder')}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-erk-fg outline-none placeholder:text-erk-dim"
          />
          {searchQ.trim() ? (
            <>
              <span className="shrink-0 text-[11px] font-semibold tabular-nums text-erk-dim" role="status">
                {searchHits.length === 0
                  ? t('search.noHits')
                  : `${searchIdx + 1}/${searchHits.length}`}
              </span>
              <button
                type="button"
                onClick={() => jumpToHit(searchIdx - 1)}
                disabled={searchHits.length === 0}
                title={t('search.prev')}
                aria-label={t('search.prev')}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk disabled:opacity-30"
              >
                <ChevronUp size={15} />
              </button>
              <button
                type="button"
                onClick={() => jumpToHit(searchIdx + 1)}
                disabled={searchHits.length === 0}
                title={t('search.next')}
                aria-label={t('search.next')}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk disabled:opacity-30"
              >
                <ChevronDown size={15} />
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false)
              setSearchQ('')
              setSearchHitId(null)
            }}
            title={t('search.close')}
            aria-label={t('search.close')}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk"
          >
            <X size={15} />
          </button>
        </div>
      ) : scheduledForConv.length > 0 ? (
        /* ── SEND LATER strip — pending scheduled sends for THIS chat ── */
        <button
          type="button"
          onClick={() => setScheduledOpen(true)}
          className="hairline-b flex h-10 w-full shrink-0 items-center gap-2 px-4 text-left transition-colors hover:bg-erk/5 md:px-5"
        >
          <Clock size={14} className="shrink-0 text-erk-red" aria-hidden />
          <span className="truncate text-[11.5px] font-bold text-erk-fg">
            {t('schedule.pending', { n: scheduledForConv.length })}
          </span>
          <span className="ml-auto shrink-0 text-[11px] font-semibold tabular-nums text-erk-dim">
            {scheduledForConv[0].sendAt > 0
              ? t('schedule.next', { time: format(new Date(scheduledForConv[0].sendAt), 'HH:mm') })
              : t('schedule.sending')}
          </span>
        </button>
      ) : null}

      {/* ── messages ── */}
      <div ref={scrollRef} className="erk-scroll min-h-0 flex-1 overflow-y-auto px-3.5 py-5 md:px-6">
        {!thread || thread.loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <DotSpinner className="text-erk-dim" />
            <span className="text-[13px] text-erk-dim">{t('chat.pullingHistory')}</span>
          </div>
        ) : threadLoadFailed ? (
          /* C3-F28 — load-failure intermediate state (never the cheerful
             empty state when the server says the thread is non-empty). */
          <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
            <NDotText className="text-[11px] tracking-[0.22em] text-erk-red" weight={700}>
              COULD NOT LOAD MESSAGES
            </NDotText>
            <button
              type="button"
              onClick={() => activeId && void openConversation(activeId)}
              className="font-ndot border border-erk-line px-4 py-2 text-[10px] tracking-[0.25em] text-erk-dim transition-colors hover:border-erk-red/60 hover:text-erk-red"
            >
              RETRY
            </button>
          </div>
        ) : visibleMessages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <span className="rounded-full bg-erk/6 px-4 py-2 text-[13px] font-medium text-erk-dim">
              {t('chat.noMessagesSayHi')}
            </span>
          </div>
        ) : (
          visibleMessages.map((m, i) => {
            const senderUser = users[m.senderId]
            const quoted = m.replyToId ? resolveQuote(thread, m.replyToId, users, t) : null
            // LIQUID GLASS — messages that just arrived/received get the
            // elastic spring-entrance (history mounts silently: a 200-message
            // thread must never stagger-animate on open).
            const isFresh = Date.now() - new Date(m.createdAt).getTime() < 5000
            return (
              <div
                key={m.id}
                id={`msg-${m.id}`}
                className={`mb-3 scroll-mt-24 ${isFresh ? 'lg-pop-msg' : ''} ${
                  searchHitId === m.id
                    ? 'rounded-2xl ring-2 ring-erk-red/70 ring-offset-4 ring-offset-transparent'
                    : ''
                }`}
              >
                <ChatBubble
                  message={m}
                  plaintext={thread.plaintext[m.id]}
                  isOwn={m.senderId === me?.id}
                  senderVerified={thread.senderVerified?.[m.id] ?? true}
                  senderName={senderUser?.displayName ?? m.sender?.displayName ?? t('bubble.unknown')}
                  senderAccent={senderUser?.accent ?? m.sender?.accent ?? 'var(--erk-red)'}
                  senderAvatar={senderUser?.avatar ?? m.sender?.avatar ?? null}
                  showSender={i === 0 || visibleMessages[i - 1].senderId !== m.senderId}
                  peerReadAt={peerReadAt}
                  convType={conv.type}
                  replyQuote={quoted}
                  onDeleteEveryone={
                    m.senderId === me?.id ? () => requestDeleteForEveryone(m) : undefined
                  }
                  onDeleteMe={() => hideForMe(m.id)}
                  deleteBusy={deletingId === m.id}
                  deleteArmed={armedDeleteId === m.id}
                  onReply={() => startReplyFor(m)}
                  onEdit={m.senderId === me?.id && m.kind === 'TEXT' && !!thread.plaintext[m.id]
                    ? () => startEditFor(m)
                    : undefined}
                  onContextMenu={(e) => setMsgMenu({ x: e.clientX, y: e.clientY, msgId: m.id })}
                />
              </div>
            )
          })
        )}
      </div>

      {/* LIQUID GLASS — message context menu (right-click / long-press).
          Items are rebuilt every render against the live thread: Copy only
          offered for decrypted text, Delete-for-everyone only for own
          messages with the arm-confirm flow, Delete-for-me always. */}
      {msgMenu ? (
        <GlassContextMenu
          x={msgMenu.x}
          y={msgMenu.y}
          onClose={() => setMsgMenu(null)}
          items={(() => {
            const m = visibleMessages.find((x) => x.id === msgMenu.msgId)
            if (!m || !thread) return []
            const hasText = !!thread.plaintext[m.id]
            const items: Array<{ label: string; icon: React.ReactNode; danger?: boolean; onSelect: () => void }> = [
              {
                label: t('common.reply'),
                icon: <Reply size={15} />,
                onSelect: () => startReplyFor(m),
              },
            ]
            if (hasText)
              items.push({
                label: t('bubble.copy'),
                icon: <Copy size={15} />,
                onSelect: () => copyMessageText(m),
              })
            items.push({
              label: t('bubble.deleteMe'),
              icon: <EyeOff size={15} />,
              danger: true,
              onSelect: () => hideForMe(m.id),
            })
            if (m.senderId === me?.id && m.kind === 'TEXT' && hasText)
              items.push({
                label: t('bubble.edit'),
                icon: <Pencil size={15} />,
                onSelect: () => startEditFor(m),
              })
            if (m.senderId === me?.id)
              items.push({
                label: armedDeleteId === m.id ? t('bubble.tapAgain') : t('bubble.deleteEveryone'),
                icon: <Trash2 size={15} />,
                danger: true,
                onSelect: () => requestDeleteForEveryone(m),
              })
            return items
          })()}
        />
      ) : null}

      {/* C3-F12 — jump-to-latest pill (visible while reading up-thread) */}
      {showJump && visibleMessages.length > 0 ? (
        <button
          type="button"
          onClick={jumpToLatest}
          aria-label="JUMP TO LATEST"
          title="JUMP TO LATEST"
          className="lg-glass-btn absolute bottom-3 right-4 z-20 flex h-9 w-9 items-center justify-center rounded-full text-erk hover:text-erk-red"
        >
          <ChevronDown size={17} />
        </button>
      ) : null}

      {/* ── composer ── */}
      <div className="shrink-0 bg-[color-mix(in_srgb,var(--erk-bg)_30%,transparent)] px-3 pb-3 pt-2 backdrop-blur-xl max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-5">
        {/* TTL selector — quiet glass pills */}
        <div className="erk-scroll mb-2 flex gap-1.5 overflow-x-auto" role="group" aria-label="Self-destruct timer">
          {TTL_OPTIONS.map((o) => (
            <button
              key={o.v}
              type="button"
              title={o.v === 0 ? t('chat.ttlOff') : t('chat.ttlAfter', { time: o.l })}
              onClick={() => setSelectedTtl(o.v)}
              className={`h-6.5 shrink-0 rounded-full px-3 text-[11px] font-semibold transition-all ${
                selectedTtl === o.v
                  ? 'bg-erk-red text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]'
                  : 'lg-chip text-erk-dim hover:text-erk'
              }`}
            >
              {o.l}
            </button>
          ))}
          {aiEnabled ? (
            <button
              type="button"
              onClick={() => void draftWithAi()}
              disabled={aiBusy}
              title="Draft a reply with AI"
              className="ml-auto inline-flex h-6.5 shrink-0 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-erk-dim transition-all hover:text-erk disabled:opacity-60 lg-chip"
            >
              <Sparkles size={12} aria-hidden />
              {aiBusy ? 'Drafting…' : 'Draft'}
            </button>
          ) : null}
        </div>

        {/* rewrite-in-progress bar — the composer now edits this message */}
        {editing ? (
          <div className="mb-2 flex items-stretch overflow-hidden rounded-xl bg-erk/10">
            <span className="w-[3px] shrink-0 bg-erk-bright" aria-hidden />
            <span className="min-w-0 flex-1 px-3 py-2">
              <span className="block text-[12px] font-bold text-erk-bright">{t('bubble.edit')}</span>
              <span className="block truncate text-[13px] text-erk-dim">{t('bubble.edit')}</span>
            </span>
            <button
              type="button"
              onClick={cancelEdit}
              aria-label="Cancel edit"
              className="flex w-11 shrink-0 items-center justify-center text-erk-dim hover:text-erk"
            >
              <X size={15} />
            </button>
          </div>
        ) : null}

        {/* WhatsApp-style reply quote bar */}
        {replyTo ? (
          <div className="mb-2 flex items-stretch overflow-hidden rounded-xl bg-erk/10">
            <span className="w-[3px] shrink-0 bg-erk-red" aria-hidden />
            <span className="min-w-0 flex-1 px-3 py-2">
              <span className="block text-[12px] font-bold text-erk-red">{replyTo.name}</span>
              <span className="block truncate text-[13px] text-erk-dim">{replyTo.preview}</span>
            </span>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              aria-label="Cancel reply"
              className="flex w-11 shrink-0 items-center justify-center text-erk-dim hover:text-erk"
            >
              <X size={15} />
            </button>
          </div>
        ) : null}

        {/* ── 5 GB upload panel (inline strip above the composer) ── */}
        {upload ? (
          <div className="mb-2 rounded-2xl border border-erk-line bg-erk-surface px-3 py-2.5">
            <div className="flex items-center gap-2">
              <FileUp size={15} className="shrink-0 text-erk-red" aria-hidden />
              <NDotText className="shrink-0 text-[11px] font-bold text-erk-bright">
                {t(PHASE_KEY[upload.phase])}
              </NDotText>
              <span className="min-w-0 flex-1 truncate text-[13px] text-erk-fg">{upload.name}</span>
              <NDotText className="shrink-0 text-[11px] text-erk-dim">{formatBytes(upload.size)}</NDotText>
              <NDotText className="shrink-0 text-[11px] font-bold text-erk-red">
                {upload.phase === 'error' ? 'ERR' : `${upload.pct}%`}
              </NDotText>
              {upload.phase === 'error' ? (
                <button
                  type="button"
                  onClick={() => setUpload(null)}
                  aria-label="Dismiss failed upload"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-erk-dim hover:bg-erk/10 hover:text-erk"
                >
                  <X size={13} />
                </button>
              ) : upload.phase !== 'done' ? (
                <button
                  type="button"
                  onClick={cancelUpload}
                  className="h-7 shrink-0 rounded-full border border-erk-line px-3 text-[11px] font-semibold text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk"
                >
                  {t('common.cancel')}
                </button>
              ) : null}
            </div>
            <div
              className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-erk/10"
              role="progressbar"
              aria-label="Upload progress"
              aria-valuenow={upload.pct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={`h-full rounded-full ${upload.phase === 'error' ? 'bg-erk-dim' : 'bg-erk-red'} transition-[width]`}
                style={{ width: `${Math.min(100, Math.max(0, upload.pct))}%` }}
              />
            </div>
          </div>
        ) : null}

        {/* ── SUPER-APP WAVE tools tray ── */}
        {toolsOpen && !recording ? (
          <div className="erk-scroll mb-2 flex gap-1.5 overflow-x-auto" role="group" aria-label={t('tools.open')}>
            <button
              type="button"
              onClick={() => void sendInkDraft()}
              disabled={kindBusy !== null}
              title={t('tools.inkHint')}
              aria-label={t('tools.inkHint')}
              className={trayPillClass(kindBusy === 'ink')}
            >
              <Droplets size={15} aria-hidden />
              <NDotText
                className="inline-flex items-center gap-1 text-[9.5px] tracking-[0.14em]"
                weight={700}
              >
                {t('tools.ink')}
                {/* C4-F23: visible sealing feedback while the draft is in flight. */}
                {kindBusy === 'ink' ? <DotSpinner /> : null}
              </NDotText>
            </button>
            <button
              type="button"
              onClick={() => void sendBurnDraft()}
              disabled={kindBusy !== null}
              title={t('tools.burnHint')}
              aria-label={t('tools.burnHint')}
              className={trayPillClass(kindBusy === 'burn')}
            >
              <Flame size={15} aria-hidden />
              <NDotText
                className="inline-flex items-center gap-1 text-[9.5px] tracking-[0.14em]"
                weight={700}
              >
                {t('tools.burn')}
                {/* C4-F23: visible sealing feedback while the draft is in flight. */}
                {kindBusy === 'burn' ? <DotSpinner /> : null}
              </NDotText>
            </button>
            <button
              type="button"
              onClick={() => {
                setToolsOpen(false)
                setCapsuleOpen(true)
              }}
              disabled={imgBusy || !!upload}
              title={t('tools.capsule')}
              aria-label={t('tools.capsule')}
              className={trayPillClass(false)}
            >
              <Hourglass size={15} aria-hidden />
              <NDotText className="text-[9.5px] tracking-[0.14em]" weight={700}>
                {t('tools.capsule')}
              </NDotText>
            </button>
            <button
              type="button"
              onClick={() => {
                setToolsOpen(false)
                setPollOpen(true)
              }}
              disabled={imgBusy || !!upload}
              title={t('tools.poll')}
              aria-label={t('tools.poll')}
              className={trayPillClass(false)}
            >
              <BarChart3 size={15} aria-hidden />
              <NDotText className="text-[9.5px] tracking-[0.14em]" weight={700}>
                {t('tools.poll')}
              </NDotText>
            </button>
            <button
              type="button"
              onClick={() => {
                setToolsOpen(false)
                setRollOpen(true)
              }}
              disabled={imgBusy || !!upload}
              title={t('tools.roll')}
              aria-label={t('tools.roll')}
              className={trayPillClass(false)}
            >
              <Dices size={15} aria-hidden />
              <NDotText className="text-[9.5px] tracking-[0.14em]" weight={700}>
                {t('tools.roll')}
              </NDotText>
            </button>
            <button
              type="button"
              onClick={() => {
                setToolsOpen(false)
                setWalletOpen(true)
              }}
              disabled={imgBusy || !!upload}
              title={t('tools.wallet')}
              aria-label={t('tools.wallet')}
              className={trayPillClass(false)}
            >
              <Wallet size={15} aria-hidden />
              <NDotText className="text-[9.5px] tracking-[0.14em]" weight={700}>
                {t('tools.wallet')}
              </NDotText>
            </button>
            <button
              type="button"
              onClick={() => {
                setToolsOpen(false)
                setScheduleOpen(true)
              }}
              disabled={imgBusy || !!upload}
              title={t('tools.scheduleHint')}
              aria-label={t('tools.scheduleHint')}
              className={trayPillClass(false)}
            >
              <CalendarClock size={15} aria-hidden />
              <NDotText className="text-[9.5px] tracking-[0.14em]" weight={700}>
                {t('tools.schedule')}
              </NDotText>
            </button>
          </div>
        ) : null}

        {/* ── voice recording strip (replaces the composer row while REC) ── */}
        {recording ? (
          <div
            className="flex items-center gap-3 rounded-xl border border-erk-red/40 bg-erk-red/10 px-3 py-2"
            role="status"
            aria-label={t('chat.recordVoice')}
          >
            <span className="erk-rec-dot h-2.5 w-2.5 shrink-0 rounded-full bg-erk-red" aria-hidden />
            <span className="font-ndot shrink-0 text-[10px] font-bold tracking-[0.2em] text-erk-red">
              {t('chat.recording')}
            </span>
            <span className="min-w-0 flex-1 text-[13px] font-semibold tabular-nums text-erk-fg">
              {Math.floor(recMs / 60000)}:{String(Math.floor((recMs % 60000) / 1000)).padStart(2, '0')}
            </span>
            <button
              type="button"
              onClick={() => stopRecording(false)}
              aria-label="Discard voice note"
              title="Discard"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk-red"
            >
              <Trash2 size={17} />
            </button>
            <button
              type="button"
              onClick={() => stopRecording(true)}
              aria-label="Stop and send voice note"
              title="Stop and send"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-erk-red text-white transition-all hover:bg-erk-red/85 active:scale-95"
            >
              <Square size={15} />
            </button>
          </div>
        ) : (
        <div className="flex items-end gap-2">
          <button
            type="button"
            onClick={() => setToolsOpen((v) => !v)}
            disabled={imgBusy || !!upload}
            title={t('tools.open')}
            aria-label={t('tools.open')}
            aria-expanded={toolsOpen}
            className={`lg-glass-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40 ${
              toolsOpen ? 'lg-glass-danger text-white' : 'text-erk'
            }`}
          >
            <LayoutGrid size={19} />
          </button>
          <button
            type="button"
            onClick={() => bigFileRef.current?.click()}
            disabled={imgBusy || !!upload}
            title={t('chat.attachFile')}
            aria-label={t('chat.attachFile')}
            className="lg-glass-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-erk disabled:opacity-40"
          >
            <FileUp size={19} />
          </button>
          <input
            ref={bigFileRef}
            type="file"
            multiple={false}
            accept="*"
            className="hidden"
            onChange={(e) => onBigFile(e)}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={imgBusy || !!upload}
            title={t('chat.sendPhoto')}
            aria-label={t('chat.sendPhoto')}
            className="lg-glass-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-erk disabled:opacity-40"
          >
            <ImageIcon size={19} />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file || imgBusy || upload) return
              openImagePreview(file)
            }}
          />
          <button
            type="button"
            onClick={() => setGifOpen((v) => !v)}
            disabled={imgBusy || !!upload}
            title={t('chat.gifPicker')}
            aria-label={t('chat.gifPicker')}
            aria-expanded={gifOpen}
            className={`lg-glass-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40 ${
              gifOpen ? 'lg-glass-danger text-white' : 'text-erk'
            }`}
          >
            <ImagePlay size={19} />
          </button>

          {/* pill composer — Liquid Glass input field */}
          <div className="lg-field flex min-w-0 flex-1 items-end rounded-[22px] px-3.5 py-1">
            <textarea
              ref={taRef}
              rows={1}
              value={draft}
              placeholder={t('chat.messagePlaceholder')}
              aria-label={t('chat.messagePlaceholder')}
              className="max-h-[120px] min-w-0 flex-1 resize-none bg-transparent py-2 text-[15px] leading-snug text-erk-fg outline-none placeholder:text-erk-dim"
              onChange={(e) => {
                setDraft(e.target.value)
                // Persist the draft immediately (client-local only).
                if (activeId) {
                  const map = loadDraftsMap()
                  if (e.target.value) map[activeId] = e.target.value
                  else delete map[activeId]
                  saveDraftsMap(map)
                }
                handleTyping()
                resizeTextarea()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  doSend()
                }
                if (e.key === 'Escape' && replyTo) setReplyTo(null)
              }}
            />
          </div>

          {/* morphing send / voice button — springs between states */}
          <AnimatePresence mode="popLayout" initial={false}>
            {draft.trim() && !upload ? (
              <motion.span
                key="send"
                initial={{ scale: 0.3, opacity: 0, rotate: -40 }}
                animate={{ scale: 1, opacity: 1, rotate: 0 }}
                exit={{ scale: 0.3, opacity: 0, rotate: 40 }}
                transition={{ type: 'spring', stiffness: 520, damping: 24 }}
                className="inline-flex"
              >
                <button
                  type="button"
                  aria-label="Send"
                  className="shell-send h-11 w-11 outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                  disabled={!!upload}
                  onClick={doSend}
                >
                  <Send size={18} />
                </button>
              </motion.span>
            ) : (
              <motion.span
                key="mic"
                initial={{ scale: 0.3, opacity: 0, rotate: 40 }}
                animate={{ scale: 1, opacity: 1, rotate: 0 }}
                exit={{ scale: 0.3, opacity: 0, rotate: -40 }}
                transition={{ type: 'spring', stiffness: 520, damping: 24 }}
                className="inline-flex"
              >
                <button
                  type="button"
                  onClick={() => void startRecording()}
                  disabled={imgBusy || !!upload}
                  title={t('chat.recordVoice')}
                  aria-label={t('chat.recordVoice')}
                  className="lg-glass-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-erk disabled:opacity-40"
                >
                  <Mic size={19} />
                </button>
              </motion.span>
            )}
          </AnimatePresence>
          </div>
        )}
      </div>
      </motion.div>

      {/* ── GIF picker (opensource provider, E2EE on send) ── */}
      {gifOpen ? (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-erk-bg/75 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={t('chat.gifPicker')}
          onClick={(e) => {
            if (e.target === e.currentTarget) setGifOpen(false)
          }}
        >
          <GifPicker
            onPick={(file, title) => {
              setGifOpen(false)
              setCaption(title)
              openImagePreview(file)
            }}
            onClose={() => setGifOpen(false)}
          />
        </div>
      ) : null}

      {/* ── FACE PRIVACY EDITOR (on-device detection + anonymization) ── */}
      <FaceEditor open={!!faceEditFile} file={faceEditFile} onDone={onFaceEditDone} />

      {/* ── VIDEO PRIVACY (on-device anonymization pipeline) ── */}
      <VideoPrivacyModal open={!!videoPrivacyFile} file={videoPrivacyFile} onDone={onVideoPrivacyDone} />

      {/* ── TEXT PRIVACY GUARD (PII / phishing pre-send confirmation) ── */}
      {piiResult ? (
        <div
          className="fixed inset-0 z-[106] flex items-center justify-center bg-erk-bg/75 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={t('pii.title')}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPiiResult(null)
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-erk-line bg-erk-surface p-4 shadow-2xl">
            <NDotText className="mb-2 block text-[12px] text-erk-red" weight={700}>
              {t('pii.title')}
            </NDotText>
            <div className="max-h-48 space-y-1.5 overflow-y-auto">
              {piiResult.pii.slice(0, 12).map((p, i) => (
                <div key={`p${i}`} className="flex items-center gap-2 text-[11px]">
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      p.severity === 'high' ? 'bg-erk-red' : 'bg-amber-400'
                    }`}
                  />
                  <span className="text-erk-bright">{p.label}</span>
                  <span className="text-erk-dim">{p.detail}</span>
                </div>
              ))}
              {piiResult.links.map((l, i) => (
                <div key={`l${i}`} className="flex items-center gap-2 text-[11px]">
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-erk-red" />
                  <span className="text-erk-bright">{t('pii.riskyLink')}</span>
                  <span className="truncate text-erk-dim" title={l.reasons.join('; ')}>
                    {l.reasons[0]}
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[10px] text-erk-dim">{t('pii.explain')}</p>
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <ErkButton variant="ghost" size="sm" onClick={() => setPiiResult(null)}>
                {t('pii.keepEditing')}
              </ErkButton>
              <ErkButton variant="ghost" size="sm" onClick={() => void doSendForce()}>
                {t('pii.sendAnyway')}
              </ErkButton>
              {piiResult.pii.some((p) => p.span) ? (
                <ErkButton variant="primary" size="sm" onClick={() => void sendRedacted()}>
                  {t('pii.redactSend')}
                </ErkButton>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* ── WhatsApp-style image preview sheet ── */}
      {previewFile ? (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-erk-bg/75 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label="Send image preview"
        >
          <div className="erk-modal-in w-full max-w-md rounded-3xl border border-erk-line bg-erk-surface p-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3">
              <NDotText className="text-[16px] font-bold" weight={700}>
                {t('chat.sendPhoto')}
              </NDotText>
              <button
                type="button"
                onClick={closePreview}
                aria-label={t('common.cancel')}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-erk/10 text-erk-dim hover:bg-erk/20 hover:text-erk"
              >
                <X size={16} />
              </button>
            </div>
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Preview"
                className="max-h-[46vh] w-full rounded-2xl object-contain"
              />
            ) : (
              <div className="flex h-40 items-center justify-center rounded-2xl bg-erk/8 text-erk-dim">
                <Camera size={26} />
              </div>
            )}
            <div className="mt-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setViewOnce((v) => !v)}
                aria-pressed={viewOnce}
                aria-label={t('chat.viewOnce')}
                title={t('chat.viewOnce')}
                className={`flex h-10 shrink-0 items-center gap-2 rounded-xl border px-3 text-[12px] font-bold transition-colors ${
                  viewOnce
                    ? 'border-erk bg-erk text-white'
                    : 'border-erk-line bg-erk-bg text-erk-dim hover:text-erk'
                }`}
              >
                <EyeOff size={15} aria-hidden />
                {t('chat.viewOnce')}
              </button>
              <span className="flex min-w-0 items-center gap-2 text-[12px] text-erk-dim">
                <span className="truncate font-semibold">{previewFile.name}</span>
                <span>· {formatBytes(previewFile.size)}</span>
              </span>
            </div>
            <input
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder={t('chat.addCaption')}
              aria-label={t('chat.addCaption')}
              className="mt-3 h-11 w-full rounded-xl border border-erk-line bg-erk-bg px-3.5 text-[14px] text-erk-fg outline-none placeholder:text-erk-dim focus:border-erk-dim"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void sendPreviewImage()
              }}
            />
            <div className="mt-4 flex justify-end gap-2">
              <ErkButton variant="ghost" onClick={closePreview}>
                {t('common.cancel')}
              </ErkButton>
              <ErkButton
                variant="danger"
                loading={imgBusy}
                onClick={() => void sendPreviewImage()}
              >
                <Send size={15} /> {t('common.send')}
              </ErkButton>
            </div>
            <div className="mt-3 flex items-center justify-center gap-2">
              <Mic size={13} className="text-erk-dim" aria-hidden />
              <span className="text-[10.5px] font-semibold text-erk-dim/80">
                {t('chat.photoEncryptedNote')}
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── SUPER-APP WAVE composer dialogs ── */}
      {capsuleOpen ? (
        <CapsuleDialog
          initialText={draft}
          ttlSeconds={selectedTtl}
          onSent={clearDraftAfterSend}
          onClose={() => setCapsuleOpen(false)}
        />
      ) : null}
      {pollOpen ? <PollDialog onClose={() => setPollOpen(false)} /> : null}
      {rollOpen ? <RollDialog onClose={() => setRollOpen(false)} /> : null}
      {walletOpen ? (
        <WalletDialog
          messages={thread?.messages ?? []}
          plaintext={thread?.plaintext ?? {}}
          onClose={() => setWalletOpen(false)}
        />
      ) : null}
      {scheduleOpen ? (
        <ScheduleDialog
          convId={conv.id}
          initialText={draft}
          replyToId={replyTo?.id ?? null}
          onQueued={() => {
            setScheduleOpen(false)
            clearDraftAfterSend()
            useErkama.getState().pushToast('ok', t('schedule.queuedToast'))
          }}
          onClose={() => setScheduleOpen(false)}
        />
      ) : null}
      {scheduledOpen ? (
        <ScheduledDialog conversationId={conv.id} onClose={() => setScheduledOpen(false)} />
      ) : null}

      {/* ── peer / group profile drawer ── */}
      {profileOpen ? (
        <ProfileDrawer
          conv={conv}
          onClose={() => setProfileOpen(false)}
          onOpenVerify={onOpenVerify}
        />
      ) : null}
    </div>
  )
}

// ── conversation profile drawer (peer / group sheet) ──────────

function ProfileDrawer({
  conv,
  onClose,
  onOpenVerify,
}: {
  conv: ConversationDTO
  onClose: () => void
  onOpenVerify: (memberIds: string[]) => void
}) {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  const verified = useErkama((s) => s.verified)
  const contacts = useErkama((s) => s.contacts)
  const loadConversations = useErkama((s) => s.loadConversations)
  const closeConversation = useErkama((s) => s.closeConversation)
  const pushToast = useErkama((s) => s.pushToast)

  const isGroup = conv.type === 'GROUP'
  const peer = isGroup
    ? undefined
    : (conv.members.find((m) => m.id !== me?.id) ?? conv.members[0])

  // Acting owner = role OWNER else earliest member (the creator) —
  // exactly the server's fallback rule; UI-only visibility heuristic.
  const ownerId = conv.members[0]?.id ?? null
  const amOwner = !!me && me.id === ownerId

  // Peer profile + mutual groups (DIRECT conversations only).
  const [peerProfile, setPeerProfile] = React.useState<PublicUser | null>(null)
  const [profileLoading, setProfileLoading] = React.useState(false)
  React.useEffect(() => {
    if (isGroup || !peer) return
    let cancelled = false
    setProfileLoading(true)
    setPeerProfile(null)
    api
      .getUser(peer.id)
      .then((u) => {
        if (!cancelled) setPeerProfile(u)
      })
      .catch(() => {
        if (!cancelled) setPeerProfile(null)
      })
      .finally(() => {
        if (!cancelled) setProfileLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [isGroup, peer?.id])

  // Busy flag for group lifecycle actions (member id | 'leave' | 'disband').
  const [busy, setBusy] = React.useState<string | null>(null)

  // Esc closes the drawer.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const mutuals = peerProfile?.mutualGroups ?? []
  const memberIds = new Set(conv.members.map((m) => m.id))
  const addable = contacts.filter((c) => !memberIds.has(c.user.id))

  const addMember = async (userId: string) => {
    if (busy) return
    setBusy(userId)
    try {
      await api.addGroupMember(conv.id, userId)
      await loadConversations()
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'ADD MEMBER FAILED')
    } finally {
      setBusy(null)
    }
  }

  const kickMember = async (userId: string) => {
    if (busy) return
    setBusy(userId)
    try {
      await api.removeGroupMember(conv.id, userId)
      await loadConversations()
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'REMOVE MEMBER FAILED')
    } finally {
      setBusy(null)
    }
  }

  const leaveGroup = async () => {
    if (busy) return
    setBusy('leave')
    try {
      await api.leaveGroup(conv.id)
      await loadConversations()
      pushToast('info', t('group.left'))
      closeConversation()
      onClose()
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'LEAVE FAILED')
    } finally {
      setBusy(null)
    }
  }

  const disbandGroup = async () => {
    if (busy) return
    setBusy('disband')
    try {
      await api.disbandGroup(conv.id)
      await loadConversations()
      pushToast('info', t('group.deleted'))
      closeConversation()
      onClose()
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'DISBAND FAILED')
    } finally {
      setBusy(null)
    }
  }

  const title = isGroup
    ? (conv.name ?? t('sidebar.group'))
    : (peer?.displayName ?? t('sidebar.direct'))
  const avatarUrl = isGroup ? null : (peer?.avatar ?? null)
  const accent = isGroup ? (me?.accent ?? 'var(--erk-red)') : (peer?.accent ?? 'var(--erk-red)')
  const bio = peerProfile?.bio ?? peer?.bio ?? null

  return (
    <div className="fixed inset-0 z-[92]" role="dialog" aria-modal="true" aria-label={title}>
      <div
        className="absolute inset-0 bg-erk-bg/70 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden
      />
      {/* logical `end` anchoring → right side in LTR, left side in RTL */}
      <div className="erk-fade-up absolute inset-y-0 end-0 flex w-full max-w-sm flex-col border-s border-erk-line bg-erk-bg shadow-2xl">
        {/* drawer header */}
        <div className="hairline-b flex items-start justify-between gap-3 px-4 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <ErAvatar name={title} accent={accent} avatar={avatarUrl} size={52} />
            <div className="min-w-0">
              <NDotText className="block truncate text-[15px] text-erk-bright" weight={800}>
                {title}
              </NDotText>
              {peer?.username ? (
                <span className="block truncate text-[12px] text-erk-dim">@{peer.username}</span>
              ) : null}
              {!isGroup && peer && verified[peer.id] ? (
                <ErkBadge tone="white">{t('verified.badge')}</ErkBadge>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-erk/10 text-[12px] text-erk-dim transition-colors hover:bg-erk/20 hover:text-erk"
          >
            ✕
          </button>
        </div>

        {/* drawer body */}
        <div className="erk-scroll min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          {!isGroup ? (
            <>
              {bio ? <p className="text-[13px] leading-relaxed text-erk">{bio}</p> : null}

              {/* safety number row + verify */}
              <div>
                <ErkSectionTitle>{t('verify.safetyNumber')}</ErkSectionTitle>
                <div className="hairline flex items-center justify-between gap-3 bg-erk/6 px-4 py-3">
                  <p className="min-w-0 text-[11px] leading-snug text-erk-dim">
                    {t('verify.compareHint', { name: peer?.displayName ?? '' })}
                  </p>
                  {peer ? (
                    <ErkButton
                      size="sm"
                      variant={verified[peer.id] ? 'ghost' : 'primary'}
                      className="shrink-0"
                      onClick={() => {
                        onOpenVerify([peer.id])
                        onClose()
                      }}
                    >
                      {verified[peer.id] ? t('verify.reverify') : t('verify.action')}
                    </ErkButton>
                  ) : null}
                </div>
              </div>

              {/* mutual groups */}
              <div>
                <ErkSectionTitle>{t('mutual.title')}</ErkSectionTitle>
                {profileLoading ? (
                  <div className="flex items-center gap-2 px-1 py-3">
                    <DotSpinner className="text-erk-dim" />
                  </div>
                ) : mutuals.length === 0 ? (
                  <p className="px-1 py-2 text-[12px] text-erk-dim">{t('mutual.none')}</p>
                ) : (
                  <div className="hairline divide-y divide-erk-line/60">
                    {mutuals.map((g) => (
                      <div key={g.id} className="flex items-center gap-3 px-3 py-2.5">
                        <ErAvatar
                          name={g.name ?? t('sidebar.group')}
                          accent={me?.accent ?? 'var(--erk-red)'}
                          avatar={g.avatar}
                          size={30}
                        />
                        <span className="min-w-0 flex-1 truncate text-[13px] text-erk">
                          {g.name ?? t('sidebar.group')}
                        </span>
                        <ErkBadge tone="dim">{t('sidebar.group')}</ErkBadge>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {/* member roster with roles */}
              <div>
                <ErkSectionTitle>
                  {t('group.members')} · {conv.members.length}
                </ErkSectionTitle>
                <div className="hairline divide-y divide-erk-line/60">
                  {conv.members.map((m) => (
                    <div key={m.id} className="flex items-center gap-3 px-3 py-2.5">
                      <ErAvatar name={m.displayName} accent={m.accent} avatar={m.avatar} size={34} />
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] text-erk">
                          {m.displayName}
                          {m.id === me?.id ? (
                            <span className="text-erk-dim"> · {t('verify.me')}</span>
                          ) : null}
                        </span>
                        {m.username ? (
                          <span className="block truncate text-[11px] text-erk-dim">@{m.username}</span>
                        ) : null}
                      </div>
                      <ErkBadge tone={m.id === ownerId ? 'white' : 'dim'}>
                        {m.id === ownerId ? t('group.owner') : t('group.member')}
                      </ErkBadge>
                      {amOwner && m.id !== me?.id ? (
                        <ErkButton
                          size="sm"
                          variant="ghost"
                          loading={busy === m.id}
                          aria-label={t('group.kick')}
                          title={t('group.kick')}
                          onClick={() => void kickMember(m.id)}
                        >
                          <UserMinus size={14} />
                        </ErkButton>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>

              {/* add member from the personal address book (owner / admin) */}
              {amOwner ? (
                <div>
                  <ErkSectionTitle>{t('group.addMember')}</ErkSectionTitle>
                  {addable.length === 0 ? (
                    <p className="px-1 py-2 text-[12px] text-erk-dim">{t('group.allContactsIn')}</p>
                  ) : (
                    <div className="hairline divide-y divide-erk-line/60">
                      {addable.slice(0, 8).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          disabled={busy === c.user.id}
                          aria-label={`${t('group.addMember')} ${c.user.displayName}`}
                          title={t('group.addMember')}
                          onClick={() => void addMember(c.user.id)}
                          className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-erk/8 disabled:opacity-40"
                        >
                          <ErAvatar
                            name={c.nickname ?? c.user.displayName}
                            accent={c.user.accent}
                            avatar={c.user.avatar}
                            size={30}
                          />
                          <span className="min-w-0 flex-1 truncate text-[13px] text-erk">
                            {c.nickname ?? c.user.displayName}
                          </span>
                          <UserPlus size={14} className="shrink-0 text-erk-dim" aria-hidden />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {/* group lifecycle */}
              <div className="flex flex-col gap-2">
                <ErkButton
                  variant="ghost"
                  className="w-full"
                  loading={busy === 'leave'}
                  onClick={() => void leaveGroup()}
                >
                  <LogOut size={14} /> {t('group.leave')}
                </ErkButton>
                {amOwner ? (
                  <ErkButton
                    variant="danger"
                    className="w-full"
                    loading={busy === 'disband'}
                    onClick={() => void disbandGroup()}
                  >
                    <Trash2 size={14} /> {t('group.disband')}
                  </ErkButton>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════
// SUPER-APP WAVE composer dialogs — fixed-overlay modal sheets in
// the image-preview pattern. All sends go through the zustand store
// (sealed envelopes); the relay never sees any of this plaintext.
// ═══════════════════════════════════════════════════════════════

/** Shared modal shell for the composer tool dialogs (image-sheet pattern). */
function ToolModalShell({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
}) {
  // ESC closes (backdrop click handled by the overlay's own onClick).
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-erk-bg/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="erk-modal-in w-full max-w-md rounded-3xl border border-erk-line bg-erk-surface p-4 shadow-2xl">
        <div className="flex items-center justify-between pb-3">
          <NDotText className="text-[15px] font-bold text-erk-bright" weight={700}>
            {title}
          </NDotText>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-erk/10 text-erk-dim transition-colors hover:bg-erk/20 hover:text-erk"
          >
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

/** TIME CAPSULE — draft + unlock preset → sealed CAPSULE envelope. */
function CapsuleDialog({
  initialText,
  ttlSeconds,
  onSent,
  onClose,
}: {
  initialText: string
  ttlSeconds: number
  onSent: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const [text, setText] = React.useState(initialText)
  const [presetIdx, setPresetIdx] = React.useState(1)
  const [unlockTs, setUnlockTs] = React.useState(() => Date.now() + CAPSULE_PRESETS[1].ms)
  const [busy, setBusy] = React.useState(false)

  const seal = async () => {
    const clean = text.trim().slice(0, 4000)
    if (!clean || busy) return
    setBusy(true)
    try {
      const ok = await useErkama.getState().sendCapsule(clean, unlockTs, ttlSeconds, null)
      if (ok) {
        onSent()
        onClose()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <ToolModalShell title={t('capsule.title')} onClose={onClose}>
      <p className="pb-3 text-[11.5px] leading-relaxed text-erk-dim">{t('capsule.hint')}</p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, 4000))}
        maxLength={4000}
        rows={5}
        placeholder={t('chat.messagePlaceholder')}
        aria-label={t('capsule.title')}
        className="max-h-48 min-h-[110px] w-full resize-none rounded-2xl border border-erk-line bg-erk-bg px-3.5 py-2.5 text-[14px] leading-snug text-erk-fg outline-none placeholder:text-erk-dim focus:border-erk-dim"
      />
      <NDotText as="div" className="mb-2 mt-4 block text-[10px] tracking-[0.28em] text-erk-dim" weight={700}>
        {t('capsule.when')}
      </NDotText>
      <div className="flex flex-wrap gap-1.5">
        {CAPSULE_PRESETS.map((p, i) => (
          <button
            key={p.label}
            type="button"
            onClick={() => {
              setPresetIdx(i)
              setUnlockTs(Date.now() + p.ms)
            }}
            aria-pressed={presetIdx === i}
            className={`h-11 rounded-full border px-4 text-[11px] font-bold tracking-wide transition-colors ${
              presetIdx === i
                ? 'border-erk-red bg-erk-red text-white'
                : 'border-erk-line bg-erk-bg text-erk-dim hover:border-erk-dim/60 hover:text-erk'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2.5 rounded-2xl border border-erk-line bg-erk-bg px-3.5 py-2.5">
        <Hourglass size={14} className="shrink-0 text-erk-red" aria-hidden />
        <NDotText className="min-w-0 flex-1 truncate text-[12px] text-erk-fg" weight={700}>
          {t('capsule.locked', { time: format(new Date(unlockTs), 'MMM d · HH:mm') })}
        </NDotText>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <ErkButton variant="ghost" onClick={onClose}>
          {t('common.cancel')}
        </ErkButton>
        <ErkButton variant="danger" loading={busy} disabled={!text.trim()} onClick={() => void seal()}>
          <Hourglass size={15} /> {t('capsule.send')}
        </ErkButton>
      </div>
      <div className="mt-3 text-center">
        <span className="text-[10.5px] font-semibold text-erk-dim/80">E2EE · {text.length}/4000</span>
      </div>
    </ToolModalShell>
  )
}

/** In-chat poll builder — question + 2..6 options → sealed POLL envelope. */
function PollDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const [question, setQuestion] = React.useState('')
  const [options, setOptions] = React.useState<string[]>(['', ''])
  const [busy, setBusy] = React.useState(false)

  const cleanOptions = options.map((o) => o.trim()).filter((o) => o.length > 0)
  const canSend = question.trim().length > 0 && cleanOptions.length >= 2 && !busy

  const send = async () => {
    if (!canSend) return
    setBusy(true)
    try {
      const ok = await useErkama.getState().sendPoll(question.trim(), cleanOptions)
      if (ok) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <ToolModalShell title={t('tools.poll')} onClose={onClose}>
      <ErkInput
        label={t('poll.question')}
        value={question}
        maxLength={200}
        placeholder={t('poll.questionPlaceholder')}
        aria-label={t('poll.question')}
        onChange={(e) => setQuestion(e.target.value)}
      />
      <div className="mt-3 space-y-2">
        {options.map((opt, i) => (
          <div key={i} className="flex items-end gap-1">
            <ErkInput
              label={t('poll.option', { n: i + 1 })}
              containerClassName="min-w-0 flex-1"
              value={opt}
              maxLength={80}
              aria-label={t('poll.option', { n: i + 1 })}
              onChange={(e) =>
                setOptions((prev) => prev.map((o, j) => (j === i ? e.target.value.slice(0, 80) : o)))
              }
            />
            <button
              type="button"
              onClick={() => setOptions((prev) => (prev.length > 2 ? prev.filter((_, j) => j !== i) : prev))}
              disabled={options.length <= 2}
              aria-label="Remove option"
              title="Remove"
              className="mb-[1px] flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-erk-dim transition-colors hover:bg-erk-red/10 hover:text-erk-red disabled:opacity-30"
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </div>
      {options.length < 6 ? (
        <button
          type="button"
          onClick={() => setOptions((prev) => (prev.length < 6 ? [...prev, ''] : prev))}
          className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-erk-line text-[11px] font-bold tracking-wide text-erk-dim transition-colors hover:border-erk-dim/60 hover:text-erk"
        >
          <Plus size={14} aria-hidden />
          {t('poll.addOption')}
        </button>
      ) : null}
      <div className="mt-4 flex justify-end gap-2">
        <ErkButton variant="ghost" onClick={onClose}>
          {t('common.cancel')}
        </ErkButton>
        <ErkButton variant="danger" loading={busy} disabled={!canSend} onClick={() => void send()}>
          <BarChart3 size={15} /> {t('poll.send')}
        </ErkButton>
      </div>
    </ToolModalShell>
  )
}

/** SEND LATER — draft + when → per-account scheduled outbox (client-side).
 *  Nothing is transmitted now: the store dispatch ticker seals + sends the
 *  text through the normal E2EE path when the moment arrives. */
function ScheduleDialog({
  convId,
  initialText,
  replyToId,
  onQueued,
  onClose,
}: {
  convId: string
  initialText: string
  replyToId: string | null
  onQueued: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const [text, setText] = React.useState(initialText)
  const [presetIdx, setPresetIdx] = React.useState(0)
  const [sendAt, setSendAt] = React.useState(() => Date.now() + 5 * 60_000)
  const [busy, setBusy] = React.useState(false)

  const presets: Array<{ label: string; at: () => number }> = [
    { label: '5 MIN', at: () => Date.now() + 5 * 60_000 },
    { label: '15 MIN', at: () => Date.now() + 15 * 60_000 },
    { label: '1 HOUR', at: () => Date.now() + 60 * 60_000 },
    { label: '3 HOURS', at: () => Date.now() + 3 * 60 * 60_000 },
    { label: t('schedule.tonight'), at: () => nextClockAt(21, 0) },
    { label: t('schedule.tomorrow'), at: () => nextClockAt(9, 0) },
  ]

  const pickPreset = (i: number) => {
    setPresetIdx(i)
    setSendAt(presets[i].at())
  }

  const queue = () => {
    const clean = text.trim().slice(0, 4000)
    if (!clean || busy) return
    setBusy(true)
    try {
      if (useErkama.getState().scheduleMessage(convId, clean, sendAt, replyToId)) onQueued()
    } finally {
      setBusy(false)
    }
  }

  const inPast = sendAt <= Date.now() + 5_000

  return (
    <ToolModalShell title={t('schedule.title')} onClose={onClose}>
      <p className="pb-3 text-[11.5px] leading-relaxed text-erk-dim">{t('schedule.hint')}</p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, 4000))}
        maxLength={4000}
        rows={5}
        placeholder={t('chat.messagePlaceholder')}
        aria-label={t('schedule.title')}
        className="max-h-48 min-h-[110px] w-full resize-none rounded-2xl border border-erk-line bg-erk-bg px-3.5 py-2.5 text-[14px] leading-snug text-erk-fg outline-none placeholder:text-erk-dim focus:border-erk-dim"
      />
      <NDotText as="div" className="mb-2 mt-4 block text-[10px] tracking-[0.28em] text-erk-dim" weight={700}>
        {t('schedule.when')}
      </NDotText>
      <div className="flex flex-wrap gap-1.5">
        {presets.map((p, i) => (
          <button
            key={p.label}
            type="button"
            onClick={() => pickPreset(i)}
            aria-pressed={presetIdx === i}
            className={`h-11 rounded-full border px-4 text-[11px] font-bold tracking-wide transition-colors ${
              presetIdx === i
                ? 'border-erk-red bg-erk-red text-white'
                : 'border-erk-line bg-erk-bg text-erk-dim hover:border-erk-dim/60 hover:text-erk'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2.5 rounded-2xl border border-erk-line bg-erk-bg px-3.5 py-2.5">
        <CalendarClock size={14} className="shrink-0 text-erk-red" aria-hidden />
        <input
          type="datetime-local"
          value={dtLocalValue(sendAt)}
          min={dtLocalValue(Date.now())}
          onChange={(e) => {
            const ts = new Date(e.target.value).getTime()
            if (Number.isFinite(ts)) {
              setSendAt(ts)
              setPresetIdx(-1)
            }
          }}
          aria-label={t('schedule.custom')}
          className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-erk-fg outline-none [color-scheme:dark]"
        />
      </div>
      <div className="mt-3 flex items-center gap-2 rounded-2xl border border-erk-line/60 bg-erk-bg/60 px-3.5 py-2.5">
        <Clock size={14} className="shrink-0 text-erk-dim" aria-hidden />
        <NDotText className="min-w-0 flex-1 truncate text-[12px] text-erk-fg" weight={700}>
          {t('schedule.sendAt', { time: format(new Date(sendAt), 'MMM d · HH:mm') })}
        </NDotText>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <ErkButton variant="ghost" onClick={onClose}>
          {t('common.cancel')}
        </ErkButton>
        <ErkButton variant="danger" loading={busy} disabled={!text.trim() || inPast} onClick={queue}>
          <CalendarClock size={15} /> {t('schedule.queue')}
        </ErkButton>
      </div>
      <div className="mt-3 text-center">
        <span className="text-[10.5px] font-semibold text-erk-dim/80">
          {t('schedule.privacyNote')} · {text.length}/4000
        </span>
      </div>
    </ToolModalShell>
  )
}

/** SEND LATER outbox sheet — every queued send, live countdowns, cancel /
 *  send-now. Queued text never touches the server until dispatch. */
function ScheduledDialog({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const { t } = useI18n()
  const scheduled = useErkama((s) => s.scheduled)
  const conversations = useErkama((s) => s.conversations)
  const meId = useErkama((s) => s.me?.id)
  // 1-second re-render so the countdowns tick.
  const [, setTick] = React.useState(0)
  React.useEffect(() => {
    const iv = setInterval(() => setTick((x) => x + 1), 1000)
    return () => clearInterval(iv)
  }, [])

  const nameOf = (cid: string): string => {
    const c = conversations.find((x) => x.id === cid)
    if (!c) return t('schedule.convGone')
    if (c.name) return c.name
    const other = c.members.find((m) => m.id !== meId)
    return other?.displayName ?? t('schedule.convGone')
  }

  const items = [...scheduled].sort((a, b) => a.sendAt - b.sendAt)

  return (
    <ToolModalShell title={t('schedule.outboxTitle')} onClose={onClose}>
      <p className="pb-3 text-[11.5px] leading-relaxed text-erk-dim">{t('schedule.outboxHint')}</p>
      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <CalendarClock size={26} className="text-erk-dim" aria-hidden />
          <span className="text-[12.5px] font-semibold text-erk-dim">{t('schedule.empty')}</span>
        </div>
      ) : (
        <div className="erk-scroll max-h-80 space-y-2 overflow-y-auto pr-1">
          {items.map((s) => {
            const due = s.sendAt <= Date.now()
            const retrying = s.attempts > 0 && due
            return (
              <div
                key={s.id}
                className={`rounded-2xl border px-3.5 py-2.5 ${
                  retrying ? 'border-erk-red/50' : 'border-erk-line'
                } bg-erk-bg`}
              >
                <div className="flex items-center gap-2">
                  <Clock size={13} className="shrink-0 text-erk-red" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-erk-fg">
                    {nameOf(s.convId)}
                  </span>
                  <span
                    className={`shrink-0 text-[11px] font-semibold tabular-nums ${
                      retrying ? 'text-erk-red' : 'text-erk-dim'
                    }`}
                  >
                    {retrying
                      ? t('schedule.retrying', { n: s.attempts })
                      : due
                        ? t('schedule.sending')
                        : formatDistanceToNow(new Date(s.sendAt), { addSuffix: true })}
                  </span>
                </div>
                <p className="mt-1.5 line-clamp-2 break-words text-[13px] leading-snug text-erk-fg/90">
                  {s.text}
                </p>
                <div className="mt-2 flex items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate text-[10.5px] font-semibold text-erk-dim/80">
                    {format(new Date(s.sendAt), 'MMM d · HH:mm')}
                  </span>
                  <button
                    type="button"
                    onClick={() => useErkama.getState().cancelScheduled(s.id)}
                    className="flex h-9 items-center gap-1 rounded-full border border-erk-line px-3 text-[10.5px] font-bold text-erk-dim transition-colors hover:border-erk-red/60 hover:text-erk-red"
                  >
                    <X size={12} aria-hidden />
                    {t('schedule.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => useErkama.getState().sendScheduledNow(s.id)}
                    disabled={due && !retrying}
                    className="flex h-9 items-center gap-1 rounded-full bg-erk-red px-3 text-[10.5px] font-bold text-white transition-all hover:bg-erk-red/85 disabled:opacity-40"
                  >
                    <Send size={12} aria-hidden />
                    {t('schedule.sendNow')}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
      <div className="mt-3 text-center">
        <span className="text-[10.5px] font-semibold text-erk-dim/80">{t('schedule.privacyNote')}</span>
      </div>
    </ToolModalShell>
  )
}

/** Provably-fair roller — coin / D6 / D20 → sealed ROLL envelope. */
function RollDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const [busy, setBusy] = React.useState<string | null>(null)

  const roll = async (id: string, run: () => Promise<boolean>) => {
    if (busy) return
    setBusy(id)
    try {
      const ok = await run()
      if (ok) onClose()
    } finally {
      setBusy(null)
    }
  }

  const choices: Array<{ id: string; label: string; run: () => Promise<boolean> }> = [
    { id: 'coin', label: t('roll.coin'), run: () => useErkama.getState().sendRoll('coin') },
    { id: 'd6', label: 'D6', run: () => useErkama.getState().sendRoll('dice', 6) },
    { id: 'd20', label: 'D20', run: () => useErkama.getState().sendRoll('dice', 20) },
  ]

  return (
    <ToolModalShell title={t('tools.roll')} onClose={onClose}>
      <div className="grid grid-cols-3 gap-2">
        {choices.map((c) => (
          <button
            key={c.id}
            type="button"
            disabled={busy !== null}
            onClick={() => void roll(c.id, c.run)}
            className="flex h-24 flex-col items-center justify-center gap-1.5 rounded-2xl border border-erk-line bg-erk-bg text-erk-fg transition-all hover:border-erk-red/50 hover:text-erk-red active:scale-[0.98] disabled:opacity-40"
          >
            {busy === c.id ? (
              <DotSpinner className="text-erk-red" />
            ) : c.id === 'coin' ? (
              <Coins size={22} aria-hidden />
            ) : (
              <Dices size={22} aria-hidden />
            )}
            <NDotText className="text-[10px] tracking-[0.14em]" weight={700}>
              {c.label}
            </NDotText>
          </button>
        ))}
      </div>
      <div className="mt-3 text-center">
        <span className="text-[10.5px] font-semibold text-erk-dim/80">SHA-256 COMMIT PROOF</span>
      </div>
    </ToolModalShell>
  )
}

/** E2EE wallet — running ledger balance + add/settle entries (sealed IOU). */
function WalletDialog({
  messages,
  plaintext,
  onClose,
}: {
  messages: MessageDTO[]
  plaintext: Record<string, string | null>
  onClose: () => void
}) {
  const { t } = useI18n()
  const meId = useErkama((s) => s.me?.id)
  const [amount, setAmount] = React.useState('')
  const [currency, setCurrency] = React.useState('EUR')
  const [who, setWho] = React.useState<'me' | 'them'>('me')
  const [note, setNote] = React.useState('')
  const [busy, setBusy] = React.useState<'record' | 'settle' | null>(null)

  // Live balance — recomputed from the decrypted thread on every change.
  const totals = React.useMemo(
    () => computeWalletTotals(messages, plaintext, meId),
    [messages, plaintext, meId],
  )
  const displayCurrency = totals.currency ?? currency
  const settleCents = Math.max(0, totals.iOwe - totals.theyOwe)

  const balanceLabel =
    totals.iOwe > totals.theyOwe
      ? t('wallet.youOwe', { amount: formatCents(totals.iOwe - totals.theyOwe, displayCurrency) })
      : totals.theyOwe > totals.iOwe
        ? t('wallet.owesYou', { amount: formatCents(totals.theyOwe - totals.iOwe, displayCurrency) })
        : t('wallet.settledUp')

  const parsedCents = Math.round(parseFloat(amount) * 100)
  const amountValid = Number.isFinite(parsedCents) && parsedCents >= 1

  const record = async () => {
    if (!amountValid || busy) return
    setBusy('record')
    try {
      const ok = await useErkama.getState().sendIou('add', parsedCents, currency, who, note.trim())
      if (ok) onClose()
    } finally {
      setBusy(null)
    }
  }

  const settle = async () => {
    if (settleCents <= 0 || busy) return
    setBusy('settle')
    try {
      // Settle always pays down what I owe (sender-relative 'me').
      await useErkama.getState().sendIou('settle', settleCents, displayCurrency, 'me', 'settle')
    } finally {
      setBusy(null)
    }
  }

  return (
    <ToolModalShell title={t('wallet.title')} onClose={onClose}>
      <p className="pb-3 text-[11.5px] leading-relaxed text-erk-dim">{t('wallet.hint')}</p>

      {/* live ledger balance */}
      <div className="rounded-2xl border border-erk-line bg-erk-bg px-3.5 py-3">
        <div className="flex items-center justify-between gap-2">
          <NDotText className="text-[10px] tracking-[0.28em] text-erk-dim" weight={700}>
            {t('wallet.balance')}
          </NDotText>
          <button
            type="button"
            onClick={() => void settle()}
            disabled={settleCents <= 0 || busy !== null}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-erk-red/50 px-3 text-[10px] font-bold tracking-wide text-erk-red transition-colors hover:bg-erk-red/10 disabled:opacity-30"
          >
            {busy === 'settle' ? <DotSpinner /> : <CheckCheck size={12} aria-hidden />}
            {t('wallet.settle')}
          </button>
        </div>
        <p
          className={`mt-1.5 text-[16px] font-extrabold ${
            totals.iOwe > totals.theyOwe ? 'text-erk-red' : 'text-erk-fg'
          }`}
        >
          {balanceLabel}
        </p>
      </div>

      {/* amount + currency */}
      <div className="mt-3 flex items-end gap-1.5">
        <ErkInput
          label={t('wallet.amount')}
          containerClassName="min-w-0 flex-1"
          type="number"
          inputMode="decimal"
          step={0.01}
          min={0.01}
          placeholder="10.00"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <div className="flex gap-1 pb-[1px]" role="group" aria-label="Currency">
          {['EUR', 'USD', 'GBP'].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCurrency(c)}
              aria-pressed={currency === c}
              className={`h-11 rounded-full border px-3 text-[11px] font-bold transition-colors ${
                currency === c
                  ? 'border-erk-red bg-erk-red text-white'
                  : 'border-erk-line bg-erk-bg text-erk-dim hover:border-erk-dim/60 hover:text-erk'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {/* direction toggle — who owes whom */}
      <div className="mt-3 grid grid-cols-2 gap-1.5" role="group" aria-label="Direction">
        {(
          [
            { v: 'me' as const, label: t('wallet.iOwe') },
            { v: 'them' as const, label: t('wallet.theyOwe') },
          ] as const
        ).map((d) => (
          <button
            key={d.v}
            type="button"
            onClick={() => setWho(d.v)}
            aria-pressed={who === d.v}
            className={`h-11 rounded-full border text-[11px] font-bold tracking-wide transition-colors ${
              who === d.v
                ? 'border-erk-red bg-erk-red/10 text-erk-red'
                : 'border-erk-line bg-erk-bg text-erk-dim hover:text-erk'
            }`}
          >
            {d.label}
          </button>
        ))}
      </div>

      <div className="mt-3">
        <ErkInput
          label={t('wallet.note')}
          value={note}
          maxLength={140}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <div className="mt-4 flex justify-end">
        <ErkButton
          variant="danger"
          loading={busy === 'record'}
          disabled={!amountValid}
          onClick={() => void record()}
        >
          <Wallet size={15} /> {t('wallet.record')}
        </ErkButton>
      </div>
    </ToolModalShell>
  )
}
