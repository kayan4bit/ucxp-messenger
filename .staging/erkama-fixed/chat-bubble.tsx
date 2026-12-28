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
import { Check, CheckCheck, Download, FileText, Reply } from 'lucide-react'
import type { ConversationType, MessageDTO } from '@/lib/contracts'
import { useErkama } from '@/lib/store'
import {
  decryptFileStream,
  formatBytes,
} from '@/lib/e2ee/file-crypto'
import { ErAvatar, ErkBadge, DotSpinner } from './primitives'

interface ImageMeta {
  caption?: string
  mime?: string
  name?: string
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

/** ≤ 8 MB: try the store's inline media decrypt path (JSON MediaDTO) first. */
const INLINE_SMALL_FILE_BYTES = 8 * 1024 * 1024

export default function ChatBubble({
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
}) {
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
  React.useEffect(() => {
    if (message.kind !== 'IMAGE' || !message.mediaId) return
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
  }, [message.kind, message.mediaId, message.id])

  // ── FILE download + decrypt (5 GB disk-backed pipeline) ──
  const [dlPct, setDlPct] = React.useState<number | null>(null)
  const [dlFailed, setDlFailed] = React.useState(false)
  const fileMeta = parseFileMeta(plaintext, message.kind)

  const downloadFile = async () => {
    const mediaId = message.mediaId
    if (!mediaId || dlPct !== null) return
    const meta = fileMeta
    const name = meta?.name ?? 'ucxp-file.bin'
    const mime = meta?.mime || 'application/octet-stream'
    const total = message.media?.size ?? meta?.size ?? 0
    setDlFailed(false)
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
        // decrypt. The base IV comes from the E2EE metadata; the X-Erk-Iv
        // response header is the fallback.
        const key = await useErkama.getState().resolveMediaKey(message.conversationId)
        if (!key) useErkama.getState().pushToast('info', 'NO SESSION KEY — SAVING RAW CIPHERTEXT')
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
    } catch {
      setDlPct(null)
      setDlFailed(true)
    }
  }

  // ── SYSTEM messages: centered quiet chip ──
  if (message.kind === 'SYSTEM') {
    return (
      <div className="erk-fade-up flex w-full justify-center px-6 py-1.5">
        <span className="rounded-full bg-erk/8 px-3 py-1 text-[11px] font-medium text-erk-dim">
          {typeof plaintext === 'string' && plaintext.length > 0 ? plaintext : 'Encrypted system event'}
        </span>
      </div>
    )
  }

  const meta = message.kind === 'IMAGE' ? parseImageMeta(plaintext) : null
  const isFile = message.kind === 'FILE' || (message.kind === 'IMAGE' && fileMeta !== null)
  const isRead = !!peerReadAt && message.createdAt <= peerReadAt
  // Outgoing bubbles are filled with the caller's accent; incoming are soft surfaces.
  const filled = isOwn && plaintext !== null

  const quote =
    replyQuote && message.replyToId ? (
      <div
        className={`mb-1.5 flex items-stretch overflow-hidden rounded-xl ${
          filled ? 'bg-black/20' : 'bg-erk/10'
        }`}
      >
        <span className="w-[3px] shrink-0" style={{ background: senderAccent }} aria-hidden />
        <span className="min-w-0 flex-1 px-2.5 py-1.5">
          <span
            className="block text-[11px] font-bold leading-tight"
            style={{ color: filled ? '#ffffff' : senderAccent }}
          >
            {replyQuote.name}
          </span>
          <span
            className={`block truncate text-[12px] leading-tight ${
              filled ? 'text-white/80' : 'text-erk-dim'
            }`}
          >
            {replyQuote.preview || 'Encrypted message'}
          </span>
        </span>
      </div>
    ) : null

  let content: React.ReactNode
  if (plaintext === null) {
    content = (
      <div className="flex flex-col items-start gap-1.5">
        <span className="text-[13px] font-semibold text-erk-red">Unable to decrypt — no session key</span>
        <ErkBadge tone="red">E2EE · LOCKED</ErkBadge>
      </div>
    )
  } else if (plaintext === undefined) {
    content = (
      <span className={`text-[13px] ${filled ? 'text-white/70' : 'text-erk-dim'}`}>Decrypting…</span>
    )
  } else if (isFile) {
    const dlBusy = dlPct !== null
    content = (
      <div className="w-full min-w-[240px] max-w-sm">
        <button
          type="button"
          onClick={() => void downloadFile()}
          disabled={dlBusy}
          title="Download + decrypt"
          aria-label={`Download encrypted file ${fileMeta?.name ?? ''}`}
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
              {fileMeta?.name ?? 'Encrypted file'}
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
                  Decrypting {dlPct}%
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
        {dlFailed ? <div className="mt-1.5 text-[11px] font-semibold text-erk-red">File decryption failed</div> : null}
      </div>
    )
  } else if (message.kind === 'IMAGE') {
    content = (
      <div>
        {mediaLoading ? (
          <div
            className={`flex h-[180px] w-[260px] items-center justify-center gap-2 rounded-xl ${
              filled ? 'bg-black/20' : 'bg-erk/8'
            }`}
          >
            <DotSpinner className={filled ? 'text-white/70' : 'text-erk-dim'} />
            <span className={`text-[12px] ${filled ? 'text-white/70' : 'text-erk-dim'}`}>Decrypting…</span>
          </div>
        ) : url ? (
          <a href={url} target="_blank" rel="noreferrer" className="block">
            <img
              src={url}
              className="max-h-72 w-auto rounded-xl"
              alt={meta?.name ?? 'Encrypted image'}
            />
          </a>
        ) : mediaFailed ? (
          <div className="text-[12px] font-semibold text-erk-red">Media decryption failed</div>
        ) : null}
        {meta?.caption ? (
          <p className={`mt-1.5 text-[14px] leading-snug ${filled ? 'text-white/95' : 'text-erk-fg'}`}>
            {meta.caption}
          </p>
        ) : null}
      </div>
    )
  } else {
    content = (
      <div className="whitespace-pre-wrap break-words text-[15px] leading-[1.45]">{plaintext}</div>
    )
  }

  // Group chats: avatar column next to incoming bubbles.
  const showAvatarCol = !isOwn && convType === 'GROUP'

  return (
    <div className={`erk-fade-up group flex w-full items-end gap-2 ${isOwn ? 'justify-end' : 'justify-start'}`}>
      {showAvatarCol ? (
        showSender ? (
          <span className="mb-1 shrink-0">
            <ErAvatar name={senderName} accent={senderAccent} avatar={senderAvatar} size={30} />
          </span>
        ) : (
          <span className="w-[30px] shrink-0" aria-hidden />
        )
      ) : null}

      {/* reply action — visible on hover / always on touch */}
      {onReply ? (
        <button
          type="button"
          onClick={onReply}
          aria-label="Reply to message"
          title="Reply"
          className="mb-1 flex h-7 w-7 shrink-0 items-center justify-center self-center rounded-full text-erk-dim opacity-0 transition-opacity hover:bg-erk/10 hover:text-erk focus:opacity-100 group-hover:opacity-100 md:opacity-0 md:group-hover:opacity-100 max-md:opacity-100"
        >
          <Reply size={15} />
        </button>
      ) : null}

      <div className="max-w-[85%] md:max-w-[68%]">
        {showSender && !isOwn && convType === 'GROUP' ? (
          <div className="mb-1 flex items-baseline gap-2 pl-1">
            <span className="text-[12px] font-bold" style={{ color: senderAccent }}>
              {senderName}
            </span>
            <span className="text-[10px] text-erk-dim">{format(new Date(message.createdAt), 'HH:mm')}</span>
          </div>
        ) : null}
        <div
          className={`relative overflow-hidden px-3.5 py-2.5 shadow-sm ${
            plaintext === null
              ? 'rounded-2xl border border-erk-red/50 bg-erk-surface'
              : isOwn
                ? 'rounded-2xl rounded-br-md text-white'
                : 'rounded-2xl rounded-bl-md border border-erk-line bg-erk-surface text-erk-fg'
          }`}
          style={filled ? { background: senderAccent } : undefined}
        >
          {quote}
          {content}

          {/* meta row */}
          <div
            className={`mt-1 flex items-center justify-end gap-1.5 text-[10.5px] font-medium ${
              filled ? 'text-white/75' : 'text-erk-dim'
            }`}
          >
            {message.ttlSeconds && remaining !== null ? (
              <span className={filled ? 'text-white' : 'text-erk-red'}>
                {remaining > 0 ? `${remaining}s` : 'expiring…'}
              </span>
            ) : null}
            <span>{format(new Date(message.createdAt), 'HH:mm')}</span>
            {isOwn ? (
              isRead ? (
                <CheckCheck size={13} aria-label="Read" />
              ) : (
                <Check size={13} aria-label="Sent" />
              )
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
