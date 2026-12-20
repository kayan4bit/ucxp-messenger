'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Celestia chat pane.
// Glass bubbles, day dividers, reactions, edits, deletes, photo
// & GIF attachments, voice notes (MediaRecorder) and typing
// indicators. All payloads ride inside the Proteus envelope.
// ─────────────────────────────────────────────────────────────

import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Mic, Paperclip, Pencil, SendHorizontal, SmilePlus, Trash2, X, Phone, Video } from 'lucide-react'
import { useApp } from '@/lib/wire/store'
import { useCall } from '@/lib/wire/calls'
import type { RenderedMessage } from '@/lib/wire/content'
import { AssetImage, AssetBroken, AssetVoice } from './media'
import { UserAvatar } from './avatar'
import { convAccent, convTitle, formatDay, formatTime, isGroup, isSelfChat, otherMember } from './helpers'

const REACTIONS = ['❤️', '👍', '🔥', '😂', '😮', '😢'] as const
const MAX_VOICE_MS = 120_000

interface ChatPaneProps {
  onCall: (video: boolean) => void
}

export function ChatPane({ onCall }: ChatPaneProps) {
  const me = useApp(s => s.me)
  const conversations = useApp(s => s.conversations)
  const activeConvId = useApp(s => s.activeConvId)
  const messages = useApp(s => s.messages)
  const typing = useApp(s => s.typing)
  const presence = useApp(s => s.presence)
  const sending = useApp(s => s.sending)
  const uploading = useApp(s => s.uploading)
  const actionError = useApp(s => s.actionError)
  const sendMessage = useApp(s => s.sendMessage)
  const sendMedia = useApp(s => s.sendMedia)
  const react = useApp(s => s.react)
  const editMessage = useApp(s => s.editMessage)
  const deleteMessage = useApp(s => s.deleteMessage)
  const emitTyping = useApp(s => s.emitTyping)
  const setActionError = useApp(s => s.setActionError)

  const [draft, setDraft] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [pickerFor, setPickerFor] = useState<string | null>(null)
  const [recording, setRecording] = useState(false)
  const [recordSecs, setRecordSecs] = useState(0)

  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const gifRef = useRef<HTMLInputElement>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const recordTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const recordStartRef = useRef(0)
  const typingAtRef = useRef(0)

  const conv = conversations.find(c => c.id === activeConvId) ?? null
  const list = activeConvId ? (messages[activeConvId] ?? []) : []
  const typingUsers = activeConvId ? (typing[activeConvId] ?? []).filter(u => u !== me?.id) : []

  // Group by day for dividers.
  const grouped = useMemo(() => {
    const out: Array<{ day: string; items: RenderedMessage[] }> = []
    for (const m of list) {
      const day = formatDay(m.createdAt)
      const last = out[out.length - 1]
      if (last && last.day === day) last.items.push(m)
      else out.push({ day, items: [m] })
    }
    return out
  }, [list])

  // Autoscroll on new messages.
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [list.length, activeConvId])

  // Cleanup recorder on unmount.
  useEffect(() => {
    return () => {
      if (recordTimer.current) clearInterval(recordTimer.current)
      recorderRef.current?.stream.getTracks().forEach(t => t.stop())
    }
  }, [])

  function noteTyping() {
    if (!activeConvId) return
    const now = Date.now()
    if (now - typingAtRef.current > 2200) {
      typingAtRef.current = now
      emitTyping(activeConvId)
    }
  }

  async function submitDraft() {
    if (!activeConvId || !draft.trim()) return
    const body = draft.trim()
    setDraft('')
    if (editingId) {
      const id = editingId
      setEditingId(null)
      const ok = await editMessage(activeConvId, id, body)
      if (!ok) setDraft(body)
      return
    }
    const ok = await sendMessage(activeConvId, body)
    if (!ok) setDraft(body)
  }

  function onPickFile(kind: 'photo' | 'gif') {
    const ref = kind === 'photo' ? fileRef : gifRef
    ref.current?.click()
  }

  async function onFileChosen(e: React.ChangeEvent<HTMLInputElement>, kind: 'photo' | 'gif') {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !activeConvId) return
    if (file.size > 5 * 1024 * 1024) {
      setActionError('FILE TOO LARGE (MAX 5MB)')
      return
    }
    await sendMedia(activeConvId, file, kind)
  }

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop()
      return
    }
    if (!activeConvId) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      chunksRef.current = []
      recorder.ondataavailable = evt => {
        if (evt.data.size > 0) chunksRef.current.push(evt.data)
      }
      recorder.onstop = () => {
        const dur = Math.round((Date.now() - recordStartRef.current) / 1000)
        stream.getTracks().forEach(t => t.stop())
        if (recordTimer.current) clearInterval(recordTimer.current)
        setRecording(false)
        setRecordSecs(0)
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' })
        const file = new File([blob], 'voice.webm', { type: 'audio/webm' })
        void sendMedia(activeConvId, file, 'voice', dur)
      }
      recordStartRef.current = Date.now()
      recorderRef.current = recorder
      recorder.start()
      setRecording(true)
      setRecordSecs(0)
      recordTimer.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordStartRef.current) / 1000)
        setRecordSecs(elapsed)
        if (elapsed >= MAX_VOICE_MS / 1000) recorder.stop()
      }, 1000)
    } catch {
      setActionError('MICROPHONE UNAVAILABLE')
    }
  }

  if (!conv) {
    return (
      <section className="relative flex h-full flex-1 flex-col items-center justify-center gap-4 bg-transparent">
        <div className="flex size-20 items-center justify-center rounded-3xl bg-white/50 shadow-sm backdrop-blur-xl">
          <svg viewBox="0 0 48 48" className="size-10" aria-hidden>
            <path d="M10 12c6 10 10 14 14 24M38 12c-6 10-10 14-14 24" stroke="#b7a5ff" strokeWidth="5" strokeLinecap="round" fill="none" />
          </svg>
        </div>
        <div className="text-center">
          <h2 className="text-base font-semibold text-foreground/70">UCXP MESSENGER</h2>
          <p className="mt-1 max-w-xs text-xs leading-relaxed text-foreground/40">
            Pick a conversation — or start a new one. Every message is sealed with Wire&rsquo;s Proteus ratchet before it leaves this window.
          </p>
        </div>
      </section>
    )
  }

  const other = otherMember(conv, me)
  const title = convTitle(conv, me)
  const subtitle = isGroup(conv)
    ? `${conv.members?.length ?? 0} members`
    : isSelfChat(conv)
      ? 'Only you can read this'
      : (other && (presence[other.id] ? 'Online' : 'Offline')) || ''

  return (
    <section className="relative flex h-full min-w-0 flex-1 flex-col" aria-label={`Conversation with ${title}`}>
      {/* chat header */}
      <header className="relative z-10 flex items-center gap-3 border-b border-white/40 bg-white/40 px-5 py-3 backdrop-blur-2xl">
        <div className="relative shrink-0">
          {isSelfChat(conv) ? (
            <div className={`flex size-9 items-center justify-center rounded-full text-white ${convAccent(conv.id)}`} aria-hidden>
              ★
            </div>
          ) : (
            <UserAvatar user={other ?? { id: conv.id, displayName: title }} name={title} className="size-9 text-xs" />
          )}
          {other && presence[other.id] && (
            <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-white bg-emerald-500" aria-label="Online" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>
          <p className="truncate text-[11px] text-foreground/45">
            {typingUsers.length > 0 ? 'typing…' : subtitle}
          </p>
        </div>
        {!isSelfChat(conv) && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Voice call"
              onClick={() => onCall(false)}
              className="flex size-9 items-center justify-center rounded-full text-foreground/50 transition-colors hover:bg-white/70 hover:text-emerald-600"
            >
              <Phone className="size-4" />
            </button>
            <button
              type="button"
              aria-label="Video call"
              onClick={() => onCall(true)}
              className="flex size-9 items-center justify-center rounded-full text-foreground/50 transition-colors hover:bg-white/70 hover:text-[#8f7bff]"
            >
              <Video className="size-4" />
            </button>
          </div>
        )}
      </header>

      {/* message stream */}
      <div ref={scrollRef} className="flex-1 space-y-6 overflow-y-auto px-5 py-4" role="log" aria-label="Messages">
        {grouped.map(group => (
          <div key={group.day} className="space-y-1.5">
            <div className="sticky top-0 z-[1] flex justify-center py-1">
              <span className="rounded-full bg-white/60 px-3 py-1 text-[10px] font-semibold tracking-wide text-foreground/45 backdrop-blur-md">
                {group.day}
              </span>
            </div>
            {group.items.map(m => {
              if (m.content && (m.content.t === 'edit' || m.content.t === 'react' || m.content.t === 'del')) {
                // Content ops are transformations, never bubbles.
                return null
              }
              const mine = m.senderUserId === me?.id
              const showAvatar = !mine && !isSelfChat(conv)
              const body = m.deleted
                ? null
                : m.content?.t === 'asset' ? (
                    m.content.kind === 'voice' ? (
                      <AssetVoice asset={m.content} mine={mine} />
                    ) : (
                      <AssetImage asset={m.content} alt={m.content.kind} />
                    )
                  ) : (
                    <span className="whitespace-pre-wrap break-words">{m.content?.t === 'text' ? m.content.body : m.text}</span>
                  )
              const reactionEntries = Object.entries(m.reactions ?? {})
              return (
                <div key={m.id} className="group flex items-end gap-2">
                  {showAvatar ? (
                    <UserAvatar user={m.sender} name={m.sender?.displayName || m.sender?.username} className="size-7 text-[10px]" />
                  ) : (
                    <div className="w-7 shrink-0" />
                  )}
                  <div className={`relative flex min-w-0 max-w-[78%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
                    {isGroup(conv) && !mine && (
                      <span className="mb-0.5 ml-1 text-[10px] font-semibold text-foreground/50">
                        {m.sender?.displayName || m.sender?.username}
                      </span>
                    )}
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                      className={`relative rounded-2xl px-3.5 py-2 text-sm shadow-sm ${
                        m.deleted
                          ? 'border border-dashed border-foreground/15 bg-white/40 italic text-foreground/40'
                          : mine
                            ? 'rounded-br-md bg-linear-to-br from-[#9f8bff] to-[#c493d8] text-white'
                            : 'border border-white/60 bg-white/80 text-foreground backdrop-blur-xl'
                      }`}
                    >
                      {m.deleted ? 'Message deleted' : body ?? m.text}
                      {/* meta row */}
                      <div className={`mt-0.5 flex items-center justify-end gap-1 text-[9px] ${mine ? 'text-white/70' : 'text-foreground/35'}`}>
                        {m.edited && <span>edited</span>}
                        <span className="tabular-nums">{formatTime(m.createdAt)}</span>
                        {mine && m.local && sending && <span aria-label="Sending">…</span>}
                      </div>
                      {/* reactions */}
                      {reactionEntries.length > 0 && (
                        <div className={`absolute -bottom-3 ${mine ? 'right-2' : 'left-2'} flex gap-1`}>
                          {reactionEntries.map(([emoji, users]) => (
                            <span
                              key={emoji}
                              title={users.join(', ')}
                              className="flex items-center gap-0.5 rounded-full border border-white/60 bg-white/90 px-1.5 py-0.5 text-[10px] shadow-sm"
                            >
                              {emoji}
                              {users.length > 1 && <span className="text-foreground/50">{users.length}</span>}
                            </span>
                          ))}
                        </div>
                      )}
                    </motion.div>
                    {/* hover actions */}
                    {!m.deleted && (
                      <div className={`mt-1.5 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 ${mine ? 'flex-row-reverse' : ''}`}>
                        <button
                          type="button"
                          aria-label="React"
                          onClick={() => setPickerFor(pickerFor === m.id ? null : m.id)}
                          className="flex size-6 items-center justify-center rounded-full bg-white/70 text-foreground/40 hover:text-[#8f7bff]"
                        >
                          <SmilePlus className="size-3.5" />
                        </button>
                        {mine && m.content?.t !== 'asset' && (
                          <button
                            type="button"
                            aria-label="Edit message"
                            onClick={() => {
                              setEditingId(m.id)
                              setDraft(m.content?.t === 'text' ? m.content.body : m.text)
                              inputRef.current?.focus()
                            }}
                            className="flex size-6 items-center justify-center rounded-full bg-white/70 text-foreground/40 hover:text-[#8f7bff]"
                          >
                            <Pencil className="size-3.5" />
                          </button>
                        )}
                        {mine && (
                          <button
                            type="button"
                            aria-label="Delete message"
                            onClick={() => activeConvId && void deleteMessage(activeConvId, m.id)}
                            className="flex size-6 items-center justify-center rounded-full bg-white/70 text-foreground/40 hover:text-red-500"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                    {/* reaction picker */}
                    <AnimatePresence>
                      {pickerFor === m.id && (
                        <motion.div
                          initial={{ opacity: 0, scale: 0.85, y: 6 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.85, y: 6 }}
                          transition={{ duration: 0.16 }}
                          className="absolute z-20 mt-6 flex gap-1 rounded-full border border-white/60 bg-white/95 px-2 py-1.5 shadow-lg backdrop-blur-xl"
                          onMouseLeave={() => setPickerFor(null)}
                        >
                          {REACTIONS.map(emoji => (
                            <button
                              key={emoji}
                              type="button"
                              aria-label={`React ${emoji}`}
                              onClick={() => {
                                if (activeConvId) void react(activeConvId, m.id, emoji)
                                setPickerFor(null)
                              }}
                              className="flex size-7 items-center justify-center rounded-full text-base transition-transform hover:scale-125"
                            >
                              {emoji}
                            </button>
                          ))}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              )
            })}
          </div>
        ))}

        {typingUsers.length > 0 && (
          <div className="flex items-center gap-2 pl-9" aria-label="Someone is typing">
            <div className="flex gap-1 rounded-2xl border border-white/60 bg-white/80 px-3 py-2 shadow-sm backdrop-blur-xl">
              <span className="animate-typing-dot size-1.5 rounded-full bg-foreground/40" />
              <span className="animate-typing-dot size-1.5 rounded-full bg-foreground/40 [animation-delay:0.2s]" />
              <span className="animate-typing-dot size-1.5 rounded-full bg-foreground/40 [animation-delay:0.4s]" />
            </div>
          </div>
        )}
      </div>

      {/* error strip */}
      {actionError && (
        <div className="mx-5 mb-2 flex items-center justify-between rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-600" role="alert">
          <span>{actionError}</span>
          <button type="button" aria-label="Dismiss error" onClick={() => setActionError(null)}>
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* composer */}
      <footer className="border-t border-white/40 bg-white/40 px-4 py-3 backdrop-blur-2xl">
        {editingId && (
          <div className="mb-2 flex items-center justify-between rounded-lg bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-700">
            Editing message
            <button
              type="button"
              aria-label="Cancel edit"
              onClick={() => {
                setEditingId(null)
                setDraft('')
              }}
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => void onFileChosen(e, 'photo')} aria-hidden />
          <input ref={gifRef} type="file" accept="image/gif" hidden onChange={e => void onFileChosen(e, 'gif')} aria-hidden />
          <button
            type="button"
            aria-label="Attach photo"
            onClick={() => onPickFile('photo')}
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-foreground/45 transition-colors hover:bg-white/70 hover:text-[#8f7bff]"
          >
            <Paperclip className="size-4.5" />
          </button>
          <button
            type="button"
            aria-label="Send GIF"
            onClick={() => onPickFile('gif')}
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-foreground/45 transition-colors hover:bg-white/70 hover:text-[#8f7bff]"
          >
            GIF
          </button>
          <textarea
            ref={inputRef}
            aria-label="Message"
            placeholder="Write a message…"
            rows={1}
            value={draft}
            onChange={e => {
              setDraft(e.target.value)
              noteTyping()
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void submitDraft()
              }
            }}
            className="max-h-32 min-h-10 flex-1 resize-none rounded-2xl border border-foreground/10 bg-white/80 px-4 py-2.5 text-sm text-foreground placeholder:text-foreground/35 focus:border-[#b7a5ff] focus:outline-none focus:ring-2 focus:ring-[#b7a5ff]/25"
          />
          {draft.trim() ? (
            <motion.button
              type="button"
              aria-label="Send message"
              onClick={() => void submitDraft()}
              whileTap={{ scale: 0.9 }}
              className="flex size-10 shrink-0 items-center justify-center rounded-full bg-linear-to-br from-[#a58bff] to-[#c99be0] text-white shadow-[0_6px_16px_-4px_rgba(150,120,255,0.7)]"
            >
              <SendHorizontal className="size-4.5" />
            </motion.button>
          ) : (
            <button
              type="button"
              aria-label={recording ? `Stop recording (${recordSecs}s)` : 'Record voice message'}
              onClick={() => void toggleRecording()}
              className={`flex size-10 shrink-0 items-center justify-center rounded-full transition-colors ${
                recording ? 'animate-pulse bg-red-500 text-white' : 'text-foreground/45 hover:bg-white/70 hover:text-red-500'
              }`}
            >
              {recording ? <span className="text-[10px] font-bold tabular-nums">{recordSecs}</span> : <Mic className="size-4.5" />}
            </button>
          )}
        </div>
      </footer>
    </section>
  )
}
