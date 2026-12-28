'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — active conversation pane (Apple×Google UI):
// blurred header with avatar + presence, encrypted history with
// custom bubbles, WhatsApp-style reply bar + send previews,
// TTL composer pill. Plaintext never leaves the zustand store.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { format, formatDistanceToNow } from 'date-fns'
import {
  ArrowLeft,
  Camera,
  FileUp,
  ImageIcon,
  Mic,
  Phone,
  Send,
  Settings2,
  ShieldCheck,
  Video,
  X,
} from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useCall } from '@/lib/calls'
import { api } from '@/lib/api'
import * as e2ee from '@/lib/e2ee/core'
import { rtMessage } from '@/lib/realtime'
import { MAX_UPLOAD_BYTES, type CipherEnvelope, type MessageDTO } from '@/lib/contracts'
import {
  encryptFileChunks,
  formatBytes,
} from '@/lib/e2ee/file-crypto'
import { ErAvatar, ErkBadge, ErkButton, DotSpinner, NDotText } from './primitives'
import ChatBubble from './chat-bubble'
import CallLauncher from './call-launcher'

const TTL_OPTIONS: Array<{ v: number; l: string }> = [
  { v: 0, l: 'Off' },
  { v: 30, l: '30s' },
  { v: 60, l: '1m' },
  { v: 300, l: '5m' },
]

const TEXTAREA_MAX_H = 120

// ── 5 GB chunked E2EE file uploads (disk-backed) ─────────────

type UploadPhase = 'encrypting' | 'uploading' | 'finalizing' | 'done' | 'error'

interface UploadPanelState {
  phase: UploadPhase
  pct: number
  name: string
  size: number
}

const PHASE_LABEL: Record<UploadPhase, string> = {
  encrypting: 'Sealing chunks…',
  uploading: 'Transmitting…',
  finalizing: 'Sealing envelope…',
  done: 'Sent',
  error: 'Failed',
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

/** Resolved quoted-message preview for the reply UI. */
function resolveQuote(thread: { messages: MessageDTO[]; plaintext: Record<string, string | null> } | undefined, replyToId: string | null | undefined, users: Record<string, { displayName: string }>) {
  if (!replyToId || !thread) return null
  const quoted = thread.messages.find((m) => m.id === replyToId)
  if (!quoted) return null
  const name = quoted.senderId ? (users[quoted.senderId]?.displayName ?? quoted.sender?.displayName ?? 'Unknown') : 'Unknown'
  let preview = thread.plaintext[quoted.id] ?? quoted.sender?.displayName ?? null
  if (typeof preview === 'string') {
    try {
      const meta = JSON.parse(preview) as { caption?: string; name?: string }
      if (meta && typeof meta === 'object') preview = meta.caption ?? meta.name ?? 'Attachment'
    } catch {
      /* plain text */
    }
  } else {
    preview = quoted.kind === 'IMAGE' ? 'Photo' : quoted.kind === 'FILE' ? 'File' : 'Encrypted message'
  }
  return { name, preview: preview.length > 90 ? `${preview.slice(0, 88)}…` : preview }
}

export default function ChatPane({
  onBack,
  onOpenVerify,
  scopeOpen,
  onToggleScope,
  onOpenSettings,
}: {
  onBack: () => void
  onOpenVerify: (memberIds: string[]) => void
  scopeOpen: boolean
  onToggleScope: () => void
  onOpenSettings: () => void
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
  const sendText = useErkama((s) => s.sendText)
  const sendImage = useErkama((s) => s.sendImage)
  const setTyping = useErkama((s) => s.setTyping)
  const startCall = useCall((s) => s.startCall)

  const conv = activeId ? conversations.find((c) => c.id === activeId) : undefined
  const thread = activeId ? threads[activeId] : undefined
  const other = conv?.type === 'DIRECT' ? (conv.members.find((m) => m.id !== me?.id) ?? conv.members[0]) : undefined
  const memberIds = conv ? conv.members.filter((m) => m.id !== me?.id).map((m) => m.id) : []
  const convTyping = activeId ? typing[activeId] : undefined
  const isTyping = !!convTyping && Object.keys(convTyping).length > 0

  // ── composer state ──
  const [draft, setDraft] = React.useState('')
  const [selectedTtl, setSelectedTtl] = React.useState(0)
  const [imgBusy, setImgBusy] = React.useState(false)
  const [upload, setUpload] = React.useState<UploadPanelState | null>(null)
  const [replyTo, setReplyTo] = React.useState<{ id: string; name: string; preview: string } | null>(null)
  // ── WhatsApp-style send preview (image + caption before sending) ──
  const [previewFile, setPreviewFile] = React.useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null)
  const [caption, setCaption] = React.useState('')
  const taRef = React.useRef<HTMLTextAreaElement | null>(null)
  const fileRef = React.useRef<HTMLInputElement | null>(null)
  const bigFileRef = React.useRef<HTMLInputElement | null>(null)
  const uploadAbortRef = React.useRef<AbortController | null>(null)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const lastTypingRef = React.useRef(0)
  const typingStopRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  // New conversation: reset draft + seed TTL selector from settings.
  React.useEffect(() => {
    setDraft('')
    setReplyTo(null)
    setPreviewFile(null)
    setPreviewUrl(null)
    setCaption('')
    lastTypingRef.current = 0
    if (typingStopRef.current) {
      clearTimeout(typingStopRef.current)
      typingStopRef.current = null
    }
    setSelectedTtl(me?.settings.defaultTtl ?? 0)
  }, [activeId, me?.settings.defaultTtl])

  // Unmount: stop pending typing timer + abort any in-flight 5 GB pipeline.
  React.useEffect(() => {
    return () => {
      if (typingStopRef.current) clearTimeout(typingStopRef.current)
      uploadAbortRef.current?.abort()
      uploadAbortRef.current = null
    }
  }, [])

  // Auto-scroll to newest signal.
  const msgCount = thread?.messages.length ?? 0
  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [activeId, msgCount])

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

  const doSend = async () => {
    const text = draft.trim()
    if (!text || upload) return
    // Await the result: on an encryption failure the draft is KEPT so the
    // user can retry instead of losing the message silently.
    const sent = await sendText(text, selectedTtl, replyTo?.id ?? undefined)
    if (!sent) return
    setDraft('')
    setReplyTo(null)
    if (taRef.current) taRef.current.style.height = 'auto'
    if (typingStopRef.current) {
      clearTimeout(typingStopRef.current)
      typingStopRef.current = null
    }
    lastTypingRef.current = 0
  }

  // ── WhatsApp-style send preview (image) ──
  const openImagePreview = (file: File) => {
    setPreviewFile(file)
    setCaption('')
    try {
      setPreviewUrl(URL.createObjectURL(file))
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
      const sent = await sendImage(previewFile, caption.trim(), selectedTtl, replyTo?.id ?? undefined)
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
    useErkama.getState().pushToast('info', 'UPLOAD ABORTED [VAULT CLOSED]')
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
        .pushToast('ok', `ENCRYPTED FILE SENT [AES-256-GCM :: ${formatBytes(file.size)}]`)
      window.setTimeout(() => setUpload(null), 2000)
    } catch (err) {
      if (isAbortError(err)) return
      setUpload((u) => (u ? { ...u, phase: 'error' } : null))
      useErkama.getState().pushToast('error', 'ENCRYPTED UPLOAD FAILED')
    } finally {
      if (uploadAbortRef.current === ac) uploadAbortRef.current = null
    }
  }

  const onBigFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || imgBusy || upload) return
    if (file.size > MAX_UPLOAD_BYTES) {
      useErkama.getState().pushToast('error', 'FILE EXCEEDS 5 GB CAP')
      return
    }
    if (file.size < 1) {
      useErkama.getState().pushToast('error', 'EMPTY FILE — NOTHING TO SEAL')
      return
    }
    void runFileUpload(file, selectedTtl)
  }

  // ── empty state (no active channel) ──
  if (!activeId || !conv) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 px-6 text-center">
        <ErAvatar name="UCXP" accent="#D71921" size={64} />
        <div>
          <NDotText className="text-[20px] font-bold text-erk-bright" weight={800}>
            Pick a conversation
          </NDotText>
          <p className="mx-auto mt-2 max-w-sm text-[14px] leading-relaxed text-erk-dim">
            Every message is sealed with AES-256-GCM before it leaves your device.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <ErkBadge>E2EE</ErkBadge>
          <ErkBadge>MEGOLM</ErkBadge>
          <ErkBadge>SAS VERIFY</ErkBadge>
        </div>
      </div>
    )
  }

  const title = conv.type === 'DIRECT' ? (other?.displayName ?? 'Direct') : (conv.name ?? 'Group')
  const accent = conv.type === 'DIRECT' ? (other?.accent ?? '#D71921') : (me?.accent ?? '#D71921')
  const headerAvatar = conv.type === 'DIRECT' ? other?.avatar : null
  const peerReadAt = conv.type === 'DIRECT' ? (peerRead[conv.id] ?? null) : null
  const messages = thread?.messages ?? []
  const isGroup = conv.type === 'GROUP'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── header (blurred, rounded avatar, call buttons) ── */}
      <div className="hairline-b flex h-16 shrink-0 items-center gap-3 bg-erk-bg/70 px-3 backdrop-blur-xl md:px-5">
        <button
          type="button"
          onClick={() => {
            onBack()
            closeConversation()
          }}
          aria-label="Back"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-erk/8 text-erk transition-colors hover:bg-erk/15 md:hidden"
        >
          <ArrowLeft size={19} />
        </button>
        <ErAvatar name={title} accent={accent} avatar={headerAvatar} size={42} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[16px] font-bold text-erk-bright">{title}</span>
            {conv.type === 'DIRECT' && other && verified[other.id] ? (
              <ErkBadge tone="white">Verified</ErkBadge>
            ) : null}
          </div>
          {isTyping ? (
            <div className="flex items-center gap-1.5">
              <span className="typing-dot inline-block h-[5px] w-[5px] rounded-full bg-erk-red" />
              <span className="typing-dot inline-block h-[5px] w-[5px] rounded-full bg-erk-red" />
              <span className="typing-dot inline-block h-[5px] w-[5px] rounded-full bg-erk-red" />
              <span className="text-[12px] font-semibold text-erk-red">typing…</span>
            </div>
          ) : isGroup ? (
            <span className="text-[12px] text-erk-dim">{conv.members.length} members · encrypted</span>
          ) : presence[other?.id ?? ''] ? (
            <span className="text-[12px] font-semibold text-erk-red">online</span>
          ) : (
            <span className="text-[12px] text-erk-dim">
              last seen{' '}
              {other?.lastSeenAt
                ? formatDistanceToNow(new Date(other.lastSeenAt), { addSuffix: true })
                : 'unknown'}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {/* quick actions — audio + video call first-class in the header */}
          <button
            type="button"
            onClick={() => void startCall(conv.id, 'audio')}
            title="Audio call"
            aria-label="Start audio call"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-erk/8 text-erk transition-all hover:bg-erk/16 active:scale-95"
          >
            <Phone size={17} />
          </button>
          <button
            type="button"
            onClick={() => void startCall(conv.id, 'video')}
            title="Video call"
            aria-label="Start video call"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-erk/8 text-erk transition-all hover:bg-erk/16 active:scale-95"
          >
            <Video size={17} />
          </button>
          <CallLauncher conversationId={conv.id} />
          <button
            type="button"
            onClick={() => onOpenVerify(memberIds)}
            title="Key verification"
            aria-label="Key verification"
            className="hidden h-10 w-10 items-center justify-center rounded-full bg-erk/8 text-erk transition-all hover:bg-erk/16 active:scale-95 sm:flex"
          >
            <ShieldCheck size={17} />
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className="hidden h-10 w-10 items-center justify-center rounded-full bg-erk/8 text-erk transition-all hover:bg-erk/16 active:scale-95 sm:flex"
          >
            <Settings2 size={17} />
          </button>
        </div>
      </div>

      {/* ── messages ── */}
      <div ref={scrollRef} className="erk-scroll min-h-0 flex-1 overflow-y-auto px-3 py-4 md:px-6">
        {!thread || thread.loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <DotSpinner className="text-erk-dim" />
            <span className="text-[13px] text-erk-dim">Pulling encrypted history…</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <span className="rounded-full bg-erk/6 px-4 py-2 text-[13px] font-medium text-erk-dim">
              No messages yet — say hi
            </span>
          </div>
        ) : (
          messages.map((m, i) => {
            const senderUser = users[m.senderId]
            const quoted = m.replyToId ? resolveQuote(thread, m.replyToId, users) : null
            return (
              <div key={m.id} className="mb-2.5">
                <ChatBubble
                  message={m}
                  plaintext={thread.plaintext[m.id]}
                  isOwn={m.senderId === me?.id}
                  senderName={senderUser?.displayName ?? m.sender?.displayName ?? 'Unknown'}
                  senderAccent={senderUser?.accent ?? m.sender?.accent ?? '#D71921'}
                  senderAvatar={senderUser?.avatar ?? m.sender?.avatar ?? null}
                  showSender={i === 0 || messages[i - 1].senderId !== m.senderId}
                  peerReadAt={peerReadAt}
                  convType={conv.type}
                  replyQuote={quoted}
                  onReply={() => {
                    const name = senderUser?.displayName ?? m.sender?.displayName ?? 'Unknown'
                    let preview = thread.plaintext[m.id] ?? ''
                    try {
                      const meta = JSON.parse(preview) as { caption?: string; name?: string }
                      if (meta && typeof meta === 'object') preview = meta.caption ?? meta.name ?? 'Attachment'
                    } catch {
                      /* plain text */
                    }
                    if (!preview) preview = m.kind === 'IMAGE' ? 'Photo' : m.kind === 'FILE' ? 'File' : 'Encrypted message'
                    setReplyTo({ id: m.id, name, preview: preview.slice(0, 90) })
                    taRef.current?.focus()
                  }}
                />
              </div>
            )
          })
        )}
      </div>

      {/* ── composer ── */}
      <div className="hairline-t shrink-0 bg-erk-bg/80 px-3 pb-3 pt-2 backdrop-blur-xl md:px-5">
        {/* TTL selector — quiet pills */}
        <div className="erk-scroll mb-2 flex gap-1.5 overflow-x-auto" role="group" aria-label="Self-destruct timer">
          {TTL_OPTIONS.map((o) => (
            <button
              key={o.v}
              type="button"
              title={o.v === 0 ? 'Self-destruct off' : `Self-destruct after ${o.l}`}
              onClick={() => setSelectedTtl(o.v)}
              className={`h-6.5 shrink-0 rounded-full px-3 text-[11px] font-semibold transition-colors ${
                selectedTtl === o.v
                  ? 'bg-erk-red text-white'
                  : 'bg-erk/8 text-erk-dim hover:bg-erk/14 hover:text-erk'
              }`}
            >
              {o.l}
            </button>
          ))}
        </div>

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
              className="flex w-9 shrink-0 items-center justify-center text-erk-dim hover:text-erk"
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
                {PHASE_LABEL[upload.phase]}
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
                  Cancel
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

        <div className="flex items-end gap-2">
          <button
            type="button"
            onClick={() => bigFileRef.current?.click()}
            disabled={imgBusy || !!upload}
            title="Attach file — up to 5 GB"
            aria-label="Attach encrypted file (up to 5 GB)"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-erk-surface text-erk shadow-sm transition-all hover:bg-erk-raised active:scale-95 disabled:opacity-40"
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
            title="Send encrypted photo"
            aria-label="Attach encrypted image"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-erk-surface text-erk shadow-sm transition-all hover:bg-erk-raised active:scale-95 disabled:opacity-40"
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

          {/* pill composer */}
          <div className="flex min-w-0 flex-1 items-end rounded-[22px] border border-erk-line bg-erk-surface px-3.5 py-1 shadow-sm">
            <textarea
              ref={taRef}
              rows={1}
              value={draft}
              placeholder="Message"
              aria-label="Message"
              className="max-h-[120px] min-w-0 flex-1 resize-none bg-transparent py-2 text-[15px] leading-snug text-erk-fg outline-none placeholder:text-erk-dim"
              onChange={(e) => {
                setDraft(e.target.value)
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

          <ErkButton
            variant={draft.trim() ? 'danger' : 'ghost'}
            size="icon"
            aria-label="Send"
            className={draft.trim() ? 'h-11 w-11' : 'h-11 w-11'}
            disabled={!draft.trim() || !!upload}
            onClick={doSend}
          >
            <Send size={18} />
          </ErkButton>
        </div>
      </div>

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
                Send photo
              </NDotText>
              <button
                type="button"
                onClick={closePreview}
                aria-label="Cancel"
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
            <div className="mt-3 flex items-center gap-2 text-[12px] text-erk-dim">
              <span className="truncate font-semibold">{previewFile.name}</span>
              <span>· {formatBytes(previewFile.size)}</span>
            </div>
            <input
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Add a caption…"
              aria-label="Caption"
              className="mt-3 h-11 w-full rounded-xl border border-erk-line bg-erk-bg px-3.5 text-[14px] text-erk-fg outline-none placeholder:text-erk-dim focus:border-erk-dim"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void sendPreviewImage()
              }}
            />
            <div className="mt-4 flex justify-end gap-2">
              <ErkButton variant="ghost" onClick={closePreview}>
                Cancel
              </ErkButton>
              <ErkButton
                variant="danger"
                loading={imgBusy}
                onClick={() => void sendPreviewImage()}
              >
                <Send size={15} /> Send
              </ErkButton>
            </div>
            <div className="mt-3 flex items-center justify-center gap-2">
              <Mic size={13} className="text-erk-dim" aria-hidden />
              <span className="text-[10.5px] font-semibold text-erk-dim/80">
                Encrypted with AES-256-GCM before it leaves your device
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
