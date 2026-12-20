'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — profile editor (macOS-style sheet).
// Edits the display name and the PUBLIC profile picture.
// The picture is downscaled locally to 256px before upload —
// Wire profile semantics: public metadata, small and bounded.
// ─────────────────────────────────────────────────────────────

import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Camera, Check, X, Trash2 } from 'lucide-react'
import { useApp } from '@/lib/wire/store'
import { UserAvatar } from './avatar'

const ACCENTS = ['violet', 'rose', 'amber', 'mint', 'teal'] as const
const ACCENT_SWATCH: Record<string, string> = {
  violet: 'bg-[#a593ff]',
  rose: 'bg-[#ffb3cd]',
  amber: 'bg-[#ffd88a]',
  mint: 'bg-[#b4f0cd]',
  teal: 'bg-[#92dcdb]',
}

/** Downscales an image file to a 256px JPEG data URL (GIFs ≤200KB pass through untouched). */
async function toAvatarDataUrl(file: File): Promise<string> {
  if (file.type === 'image/gif' && file.size <= 200_000) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader()
      fr.onload = () => resolve(String(fr.result))
      fr.onerror = () => reject(new Error('READ FAILED'))
      fr.readAsDataURL(file)
    })
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('DECODE FAILED'))
      el.src = url
    })
    const size = 256
    const scale = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight))
    const w = Math.max(1, Math.round(img.naturalWidth * scale))
    const h = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('CANVAS UNAVAILABLE')
    ctx.drawImage(img, 0, 0, w, h)
    return canvas.toDataURL('image/jpeg', 0.85)
  } finally {
    URL.revokeObjectURL(url)
  }
}

interface ProfileDialogProps {
  open: boolean
  onClose: () => void
}

export function ProfileDialog({ open, onClose }: ProfileDialogProps) {
  const me = useApp(s => s.me)
  const updateProfile = useApp(s => s.updateProfile)
  const actionError = useApp(s => s.actionError)

  const [displayName, setDisplayName] = useState('')
  const [accent, setAccent] = useState('violet')
  const [picture, setPicture] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setDisplayName(me?.displayName ?? '')
      setAccent(me?.accent ?? 'violet')
      setPicture(me?.picture ?? null)
      setLocalError(null)
      useApp.getState().setActionError(null)
    }
  }, [open, me])

  if (!open) return null

  const dirty =
    displayName.trim() !== (me?.displayName ?? '') ||
    accent !== (me?.accent ?? 'violet') ||
    (picture ?? null) !== (me?.picture ?? null)

  async function pickPicture(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      if (!file.type.startsWith('image/')) throw new Error('PICK AN IMAGE FILE')
      if (file.size > 8_000_000) throw new Error('IMAGE TOO LARGE (MAX 8MB)')
      const dataUrl = await toAvatarDataUrl(file)
      setPicture(dataUrl)
      setLocalError(null)
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'PICTURE FAILED')
    }
  }

  async function save() {
    if (busy || !dirty) return
    if (!displayName.trim()) {
      setLocalError('DISPLAY NAME CANNOT BE EMPTY')
      return
    }
    setBusy(true)
    try {
      await updateProfile({
        displayName: displayName.trim(),
        ...(accent !== (me?.accent ?? 'violet') ? { accent } : {}),
        ...((picture ?? null) !== (me?.picture ?? null) ? { picture: picture ?? null } : {}),
      })
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const shownError = localError ?? actionError

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/25 px-4 pt-[12vh] backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Edit profile"
    >
      <motion.div
        initial={{ opacity: 0, y: -14, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-white/50 bg-white/90 shadow-[0_30px_80px_-20px_rgba(120,90,200,0.4)] backdrop-blur-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* titlebar */}
        <div className="relative flex h-11 items-center border-b border-white/40 bg-white/40 px-4">
          <span className="text-xs font-semibold tracking-[0.14em] text-foreground/60">EDIT PROFILE</span>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="absolute right-3 flex size-6 items-center justify-center rounded-full text-foreground/40 hover:bg-black/5"
          >
            <X className="size-3.5" />
          </button>
        </div>

        <div className="p-6">
          {/* avatar picker */}
          <div className="flex flex-col items-center gap-3">
            <button
              type="button"
              aria-label="Choose profile picture"
              onClick={() => fileRef.current?.click()}
              className="group relative rounded-full transition-transform hover:scale-[1.03] active:scale-95"
            >
              {picture ? (
                 
                <img src={picture} alt="Your profile picture" className="size-24 rounded-full object-cover shadow-md" />
              ) : (
                <UserAvatar
                  user={{ id: me?.id ?? 'x', displayName, username: me?.username, picture: null }}
                  className="size-24 text-2xl shadow-md"
                />
              )}
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/0 text-white opacity-0 transition-all group-hover:bg-black/30 group-hover:opacity-100">
                <Camera className="size-6" />
              </span>
            </button>
            <div className="flex items-center gap-3 text-[11px] text-foreground/45">
              <span>@{me?.username}</span>
              {picture && (
                <button
                  type="button"
                  onClick={() => setPicture(null)}
                  className="flex items-center gap-1 rounded-full px-2 py-0.5 font-medium text-red-500 transition-colors hover:bg-red-50"
                >
                  <Trash2 className="size-3" /> Remove picture
                </button>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={e => void pickPicture(e)} aria-hidden />
          </div>

          {/* display name */}
          <label className="mt-5 block">
            <span className="mb-1 block text-[11px] font-semibold tracking-wide text-foreground/50">DISPLAY NAME</span>
            <input
              value={displayName}
              onChange={e => setDisplayName(e.target.value)}
              aria-label="Display name"
              placeholder="Your name"
              className="h-11 w-full rounded-xl border border-foreground/10 bg-white/80 px-4 text-sm text-foreground placeholder:text-foreground/35 focus:border-[#b7a5ff] focus:outline-none focus:ring-2 focus:ring-[#b7a5ff]/25"
            />
          </label>

          {/* accent picker */}
          <div className="mt-4">
            <span className="mb-1.5 block text-[11px] font-semibold tracking-wide text-foreground/50">ACCENT</span>
            <div className="flex gap-2" role="radiogroup" aria-label="Accent color">
              {ACCENTS.map(a => (
                <button
                  key={a}
                  type="button"
                  role="radio"
                  aria-checked={accent === a}
                  aria-label={a}
                  onClick={() => setAccent(a)}
                  className={`flex size-8 items-center justify-center rounded-full transition-transform hover:scale-110 ${ACCENT_SWATCH[a]} ${accent === a ? 'ring-2 ring-[#8f7bff] ring-offset-2' : 'opacity-60'}`}
                >
                  {accent === a && <Check className="size-4 text-white drop-shadow" />}
                </button>
              ))}
            </div>
          </div>

          {shownError && (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-600">
              {shownError}
            </p>
          )}

          <button
            type="button"
            disabled={busy || !dirty}
            onClick={() => void save()}
            className="mt-5 flex h-11 w-full items-center justify-center rounded-xl bg-linear-to-r from-[#a58bff] to-[#c99be0] text-sm font-semibold text-white shadow-[0_8px_20px_-6px_rgba(150,120,255,0.7)] transition-all hover:brightness-105 active:scale-[0.98] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save profile'}
          </button>
        </div>
      </motion.div>
    </div>
  )
}
