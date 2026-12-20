'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — encrypted-asset renderers.
// Every photo / GIF / voice note arrives as ciphertext; the key
// rides inside the Proteus envelope. These components fetch the
// opaque blob, unseal it locally (AES-GCM) and render from an
// object URL — the server never holds anything readable.
// ─────────────────────────────────────────────────────────────

import { useEffect, useRef, useState } from 'react'
import { openAsset, type Content } from '@/lib/wire/content'
import { ImageIcon, Play, Pause, FileWarning } from 'lucide-react'

const blobCache = new Map<string, string>()

function useAssetUrl(asset: Extract<Content, { t: 'asset' }>): string | null {
  const cacheKey = `${asset.id}:${asset.key.slice(0, 8)}`
  const [url, setUrl] = useState<string | null>(blobCache.get(cacheKey) ?? null)
  useEffect(() => {
    if (url) return
    let alive = true
    openAsset(asset)
      .then(blob => {
        const objectUrl = URL.createObjectURL(blob)
        blobCache.set(cacheKey, objectUrl)
        if (alive) setUrl(objectUrl)
      })
      .catch(() => {
        if (alive) setUrl(null)
      })
    return () => {
      alive = false
    }
  }, [cacheKey, url, asset])
  return url
}

/** Photo or GIF bubble. */
export function AssetImage({ asset, alt }: { asset: Extract<Content, { t: 'asset' }>; alt: string }) {
  const url = useAssetUrl(asset)
  const [loaded, setLoaded] = useState(false)
  if (!url) {
    return (
      <div className="flex h-44 w-64 items-center justify-center rounded-xl bg-black/5" aria-label="Loading media">
        <ImageIcon className="size-6 animate-pulse text-foreground/30" />
      </div>
    )
  }
  const aspect = asset.w && asset.h ? asset.w / asset.h : undefined
  return (
    <img
      src={url}
      alt={alt}
      onLoad={() => setLoaded(true)}
      style={{ aspectRatio: aspect }}
      className={`max-h-72 w-auto max-w-full rounded-xl object-cover transition-opacity duration-500 ${loaded ? 'opacity-100' : 'opacity-0'}`}
    />
  )
}

/** Voice note bubble with play/pause and duration. */
export function AssetVoice({ asset, mine }: { asset: Extract<Content, { t: 'asset' }>; mine: boolean }) {
  const url = useAssetUrl(asset)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    return () => {
      audioRef.current?.pause()
    }
  }, [])

  const secs = asset.dur ?? 0
  const label = `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`

  function toggle() {
    let el = audioRef.current
    if (!el && url) {
      el = new Audio(url)
      el.onended = () => setPlaying(false)
      audioRef.current = el
    }
    if (!el) return
    if (playing) {
      el.pause()
      setPlaying(false)
    } else {
      void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
    }
  }

  return (
    <div className="flex min-w-44 items-center gap-3">
      <button
        type="button"
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        disabled={!url}
        onClick={toggle}
        className={`flex size-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-90 ${
          mine ? 'bg-white/30 text-primary-foreground' : 'bg-foreground/10 text-foreground'
        }`}
      >
        {playing ? <Pause className="size-4" /> : <Play className="ml-0.5 size-4" />}
      </button>
      {/* waveform bar */}
      <div className="flex h-8 flex-1 items-center gap-[3px]" aria-hidden>
        {Array.from({ length: 24 }).map((_, i) => (
          <span
            key={i}
            className={`w-[3px] rounded-full ${
              mine ? 'bg-white/40' : 'bg-foreground/20'
            } ${i % 3 === 0 ? 'h-4' : i % 3 === 1 ? 'h-7' : 'h-2.5'}`}
          />
        ))}
      </div>
      <span className={`text-[11px] tabular-nums ${mine ? 'text-white/80' : 'text-foreground/60'}`}>{label}</span>
    </div>
  )
}

/** Fallback for an asset that failed to decrypt/fetch. */
export function AssetBroken() {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-black/5 px-3 py-2 text-sm text-foreground/60">
      <FileWarning className="size-4" />
      Encrypted media unavailable
    </div>
  )
}
