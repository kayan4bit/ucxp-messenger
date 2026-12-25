'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — global overlays (Liquid Glass design).
// One module, every floating surface of the shell:
//
//   · NewChatModal        — people search / direct / group /
//                           community directory + join codes
//   · VerifyModal         — SAS verification (emoji, decimal,
//                           60-digit safety number, QR compare)
//   · ContactScanner      — scan-to-add contact (+ key check)
//   · ContactQrPanel      — my contact QR (add + auto-verify)
//   · LinkScanner         — trusted-device QR link approval
//   · NotificationCenter  — heads-up banners (click → open conv)
//   · NotificationBanner  — system-notification enable strip
//   · ErToasts            — bottom toast stack
//   · GlyphOverlay        — edge LED glyph patterns
//   · ScreenShield        — privacy curtain + capture deterrence
//   · TermsModal / PrivacyModal — the thirty-article documents
//   · FinalGoodbyeOverlay — end-of-life block
//
// All functional behavior is ported verbatim from the previous
// UCXP surface (see .old-ui/ucxp/*): camera lifecycle guards,
// poll loops, fingerprint math, notification routing and the
// exact legal copy (shell/legal-data.ts).
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import QRCode from 'qrcode'
import { QRCodeCanvas } from 'qrcode.react'
import jsQR from 'jsqr'
import {
  AlertTriangle,
  BellRing,
  Check,
  CheckCheck,
  Copy,
  Hash,
  Info,
  MessageSquare,
  Phone,
  QrCode,
  ScanLine,
  Search,
  ShieldAlert,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { api } from '@/lib/api'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { setBadgeMasked } from '@/lib/notify'
import { decimalSAS, emojiSAS } from '@/lib/e2ee/core'
import {
  contactFragOf,
  contactKeysMatch,
  makeContactQrLink,
  makeContactQrPayload,
  parseContactQrPayload,
  type ContactQrPayload,
} from '@/lib/contact-qr'
import {
  isValidLinkCode,
  linkFragOf,
  normalizeLinkCode,
  parseLinkQrPayload,
} from '@/lib/link-crypto'
import {
  enableNotificationsFlow,
  notificationsSupported,
  requestNotificationPermission,
  pushSupportInfo,
  type PushSupportInfo,
} from '@/lib/notify'
import { Avatar, Segmented, TileAvatar } from './chrome'
import {
  BRAND,
  BRAND_BY_LINE,
  CREDITS,
  LAST_UPDATED,
  PRIVACY_ARTICLES,
  ROMAN,
  TERMS_ARTICLES,
  type LegalArticleData,
} from './legal-data'
import type { CommunityDTO, PublicUser } from '@/lib/contracts'
import type { PairLookupResponse } from '@/lib/contracts'

/* ═══════════════════════ shared atoms ═══════════════════════ */

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

/** Self-contained extra CSS for the overlay family (QR beam, svg fill,
 *  glyph strips, banner strip). Rendered once per consuming component. */
const OVERLAY_CSS = `
@keyframes ucxp-qr-beam {
  0% { top: 8%; opacity: 0 }
  12% { opacity: 1 }
  88% { opacity: 1 }
  100% { top: 92%; opacity: 0 }
}
.ucxp-qr-beam {
  position: absolute;
  left: 10px;
  right: 10px;
  height: 2.5px;
  border-radius: 2px;
  background: linear-gradient(90deg, rgba(0,120,252,0), rgba(0,120,252,0.85) 18%, rgba(0,120,252,0.85) 82%, rgba(0,120,252,0));
  box-shadow: 0 0 10px rgba(0, 120, 252, 0.6);
  animation: ucxp-qr-beam 2.4s ease-in-out infinite;
}
.ucxp-qr-svg svg { width: 100%; height: 100%; display: block; }
.ucxp-glyph-strip {
  width: 5px;
  border-radius: 3px;
  background: var(--blue);
  box-shadow: 0 0 12px 2px rgba(0, 120, 252, 0.45);
  transform-origin: top;
  transform: scaleY(0.12);
  opacity: 0.25;
}
@keyframes ucxp-glyph-pulse {
  0%, 100% { transform: scaleY(0.12); opacity: 0.25 }
  12% { transform: scaleY(1); opacity: 1 }
  30% { transform: scaleY(0.12); opacity: 0.25 }
  42% { transform: scaleY(1); opacity: 1 }
  62% { transform: scaleY(0.12); opacity: 0.25 }
}
@keyframes ucxp-glyph-cylon {
  0%, 100% { transform: scaleY(0.12); opacity: 0.2 }
  10% { transform: scaleY(1); opacity: 1 }
  40% { transform: scaleY(1); opacity: 1 }
  55% { transform: scaleY(0.12); opacity: 0.2 }
}
@keyframes ucxp-glyph-heartbeat {
  0%, 100% { transform: scaleY(0.12); opacity: 0.25 }
  8% { transform: scaleY(1); opacity: 1 }
  16% { transform: scaleY(0.3); opacity: 0.4 }
  24% { transform: scaleY(1); opacity: 1 }
  45% { transform: scaleY(0.12); opacity: 0.25 }
}
@keyframes ucxp-glyph-confirm {
  0%, 100% { transform: scaleY(0.12); opacity: 0.25 }
  45% { transform: scaleY(1); opacity: 1 }
}
.ucxp-notif-banner {
  position: relative;
  z-index: 40;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 9px 22px calc(9px + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.75);
  border-top: 1px solid rgba(255, 255, 255, 0.7);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
/* (the old ≤1024px 80px bottom padding compensated for the floating
   tabbar — the tabbar now flows in-document above this banner, so the
   banner stays slim at every width) */
`

function Spinner({ size = 22, danger = false }: { size?: number; danger?: boolean }) {
  return (
    <span
      aria-hidden
      className="animate-spin"
      style={{
        width: size,
        height: size,
        borderRadius: 999,
        display: 'inline-block',
        flexShrink: 0,
        border: '2.5px solid rgba(24, 35, 47, 0.12)',
        borderTopColor: danger ? 'var(--red)' : 'var(--blue)',
      }}
    />
  )
}

function EmptyState({
  icon,
  text,
  danger = false,
}: {
  icon?: React.ReactNode
  text: string
  danger?: boolean
}) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 8,
        padding: '26px 6px',
        color: danger ? 'var(--red)' : 'var(--muted)',
      }}
    >
      {icon}
      <p style={{ fontSize: 13.5, fontWeight: 600, textAlign: 'center', lineHeight: 1.5 }}>{text}</p>
    </div>
  )
}

/** Escape closes — active only while the surface is open. */
function useEscape(active: boolean, onEscape: () => void) {
  React.useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onEscape()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, onEscape])
}

/** Compact CTA variant for rows and inline actions. */
const ctaSm: React.CSSProperties = {
  height: 40,
  padding: '0 20px',
  borderRadius: 20,
  fontSize: 14.5,
}
const pillSm: React.CSSProperties = {
  height: 42,
  padding: '0 22px',
  borderRadius: 21,
  fontSize: 14.5,
}
const badgeChip: React.CSSProperties = {
  pointerEvents: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  height: 28,
  padding: '0 12px',
  fontSize: 12,
  fontWeight: 600,
  borderRadius: 14,
  background: 'rgba(255, 255, 255, 0.75)',
  border: '1px solid rgba(24, 35, 47, 0.1)',
  color: 'var(--muted)',
  whiteSpace: 'nowrap',
}

/* ── camera scanning (BarcodeDetector → jsQR fallback) ──
 * Shared by ContactScanner + LinkScanner. Camera lifecycle is
 * strict: every unmount stops all MediaStream tracks, and the
 * unmount latch catches a getUserMedia that resolves AFTER the
 * modal was closed (permission dialog across unmount). */

interface DetectedBarcodeLike {
  rawValue?: string
}
interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedBarcodeLike[]>
}
type BarcodeDetectorCtor = new () => BarcodeDetectorLike

function barcodeDetectorCtor(): BarcodeDetectorCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }
  return w.BarcodeDetector ?? null
}

function useCameraScanner(onDetect: (raw: string) => void) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  const streamRef = React.useRef<MediaStream | null>(null)
  // BUG SWEEP R3-F9: unmount latch — see header comment.
  const mountedRef = React.useRef(true)
  const [camSupported, setCamSupported] = React.useState<boolean>(
    () =>
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function',
  )
  const [camOn, setCamOn] = React.useState(false)

  const stopCamera = React.useCallback(() => {
    const s = streamRef.current
    if (s) {
      for (const track of s.getTracks()) track.stop()
      streamRef.current = null
    }
    if (videoRef.current) videoRef.current.srcObject = null
    setCamOn(false)
  }, [])

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopCamera()
    }
  }, [stopCamera])

  const startCamera = React.useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      })
      if (!mountedRef.current) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      streamRef.current = stream
      setCamOn(true)
    } catch {
      // Permission denied / no camera → manual-code fallback only.
      setCamSupported(false)
    }
  }, [])

  // Camera preview + 400 ms detect loop while the camera is on.
  // Detector tier 1: BarcodeDetector (Chromium). Tier 2: jsQR canvas
  // decoding — Firefox/Safari get real camera scanning instead of the
  // manual-code-only dead end.
  React.useEffect(() => {
    if (!camOn) return
    const video = videoRef.current
    const stream = streamRef.current
    if (!video || !stream) return
    video.srcObject = stream
    void video.play().catch(() => undefined)

    const Ctor = barcodeDetectorCtor()
    let detector: BarcodeDetectorLike | null = null
    if (Ctor) {
      try {
        detector = new Ctor()
      } catch {
        detector = null
      }
    }

    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const grabAndDecode = (): string | null => {
      if (!ctx || !videoRef.current || videoRef.current.readyState < 2) return null
      const w = videoRef.current.videoWidth
      const h = videoRef.current.videoHeight
      if (!w || !h) return null
      // Downscale oversized frames for decode speed (QR still resolvable).
      const scale = Math.min(1, 640 / w)
      canvas.width = Math.max(1, Math.floor(w * scale))
      canvas.height = Math.max(1, Math.floor(h * scale))
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height)
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const res = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })
      return res?.data ?? null
    }

    let alive = true
    const iv = setInterval(() => {
      void (async () => {
        if (!alive || !videoRef.current) return
        try {
          let raw: string | null = null
          if (detector) {
            const hits = await detector.detect(videoRef.current)
            raw = hits[0]?.rawValue ?? null
          } else {
            raw = grabAndDecode()
          }
          if (!alive || !raw) return
          onDetect(raw)
        } catch {
          /* decode throws between frames — keep scanning */
        }
      })()
    }, 400)
    return () => {
      alive = false
      clearInterval(iv)
    }
  }, [camOn, onDetect])

  return { videoRef, camOn, camSupported, startCamera, stopCamera }
}

/* ═══════════════════════ NEW CHAT ═══════════════════════ */

export function NewChatModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()
  useEscape(open, onClose)
  if (!open) return null
  return (
    <div
      className="ucxp-modal-root"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="ucxp-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('newchat.title')}
        style={{ maxWidth: 480 }}
      >
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title">{t('newchat.title')}</h2>
          <button type="button" className="ucxp-modal-close" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body ucxp-scroll">
          {/* mount-keyed: selection state resets on each open */}
          <NewChatBody onClose={onClose} />
        </div>
      </div>
    </div>
  )
}

function NewChatBody({ onClose }: { onClose: () => void }) {
  const createDirect = useErkama((s) => s.createDirect)
  const createGroup = useErkama((s) => s.createGroup)
  const createCommunityAction = useErkama((s) => s.createCommunity)
  const loadConversations = useErkama((s) => s.loadConversations)
  const pushToast = useErkama((s) => s.pushToast)
  const contacts = useErkama((s) => s.contacts)
  const addContact = useErkama((s) => s.addContact)
  const { t } = useI18n()

  const [tab, setTab] = React.useState<'people' | 'communities'>('people')
  const [mode, setMode] = React.useState<'search' | 'group'>('search')
  const [query, setQuery] = React.useState('')
  const [results, setResults] = React.useState<PublicUser[]>([])
  const [loading, setLoading] = React.useState(true)
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [groupName, setGroupName] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [busyDirect, setBusyDirect] = React.useState<string | null>(null)

  // ── Community directory state ──
  const [communities, setCommunities] = React.useState<CommunityDTO[] | null>(null)
  const [communitiesLoading, setCommunitiesLoading] = React.useState(false)
  const [joinCode, setJoinCode] = React.useState('')
  const [joinBusy, setJoinBusy] = React.useState(false)
  const [communityName, setCommunityName] = React.useState('')
  const [communityTopic, setCommunityTopic] = React.useState('')
  const [createBusy, setCreateBusy] = React.useState(false)
  const [createOpen, setCreateOpen] = React.useState(false)
  // Set after a successful creation — the panel then shows the 6-char
  // join code (persistent, copyable) instead of closing instantly: the
  // creator needs to actually SEE the code to share it.
  const [createdCode, setCreatedCode] = React.useState<string | null>(null)

  // Initial load (latest users) + 300ms debounced search from 2 chars.
  // Loading is flipped eagerly in the input handler; effects only settle it.
  React.useEffect(() => {
    let cancelled = false
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      api
        .searchUsers('')
        .then((u) => {
          if (!cancelled) setResults(u)
        })
        .catch(() => {
          if (!cancelled) setResults([])
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
      return () => {
        cancelled = true
      }
    }
    const tm = setTimeout(() => {
      api
        .searchUsers(trimmed)
        .then((u) => {
          if (!cancelled) setResults(u)
        })
        .catch(() => {
          if (!cancelled) setResults([])
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(tm)
    }
  }, [query])

  // Community directory load (search passthrough).
  React.useEffect(() => {
    if (tab !== 'communities') return
    let cancelled = false
    setCommunitiesLoading(true)
    const tm = setTimeout(() => {
      api
        .community(query.trim() || undefined)
        .then((list) => {
          if (!cancelled) setCommunities(list)
        })
        .catch(() => {
          if (!cancelled) setCommunities([])
        })
        .finally(() => {
          if (!cancelled) setCommunitiesLoading(false)
        })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(tm)
    }
  }, [tab, query])

  const onQueryChange = (v: string) => {
    setQuery(v)
    setLoading(true)
  }

  const toggleSelect = (id: string) => {
    setMode('group')
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const startDirect = async (id: string) => {
    setBusyDirect(id)
    const cid = await createDirect(id)
    setBusyDirect(null)
    if (cid) onClose()
  }
  const create = async () => {
    const name = groupName.trim()
    if (!name || selected.size === 0) return
    setBusy(true)
    const cid = await createGroup(name, Array.from(selected))
    setBusy(false)
    if (cid) onClose()
  }

  const joinByCode = async () => {
    const code = joinCode.trim().toUpperCase()
    if (code.length < 4) return
    setJoinBusy(true)
    try {
      await api.joinCommunity(code)
      await loadConversations()
      pushToast('ok', t('toast.communityJoined'))
      onClose()
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('newchat.joinFailed'))
    } finally {
      setJoinBusy(false)
    }
  }

  const createCommunity = async () => {
    const name = communityName.trim()
    if (!name) return
    setCreateBusy(true)
    try {
      // The store action does the full founder flow in one shot: create the
      // public conversation, bootstrap the Megolm room key (generate + wrap +
      // persist), refresh the list and open the channel.
      const community = await createCommunityAction(name, communityTopic.trim())
      if (community) {
        setCreatedCode(community.joinCode)
        pushToast('ok', t('toast.communityCreated', { code: community.joinCode }))
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'CREATE FAILED')
    } finally {
      setCreateBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* surface tabs — segmented control */}
      <Segmented
        value={tab}
        options={[
          { id: 'people', label: t('newchat.people') },
          { id: 'communities', label: t('newchat.communities') },
        ]}
        onChange={setTab}
        ariaLabel={t('newchat.title')}
      />

      <label className="ucxp-search-field">
        <Search strokeWidth={2.1} />
        <input
          value={tab === 'people' ? query : joinCode || query}
          onChange={(e) => {
            const v = e.target.value
            if (
              tab === 'communities' &&
              /^[A-Z0-9]{0,6}$/i.test(v) &&
              v.length <= 6 &&
              v === v.toUpperCase()
            ) {
              // Looks like a join code being typed — route to the code field.
              setJoinCode(v.toUpperCase())
              setQuery('')
            } else {
              setJoinCode('')
              onQueryChange(v)
            }
          }}
          placeholder={
            tab === 'people' ? t('newchat.searchPeople') : t('newchat.searchCommunities')
          }
          autoFocus
          spellCheck={false}
        />
      </label>

      {tab === 'communities' && joinCode.trim().length >= 4 ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="ucxp-chip is-active" style={badgeChip}>
            <Hash style={{ width: 13, height: 13 }} strokeWidth={2.4} />
            {joinCode}
          </span>
          <button
            type="button"
            className="ucxp-cta"
            style={ctaSm}
            disabled={joinBusy}
            onClick={() => void joinByCode()}
          >
            {joinBusy ? <Spinner size={14} /> : null}
            {t('newchat.joinByCode')}
          </button>
        </div>
      ) : null}

      {tab === 'people' ? (
        loading ? (
          <EmptyState text={t('newchat.searching')} />
        ) : results.length === 0 ? (
          <EmptyState text={t('newchat.noUsers')} />
        ) : (
          <div
            className="ucxp-scroll"
            style={{
              maxHeight: 340,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              paddingRight: 4,
            }}
          >
            {results.map((u) => {
              const isSelected = selected.has(u.id)
              const isContact = contacts.some((c) => c.targetUserId === u.id)
              return (
                <div
                  key={u.id}
                  className="ucxp-search-result"
                  style={
                    isSelected
                      ? {
                          borderColor: 'rgba(0, 120, 252, 0.5)',
                          background: 'rgba(0, 120, 252, 0.06)',
                        }
                      : undefined
                  }
                  onClick={() => toggleSelect(u.id)}
                >
                  {isSelected ? (
                    <span
                      aria-hidden
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 999,
                        background: 'var(--blue)',
                        color: '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Check style={{ width: 20, height: 20 }} strokeWidth={2.6} />
                    </span>
                  ) : (
                    <Avatar user={u} size={40} />
                  )}
                  <span className="ucxp-search-result-main">
                    <span className="ucxp-search-result-name">{u.displayName}</span>
                    <span className="ucxp-search-result-meta">
                      {u.username ? `@${u.username}` : t('newchat.noHandle')}
                    </span>
                  </span>
                  <span style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="ucxp-iconbtn-sm"
                      onClick={(e) => {
                        e.stopPropagation()
                        void addContact(u.id)
                      }}
                      aria-label={(isContact ? t('newchat.saved') : t('newchat.contact')) + ' ' + u.displayName}
                      title={isContact ? t('newchat.saved') : t('newchat.contact')}
                      style={
                        isContact
                          ? { color: 'var(--green)', borderColor: 'rgba(36, 128, 104, 0.4)' }
                          : undefined
                      }
                    >
                      {isContact ? <Check strokeWidth={2.2} /> : <UserPlus strokeWidth={2} />}
                    </button>
                    <button
                      type="button"
                      className="ucxp-iconbtn-sm"
                      onClick={(e) => {
                        e.stopPropagation()
                        void startDirect(u.id)
                      }}
                      aria-label={'Open direct chat with ' + u.displayName}
                      title={t('newchat.chat')}
                      disabled={busyDirect === u.id}
                    >
                      {busyDirect === u.id ? <Spinner size={14} /> : <MessageSquare strokeWidth={2} />}
                    </button>
                    <button
                      type="button"
                      className="ucxp-iconbtn-sm"
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleSelect(u.id)
                      }}
                      aria-label={(isSelected ? 'Remove ' : 'Add ') + u.displayName + ' to group'}
                      title={t('newchat.groupPlus')}
                      style={
                        isSelected
                          ? { color: 'var(--blue)', borderColor: 'rgba(0, 120, 252, 0.4)' }
                          : undefined
                      }
                    >
                      <Users strokeWidth={2} />
                    </button>
                  </span>
                </div>
              )
            })}
          </div>
        )
      ) : (
        // ── Community directory ──
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {communitiesLoading || communities === null ? (
            <EmptyState text={t('newchat.loadingCommunities')} />
          ) : communities.length === 0 ? (
            <EmptyState text={t('newchat.noCommunities')} />
          ) : (
            <div
              className="ucxp-scroll"
              style={{
                maxHeight: 340,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                paddingRight: 4,
              }}
            >
              {communities.map((c) => (
                <div key={c.id} className="ucxp-search-result" style={{ cursor: 'default' }}>
                  <TileAvatar kind="community" size={40} />
                  <span className="ucxp-search-result-main">
                    <span className="ucxp-search-result-name">{c.name}</span>
                    <span className="ucxp-search-result-meta">
                      {t('newchat.memberCount', { count: c.memberCount })}
                      {c.topic ? ` · ${c.topic}` : ''}
                    </span>
                  </span>
                  {c.isMember ? (
                    <span className="ucxp-chip is-active" style={badgeChip}>
                      {t('group.member')}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="ucxp-cta"
                      style={ctaSm}
                      disabled={joinBusy}
                      aria-label={'Join community ' + c.name}
                      onClick={() => {
                        setJoinCode(c.joinCode)
                        void (async () => {
                          setJoinBusy(true)
                          try {
                            await api.joinCommunity(c.joinCode)
                            await loadConversations()
                            pushToast('ok', t('newchat.joinedToast', { name: c.name }))
                            onClose()
                          } catch (err) {
                            pushToast(
                              'error',
                              err instanceof Error ? err.message : t('newchat.joinFailed'),
                            )
                          } finally {
                            setJoinBusy(false)
                          }
                        })()
                      }}
                    >
                      {joinBusy ? <Spinner size={14} /> : null}
                      {t('newchat.join')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* create community — success state pins the join code so it can
              actually be shared (it is never shown anywhere else in the UI) */}
          {createOpen ? (
            createdCode ? (
              <div
                className="ucxp-card"
                style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <p style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--ink)' }}>
                  {t('newchat.communityLive', {
                    name: communityName.trim() || t('newchat.title'),
                  })}
                </p>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>
                    {t('newchat.joinCode')}
                  </span>
                  <span
                    className="ucxp-fp"
                    style={{
                      padding: '6px 12px',
                      fontSize: 16,
                      fontWeight: 700,
                      letterSpacing: '0.25em',
                      color: 'var(--ink)',
                    }}
                  >
                    {createdCode}
                  </span>
                  <button
                    type="button"
                    className="ucxp-ghost-pill"
                    style={{ height: 36, padding: '0 16px', borderRadius: 18, fontSize: 13.5 }}
                    onClick={() => {
                      void navigator.clipboard?.writeText(createdCode).catch(() => {})
                      pushToast('ok', t('toast.joinCodeCopied'))
                    }}
                  >
                    <Copy style={{ width: 14, height: 14 }} strokeWidth={2.1} />
                    {t('common.copy')}
                  </button>
                </div>
                <div>
                  <button type="button" className="ucxp-cta" style={ctaSm} onClick={onClose}>
                    {t('common.done')}
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="ucxp-card"
                style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <input
                  className="ucxp-input"
                  style={{ height: 46 }}
                  placeholder={t('newchat.communityName')}
                  value={communityName}
                  maxLength={64}
                  onChange={(e) => setCommunityName(e.target.value)}
                />
                <input
                  className="ucxp-input"
                  style={{ height: 46 }}
                  placeholder={t('newchat.topicOptional')}
                  value={communityTopic}
                  maxLength={160}
                  onChange={(e) => setCommunityTopic(e.target.value)}
                />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="ucxp-cta"
                    style={ctaSm}
                    disabled={!communityName.trim() || createBusy}
                    onClick={() => void createCommunity()}
                  >
                    {createBusy ? <Spinner size={14} /> : null}
                    {t('newchat.createCommunity')}
                  </button>
                  <button
                    type="button"
                    className="ucxp-ghost-pill"
                    style={{ height: 40, padding: '0 20px', borderRadius: 20, fontSize: 14.5 }}
                    onClick={() => setCreateOpen(false)}
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            )
          ) : (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              style={{
                width: '100%',
                padding: '11px 14px',
                borderRadius: 14,
                border: '1px dashed rgba(24, 35, 47, 0.22)',
                background: 'none',
                fontSize: 13,
                fontWeight: 600,
                color: 'var(--muted)',
                cursor: 'pointer',
                transition: 'border-color 0.14s ease, color 0.14s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = 'rgba(24, 35, 47, 0.45)'
                e.currentTarget.style.color = 'var(--ink)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'rgba(24, 35, 47, 0.22)'
                e.currentTarget.style.color = 'var(--muted)'
              }}
            >
              {t('newchat.foundCommunity')}
            </button>
          )}
        </div>
      )}

      {/* group creation bar (people tab) — private groups by default */}
      {tab === 'people' && selected.size > 0 ? (
        <div
          className="ucxp-card"
          style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)', flexShrink: 0 }}>
              {t('newchat.selectedCount', { count: selected.size })}
            </span>
            {mode === 'group' ? (
              <>
                <input
                  className="ucxp-input"
                  style={{ height: 44, flex: 1, minWidth: 140 }}
                  placeholder={t('group.name')}
                  value={groupName}
                  maxLength={64}
                  onChange={(e) => setGroupName(e.target.value)}
                />
                <button
                  type="button"
                  className="ucxp-cta"
                  style={ctaSm}
                  disabled={!groupName.trim() || busy}
                  onClick={() => void create()}
                >
                  {busy ? <Spinner size={14} /> : null}
                  {t('newchat.createPrivateGroup')}
                </button>
              </>
            ) : null}
          </div>
          <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>{t('newchat.privateGroupHint')}</p>
        </div>
      ) : null}
    </div>
  )
}

/* ═══════════════════════ VERIFY (SAS) ═══════════════════════ */

/** WhatsApp-style 60-digit safety number derived from the combined
 *  identity fingerprint digest: 12 groups of 5 digits (3 bytes per
 *  group, cyclically over the 32-byte SHA-256 output). Both peers
 *  compute the identical string iff their keys match. */
function safetyNumber60(fingerprintHex: string): string {
  const clean = fingerprintHex.trim().toLowerCase().replace(/[^0-9a-f]/g, '')
  const bytes: number[] = []
  for (let i = 0; i + 1 < clean.length; i += 2) {
    bytes.push(parseInt(clean.slice(i, i + 2), 16) || 0)
  }
  if (bytes.length === 0) bytes.push(0)
  const groups: string[] = []
  for (let i = 0; i < 12; i++) {
    const b0 = bytes[(i * 3) % bytes.length]
    const b1 = bytes[(i * 3 + 1) % bytes.length]
    const b2 = bytes[(i * 3 + 2) % bytes.length]
    groups.push(String((b0 * 65536 + b1 * 256 + b2) % 100000).padStart(5, '0'))
  }
  return groups.join(' ')
}

export function VerifyModal({
  open,
  userIds,
  onClose,
}: {
  open: boolean
  userIds: string[]
  onClose: () => void
}) {
  const { t } = useI18n()
  useEscape(open, onClose)
  if (!open) return null
  return (
    <div
      className="ucxp-modal-root"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="ucxp-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('verify.title')}
        style={{ maxWidth: 480 }}
      >
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title">{t('verify.title')}</h2>
          <button type="button" className="ucxp-modal-close" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body ucxp-scroll">
          <style>{OVERLAY_CSS}</style>
          {/* mount-keyed: SAS state resets per open */}
          {open ? <VerifyBody userIds={userIds} onClose={onClose} /> : null}
        </div>
      </div>
    </div>
  )
}

function VerifyBody({ userIds, onClose }: { userIds: string[]; onClose: () => void }) {
  const users = useErkama((s) => s.users)
  const verified = useErkama((s) => s.verified)
  const { t } = useI18n()
  const [picked, setPicked] = React.useState<string | null>(null)

  // Single-target usage skips the picker step entirely.
  const target = userIds.length === 1 ? userIds[0] : picked

  if (!target) {
    return (
      <div>
        <p
          style={{
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: '0.16em',
            textTransform: 'uppercase',
            color: 'var(--faint)',
            marginBottom: 8,
          }}
        >
          {t('verify.selectPeer')}
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {userIds.map((id) => {
            const u = users[id]
            return (
              <button
                key={id}
                type="button"
                className="ucxp-pick"
                onClick={() => setPicked(id)}
                style={{ background: '#fff', border: '1px solid rgba(24, 35, 47, 0.05)' }}
              >
                <Avatar user={u ?? null} size={38} />
                <span className="ucxp-pick-name" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {u?.displayName ?? id.slice(0, 10)}
                </span>
                {verified[id] ? (
                  <span className="ucxp-chip is-active" style={{ ...badgeChip, color: 'var(--green)' }}>
                    VERIFIED
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  // key={target} → SAS state recomputes fresh when the peer changes.
  return <SasPanel key={target} userId={target} onClose={onClose} />
}

function SasPanel({ userId, onClose }: { userId: string; onClose: () => void }) {
  const users = useErkama((s) => s.users)
  const me = useErkama((s) => s.me)
  const verified = useErkama((s) => s.verified)
  const fingerprintWith = useErkama((s) => s.fingerprintWith)
  const confirmVerify = useErkama((s) => s.confirmVerify)
  const unverifyUser = useErkama((s) => s.unverifyUser)
  const pushToast = useErkama((s) => s.pushToast)
  const { t } = useI18n()

  const [fp, setFp] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [qrSvg, setQrSvg] = React.useState<string | null>(null)

  // Compute the combined fingerprint for this peer.
  React.useEffect(() => {
    let cancelled = false
    fingerprintWith(userId)
      .then((f) => {
        if (cancelled) return
        if (!f) setError(t('verify.keysUnreachable'))
        else setFp(f)
      })
      .catch(() => {
        if (!cancelled) setError(t('verify.keysUnreachable'))
      })
    return () => {
      cancelled = true
    }
  }, [userId, fingerprintWith, t])

  // 60-digit safety number + QR of the safety payload.
  const safetyDigits = fp ? safetyNumber60(fp) : null
  React.useEffect(() => {
    if (!safetyDigits) return
    let cancelled = false
    // Self-generated SVG of our own safety payload — no user content.
    QRCode.toString(`ucxp-safety:${safetyDigits.replace(/\s/g, '')}`, {
      type: 'svg',
      margin: 1,
      width: 180,
      color: { dark: '#000000', light: '#ffffff' },
    })
      .then((svg) => {
        if (!cancelled) setQrSvg(svg)
      })
      .catch(() => {
        /* QR rendering unavailable — the spinner stays */
      })
    return () => {
      cancelled = true
    }
  }, [safetyDigits])

  const isVerified = verified[userId] != null
  // The peer was verified against a DIFFERENT fingerprint — their
  // identity key changed since verification.
  const keyChanged = isVerified && !!fp && verified[userId] !== fp
  const peer = users[userId]
  const peerName = peer?.displayName ?? 'PEER'

  const doVerify = () => {
    if (!fp) return
    confirmVerify(userId, fp)
    onClose()
  }

  const decline = () => {
    pushToast('error', t('verify.declined'))
    onClose()
  }

  const removeVerification = () => {
    unverifyUser(userId)
    onClose()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 13 }}>
        <Avatar user={peer ?? null} size={44} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <p
            style={{
              fontSize: 16,
              fontWeight: 700,
              color: 'var(--ink)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {peerName}
          </p>
          <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 2 }}>
            {me?.displayName ?? t('verify.me')} ⇄ {peerName}
          </p>
        </div>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            gap: 5,
            flexShrink: 0,
          }}
        >
          <span className="ucxp-chip" style={badgeChip}>
            SAS · EMOJI
          </span>
          {isVerified ? (
            <span
              className="ucxp-chip"
              style={{
                ...badgeChip,
                color: 'var(--green)',
                borderColor: 'rgba(36, 128, 104, 0.35)',
              }}
            >
              VERIFIED
            </span>
          ) : null}
        </div>
      </div>

      {/* body */}
      {error ? (
        <EmptyState text={error} danger />
      ) : !fp ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            padding: '34px 0',
          }}
        >
          <Spinner />
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t('verify.computing')}</span>
        </div>
      ) : (
        <>
          {keyChanged ? (
            <div role="alert" className="ucxp-gate-note is-error" style={{ marginTop: 0 }}>
              {t('unverified.warn')}
            </div>
          ) : null}
          <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
            {emojiSAS(fp).map((e, i) => (
              <span
                key={i}
                style={{
                  width: 46,
                  height: 46,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 24,
                  lineHeight: 1,
                  background: '#fff',
                  border: '1px solid rgba(24, 35, 47, 0.06)',
                  borderRadius: 14,
                  boxShadow: '0 3px 10px rgba(24, 46, 82, 0.07)',
                }}
              >
                {e}
              </span>
            ))}
          </div>
          <p
            style={{
              textAlign: 'center',
              fontFamily: MONO,
              fontSize: 17,
              fontWeight: 600,
              letterSpacing: '0.26em',
              color: 'var(--ink)',
            }}
          >
            {decimalSAS(fp)}
          </p>

          {/* 60-digit safety number (WhatsApp-style) */}
          <div>
            <p
              style={{
                textAlign: 'center',
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.16em',
                textTransform: 'uppercase',
                color: 'var(--faint)',
                marginBottom: 6,
              }}
            >
              {t('verify.safetyNumber')}
            </p>
            <div className="ucxp-fp" style={{ textAlign: 'center' }}>
              {safetyDigits}
            </div>
          </div>

          {/* QR of the safety payload — scan to compare out-of-band */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
            <div
              aria-label={t('verify.qr')}
              style={{
                width: 188,
                height: 188,
                background: '#fff',
                borderRadius: 20,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 10,
                boxShadow: 'var(--shadow-card)',
              }}
            >
              {qrSvg && safetyDigits ? (
                <div
                  className="ucxp-qr-svg"
                  style={{ width: '100%', height: '100%' }}
                  // Self-generated SVG from our own safety payload (not user content).
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
              ) : (
                <Spinner />
              )}
            </div>
            <p style={{ fontSize: 12, color: 'var(--muted)' }}>{t('verify.qr')}</p>
          </div>

          <p
            style={{
              fontFamily: MONO,
              fontSize: 11,
              color: 'var(--faint)',
              wordBreak: 'break-all',
              textAlign: 'center',
              margin: 0,
            }}
          >
            {fp}
          </p>
          <p style={{ fontSize: 13.5, color: 'var(--body)', textAlign: 'center', lineHeight: 1.55 }}>
            {t('verify.compareHint', { name: peerName })}
          </p>
        </>
      )}

      {/* actions */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {isVerified ? (
          <button
            type="button"
            className="ucxp-danger-pill"
            style={pillSm}
            onClick={removeVerification}
            aria-label="Remove verification"
          >
            {t('verify.removeVerification')}
          </button>
        ) : null}
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            type="button"
            className="ucxp-cta"
            style={{ flex: 1, minWidth: 0 }}
            disabled={!fp || !!error}
            onClick={doVerify}
          >
            {t('verify.theyMatch')}
          </button>
          <button
            type="button"
            className="ucxp-ghost-pill"
            style={{ flex: 1, minWidth: 0 }}
            onClick={decline}
          >
            {t('verify.noMatch')}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ═══════════════════════ CONTACT SCANNER ═══════════════════════ */

//   input    — BarcodeDetector camera scan; manual @handle fallback
//              (handle-only adds are NEVER auto-verified)
//   confirm  — server lookup by handle + identity-key comparison:
//              scanned QR key === server publicIdentityKey?
//              MATCH → verified add; MISMATCH → red tamper alert, refused
//   working  — store.addContact() (+ store.confirmVerifyViaQr on match)
//   done     — contact saved

const HANDLE_INPUT_RE = /^[a-z0-9_]{3,24}$/

export function ContactScanner({
  onClose,
  /** Deep-link entry (?add=): a scanned QR payload/link to confirm on
   *  mount — skips the camera surface entirely (native-camera flow). */
  initialPayload,
}: {
  onClose: () => void
  initialPayload?: string
}) {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  const pushToast = useErkama((s) => s.pushToast)
  const fingerprintWith = useErkama((s) => s.fingerprintWith)
  const confirmVerifyViaQr = useErkama((s) => s.confirmVerifyViaQr)
  const addContact = useErkama((s) => s.addContact)

  const [state, setState] = React.useState<'input' | 'confirm' | 'working' | 'done'>('input')
  const [manual, setManual] = React.useState('')
  const [manualErr, setManualErr] = React.useState<string | null>(null)
  /** The parsed QR payload being confirmed (null = manual handle mode). */
  const [qrPayload, setQrPayload] = React.useState<ContactQrPayload | null>(null)
  /** The server user resolved for the handle. */
  const [resolved, setResolved] = React.useState<PublicUser | null>(null)
  const [keysOk, setKeysOk] = React.useState<boolean | null>(null)
  const [lookupBusy, setLookupBusy] = React.useState(false)
  const [lookupErr, setLookupErr] = React.useState<string | null>(null)
  const badQrToastAt = React.useRef(0)
  // Indirection so beginConfirm can stop the camera without depending
  // on the hook callback identity (assigned right after the hook below).
  const stopCameraRef = React.useRef<(() => void) | null>(null)

  // Resolve a handle against the server directory. When `payload` is
  // present the server key is compared against the QR-embedded key.
  const beginConfirm = React.useCallback(
    async (handle: string, payload: ContactQrPayload | null) => {
      stopCameraRef.current?.()
      setState('confirm')
      setQrPayload(payload)
      setResolved(null)
      setKeysOk(null)
      setLookupErr(null)
      setLookupBusy(true)
      try {
        const q = handle.replace(/^@/, '')
        // SELF-QR: the directory search excludes the caller, so scanning
        // your own contact QR (deep link or in-app) must say so — not
        // "no account found" (a real UX bug for the QR-link flow).
        if (q.toLowerCase() === (me?.username ?? '').toLowerCase()) {
          setLookupErr(t('contactQr.selfAdd'))
          setResolved(null)
          return
        }
        const usersFound = await api.searchUsers(q)
        const exact = usersFound.find((u) => u.username?.toLowerCase() === q.toLowerCase())
        if (!exact) {
          setLookupErr(t('contactQr.notFound'))
          setResolved(null)
          return
        }
        setResolved(exact)
        if (payload) {
          setKeysOk(contactKeysMatch(exact.publicIdentityKey, payload.key))
        } else {
          setKeysOk(null) // manual handle — no out-of-band key to compare
        }
      } catch (err) {
        setLookupErr(err instanceof Error && err.message ? err.message : t('contactQr.lookupFailed'))
        setResolved(null)
      } finally {
        setLookupBusy(false)
      }
    },
    [me?.username, t],
  )

  const onDetect = React.useCallback(
    (raw: string) => {
      const parsed = parseContactQrPayload(raw)
      if (!parsed) {
        const ts = Date.now()
        if (ts - badQrToastAt.current > 1500) {
          badQrToastAt.current = ts
          pushToast('error', t('contactQr.notContactQr'))
        }
        return
      }
      void beginConfirm(parsed.username, parsed)
    },
    [beginConfirm, pushToast, t],
  )

  const cam = useCameraScanner(onDetect)
  const videoRef = cam.videoRef
  React.useEffect(() => {
    stopCameraRef.current = cam.stopCamera
  }, [cam.stopCamera])

  const startCamera = async () => {
    setManualErr(null)
    await cam.startCamera()
  }

  // ── DEEP-LINK ENTRY (?add=) — a native-camera scan of the QR link lands
  // here: parse the payload on mount and jump straight into the confirm
  // flow (server lookup + identity-key comparison), camera never opens.
  React.useEffect(() => {
    if (!initialPayload) return
    const parsed = parseContactQrPayload(initialPayload)
    if (!parsed) {
      pushToast('error', t('contactQr.notContactQr'))
      onClose()
      return
    }
    void beginConfirm(parsed.username, parsed)
  }, [initialPayload])

  const submitManual = () => {
    const handle = manual.trim().toLowerCase().replace(/^@/, '')
    if (!HANDLE_INPUT_RE.test(handle)) {
      setManualErr(t('contactQr.badHandle'))
      return
    }
    setManualErr(null)
    void beginConfirm(handle, null)
  }

  const backToInput = React.useCallback(() => {
    cam.stopCamera()
    setState('input')
    setManual('')
    setManualErr(null)
    setQrPayload(null)
    setResolved(null)
    setKeysOk(null)
    setLookupErr(null)
  }, [cam.stopCamera])

  const handleClose = React.useCallback(() => {
    cam.stopCamera()
    onClose()
  }, [onClose, cam.stopCamera])

  // ADD — persists the contact and, when the QR key matched the server
  // copy, anchors the verification fingerprint (out-of-band key proof).
  const add = async () => {
    if (!resolved) return
    cam.stopCamera()
    setState('working')
    if (resolved.id === me?.id) {
      pushToast('error', t('contactQr.selfAdd'))
      backToInput()
      return
    }
    const ok = await addContact(resolved.id, resolved.displayName)
    if (!ok) {
      // The store already toasted the failure — fall back to input.
      backToInput()
      return
    }
    if (qrPayload && keysOk) {
      try {
        const fp = await fingerprintWith(resolved.id)
        if (fp) confirmVerifyViaQr(resolved.id, fp)
      } catch {
        /* verification marking is best-effort — the contact is saved */
      }
    }
    setState('done')
  }

  // Escape closes the modal.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleClose])

  const canAdd =
    !!resolved && resolved.id !== me?.id && (qrPayload === null || keysOk === true)

  return (
    <div
      className="ucxp-modal-root"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose()
      }}
    >
      <div
        className="ucxp-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('contactQr.scanTitle')}
        style={{ maxWidth: 440 }}
      >
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title">{t('contactQr.scanTitle')}</h2>
          <button type="button" className="ucxp-modal-close" onClick={handleClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body ucxp-scroll">
          {/* signed-out guard */}
          {!me ? (
            <EmptyState
              icon={<QrCode style={{ width: 28, height: 28 }} strokeWidth={1.6} />}
              text={t('contactQr.notAllowed')}
              danger
            />
          ) : null}

          {/* ── input: camera scan + manual handle ── */}
          {me && state === 'input' ? (
            <>
              <p style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--muted)', margin: 0 }}>
                {t('contactQr.scanHint')}
              </p>

              {cam.camSupported ? (
                <div>
                  {cam.camOn ? (
                    <>
                      <video
                        ref={videoRef}
                        muted
                        playsInline
                        autoPlay
                        aria-label={t('contactQr.scanTitle')}
                        className="ucxp-qr-video"
                      />
                      <button
                        type="button"
                        className="ucxp-ghost-pill"
                        style={{ ...pillSm, width: '100%', marginTop: 10 }}
                        onClick={cam.stopCamera}
                        aria-label={t('contactQr.scanStop')}
                      >
                        {t('contactQr.scanStop')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="ucxp-ghost-pill"
                      style={{ width: '100%' }}
                      onClick={() => void startCamera()}
                      aria-label={t('contactQr.scanStart')}
                    >
                      <ScanLine strokeWidth={2} />
                      {t('contactQr.scanStart')}
                    </button>
                  )}
                </div>
              ) : (
                <p style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--muted)', margin: 0 }}>
                  {t('contactQr.scanNoCamera')}
                </p>
              )}

              {/* manual handle — universal fallback (adds WITHOUT verify) */}
              <form
                className="ucxp-field"
                style={{
                  marginTop: 4,
                  paddingTop: 14,
                  borderTop: '1px solid var(--divider)',
                }}
                onSubmit={(e) => {
                  e.preventDefault()
                  submitManual()
                }}
              >
                <span className="ucxp-field-label">{t('contactQr.handleLabel')}</span>
                <input
                  className="ucxp-input"
                  value={manual}
                  onChange={(e) => setManual(e.target.value.toLowerCase())}
                  placeholder="@handle"
                  maxLength={24}
                  autoComplete="off"
                  spellCheck={false}
                  style={{ fontFamily: MONO, letterSpacing: '0.12em' }}
                />
                {manualErr ? (
                  <p role="alert" style={{ fontSize: 12.5, color: 'var(--red)', margin: 0 }}>
                    {manualErr}
                  </p>
                ) : null}
                <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--faint)', margin: 0 }}>
                  {t('contactQr.manualHint')}
                </p>
                <button
                  type="submit"
                  className="ucxp-cta"
                  disabled={
                    !HANDLE_INPUT_RE.test(manual.trim().toLowerCase().replace(/^@/, ''))
                  }
                  aria-label={t('contactQr.lookup')}
                >
                  {t('contactQr.lookup')}
                </button>
              </form>
            </>
          ) : null}

          {/* ── confirm: server lookup + identity-key comparison ── */}
          {me && state === 'confirm' ? (
            <>
              {lookupBusy ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '36px 0',
                  }}
                >
                  <Spinner />
                </div>
              ) : null}

              {!lookupBusy && lookupErr ? (
                <div>
                  <p
                    role="alert"
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: 'var(--red)',
                      textAlign: 'center',
                      lineHeight: 1.5,
                      margin: 0,
                    }}
                  >
                    {lookupErr}
                  </p>
                  <button
                    type="button"
                    className="ucxp-ghost-pill"
                    style={{ ...pillSm, width: '100%', marginTop: 14 }}
                    onClick={backToInput}
                    aria-label={t('common.cancel')}
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              ) : null}

              {!lookupBusy && resolved ? (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 12,
                    textAlign: 'center',
                  }}
                >
                  <Avatar user={resolved} size={56} />
                  <p style={{ fontSize: 17, fontWeight: 700, color: 'var(--ink)', margin: 0 }}>
                    {resolved.displayName}
                  </p>
                  <p
                    style={{
                      fontFamily: MONO,
                      fontSize: 13,
                      letterSpacing: '0.14em',
                      color: 'var(--muted)',
                      margin: 0,
                    }}
                  >
                    @{resolved.username}
                  </p>

                  {qrPayload === null ? (
                    <>
                      <span className="ucxp-chip" style={badgeChip}>
                        {t('contactQr.unverifiedAdd')}
                      </span>
                      <p
                        style={{
                          maxWidth: 320,
                          fontSize: 12.5,
                          lineHeight: 1.5,
                          color: 'var(--muted)',
                          margin: 0,
                        }}
                      >
                        {t('contactQr.manualNote')}
                      </p>
                    </>
                  ) : keysOk ? (
                    <>
                      <span
                        className="ucxp-chip"
                        style={{
                          ...badgeChip,
                          color: 'var(--green)',
                          borderColor: 'rgba(36, 128, 104, 0.35)',
                        }}
                      >
                        {t('contactQr.keysOk')}
                      </span>
                      <p
                        style={{
                          maxWidth: 320,
                          fontSize: 12.5,
                          lineHeight: 1.5,
                          color: 'var(--muted)',
                          margin: 0,
                        }}
                      >
                        {t('contactQr.keysOkNote')}
                      </p>
                    </>
                  ) : (
                    <div
                      role="alert"
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 8,
                        padding: '14px 16px',
                        borderRadius: 16,
                        background: 'rgba(228, 72, 84, 0.08)',
                        border: '1px solid rgba(228, 72, 84, 0.25)',
                      }}
                    >
                      <ShieldAlert
                        style={{ width: 22, height: 22, color: 'var(--red)' }}
                        strokeWidth={1.8}
                        aria-hidden
                      />
                      <p
                        style={{
                          fontSize: 13.5,
                          fontWeight: 700,
                          color: 'var(--red)',
                          margin: 0,
                        }}
                      >
                        {t('contactQr.keysBad')}
                      </p>
                      <p
                        style={{
                          maxWidth: 300,
                          fontSize: 12.5,
                          lineHeight: 1.5,
                          color: 'var(--red)',
                          opacity: 0.85,
                          margin: 0,
                        }}
                      >
                        {t('contactQr.keysBadNote')}
                      </p>
                    </div>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      width: '100%',
                      marginTop: 4,
                    }}
                  >
                    <button
                      type="button"
                      className="ucxp-cta"
                      style={{ width: '100%' }}
                      disabled={!canAdd}
                      onClick={() => void add()}
                      aria-label={t('contactQr.add')}
                    >
                      {t('contactQr.add')}
                    </button>
                    <button
                      type="button"
                      className="ucxp-ghost-pill"
                      style={{ ...pillSm, width: '100%' }}
                      onClick={backToInput}
                      aria-label={t('common.cancel')}
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          {/* ── working ── */}
          {me && state === 'working' ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12,
                padding: '36px 0',
              }}
            >
              <Spinner danger />
              <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--body)', margin: 0 }}>
                {t('contactQr.working')}
              </p>
            </div>
          ) : null}

          {/* ── done ── */}
          {me && state === 'done' ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 14,
                padding: '28px 0',
              }}
            >
              <CheckCheck
                style={{ width: 30, height: 30, color: 'var(--green)' }}
                strokeWidth={1.8}
                aria-hidden
              />
              <p
                style={{
                  maxWidth: 300,
                  fontSize: 13.5,
                  lineHeight: 1.55,
                  color: 'var(--body)',
                  textAlign: 'center',
                  margin: 0,
                }}
              >
                {qrPayload && keysOk ? t('contactQr.addedVerified') : t('contactQr.addedPlain')}
              </p>
              <button
                type="button"
                className="ucxp-cta"
                style={{ width: '100%' }}
                onClick={handleClose}
                aria-label={t('common.close')}
              >
                {t('common.close')}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

/* ═══════════════════════ MY CONTACT QR ═══════════════════════ */

// The QR carries THIS account's @handle + FULL canonical identity
// public key. Whoever scans it adds the contact AND auto-verifies
// the identity key out-of-band (the server copy must match the QR).
// Nothing secret is exposed: identity PUBLIC keys and handles are
// directory data — the QR leaks nothing the server doesn't have.

export function ContactQrPanel({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  const fingerprintWith = useErkama((s) => s.fingerprintWith)

  const [payload, setPayload] = React.useState<string | null>(null)
  const [link, setLink] = React.useState<string | null>(null)
  const [copied, setCopied] = React.useState(false)
  const [frag, setFrag] = React.useState<string | null>(null)
  const [safety, setSafety] = React.useState<string | null>(null)
  const [err, setErr] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!me?.username || !me.publicIdentityKey) {
      setErr(t('contactQr.unavailable'))
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const p = makeContactQrPayload(me.username ?? '', me.publicIdentityKey)
        if (cancelled) return
        setPayload(p)
        // QR AS A REAL LINK — encodes a shareable URL so ANY phone camera
        // opens UCXP and lands on the verified add-contact flow (?add=).
        setLink(makeContactQrLink(window.location.origin, p))
        const f = await contactFragOf(me.publicIdentityKey)
        if (cancelled) return
        setFrag(f)
        const sf = await fingerprintWith(me.id)
        if (cancelled) return
        // fingerprintWith(me, me) → the self-fingerprint (device-independent)
        setSafety(sf)
      } catch {
        if (!cancelled) setErr(t('contactQr.unavailable'))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [me, fingerprintWith, t])

  const copyLink = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      /* clipboard denied — the QR itself still carries the link */
    }
  }

  // Escape closes the panel.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const displayName = me?.displayName ?? '?'
  const handle = me?.username ? `@${me.username}` : ''

  return (
    <div
      className="ucxp-modal-root"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="ucxp-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('contactQr.myTitle')}
        style={{ maxWidth: 440 }}
      >
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title">{t('contactQr.myTitle')}</h2>
          <button type="button" className="ucxp-modal-close" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body ucxp-scroll">
          <style>{OVERLAY_CSS}</style>

          {err ? (
            <p
              role="alert"
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: 'var(--red)',
                textAlign: 'center',
                padding: '28px 0',
                margin: 0,
              }}
            >
              {err}
            </p>
          ) : !payload ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '48px 0',
              }}
            >
              <Spinner />
            </div>
          ) : (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
                textAlign: 'center',
              }}
            >
              {/* QR — dark-on-white for scannability, blue scan beam */}
              <div
                style={{
                  position: 'relative',
                  overflow: 'hidden',
                  background: '#fff',
                  padding: 12,
                  borderRadius: 22,
                  boxShadow: 'var(--shadow-card)',
                }}
              >
                <QRCodeCanvas
                  value={link ?? payload}
                  size={196}
                  marginSize={0}
                  role="img"
                  aria-label={t('contactQr.myTitle')}
                />
                <span aria-hidden className="ucxp-qr-beam" />
              </div>
              <p style={{ fontSize: 17, fontWeight: 700, color: 'var(--ink)', margin: 0 }}>
                {displayName}
              </p>
              <p
                style={{
                  fontFamily: MONO,
                  fontSize: 13,
                  letterSpacing: '0.16em',
                  color: 'var(--muted)',
                  margin: 0,
                }}
              >
                {handle}
              </p>
              {frag ? (
                <p
                  style={{
                    fontFamily: MONO,
                    fontSize: 11.5,
                    letterSpacing: '0.14em',
                    color: 'var(--faint)',
                    margin: 0,
                  }}
                >
                  {t('contactQr.keyFrag')} {frag}
                </p>
              ) : null}
              {safety ? (
                <p
                  style={{
                    fontFamily: MONO,
                    fontSize: 11,
                    lineHeight: 1.6,
                    color: 'var(--faint)',
                    margin: 0,
                  }}
                >
                  {t('contactQr.safetyHint')} {safety.slice(0, 25)}
                </p>
              ) : null}
              <p
                style={{
                  maxWidth: 320,
                  fontSize: 12.5,
                  lineHeight: 1.5,
                  color: 'var(--muted)',
                  margin: 0,
                }}
              >
                {t('contactQr.myHint')}
              </p>
              <p
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11.5,
                  fontWeight: 600,
                  letterSpacing: '0.12em',
                  color: 'var(--faint)',
                  margin: 0,
                }}
              >
                <Check style={{ width: 13, height: 13 }} strokeWidth={2.4} aria-hidden />
                {t('contactQr.autoVerify')}
              </p>
              {/* QR LINK — copy the shareable URL (same content the QR encodes). */}
              <button
                type="button"
                className="ucxp-ghost-pill"
                style={{ ...pillSm, marginTop: 6 }}
                onClick={() => void copyLink()}
                aria-label={t('contactQr.copyLink')}
              >
                {copied ? (
                  <Check style={{ width: 15, height: 15, color: 'var(--green)' }} strokeWidth={2.4} />
                ) : (
                  <Copy style={{ width: 15, height: 15 }} strokeWidth={2} />
                )}
                {copied ? t('contactQr.linkCopied') : t('contactQr.copyLink')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/* ═══════════════════════ LINK SCANNER ═══════════════════════ */

//   input    — BarcodeDetector camera scan (or the 8-char manual
//              code as the universal fallback)
//   confirm  — GET /pair/lookup → verify SHA-256(linkPub) fragment
//              against the QR before any approval
//   working  — store.linkApproveAndDeliver(): approve + ECIES-seal
//              the vault to the joining device's link key + deliver
//   done     — the other device can now sign in without a password

export function LinkScanner({
  onClose,
  initialPayload = null,
}: {
  onClose: () => void
  /** `?pair=` deep-link payload from a native-camera scan of the pairing QR. */
  initialPayload?: string | null
}) {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  const pushToast = useErkama((s) => s.pushToast)

  const [state, setState] = React.useState<'input' | 'confirm' | 'working' | 'done'>('input')
  const [code, setCode] = React.useState('')
  const [manual, setManual] = React.useState('')
  const [manualErr, setManualErr] = React.useState<string | null>(null)
  const [lookup, setLookup] = React.useState<PairLookupResponse | null>(null)
  const [fragOk, setFragOk] = React.useState<boolean | null>(null)
  const [lookupBusy, setLookupBusy] = React.useState(false)
  const [lookupErr, setLookupErr] = React.useState<string | null>(null)
  const [now, setNow] = React.useState(() => Date.now())
  const badQrToastAt = React.useRef(0)
  // Indirection so beginConfirm can stop the camera without depending
  // on the hook callback identity (assigned right after the hook below).
  const stopCameraRef = React.useRef<(() => void) | null>(null)

  // Resolve a scanned or typed code → lookup + key-fragment verification.
  const beginConfirm = React.useCallback(
    async (rawCode: string) => {
      const next = normalizeLinkCode(rawCode)
      if (!isValidLinkCode(next)) return
      stopCameraRef.current?.()
      setState('confirm')
      setCode(next)
      setManualErr(null)
      setLookupErr(null)
      setLookup(null)
      setFragOk(null)
      setNow(Date.now())
      setLookupBusy(true)
      try {
        const res = await api.pairLookup(next)
        const actual = await linkFragOf(res.linkPub)
        setLookup(res)
        setFragOk(actual === res.frag)
      } catch (err) {
        setLookupErr(err instanceof Error && err.message ? err.message : 'CODE LOOKUP FAILED')
        setLookup(null)
        setFragOk(null)
      } finally {
        setLookupBusy(false)
      }
    },
    [],
  )
  const onDetect = React.useCallback(
    (raw: string) => {
      const parsed = parseLinkQrPayload(raw)
      if (!parsed) {
        const ts = Date.now()
        if (ts - badQrToastAt.current > 1500) {
          badQrToastAt.current = ts
          pushToast('error', 'NOT A UCXP LINK QR — KEEP SCANNING')
        }
        return
      }
      void beginConfirm(parsed.code)
    },
    [beginConfirm, pushToast],
  )

  const cam = useCameraScanner(onDetect)
  const videoRef = cam.videoRef
  React.useEffect(() => {
    stopCameraRef.current = cam.stopCamera
  }, [cam.stopCamera])

  const startCamera = async () => {
    setManualErr(null)
    await cam.startCamera()
  }

  const submitManual = () => {
    const next = normalizeLinkCode(manual)
    if (!isValidLinkCode(next)) {
      setManualErr('ENTER THE 8-CHAR CODE SHOWN UNDER THE QR')
      return
    }
    void beginConfirm(next)
  }

  const backToInput = React.useCallback(() => {
    cam.stopCamera()
    setState('input')
    setManual('')
    setManualErr(null)
    setLookup(null)
    setFragOk(null)
    setLookupErr(null)
  }, [cam.stopCamera])

  const handleClose = React.useCallback(() => {
    cam.stopCamera()
    onClose()
  }, [onClose, cam.stopCamera])

  const approve = async () => {
    if (!lookup || fragOk !== true) return
    cam.stopCamera()
    setState('working')
    const ok = await useErkama
      .getState()
      .linkApproveAndDeliver({ code, linkPub: lookup.linkPub })
    if (ok) {
      setState('done')
    } else {
      // The store already toasted the failure — fall back to input.
      setState('input')
      setManual('')
      setLookup(null)
      setFragOk(null)
    }
  }

  // Escape closes the modal.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleClose])

  // ── `?pair=` DEEP LINK ── a native-camera scan of the pairing QR opens
  // this scanner with the code pre-loaded (the URL form is parsed by
  // parseLinkQrPayload). Consumed once, when the signed-in guard is up.
  const deepLinkConsumed = React.useRef(false)
  React.useEffect(() => {
    if (deepLinkConsumed.current || !me || !initialPayload) return
    deepLinkConsumed.current = true
    const parsed = parseLinkQrPayload(initialPayload)
    if (parsed) void beginConfirm(parsed.code)
    else pushToast('error', 'NOT A UCXP LINK QR')
  }, [me, initialPayload, beginConfirm, pushToast])

  // Confirm-dialog expiry countdown.
  React.useEffect(() => {
    if (state !== 'confirm' || !lookup) return
    const iv = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [state, lookup])

  const secsLeft = lookup
    ? Math.max(0, Math.ceil((new Date(lookup.expiresAt).getTime() - now) / 1000))
    : 0

  return (
    <div
      className="ucxp-modal-root"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleClose()
      }}
    >
      <div
        className="ucxp-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('link.scanTitle')}
        style={{ maxWidth: 440 }}
      >
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title">{t('link.scanTitle')}</h2>
          <button type="button" className="ucxp-modal-close" onClick={handleClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body ucxp-scroll">
          {/* signed-out guard */}
          {!me ? (
            <EmptyState
              icon={<QrCode style={{ width: 28, height: 28 }} strokeWidth={1.6} />}
              text={t('link.notAllowed')}
              danger
            />
          ) : null}

          {/* ── input: camera scan + manual code ── */}
          {me && state === 'input' ? (
            <>
              <p style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--muted)', margin: 0 }}>
                {t('link.scanHint')}
              </p>

              {cam.camSupported ? (
                <div>
                  {cam.camOn ? (
                    <>
                      <video
                        ref={videoRef}
                        muted
                        playsInline
                        autoPlay
                        aria-label={t('link.scanTitle')}
                        className="ucxp-qr-video"
                      />
                      <button
                        type="button"
                        className="ucxp-ghost-pill"
                        style={{ ...pillSm, width: '100%', marginTop: 10 }}
                        onClick={cam.stopCamera}
                        aria-label={t('link.scanStop')}
                      >
                        {t('link.scanStop')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="ucxp-ghost-pill"
                      style={{ width: '100%' }}
                      onClick={() => void startCamera()}
                      aria-label={t('link.scanStart')}
                    >
                      <QrCode strokeWidth={2} />
                      {t('link.scanStart')}
                    </button>
                  )}
                </div>
              ) : (
                <p style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--muted)', margin: 0 }}>
                  {t('link.scanNoCamera')}
                </p>
              )}

              {/* manual code — universal fallback */}
              <form
                className="ucxp-field"
                style={{
                  marginTop: 4,
                  paddingTop: 14,
                  borderTop: '1px solid var(--divider)',
                }}
                onSubmit={(e) => {
                  e.preventDefault()
                  submitManual()
                }}
              >
                <span className="ucxp-field-label">{t('link.codeLabel')}</span>
                <input
                  className="ucxp-input"
                  value={manual}
                  onChange={(e) => setManual(e.target.value.toUpperCase())}
                  placeholder="ABCD2345"
                  maxLength={8}
                  autoComplete="off"
                  spellCheck={false}
                  style={{ fontFamily: MONO, letterSpacing: '0.3em' }}
                />
                {manualErr ? (
                  <p role="alert" style={{ fontSize: 12.5, color: 'var(--red)', margin: 0 }}>
                    {manualErr}
                  </p>
                ) : null}
                <button
                  type="submit"
                  className="ucxp-cta"
                  disabled={!isValidLinkCode(normalizeLinkCode(manual))}
                  aria-label={t('link.confirm')}
                >
                  {t('link.confirm')}
                </button>
              </form>
            </>
          ) : null}

          {/* ── confirm: verify fragment, then approve ── */}
          {me && state === 'confirm' ? (
            <>
              {lookupBusy ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '36px 0',
                  }}
                >
                  <Spinner />
                </div>
              ) : null}

              {!lookupBusy && lookupErr ? (
                <div>
                  <p
                    role="alert"
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: 'var(--red)',
                      textAlign: 'center',
                      lineHeight: 1.5,
                      margin: 0,
                    }}
                  >
                    {lookupErr}
                  </p>
                  <button
                    type="button"
                    className="ucxp-ghost-pill"
                    style={{ ...pillSm, width: '100%', marginTop: 14 }}
                    onClick={backToInput}
                    aria-label={t('common.cancel')}
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              ) : null}

              {!lookupBusy && lookup ? (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 12,
                    textAlign: 'center',
                  }}
                >
                  <p
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      color: 'var(--ink)',
                      margin: 0,
                    }}
                  >
                    {t('link.confirm')}
                  </p>
                  <div
                    className="ucxp-fp"
                    style={{
                      fontSize: 22,
                      fontWeight: 700,
                      letterSpacing: '0.35em',
                      textAlign: 'center',
                      color: 'var(--ink)',
                      padding: '12px 14px 12px 20px',
                    }}
                  >
                    {code}
                  </div>
                  {fragOk ? (
                    <span
                      className="ucxp-chip"
                      style={{
                        ...badgeChip,
                        color: 'var(--green)',
                        borderColor: 'rgba(36, 128, 104, 0.35)',
                      }}
                    >
                      {t('link.fragOk')}
                    </span>
                  ) : (
                    <p
                      role="alert"
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: 'var(--red)',
                        lineHeight: 1.5,
                        margin: 0,
                      }}
                    >
                      {t('link.fragBad')}
                    </p>
                  )}
                  <p
                    style={{
                      fontFamily: MONO,
                      fontSize: 12,
                      letterSpacing: '0.14em',
                      color: 'var(--faint)',
                      margin: 0,
                    }}
                  >
                    {t('link.confirmExpires', { secs: secsLeft })}
                  </p>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      width: '100%',
                      marginTop: 4,
                    }}
                  >
                    <button
                      type="button"
                      className="ucxp-cta"
                      style={{ width: '100%' }}
                      disabled={fragOk !== true || secsLeft <= 0}
                      onClick={() => void approve()}
                      aria-label={t('link.approve')}
                    >
                      {t('link.approve')}
                    </button>
                    <button
                      type="button"
                      className="ucxp-ghost-pill"
                      style={{ ...pillSm, width: '100%' }}
                      onClick={backToInput}
                      aria-label={t('common.cancel')}
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          {/* ── working: sealing + delivering the vault ── */}
          {me && state === 'working' ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12,
                padding: '36px 0',
              }}
            >
              <Spinner danger />
              <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--body)', margin: 0 }}>
                {t('link.working')}
              </p>
            </div>
          ) : null}

          {/* ── done ── */}
          {me && state === 'done' ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 14,
                padding: '28px 0',
              }}
            >
              <CheckCheck
                style={{ width: 30, height: 30, color: 'var(--green)' }}
                strokeWidth={1.8}
                aria-hidden
              />
              <p
                style={{
                  maxWidth: 300,
                  fontSize: 13.5,
                  lineHeight: 1.55,
                  color: 'var(--body)',
                  textAlign: 'center',
                  margin: 0,
                }}
              >
                {t('link.linked')}
              </p>
              <button
                type="button"
                className="ucxp-cta"
                style={{ width: '100%' }}
                onClick={handleClose}
                aria-label={t('common.close')}
              >
                {t('common.close')}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

/* ═══════════════════════ HEADS-UP NOTIFICATIONS ═══════════════════════ */

// WhatsApp-style in-app banners: avatar + sender + live decrypted
// preview, click → opens the conversation. Lives ONLY on the
// receiving device (decryption is client-side).
//
// Cross-browser note (Chromium + Gecko/Firefox, desktop + mobile):
// when system-notification permission is still 'default', a one-tap
// enable chip is offered here — always inside a real user gesture,
// which is the only path both engines reliably accept.

function EnableSystemNotifications() {
  const { t } = useI18n()
  const [state, setState] = React.useState<'idle' | 'busy' | 'granted' | 'denied'>('idle')

  // Sync with reality on mount (permission may already be granted).
  React.useEffect(() => {
    if (!notificationsSupported()) setState('denied')
    else if (Notification.permission === 'granted') setState('granted')
  }, [])

  if (state === 'granted' || state === 'denied') return null

  const ask = async () => {
    setState('busy')
    const result = await requestNotificationPermission()
    setState(result === 'granted' ? 'granted' : 'denied')
  }

  // Only shown while permission === 'default' — a real user gesture,
  // the one path Firefox and Chromium both honour for prompts.
  return (
    <button
      type="button"
      className="ucxp-hud-item"
      onClick={() => void ask()}
      disabled={state === 'busy'}
      aria-label={t('notif.enableSystem')}
      style={{
        border: 0,
        font: 'inherit',
        textAlign: 'left',
        width: '100%',
        padding: 0,
        background: 'rgba(255, 255, 255, 0.95)',
      }}
    >
      <span
        aria-hidden
        style={{
          width: 44,
          height: 44,
          borderRadius: 999,
          background: 'var(--track)',
          color: 'var(--blue)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <BellRing style={{ width: 20, height: 20 }} strokeWidth={1.9} />
      </span>
      <span className="ucxp-hud-main" style={{ display: 'block' }}>
        <span className="ucxp-hud-title">{t('notif.enableSystem')}</span>
        <span className="ucxp-hud-body" style={{ whiteSpace: 'normal' }}>
          {t('notif.enableHint')}
        </span>
      </span>
    </button>
  )
}

export function NotificationCenter() {
  const notifications = useErkama((s) => s.notifications)
  const openConversation = useErkama((s) => s.openConversation)
  const dismissNotification = useErkama((s) => s.dismissNotification)
  const { t } = useI18n()
  const [canAskPermission, setCanAskPermission] = React.useState(false)

  React.useEffect(() => {
    try {
      setCanAskPermission(notificationsSupported() && Notification.permission === 'default')
    } catch {
      setCanAskPermission(false)
    }
  }, [notifications.length])

  if (notifications.length === 0 && !canAskPermission) return null

  return (
    <div className="ucxp-hud" role="region" aria-label={t('notif.region')}>
      {notifications.map((n) => (
        <div key={n.id} className="ucxp-hud-item" role="alert">
          <button
            type="button"
            onClick={() => {
              if (n.conversationId) void openConversation(n.conversationId)
              dismissNotification(n.id)
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 13,
              minWidth: 0,
              flex: 1,
              background: 'none',
              border: 0,
              padding: 0,
              cursor: 'pointer',
              textAlign: 'left',
              font: 'inherit',
              color: 'inherit',
            }}
            aria-label={`Open message from ${n.title}`}
          >
            <Avatar
              user={{ displayName: n.title, avatar: n.avatar, accent: n.accent }}
              size={44}
            />
            <span style={{ minWidth: 0, flex: 1, display: 'block' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="ucxp-hud-title">{n.title}</span>
                <span aria-hidden style={{ color: 'var(--faint)', display: 'inline-flex' }}>
                  {n.kind === 'call' ? (
                    <Phone style={{ width: 13, height: 13 }} strokeWidth={2.2} />
                  ) : (
                    <MessageSquare style={{ width: 13, height: 13 }} strokeWidth={2.2} />
                  )}
                </span>
              </span>
              <span className="ucxp-hud-body" style={{ display: 'block' }}>
                {n.body}
              </span>
            </span>
          </button>
          <button
            type="button"
            className="ucxp-hud-x"
            onClick={() => dismissNotification(n.id)}
            aria-label={t('notif.dismiss')}
          >
            <X />
          </button>
        </div>
      ))}
      {canAskPermission ? <EnableSystemNotifications /> : null}
    </div>
  )
}

/* ═══════════════════════ NOTIFICATION BANNER ═══════════════════════ */

// WHY: Web Push never engaged for most sessions — the permission prompt
// fired without a real user gesture (Chrome quiet-UI auto-dismisses those,
// iOS Safari throws), and cookie-restored sessions never had a login
// gesture to piggyback on. The PushSubscription table stayed EMPTY, so
// closed tabs / locked screens got NOTHING.
//
// This banner drives the request from a REAL click (the only flow every
// engine — Chromium, Gecko, WebKit — honors), recovers from 'denied'
// states with clear guidance, and on iOS/iPadOS Safari explains the
// Add-to-Home-Screen requirement (16.4+: push only works in the
// installed PWA).
//
// States rendered (backgroundAlerts must not be OFF):
//   permission=default   → ENABLE button (gesture → prompt → subscribe)
//   permission=denied    → blocked hint (browser settings recovery)
//   iOS not-installed    → install guidance (share menu → home screen)
//   granted + capable    → renders nothing (subscription auto-managed)

const BANNER_DISMISS_KEY = 'ucxp.notif-banner-dismissed-at'
const BANNER_DISMISS_DAYS = 3

function bannerDismissed(): boolean {
  try {
    const at = Number(window.localStorage.getItem(BANNER_DISMISS_KEY) ?? '0')
    return Number.isFinite(at) && at > 0 && Date.now() - at < BANNER_DISMISS_DAYS * 86_400_000
  } catch {
    return false
  }
}

function dismissBanner(): void {
  try {
    window.localStorage.setItem(BANNER_DISMISS_KEY, String(Date.now()))
  } catch {
    /* private mode — banner just reappears next boot */
  }
}

export function NotificationBanner() {
  const { t } = useI18n()
  const phase = useErkama((s) => s.phase)
  const sessionToken = useErkama((s) => s.sessionToken)
  const backgroundAlerts = useErkama((s) => s.me?.settings.backgroundAlerts)
  const [info, setInfo] = React.useState<PushSupportInfo | null>(null)
  const [gone, setGone] = React.useState(true) // SSR-safe: hidden until measured
  const [busy, setBusy] = React.useState(false)
  const [dismissed, setDismissed] = React.useState(false)

  // Measure the real browser state after mount (never during SSR) and
  // re-measure when the tab regains focus (user may have flipped browser
  // settings or installed the PWA meanwhile).
  React.useEffect(() => {
    if (phase !== 'app') return
    const measure = () => {
      const i = pushSupportInfo()
      setInfo(i)
      setGone(false)
      setDismissed(bannerDismissed())
    }
    measure()
    window.addEventListener('focus', measure)
    return () => window.removeEventListener('focus', measure)
  }, [phase])

  const enable = React.useCallback(async () => {
    setBusy(true)
    try {
      const after = await enableNotificationsFlow(sessionToken)
      setInfo(after)
      if (after.permission === 'granted' || after.iosNeedsInstall === false) {
        // granted → subscription is live; nothing else to show.
        if (after.permission === 'granted') dismissBanner()
      }
      // 'denied' stays visible as the recovery hint.
    } finally {
      setBusy(false)
    }
  }, [sessionToken])

  if (phase !== 'app' || gone || dismissed) return null
  if (backgroundAlerts === false) return null
  if (!info) return null

  const later = () => {
    dismissBanner()
    setDismissed(true)
  }

  const text = (value: string): React.ReactNode => (
    <p
      style={{
        fontSize: 12.5,
        lineHeight: 1.45,
        color: 'var(--muted)',
        margin: 0,
        minWidth: 0,
      }}
    >
      {value}
    </p>
  )

  const laterBtn = (label: string): React.ReactNode => (
    <button
      type="button"
      className="ucxp-chip"
      style={{ border: '1px solid rgba(24, 35, 47, 0.1)', background: '#fff', flexShrink: 0 }}
      onClick={later}
    >
      {label}
    </button>
  )

  // iOS/iPadOS Safari without the installed PWA — push is impossible in a
  // plain tab, so the honest guidance is Add to Home Screen.
  if (info.iosNeedsInstall) {
    return (
      <div className="ucxp-notif-banner" role="region" aria-label={t('notif.region')}>
        <style>{OVERLAY_CSS}</style>
        <span
          aria-hidden
          style={{
            width: 30,
            height: 30,
            borderRadius: 999,
            background: 'var(--track)',
            color: 'var(--blue)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <BellRing style={{ width: 15, height: 15 }} strokeWidth={2} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>{text(t('notif.bannerIos'))}</div>
        {laterBtn(t('notif.later'))}
      </div>
    )
  }

  if (info.permission === 'default' && info.pushCapable) {
    return (
      <div className="ucxp-notif-banner" role="region" aria-label={t('notif.region')}>
        <style>{OVERLAY_CSS}</style>
        <span
          aria-hidden
          style={{
            width: 30,
            height: 30,
            borderRadius: 999,
            background: 'var(--track)',
            color: 'var(--blue)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <BellRing style={{ width: 15, height: 15 }} strokeWidth={2} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>{text(t('notif.bannerDefault'))}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <button
            type="button"
            className="ucxp-chip"
            style={{
              background: 'var(--blue)',
              color: '#fff',
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
            }}
            disabled={busy}
            onClick={() => void enable()}
          >
            {busy ? <Spinner size={12} /> : null}
            {busy ? t('notif.enabling') : t('notif.enable')}
          </button>
          {laterBtn(t('notif.later'))}
        </div>
      </div>
    )
  }

  if (info.permission === 'denied') {
    return (
      <div className="ucxp-notif-banner" role="region" aria-label={t('notif.region')}>
        <style>{OVERLAY_CSS}</style>
        <span
          aria-hidden
          style={{
            width: 30,
            height: 30,
            borderRadius: 999,
            background: 'rgba(228, 72, 84, 0.1)',
            color: 'var(--red)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <BellRing style={{ width: 15, height: 15 }} strokeWidth={2} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>{text(t('notif.bannerDenied'))}</div>
        {laterBtn(t('notif.later'))}
      </div>
    )
  }

  return null // granted + capable — the engine manages everything
}

/* ═══════════════════════ TOASTS ═══════════════════════ */

export function ErToasts() {
  const toasts = useErkama((s) => s.toasts)
  const dismissToast = useErkama((s) => s.dismissToast)

  // AUDIT C4-F12: errors must interrupt (assertive), not whisper (polite);
  // ok/info stay polite. The stack keeps its click-to-dismiss behavior.
  // Auto-dismiss (4.2 s) is owned by the store's pushToast action.
  const hasError = toasts.some((x) => x.kind === 'error')

  return (
    <div className="ucxp-toasts" role="status" aria-live={hasError ? 'assertive' : 'polite'}>
      {toasts.map((x) => (
        <button
          key={x.id}
          type="button"
          className={`ucxp-toast ${x.kind === 'ok' ? 'is-ok' : x.kind === 'error' ? 'is-error' : ''}`}
          onClick={() => dismissToast(x.id)}
          aria-label={'Dismiss: ' + x.text}
          style={{ border: 0, font: 'inherit', cursor: 'pointer' }}
        >
          {x.kind === 'ok' ? (
            <Check strokeWidth={2.4} />
          ) : x.kind === 'error' ? (
            <AlertTriangle strokeWidth={2.2} />
          ) : (
            <Info strokeWidth={2.2} />
          )}
          <span>{x.text}</span>
        </button>
      ))}
    </div>
  )
}

/* ═══════════════════════ GLYPH OVERLAY ═══════════════════════ */

// Glyph Interface overlay (web simulation): edge LED strips on the
// right side, driven by the store's transient glyph state. Purely
// visual, non-blocking.

const GLYPH_HEIGHTS = [120, 180, 90, 220, 90, 140]

/** Stagger (ms) between strips per pattern. */
const GLYPH_STAGGER: Record<string, number> = {
  pulse: 90,
  cylon: 120,
  heartbeat: 60,
  confirm: 90,
}

/** Duration / iteration per pattern (confirm = three quick pulses). */
const GLYPH_DURATION: Record<string, string> = {
  pulse: '1.4s',
  cylon: '1.6s',
  heartbeat: '1.5s',
  confirm: '0.55s',
}
const GLYPH_ITERATIONS: Record<string, string> = {
  pulse: '2',
  cylon: 'infinite',
  heartbeat: 'infinite',
  confirm: '3',
}

export function GlyphOverlay() {
  const glyph = useErkama((s) => s.glyph)
  if (!glyph) return null

  const { pattern, ts } = glyph

  return (
    <div
      key={`${pattern}-${ts}`}
      className="pointer-events-none fixed inset-0"
      style={{ zIndex: 80 }}
      aria-hidden
    >
      <style>{OVERLAY_CSS}</style>

      {/* subtle radial glow behind the strip cluster */}
      <div
        className="absolute right-0 top-1/2 -translate-y-1/2"
        style={{
          width: 240,
          height: 420,
          opacity: 0.1,
          background:
            'radial-gradient(ellipse at right center, rgba(0, 120, 252, 0.55), transparent 65%)',
        }}
      />

      <div className="absolute right-5 top-1/2 flex -translate-y-1/2 flex-col items-end gap-1.5">
        {/* pattern label — vertical micro-type */}
        <span
          style={{
            paddingBottom: 4,
            fontSize: 8,
            fontWeight: 700,
            letterSpacing: '0.2em',
            color: 'var(--faint)',
            writingMode: 'vertical-rl',
          }}
        >
          {'[GLYPH::' + pattern.toUpperCase() + ']'}
        </span>

        {GLYPH_HEIGHTS.map((h, i) => (
          <div
            key={i}
            className={`ucxp-glyph-strip ${i >= 3 ? 'hidden sm:block' : ''}`}
            style={{
              height: h,
              animationName: `ucxp-glyph-${pattern}`,
              animationDuration: GLYPH_DURATION[pattern],
              animationIterationCount: GLYPH_ITERATIONS[pattern],
              animationTimingFunction: 'ease-in-out',
              animationDelay: `${i * GLYPH_STAGGER[pattern]}ms`,
            }}
          />
        ))}
      </div>
    </div>
  )
}

/* ═══════════════════════ SCREEN SHIELD ═══════════════════════ */

// • Privacy curtain: instantly blurs the entire chat interface when
//   the tab/window loses focus (blur / visibilitychange) so
//   shoulder-surfers and app switchers see nothing.
// • Screenshot deterrence: detects screenshot keyboard shortcuts
//   (PrintScreen, Cmd+Shift+3/4/5/6, Win+Shift+S, Ctrl+P), blanks the
//   viewport for a beat, attempts to clear the clipboard, and logs a
//   real-time capture alert into the chat (local system event).
// • Toggle: settings.privacyCurtain (default ON — privacy-first).
// BUGFIX (investor report): the veil must NEVER lift while the tab
// is still unfocused. Previously a hotkey strike's 900ms timer could
// clear the veil mid-blur, making the shield look like it "switches
// off immediately". The veil now persists until focus is restored.
// Extra layer: the document title is masked while veiled so the
// browser tab strip / taskbar preview leaks nothing.
// Honest note: web pages cannot observe the actual OS screenshot
// action — we detect keyboard shortcuts + focus loss and react
// instantly; OS-level captures outside these paths are outside a
// browser's security model.

const SHIELD_BLUR_MS = 900 // how long the strike banner stays after a hotkey strike
const SHIELD_MASKED_TITLE = '●●●●●● — UCXP'

export function ScreenShield() {
  const [veiled, setVeiled] = React.useState(false)
  const [strike, setStrike] = React.useState(false)
  const enabled = useErkama((s) => s.me?.settings.privacyCurtain !== false)
  const logLocalSystemEvent = useErkama((s) => s.logLocalSystemEvent)
  const { t } = useI18n()
  const timers = React.useRef<ReturnType<typeof setTimeout>[]>([])
  /** True while the window is unfocused — the veil may never lift in this state. */
  const unfocusedRef = React.useRef(false)
  const titleRef = React.useRef<string>('') // kept for API compat (title now owned by notify.ts)

  /** Lift the veil ONLY if the window currently has focus. */
  const liftIfFocused = React.useCallback(() => {
    if (!unfocusedRef.current) setVeiled(false)
  }, [])

  React.useEffect(() => {
    if (!enabled) {
      unfocusedRef.current = false
      // Async reset — avoids a synchronous cascading render in the effect body.
      const tm = setTimeout(() => setVeiled(false), 0)
      timers.current.push(tm)
      return
    }

    // ── Curtain: tab/window focus loss ──
    const onVisibility = () => {
      unfocusedRef.current = document.hidden
      if (document.hidden) setVeiled(true)
      else liftIfFocused()
    }
    const onBlur = () => {
      unfocusedRef.current = true
      setVeiled(true)
    }
    const onFocus = () => {
      unfocusedRef.current = false
      liftIfFocused()
    }

    // ── Screenshot hotkey deterrence ──
    const onKey = (e: KeyboardEvent) => {
      const k = e.key
      const platform = (navigator.platform || '').toLowerCase()
      const isMac =
        platform.includes('mac') || platform.includes('iphone') || platform.includes('ipad')
      const isPrintScreen = k === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44
      const isMacShot = isMac && e.metaKey && e.shiftKey && ['3', '4', '5', '6'].includes(k)
      const isWinSnip =
        !isMac && e.shiftKey && (e.metaKey || k === 'S') && (k === 'S' || k === 's') && !e.ctrlKey
      const isCtrlP = e.ctrlKey && (k === 'p' || k === 'P')
      if (!isPrintScreen && !isMacShot && !isWinSnip && !isCtrlP) return

      e.preventDefault()
      setVeiled(true)
      setStrike(true)
      // NOTE: the strike banner is timed, and the veil lifts with it ONLY
      // when the window is focused — if the tab is unfocused, the focus
      // handlers keep the veil up (this was the "switches off instantly"
      // regression: an old timed lift could clear mid-unfocus).
      const tm = setTimeout(() => {
        setStrike(false)
        // Lift the veil too — but ONLY if the window has focus. If the tab
        // is unfocused, the curtain stays (focus handlers own it then).
        liftIfFocused()
      }, SHIELD_BLUR_MS + 400)
      timers.current.push(tm)
      // Try to wipe whatever the OS may have just staged.
      try {
        void navigator.clipboard?.writeText('').catch(() => {})
      } catch {
        /* clipboard guard */
      }
      const stamp = new Date().toLocaleTimeString()
      logLocalSystemEvent(`SCREEN CAPTURE ATTEMPT DETECTED — ${stamp}`)
    }

    // ── Title masking while veiled (tab strip / taskbar privacy) ──
    // SINGLE SOURCE OF TRUTH: the unread-badge module (notify.ts) owns
    // document.title; the shield only toggles the mask flag there. Writing
    // document.title directly from here used to FIGHT the badge writer —
    // an incoming message un-veiled the mask, and the stale one-shot ref
    // froze a pre-badge title after lifting.
    setBadgeMasked(veiled, SHIELD_MASKED_TITLE)

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    window.addEventListener('keydown', onKey, { capture: true })

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('keydown', onKey, true as unknown as EventListenerOptions)
      for (const tm of timers.current) clearTimeout(tm)
      // Unmount (logout/phase change): lift the mask — the badge module
      // re-applies the current unread title on its next write.
      setBadgeMasked(false)
    }
  }, [enabled, liftIfFocused, logLocalSystemEvent, veiled])

  if (!enabled) return null

  return (
    <>
      {veiled ? (
        <div className="ucxp-curtain" style={{ pointerEvents: 'none' }} aria-hidden>
          <div className="ucxp-curtain-word">ucxp</div>
          <p style={{ fontSize: 14.5, color: 'var(--muted)', margin: 0, textAlign: 'center' }}>
            {t('shield.hint')}
          </p>
        </div>
      ) : null}
      {strike ? (
        <div
          style={{
            position: 'fixed',
            left: 0,
            right: 0,
            top: 0,
            zIndex: 201,
            display: 'flex',
            justifyContent: 'center',
            paddingTop: 'calc(env(safe-area-inset-top) + 12px)',
            pointerEvents: 'none',
          }}
        >
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 18px',
              borderRadius: 999,
              background: 'rgba(214, 60, 72, 0.96)',
              color: '#fff',
              boxShadow: '0 16px 44px rgba(228, 72, 84, 0.45)',
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: '0.06em',
            }}
          >
            <span
              className="animate-pulse"
              aria-hidden
              style={{ width: 8, height: 8, borderRadius: 999, background: '#fff' }}
            />
            {t('shield.captureLogged')}
          </div>
        </div>
      ) : null}
    </>
  )
}

/* ═══════════════════════ LEGAL DOCUMENTS ═══════════════════════ */

/** One article block: roman numeral + header + tight paragraphs. */
function LegalArticle({
  num,
  title,
  paras,
}: {
  num: string
  title: string
  paras: readonly string[]
}) {
  return (
    <article style={{ padding: '16px 0' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
        <span
          style={{
            flexShrink: 0,
            width: 34,
            fontFamily: MONO,
            fontSize: 12.5,
            fontWeight: 700,
            color: 'var(--blue)',
          }}
        >
          {num}.
        </span>
        <h3
          style={{
            fontSize: 14.5,
            fontWeight: 700,
            lineHeight: 1.35,
            letterSpacing: '0.02em',
            color: 'var(--ink)',
            margin: 0,
          }}
        >
          {title}
        </h3>
      </div>
      <div
        style={{
          marginTop: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          paddingLeft: 0,
        }}
      >
        {paras.map((p, i) => (
          <p key={i} style={{ fontSize: 13.5, lineHeight: 1.62, color: 'var(--body)', margin: 0 }}>
            {p}
          </p>
        ))}
      </div>
    </article>
  )
}

/** Row to switch between the two documents; the inactive document is a
 *  link only when a callback is wired. */
function DocTabRow({
  current,
  onSwitch,
}: {
  current: 'terms' | 'privacy'
  onSwitch?: () => void
}) {
  const tabs: ReadonlyArray<{ id: 'terms' | 'privacy'; label: string }> = [
    { id: 'terms', label: '01::TERMS_OF_SERVICE' },
    { id: 'privacy', label: '02::PRIVACY_&_POLICY' },
  ]
  return (
    <nav style={{ display: 'flex', alignItems: 'center', gap: 6 }} aria-label="Legal documents">
      {tabs.map((tab) => {
        if (tab.id === current) {
          return (
            <span key={tab.id} className="ucxp-chip is-active" style={badgeChip}>
              {tab.label}
            </span>
          )
        }
        if (!onSwitch) {
          return (
            <span key={tab.id} className="ucxp-chip" style={{ ...badgeChip, opacity: 0.55 }}>
              {tab.label}
            </span>
          )
        }
        return (
          <button
            key={tab.id}
            type="button"
            className="ucxp-chip"
            onClick={onSwitch}
            style={{ ...badgeChip, pointerEvents: 'auto', color: 'var(--blue)', fontWeight: 700 }}
          >
            {tab.label}
          </button>
        )
      })}
    </nav>
  )
}

/** Legal document modal — header + pinned chips + scrollable 30-article body. */
function LegalOverlay({
  open,
  onClose,
  doc,
  title,
  articles,
  onSwitch,
}: {
  open: boolean
  onClose: () => void
  doc: 'terms' | 'privacy'
  title: string
  articles: readonly LegalArticleData[]
  onSwitch?: () => void
}) {
  const { t } = useI18n()
  useEscape(open, onClose)

  if (!open) return null

  return (
    <div
      className="ucxp-modal-root"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="ucxp-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ maxWidth: 720 }}
      >
        <div
          className="ucxp-modal-head"
          style={{
            flexDirection: 'column',
            alignItems: 'stretch',
            gap: 12,
            paddingBottom: 16,
            borderBottom: '1px solid var(--divider)',
          }}
        >
          <div
            style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}
          >
            <div style={{ minWidth: 0 }}>
              <h2 className="ucxp-modal-title" style={{ fontSize: 21 }}>
                {title}
              </h2>
              <p
                style={{
                  marginTop: 4,
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: '0.18em',
                  textTransform: 'uppercase',
                  color: 'var(--muted)',
                }}
              >
                {BRAND} · {BRAND_BY_LINE}
              </p>
            </div>
            <button type="button" className="ucxp-modal-close" onClick={onClose}>
              {t('common.close')}
            </button>
          </div>
          {/* pinned chip row: version + production risk + document switch */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <span className="ucxp-chip" style={badgeChip}>
                {LAST_UPDATED}
              </span>
              <span className="ucxp-chip" style={{ ...badgeChip, color: 'var(--red)' }}>
                [PROD::AT_OWN_RISK]
              </span>
              <span className="ucxp-chip" style={{ ...badgeChip, color: 'var(--green)' }}>
                [SWISS::FADP+GDPR]
              </span>
            </div>
            <DocTabRow current={doc} onSwitch={onSwitch} />
          </div>
        </div>

        {/* body — the thirty articles */}
        <div className="ucxp-modal-body ucxp-scroll" style={{ gap: 0 }}>
          {articles.map((a, i) => (
            <React.Fragment key={`${doc}:${i}`}>
              {i > 0 ? (
                <div aria-hidden style={{ height: 1, background: 'var(--divider)', flexShrink: 0 }} />
              ) : null}
              <LegalArticle num={ROMAN[i]} title={a.title} paras={a.paras} />
            </React.Fragment>
          ))}

          {/* footer — credits + close */}
          <div
            style={{
              marginTop: 8,
              paddingTop: 18,
              borderTop: '1px solid var(--divider)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 14,
            }}
          >
            <p
              style={{
                fontSize: 10.5,
                letterSpacing: '0.16em',
                textTransform: 'uppercase',
                color: 'var(--faint)',
                textAlign: 'center',
                lineHeight: 1.7,
                margin: 0,
              }}
            >
              {CREDITS}
            </p>
            <button
              type="button"
              className="ucxp-ghost-pill"
              style={pillSm}
              onClick={onClose}
            >
              CLOSE DOCUMENT
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** TERMS OF SERVICE — thirty articles, document modal. */
export function TermsModal({
  open,
  onClose,
  onOpenPrivacyDoc,
}: {
  open: boolean
  onClose: () => void
  onOpenPrivacyDoc: () => void
}) {
  return (
    <LegalOverlay
      open={open}
      onClose={onClose}
      doc="terms"
      title="[TERMS OF SERVICE]"
      articles={TERMS_ARTICLES}
      onSwitch={() => {
        onClose()
        onOpenPrivacyDoc()
      }}
    />
  )
}

/** PRIVACY & POLICY — thirty articles, document modal. */
export function PrivacyModal({
  open,
  onClose,
  onOpenTerms,
}: {
  open: boolean
  onClose: () => void
  onOpenTerms: () => void
}) {
  return (
    <LegalOverlay
      open={open}
      onClose={onClose}
      doc="privacy"
      title="[PRIVACY & POLICY]"
      articles={PRIVACY_ARTICLES}
      onSwitch={() => {
        onClose()
        onOpenTerms()
      }}
    />
  )
}

/* ═══════════════════════ END OF LIFE ═══════════════════════ */

// Owner-ordered sunset gate: replaces the ENTIRE application on every
// surface — no exit, no dismissal, no acknowledge flow, no reopen
// control. Just the message and the project epitaph. Reverting is a
// single constant flip (SUNSET_EOL in src/app/page.tsx).

export function FinalGoodbyeOverlay() {
  return (
    <main
      aria-label="UCXP Messenger — end of life notice"
      style={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '48px 24px',
        textAlign: 'center',
        background: 'linear-gradient(180deg, #f5f9fe 0%, #e9eff8 100%)',
      }}
    >
      <div style={{ width: '100%', maxWidth: 640 }}>
        <p
          className="animate-pulse"
          style={{
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: '0.42em',
            textTransform: 'uppercase',
            color: 'var(--red)',
            margin: 0,
          }}
        >
          END OF LIFE
        </p>

        <h1
          style={{
            marginTop: 28,
            fontSize: 'clamp(20px, 4vw, 28px)',
            fontWeight: 800,
            letterSpacing: '-0.01em',
            lineHeight: 1.25,
            color: 'var(--ink)',
            margin: 0,
          }}
        >
          WE ARE SUNSETTING UCXP MESSENGER ON 30-11-2026.
        </h1>

        <div
          aria-hidden
          style={{
            width: 64,
            height: 2,
            borderRadius: 2,
            background: 'rgba(24, 35, 47, 0.14)',
            margin: '38px auto',
          }}
        />

        <p
          style={{
            fontSize: 13,
            letterSpacing: '0.3em',
            color: 'var(--muted)',
            margin: 0,
          }}
        >
          2019–2026. UCXP Project.
        </p>
      </div>
    </main>
  )
}
