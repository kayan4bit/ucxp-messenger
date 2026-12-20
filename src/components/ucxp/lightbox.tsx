'use client'

// ─────────────────────────────────────────────────────────────
// UCXP IMAGE LIGHTBOX — proper full-screen picture preview.
//
// Replaces the old `target="_blank"` image "viewer" with a real
// lightbox: zoom (wheel + buttons), pan (drag), double-tap zoom
// toggle, download, caption display, keyboard + a11y support.
// The blob URL stays in-memory — nothing is persisted.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, Minus, Plus, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react'

export interface LightboxData {
  url: string
  name?: string | null
  caption?: string | null
  senderName?: string | null
  sentAt?: string | null
}

const MIN_ZOOM = 1
const MAX_ZOOM = 8

export function ImageLightbox({ data, onClose }: { data: LightboxData | null; onClose: () => void }) {
  // Keyed remount per image — transform state resets naturally, no effects.
  if (!data) return null
  return <ImageLightboxInner key={data.url} data={data} onClose={onClose} />
}

function ImageLightboxInner({ data, onClose }: { data: LightboxData; onClose: () => void }) {
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [rot, setRot] = useState(0)
  const dragRef = useRef<{ sx: number; sy: number; px: number; py: number } | null>(null)
  const wasDrag = useRef(false)

  const reset = useCallback(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
    setRot(0)
  }, [])

  // ESC + arrow keys + wheel zoom.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === '+' || e.key === '=') {
        setZoom((z) => Math.min(MAX_ZOOM, z * 1.25))
      } else if (e.key === '-' || e.key === '_') {
        setZoom((z) => Math.max(MIN_ZOOM, z / 1.25))
      } else if (e.key === '0') {
        reset()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [data, onClose, reset])

  const onWheel = useCallback((e: React.WheelEvent) => {
    const next = zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)
    setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next)))
  }, [zoom])

  const onPointerDown = (e: React.PointerEvent) => {
    if (zoom <= 1) return
    dragRef.current = { sx: e.clientX, sy: e.clientY, px: pan.x, py: pan.y }
    wasDrag.current = false
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (Math.abs(dx) + Math.abs(dy) > 6) wasDrag.current = true
    setPan({ x: d.px + dx, y: d.py + dy })
  }
  const onPointerUp = () => {
    dragRef.current = null
  }

  const download = useCallback(() => {
    const a = document.createElement('a')
    a.href = data.url
    a.download = data.name || 'ucxp-image'
    document.body.appendChild(a)
    a.click()
    a.remove()
  }, [data])

  const canPan = zoom > 1

  return (
    <div
      className="fixed inset-0 z-[300] flex flex-col bg-black/92"
      role="dialog"
      aria-modal="true"
      aria-label="Image preview"
      onClick={(e) => {
        // Backdrop click closes — but not after a pan gesture.
        if (e.target === e.currentTarget && !wasDrag.current) onClose()
      }}
      onWheel={onWheel}
    >
      {/* ── Header: sender + name + close ── */}
      <div className="flex items-center justify-between gap-3 px-4 py-3" style={{ background: 'rgba(0,0,0,0.4)' }}>
        <div className="min-w-0">
          <div className="truncate font-ndot text-[10px] tracking-[0.22em] text-white/85">
            {data.name || 'IMAGE'}
          </div>
          {(data.senderName || data.sentAt) && (
            <div className="truncate text-[11px] text-white/50">
              {data.senderName ?? ''}{data.senderName && data.sentAt ? ' · ' : ''}{data.sentAt ?? ''}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-white/25 text-white/85 transition-colors hover:bg-white/10"
          aria-label="Close preview (Esc)"
        >
          <X size={18} aria-hidden />
        </button>
      </div>

      {/* ── Image stage ── */}
      <div
        className="relative flex flex-1 items-center justify-center overflow-hidden touch-none select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <img
          src={data.url}
          alt={data.caption || data.name || 'Encrypted image preview'}
          draggable={false}
          className="max-h-full max-w-full object-contain transition-transform duration-150"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rot}deg)`,
            cursor: canPan ? 'grab' : 'zoom-in',
          }}
          onDoubleClick={() => {
            if (zoom > 1) reset()
            else setZoom(2.5)
          }}
          onClick={(e) => {
            e.stopPropagation()
          }}
        />
      </div>

      {/* ── Caption ── */}
      {data.caption ? (
        <div className="px-4 py-2 text-center text-[13px] text-white/75" style={{ background: 'rgba(0,0,0,0.4)' }}>
          {data.caption}
        </div>
      ) : null}

      {/* ── Toolbar ── */}
      <div className="flex items-center justify-center gap-2 px-4 py-3" style={{ background: 'rgba(0,0,0,0.4)' }}>
        <LightboxBtn label="Zoom out" onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z / 1.25))} disabled={zoom <= MIN_ZOOM}>
          <Minus size={16} aria-hidden />
        </LightboxBtn>
        <span className="w-12 text-center font-ndot text-[10px] tracking-widest text-white/70" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <LightboxBtn label="Zoom in" onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z * 1.25))} disabled={zoom >= MAX_ZOOM}>
          <Plus size={16} aria-hidden />
        </LightboxBtn>
        <span className="mx-1 h-5 w-px bg-white/20" aria-hidden />
        <LightboxBtn label="Rotate" onClick={() => setRot((r) => (r + 90) % 360)}>
          <RotateCcw size={16} aria-hidden />
        </LightboxBtn>
        <LightboxBtn label="Reset view" onClick={reset}>
          <ZoomOut size={16} aria-hidden />
        </LightboxBtn>
        <span className="mx-1 h-5 w-px bg-white/20" aria-hidden />
        <LightboxBtn label="Download image" onClick={download}>
          <Download size={16} aria-hidden />
        </LightboxBtn>
        <span className="hidden items-center gap-1 text-[10px] text-white/35 sm:flex" aria-hidden>
          <ZoomIn size={11} /> SCROLL = ZOOM · DOUBLE-CLICK = 250% · ESC = CLOSE
        </span>
      </div>
    </div>
  )
}

function LightboxBtn({
  children,
  label,
  onClick,
  disabled,
}: {
  children: React.ReactNode
  label: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex h-10 w-10 items-center justify-center rounded-full border border-white/25 text-white/85 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  )
}
