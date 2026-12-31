'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — search overlay, exact Figma design:
// centered glass modal "Find a little moment." with the
// pill search field, white result cards and the blue CTA.
// Search runs fully client-side over DECRYPTED threads —
// the server can never see the query.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { Search, SearchX } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import {
  loadBloodListEngine,
  searchIndexes,
  type BloodListEngine,
} from '@/lib/blood-list'
import { Avatar, TileAvatar } from './chrome'

interface Hit {
  convId: string
  convName: string
  isDirect: boolean
  other: { displayName: string; avatar: string | null; accent: string } | null
  msgId: string
  text: string
  createdAt: string
}

export default function SearchModal({
  open,
  onClose,
  initialQuery = '',
}: {
  open: boolean
  onClose: () => void
  initialQuery?: string
}) {
  const { t } = useI18n()
  const conversations = useErkama((s) => s.conversations)
  const threads = useErkama((s) => s.threads)
  const me = useErkama((s) => s.me)
  const openConversation = useErkama((s) => s.openConversation)
  // Message text search runs in Blood WebAssembly (public/blood/ucxp-list.wasm)
  // with the same rules in TypeScript as a fallback.
  const [bloodEngine, setBloodEngine] = React.useState<BloodListEngine | null>(null)
  React.useEffect(() => {
    let alive = true
    loadBloodListEngine().then((engine) => {
      if (alive && engine) setBloodEngine(engine)
    })
    return () => {
      alive = false
    }
  }, [])

  const [q, setQ] = React.useState(initialQuery)
  const inputRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    if (open) {
      setQ(initialQuery)
      setTimeout(() => inputRef.current?.focus(), 60)
    }
  }, [open, initialQuery])

  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const hits = React.useMemo<Hit[]>(() => {
    const query = q.trim().toLowerCase()
    if (query.length < 1) return []
    const out: Hit[] = []
    for (const conv of conversations) {
      const other =
        conv.type === 'DIRECT' ? conv.members.find((m) => m.id !== me?.id) ?? null : null
      const convName = conv.type === 'DIRECT' ? other?.displayName ?? '' : conv.name ?? ''
      // conversation-name hit (jump to most recent message context)
      if (convName.toLowerCase().includes(query)) {
        const thread = threads[conv.id]
        const last = thread?.messages.slice(-1)[0]
        out.push({
          convId: conv.id,
          convName,
          isDirect: conv.type === 'DIRECT',
          other: other
            ? { displayName: other.displayName, avatar: other.avatar, accent: other.accent }
            : null,
          msgId: last?.id ?? '',
          text: last
            ? (thread?.plaintext[last.id] ?? t('bubble.encryptedMessage')).slice(0, 120)
            : t('shell.noMessagesYet'),
          createdAt: last?.createdAt ?? conv.updatedAt,
        })
        continue
      }
      const thread = threads[conv.id]
      if (!thread) continue
      const eligible = thread.messages.filter((m) => {
        const pt = thread.plaintext[m.id]
        return typeof pt === 'string' && pt.length > 0
      })
      const texts = eligible.map((m) => thread.plaintext[m.id] as string)
      let indexes: number[]
      if (bloodEngine) {
        try {
          indexes = bloodEngine.search(texts, query)
        } catch {
          indexes = searchIndexes(texts, query)
        }
      } else {
        indexes = searchIndexes(texts, query)
      }
      for (const idx of indexes) {
        const m = eligible[idx]
        const pt = thread.plaintext[m.id] as string
        out.push({
          convId: conv.id,
          convName,
          isDirect: conv.type === 'DIRECT',
          other: other
            ? { displayName: other.displayName, avatar: other.avatar, accent: other.accent }
            : null,
          msgId: m.id,
          text: pt.slice(0, 140),
          createdAt: m.createdAt,
        })
        if (out.length > 40) break
      }
      if (out.length > 40) break
    }
    return out.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
  }, [q, conversations, threads, me?.id, t, bloodEngine])

  if (!open) return null

  return (
    <div
      className="ucxp-modal-root"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="ucxp-modal" style={{ maxWidth: 560 }} role="dialog" aria-modal="true" aria-label={t('search.title')}>
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title">{t('search.titleSoft')}</h2>
          <button type="button" className="ucxp-modal-close" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body">
          <label className="ucxp-search-field">
            <Search strokeWidth={2.1} />
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('search.placeholderSoft')}
              spellCheck={false}
            />
          </label>

          {q.trim() === '' ? (
            <p style={{ fontSize: 14, color: 'var(--muted)', textAlign: 'center', padding: '18px 6px', lineHeight: 1.55 }}>
              {t('search.hintSoft')}
            </p>
          ) : hits.length === 0 ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 8,
                padding: '26px 6px',
                color: 'var(--muted)',
              }}
            >
              <SearchX strokeWidth={1.8} style={{ width: 26, height: 26, color: 'var(--faint)' }} />
              <p style={{ fontSize: 14 }}>{t('search.noResults')}</p>
            </div>
          ) : (
            hits.slice(0, 12).map((h, i) => (
              <button
                key={`${h.convId}-${h.msgId}-${i}`}
                type="button"
                className="ucxp-search-result"
                onClick={() => {
                  onClose()
                  void openConversation(h.convId)
                }}
              >
                {h.isDirect ? (
                  <Avatar user={h.other} size={44} />
                ) : (
                  <TileAvatar kind="group" size={44} />
                )}
                <span className="ucxp-search-result-main">
                  <span className="ucxp-search-result-name">{h.convName}</span>
                  <span className="ucxp-search-result-text">{highlight(h.text, q)}</span>
                  <span className="ucxp-search-result-meta">
                    {new Date(h.createdAt).toLocaleString(undefined, {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </span>
              </button>
            ))
          )}

          <p style={{ fontSize: 12.5, color: 'var(--faint)', textAlign: 'center' }}>
            {t('search.captionSoft')}
          </p>
        </div>
      </div>
    </div>
  )
}

function highlight(text: string, query: string): React.ReactNode {
  const q = query.trim()
  if (!q) return text
  const idx = text.toLowerCase().indexOf(q.toLowerCase())
  if (idx < 0) return text
  return (
    <>
      {text.slice(0, idx)}
      <b>{text.slice(idx, idx + q.length)}</b>
      {text.slice(idx + q.length)}
    </>
  )
}
