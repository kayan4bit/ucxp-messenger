'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GIF picker (GIPHY → Wikimedia cascade)
// Discovers GIFs through the server-side /api/media/gifs proxy
// (GIPHY primary, Wikimedia Commons fallback) so user IPs never
// touch the upstream. On pick, the raw bytes are pulled through
// the SSRF-guarded binary proxy and handed to the caller as a
// File → normal E2EE image pipeline (client-side AES-256-GCM)
// → the server only ever stores ciphertext.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Loader2, Search, X } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { useErkama } from '@/lib/store'

export interface GifItemDTO {
  id: string
  title: string
  previewUrl: string
  fullUrl: string
  width: number
  height: number
  bytes: number
  license: string
  pageUrl: string
  provider?: 'giphy' | 'commons'
}

const TRENDING = ['facepalm', 'applause', 'thumbs up', 'explode', 'cat', 'dancing', 'rocket launch', 'no way', 'sunset timelapse', 'high five']

function proxied(url: string): string {
  return `/api/media/gifs/fetch?url=${encodeURIComponent(url)}`
}

export default function GifPicker({
  onPick,
  onClose,
}: {
  onPick: (file: File, title: string) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const [term, setTerm] = React.useState('')
  const [items, setItems] = React.useState<GifItemDTO[]>([])
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [fetchingId, setFetchingId] = React.useState<string | null>(null)
  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const searchRef = React.useRef<HTMLInputElement | null>(null)
  const runSearch = React.useCallback(async (q: string) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/media/gifs?q=${encodeURIComponent(q)}&limit=30`, {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      })
      const data = (await res.json().catch(() => null)) as { items?: GifItemDTO[] } | null
      if (!res.ok) throw new Error('GIF SEARCH FAILED')
      setItems(data?.items ?? [])
    } catch {
      setError(t('chat.gifError'))
      setItems([])
    } finally {
      setLoading(false)
    }
  }, [t])

  // Trending seed on open (intentionally once; deps verified stable).
  React.useEffect(() => {
    const seed = TRENDING[Math.floor(Math.random() * TRENDING.length)]
    setTerm(seed)
    void runSearch(seed)
    searchRef.current?.focus()
    if (debounceRef.current) clearTimeout(debounceRef.current)
  }, [runSearch])

  const onTermChange = (v: string) => {
    setTerm(v)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const q = v.trim()
    if (!q) return
    debounceRef.current = setTimeout(() => void runSearch(q), 420)
  }

  const pick = async (item: GifItemDTO) => {
    if (fetchingId) return
    setFetchingId(item.id)
    try {
      const res = await fetch(proxied(item.fullUrl), { credentials: 'same-origin' })
      if (!res.ok) throw new Error('GIF FETCH FAILED')
      const blob = await res.blob()
      const safe = item.title.replace(/[^a-z0-9 _-]/gi, '').trim().slice(0, 40) || 'gif'
      const file = new File([blob], `${safe}.gif`, { type: 'image/gif' })
      onPick(file, item.title.slice(0, 80))
      onClose()
    } catch {
      useErkama.getState().pushToast('error', t('chat.gifError'))
    } finally {
      setFetchingId(null)
    }
  }

  return (
    <div
      className="erk-modal-in w-full max-w-lg overflow-hidden rounded-3xl border border-erk-line bg-erk-surface shadow-2xl"
      role="dialog"
      aria-modal="true"
      aria-label={t('chat.gifPicker')}
    >
      {/* header */}
      <div className="flex items-center justify-between border-b border-erk-line px-4 py-3">
        <span className="text-[14px] font-bold tracking-wide text-erk-fg">
          {t('chat.gifPicker')}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close GIF library"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-erk/10 text-erk-dim hover:bg-erk/20 hover:text-erk"
        >
          <X size={15} />
        </button>
      </div>

      {/* search */}
      <div className="px-4 pt-3">
        <div className="flex h-11 items-center gap-2 rounded-xl border border-erk-line bg-erk-bg px-3">
          <Search size={15} className="shrink-0 text-erk-dim" aria-hidden />
          <input
            ref={searchRef}
            value={term}
            onChange={(e) => onTermChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                const q = term.trim()
                if (q) void runSearch(q)
              }
              if (e.key === 'Escape') onClose()
            }}
            placeholder={t('chat.gifSearch')}
            aria-label={t('chat.gifSearch')}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-erk-fg outline-none placeholder:text-erk-dim"
          />
          {loading ? <Loader2 size={15} className="animate-spin text-erk-dim" aria-hidden /> : null}
        </div>
        {/* trending chips */}
        <div className="mt-2 flex flex-wrap gap-1.5">
          <span className="py-1 text-[10px] font-semibold uppercase tracking-wider text-erk-dim/70">
            {t('chat.gifTrending')}:
          </span>
          {TRENDING.slice(0, 6).map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => {
                setTerm(chip)
                void runSearch(chip)
              }}
              className="rounded-full bg-erk/10 px-2.5 py-1 text-[11px] font-medium text-erk-dim transition-colors hover:bg-erk/20 hover:text-erk"
            >
              {chip}
            </button>
          ))}
        </div>
      </div>

      {/* grid */}
      <div
        ref={scrollRef}
        className="erk-scroll mt-3 max-h-[44vh] overflow-y-auto border-t border-erk-line bg-erk-bg px-3 py-3"
      >
        {error ? (
          <div className="py-8 text-center text-[13px] font-semibold text-erk-dim">{error}</div>
        ) : !loading && items.length === 0 ? (
          <div className="py-8 text-center text-[13px] font-semibold text-erk-dim">
            {t('chat.gifEmpty')}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void pick(item)}
                disabled={!!fetchingId}
                title={`${item.title} · ${item.license}`}
                className="group relative overflow-hidden rounded-xl border border-erk-line bg-erk-surface transition-transform hover:scale-[1.03] active:scale-95 disabled:opacity-60"
              >
                {/* Proxied thumbnail — no direct upstream contact, no referrer. */}
                <img
                  src={proxied(item.previewUrl)}
                  alt={item.title}
                  loading="lazy"
                  className="h-32 w-full object-cover"
                  referrerPolicy="no-referrer"
                />
                {fetchingId === item.id ? (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                    <Loader2 size={20} className="animate-spin text-white" aria-hidden />
                  </div>
                ) : null}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* footer note */}
      <div className="border-t border-erk-line px-4 py-2.5 text-center">
        <span className="text-[10.5px] font-semibold text-erk-dim/80">
          {t('chat.gifNote')} · GIPHY / WIKIMEDIA · SENT E2EE
        </span>
      </div>
    </div>
  )
}
