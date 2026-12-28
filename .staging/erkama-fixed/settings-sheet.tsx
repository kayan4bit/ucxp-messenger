'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Settings sheet.
// Profile / Appearance (40 themes + sounds + calls) / Privacy /
// Security (monitor + key shield + verify) / Sessions / Glyph Lab /
// Legal / Danger. Every control is wired to the store or the API.
// ─────────────────────────────────────────────────────────────

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import { Camera, Mic, Video, BellRing, Upload, Play, Trash2, Database } from 'lucide-react'
import { api } from '@/lib/api'
import { useErkama } from '@/lib/store'
import { canonicalJWK } from '@/lib/e2ee/core'
import { formatBytes } from '@/lib/e2ee/file-crypto'
import {
  SOUND_CATALOG,
  clearCustomRingtone,
  getCustomRingtoneMeta,
  importCustomRingtone,
  playSound,
  restoreCustomRingtone,
  type CustomRingtoneMeta,
} from '@/lib/sound'
import { ThemePicker } from '@/components/ucxp/theme-picker'
import { E2eeSelfTest } from '@/components/ucxp/e2ee-self-test'
import { DurabilityPanel } from '@/components/ucxp/durability-panel'
import {
  DEFAULT_SETTINGS,
  type GlyphPattern,
  type MyDataDTO,
  type PublicUser,
  type SessionDTO,
} from '@/lib/contracts'
import {
  DotRule,
  DotSwitch,
  ErAvatar,
  ErkBadge,
  ErkButton,
  ErkInput,
  ErModal,
  ErkSectionTitle,
  ErkSettingRow,
  NDotText,
} from '@/components/ucxp/primitives'

const SECTIONS = [
  { id: 'profile', label: 'PROFILE' },
  { id: 'mydata', label: 'MY DATA' },
  { id: 'appearance', label: 'APPEARANCE' },
  { id: 'privacy', label: 'PRIVACY' },
  { id: 'security', label: 'SECURITY' },
  { id: 'sessions', label: 'SESSIONS' },
  { id: 'glyph', label: 'GLYPH LAB' },
  { id: 'legal', label: 'LEGAL' },
  { id: 'danger', label: 'DANGER' },
] as const

type SectionId = (typeof SECTIONS)[number]['id']

const ACCENTS = ['#D71921', '#FFFFFF', '#22C55E', '#EAB308', '#F97316', '#EC4899']

/** Downscale any image file to a compact JPEG data URL (≤ ~60 KB at 256px) —
 *  profile pictures stay small enough to ship in every PublicUser payload. */
async function resizeImageToDataUrl(file: File, px: number): Promise<string | null> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('DECODE_FAILED'))
      el.src = url
    })
    const canvas = document.createElement('canvas')
    // cover-crop square from the center
    const side = Math.min(img.width, img.height)
    const sx = (img.width - side) / 2
    const sy = (img.height - side) / 2
    canvas.width = px
    canvas.height = px
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, sx, sy, side, side, 0, 0, px, px)
    return canvas.toDataURL('image/jpeg', 0.82)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Tiny key/value row for the My Data panel. */
function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="shrink-0 text-erk-dim">{k}</span>
      <span className={`min-w-0 truncate text-right text-erk ${mono ? 'font-mono text-[11px]' : 'font-semibold'}`}>
        {v}
      </span>
    </div>
  )
}

const TTL_OPTIONS: Array<{ label: string; value: number }> = [
  { label: 'OFF', value: 0 },
  { label: '30S', value: 30 },
  { label: '1M', value: 60 },
  { label: '5M', value: 300 },
]

/** Rough device fingerprint from the session user-agent string. */
function deviceLabel(ua: string | null): string {
  if (!ua) return 'DESKTOP AGENT'
  if (ua.includes('Mobile')) return 'MOBILE DEVICE'
  if (ua.includes('Chrome')) return 'CHROME'
  if (ua.includes('Firefox')) return 'FIREFOX'
  if (ua.includes('Safari')) return 'SAFARI'
  return 'DESKTOP AGENT'
}

// ── Device permissions (Web Audio calls + alerts) ────────────

type PermState = 'granted' | 'denied' | 'prompt' | 'unsupported' | 'unknown'
type PermKind = 'microphone' | 'camera' | 'notifications'

const PERM_LABELS: Record<PermKind, { label: string; blurb: string }> = {
  microphone: {
    label: 'MICROPHONE',
    blurb: 'Voice in encrypted calls — requested at call time if not granted',
  },
  camera: {
    label: 'CAMERA',
    blurb: 'Video in encrypted calls (HD / UHD) — requested at call time if not granted',
  },
  notifications: {
    label: 'NOTIFICATIONS',
    blurb: 'Desktop alerts for incoming calls + background messages',
  },
}

async function queryPermission(kind: PermKind): Promise<PermState> {
  if (typeof window === 'undefined') return 'unsupported'
  if (kind === 'notifications' && !('Notification' in window)) return 'unsupported'
  try {
    const s = await navigator.permissions.query({ name: kind } as PermissionDescriptor)
    return s.state as PermState
  } catch {
    // Firefox refuses microphone/camera names — unknown → probe on request
    if (kind === 'notifications' && 'Notification' in window) {
      return Notification.permission as PermState
    }
    return 'unknown'
  }
}

/** Probe with a real getUserMedia — the browser itself asks the user. */
async function requestDevicePermission(kind: PermKind): Promise<PermState> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unsupported'
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia(
      kind === 'microphone' ? { audio: true } : { video: true },
    )
    for (const t of stream.getTracks()) t.stop() // probe only — release instantly
    return 'granted'
  } catch (err) {
    const name = (err as DOMException)?.name
    if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
    // No device present ≠ permission refused — the grant itself is fine
    if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError') {
      return 'granted'
    }
    return 'unknown'
  }
}

function PermChip({ state }: { state: PermState }) {
  const tone =
    state === 'granted'
      ? 'border-emerald-500/60 text-emerald-400'
      : state === 'denied'
        ? 'border-erk-red/70 text-erk-red'
        : 'border-white/25 text-white/50'
  const label =
    state === 'granted'
      ? 'GRANTED'
      : state === 'denied'
        ? 'DENIED'
        : state === 'prompt'
          ? 'NOT ASKED'
          : state === 'unsupported'
            ? 'UNSUPPORTED'
            : 'UNKNOWN'
  return (
    <span
      className={`font-ndot border px-1.5 py-0.5 text-[8px] tracking-[0.14em] ${tone}`}
    >
      {`[${label}]`}
    </span>
  )
}

/** One device-permission row: live status + request action. */
function PermRow({ kind }: { kind: PermKind }) {
  const [state, setState] = useState<PermState>('unknown')
  const [busy, setBusy] = useState(false)
  const pushToast = useErkama((s) => s.pushToast)

  const refresh = useCallback(() => {
    void queryPermission(kind).then(setState)
  }, [kind])

  useEffect(() => {
    refresh()
  }, [refresh])

  const request = async () => {
    setBusy(true)
    try {
      if (kind === 'notifications') {
        if (!('Notification' in window)) {
          setState('unsupported')
        } else {
          const res = await Notification.requestPermission()
          setState(res as PermState)
          if (res === 'granted') {
            new Notification('UCXP MESSENGER', {
              body: 'NOTIFICATIONS ARMED — CALLS + SIGNALS WILL REACH YOU',
              silent: true,
            })
          }
        }
      } else {
        const res = await requestDevicePermission(kind)
        setState(res)
        if (res === 'denied') {
          pushToast('error', `${PERM_LABELS[kind].label} BLOCKED — ENABLE IT IN THE BROWSER SITE SETTINGS`)
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const Icon = kind === 'microphone' ? Mic : kind === 'camera' ? Video : BellRing
  const actionable = state !== 'granted' && state !== 'unsupported'

  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon size={15} className="mt-0.5 shrink-0 text-white/60" aria-hidden />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <NDotText className="text-[10px] tracking-[0.16em] text-white" weight={700}>
              {PERM_LABELS[kind].label}
            </NDotText>
            <PermChip state={state} />
          </div>
          <p className="mt-1 text-[11px] leading-snug text-white/45">{PERM_LABELS[kind].blurb}</p>
        </div>
      </div>
      {actionable ? (
        <button
          type="button"
          onClick={() => void request()}
          disabled={busy}
          className="font-ndot h-7 shrink-0 border border-white/40 px-2.5 text-[9px] tracking-[0.14em] text-white transition-colors hover:border-white hover:bg-white/10 disabled:opacity-40"
        >
          {busy ? '…' : state === 'denied' ? 'RETRY' : 'REQUEST'}
        </button>
      ) : null}
    </div>
  )
}

/** Custom ringtone importer — Web Audio decode, device-local storage. */
function CustomRingtoneRow({
  meta,
  onMetaChange,
}: {
  meta: CustomRingtoneMeta | null
  onMetaChange: (m: CustomRingtoneMeta | null) => void
}) {
  const [busy, setBusy] = useState(false)
  const pushToast = useErkama((s) => s.pushToast)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-importing the same file
    if (!file) return
    setBusy(true)
    try {
      const m = await importCustomRingtone(file)
      onMetaChange(m)
      pushToast('ok', `CUSTOM RINGTONE LOADED :: ${m.name.toUpperCase()}`)
      playSound('custom', { volume: 0.6 })
    } catch (err) {
      const code = (err as Error)?.message as
        | 'TOO_LARGE'
        | 'UNSUPPORTED_AUDIO'
        | 'STORAGE_FULL'
        | 'AUDIO_UNAVAILABLE'
        | 'READ_FAILED'
      const msg =
        code === 'TOO_LARGE'
          ? 'AUDIO FILE TOO LARGE — MAX 3MB'
          : code === 'UNSUPPORTED_AUDIO'
            ? 'BROWSER CANNOT DECODE THIS AUDIO FORMAT'
            : code === 'STORAGE_FULL'
              ? 'DEVICE STORAGE FULL — REMOVE SOMETHING FIRST'
              : 'COULD NOT LOAD AUDIO'
      pushToast('error', msg)
    } finally {
      setBusy(false)
    }
  }

  const remove = () => {
    clearCustomRingtone()
    onMetaChange(null)
    pushToast('info', 'CUSTOM RINGTONE REMOVED')
  }

  return (
    <div className="py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <NDotText className="text-[10px] tracking-[0.16em] text-white" weight={700}>
            CUSTOM RINGTONE
          </NDotText>
          <p className="mt-1 text-[11px] leading-snug text-white/45">
            Upload your own audio (max 3MB). Decoded with the Web Audio API and stored ONLY on this
            device — never uploaded to any server.
          </p>
          {meta ? (
            <p className="font-ndot mt-1.5 text-[9px] tracking-[0.12em] text-white/60">
              [LOADED :: {meta.name} · {meta.durationSec.toFixed(1)}S]
            </p>
          ) : (
            <p className="font-ndot mt-1.5 text-[9px] tracking-[0.12em] text-white/35">
              [NO CUSTOM RINGTONE ON THIS DEVICE]
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <input
            ref={inputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => void onFile(e)}
            aria-hidden
            tabIndex={-1}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="font-ndot flex h-7 items-center gap-1.5 border border-white/40 px-2.5 text-[9px] tracking-[0.14em] text-white transition-colors hover:border-white hover:bg-white/10 disabled:opacity-40"
          >
            <Upload size={11} aria-hidden />
            {busy ? 'LOADING…' : 'IMPORT'}
          </button>
          {meta ? (
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => playSound('custom', { volume: 0.7 })}
                title="Preview custom ringtone"
                aria-label="Preview custom ringtone"
                className="flex h-7 w-7 items-center justify-center border border-white/40 text-white/70 transition-colors hover:border-white hover:text-white"
              >
                <Play size={11} aria-hidden />
              </button>
              <button
                type="button"
                onClick={remove}
                title="Remove custom ringtone"
                aria-label="Remove custom ringtone"
                className="flex h-7 w-7 items-center justify-center border border-erk-red/60 text-erk-red transition-colors hover:bg-erk-red/15"
              >
                <Trash2 size={11} aria-hidden />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export default function SettingsSheet({
  open,
  onClose,
  onVerifyUser,
  onOpenMonitor,
  onOpenKeyShield,
  onOpenTerms,
  onOpenPrivacy,
}: {
  open: boolean
  onClose: () => void
  onVerifyUser: (userId: string) => void
  onOpenMonitor: () => void
  onOpenKeyShield: () => void
  onOpenTerms: () => void
  onOpenPrivacy: () => void
}) {
  return (
    <ErModal open={open} onClose={onClose} width="max-w-lg">
      {open ? (
        <SettingsBody
          onClose={onClose}
          onVerifyUser={onVerifyUser}
          onOpenMonitor={onOpenMonitor}
          onOpenKeyShield={onOpenKeyShield}
          onOpenTerms={onOpenTerms}
          onOpenPrivacy={onOpenPrivacy}
        />
      ) : null}
    </ErModal>
  )
}

function SettingsBody({
  onClose,
  onVerifyUser,
  onOpenMonitor,
  onOpenKeyShield,
  onOpenTerms,
  onOpenPrivacy,
}: {
  onClose: () => void
  onVerifyUser: (userId: string) => void
  onOpenMonitor: () => void
  onOpenKeyShield: () => void
  onOpenTerms: () => void
  onOpenPrivacy: () => void
}) {
  const me = useErkama((s) => s.me)
  const conversations = useErkama((s) => s.conversations)
  const verified = useErkama((s) => s.verified)
  const updateSettings = useErkama((s) => s.updateSettings)
  const updateProfile = useErkama((s) => s.updateProfile)
  const logout = useErkama((s) => s.logout)
  const panicWipe = useErkama((s) => s.panicWipe)
  const triggerGlyph = useErkama((s) => s.triggerGlyph)
  const pushToast = useErkama((s) => s.pushToast)

  const [section, setSection] = useState<SectionId>('profile')

  // ── profile form ──
  const [displayName, setDisplayName] = useState(me?.displayName ?? '')
  const [username, setUsername] = useState(me?.username ?? '')
  const [bio, setBio] = useState(me?.bio ?? '')
  const [accent, setAccent] = useState(me?.accent ?? '#D71921')
  const [savingProfile, setSavingProfile] = useState(false)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const avatarInputRef = useRef<HTMLInputElement | null>(null)

  // ── my data (live DB pull) ──
  const [myData, setMyData] = useState<MyDataDTO | null>(null)
  const [myDataLoading, setMyDataLoading] = useState(false)

  // ── security ──
  const [thumbprint, setThumbprint] = useState<string | null>(null)

  // ── sessions ──
  const [sessions, setSessions] = useState<SessionDTO[] | null>(null)
  const [sessionsLoading, setSessionsLoading] = useState(true)
  const [sessionsBusy, setSessionsBusy] = useState<string | null>(null)

  // ── glyph lab ──
  const [labPattern, setLabPattern] = useState<GlyphPattern>('pulse')
  const [labPlay, setLabPlay] = useState(0)

  // ── danger ──
  const [wipeArmed, setWipeArmed] = useState(false)
  const wipeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // ── custom ringtone (reactive meta — module state is not a store) ──
  const [customRingtoneMeta, setCustomRingtoneMeta] = useState<CustomRingtoneMeta | null>(null)

  const settings = me?.settings ?? DEFAULT_SETTINGS

  useEffect(() => {
    return () => {
      if (wipeTimer.current) clearTimeout(wipeTimer.current)
    }
  }, [])

  // Restore the device-local custom ringtone once the sheet body mounts.
  useEffect(() => {
    void restoreCustomRingtone().then((m) => setCustomRingtoneMeta((cur) => cur ?? m))
  }, [])

  // Identity thumbprint: SHA-256 hex over the canonical public identity JWK.
  useEffect(() => {
    if (!me) return
    let cancelled = false
    const canonical = canonicalJWK(me.publicIdentityKey)
    crypto.subtle
      .digest('SHA-256', new TextEncoder().encode(canonical))
      .then((buf) => {
        if (cancelled) return
        const hex = Array.from(new Uint8Array(buf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
        setThumbprint(hex.slice(0, 32).toUpperCase())
      })
      .catch(() => {
        if (!cancelled) setThumbprint(null)
      })
    return () => {
      cancelled = true
    }
  }, [me])

  // Unique peers across all conversations (self excluded).
  const peers = useMemo(() => {
    if (!me) return []
    const map = new Map<string, PublicUser>()
    for (const c of conversations) {
      for (const m of c.members) {
        if (m.id !== me.id && !map.has(m.id)) map.set(m.id, m)
      }
    }
    return Array.from(map.values())
  }, [conversations, me])

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true)
    try {
      setSessions(await api.sessions())
    } catch {
      pushToast('error', 'FAILED TO LOAD SESSIONS')
    } finally {
      setSessionsLoading(false)
    }
  }, [pushToast])

  useEffect(() => {
    void loadSessions()
  }, [loadSessions])

  const saveProfile = async () => {
    if (!displayName.trim()) return
    setSavingProfile(true)
    const handle = username.trim().toLowerCase().replace(/^@/, '')
    await updateProfile({
      displayName: displayName.trim(),
      bio: bio.trim() === '' ? null : bio,
      accent,
      ...(handle && handle !== me?.username ? { username: handle } : {}),
    })
    setSavingProfile(false)
  }

  // ── PROFILE PICTURE — pick → downscale to 256×256 JPEG data URL → PATCH ──
  const pickAvatar = (file: File | undefined) => {
    if (!file || avatarBusy) return
    if (!file.type.startsWith('image/')) {
      pushToast('error', 'PROFILE PICTURE MUST BE AN IMAGE')
      return
    }
    if (file.size > 12 * 1024 * 1024) {
      pushToast('error', 'IMAGE TOO LARGE (MAX 12MB BEFORE RESIZE)')
      return
    }
    setAvatarBusy(true)
    void (async () => {
      try {
        const dataUrl = await resizeImageToDataUrl(file, 256)
        if (!dataUrl) throw new Error('RESIZE FAILED')
        await updateProfile({ avatar: dataUrl })
      } catch {
        pushToast('error', 'PROFILE PICTURE UPLOAD FAILED')
      } finally {
        setAvatarBusy(false)
      }
    })()
  }

  // ── MY DATA — live database pull for the signed-in user ──
  const loadMyData = useCallback(async () => {
    setMyDataLoading(true)
    try {
      const { data } = await api.myData()
      setMyData(data)
    } catch {
      pushToast('error', 'FAILED TO PULL YOUR DATA')
    } finally {
      setMyDataLoading(false)
    }
  }, [pushToast])

  useEffect(() => {
    if (section === 'mydata' && !myData) void loadMyData()
  }, [section, myData, loadMyData])

  const revoke = async (id: string) => {
    setSessionsBusy(id)
    try {
      await api.revokeSession(id)
      await loadSessions()
    } catch {
      pushToast('error', 'SESSION REVOKE FAILED')
    } finally {
      setSessionsBusy(null)
    }
  }

  const revokeOthers = async () => {
    setSessionsBusy('others')
    try {
      const { revoked } = await api.revokeOtherSessions()
      pushToast('ok', `REVOKED ${revoked} OTHER SESSION${revoked === 1 ? '' : 'S'}`)
      await loadSessions()
    } catch {
      pushToast('error', 'SESSION REVOKE FAILED')
    } finally {
      setSessionsBusy(null)
    }
  }

  const playGlyph = (p: GlyphPattern) => {
    setLabPattern(p)
    setLabPlay((n) => n + 1)
    triggerGlyph(p)
  }

  const armWipe = () => {
    if (!wipeArmed) {
      setWipeArmed(true)
      if (wipeTimer.current) clearTimeout(wipeTimer.current)
      wipeTimer.current = setTimeout(() => setWipeArmed(false), 4000)
      return
    }
    if (wipeTimer.current) clearTimeout(wipeTimer.current)
    setWipeArmed(false)
    void panicWipe()
  }

  const renderSection = () => {
    switch (section) {
      case 'profile':
        return (
          <div className="space-y-5">
            {/* profile picture — tap to upload, shows the live avatar */}
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                disabled={avatarBusy}
                title="Upload profile picture"
                aria-label="Upload profile picture"
                className="group relative rounded-full transition-transform hover:scale-[1.03] active:scale-95 disabled:opacity-50"
              >
                <ErAvatar
                  name={me?.displayName ?? '?'}
                  accent={accent}
                  avatar={me?.avatar ?? null}
                  size={96}
                />
                <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                  <Camera size={22} className="text-white" />
                </span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={avatarBusy}
                  className="text-[12px] font-semibold text-erk-red transition-opacity hover:opacity-80 disabled:opacity-50"
                >
                  {avatarBusy ? 'Uploading…' : me?.avatar ? 'Change picture' : 'Upload picture'}
                </button>
                {me?.avatar ? (
                  <button
                    type="button"
                    onClick={() => void updateProfile({ avatar: null })}
                    className="text-[12px] font-semibold text-erk-dim transition-colors hover:text-erk-red"
                  >
                    Remove
                  </button>
                ) : null}
              </div>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  pickAvatar(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </div>
            <ErkInput
              label="Display name"
              value={displayName}
              maxLength={32}
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <ErkInput
              label="@username — public handle (email stays hidden)"
              value={username}
              maxLength={24}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
            />
            <p className="text-[12px] text-erk-dim">
              Others discover you by @handle — never by email. Login works with
              either. a–z 0–9 _ · 3–24 chars.
            </p>
            <ErkInput
              label="Bio"
              value={bio}
              maxLength={240}
              onChange={(e) => setBio(e.target.value)}
            />
            <div>
              <NDotText className="mb-1.5 block text-[11px] font-semibold text-erk-dim">
                Accent color
              </NDotText>
              <div className="flex flex-wrap gap-2">
                {ACCENTS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={'Accent ' + c}
                    onClick={() => setAccent(c)}
                    className="relative h-7 w-7 rounded-full transition-transform hover:scale-110"
                    style={{ backgroundColor: c }}
                  >
                    {accent === c ? (
                      <span className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-1 ring-black/60" />
                    ) : null}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[12px] text-erk-dim">
                Your accent colors your bubbles and name across chats.
              </p>
            </div>
            <ErkButton
              variant="primary"
              loading={savingProfile}
              disabled={!displayName.trim()}
              onClick={() => void saveProfile()}
            >
              Save profile
            </ErkButton>
          </div>
        )

      case 'mydata':
        return (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <Database size={20} className="text-erk-red" />
              <div>
                <NDotText className="text-[15px] font-bold" weight={700}>
                  Your place in the database
                </NDotText>
                <p className="text-[12px] text-erk-dim">
                  A live pull from the server — every row is yours and survives every update.
                </p>
              </div>
            </div>
            <ErkButton size="sm" variant="ghost" loading={myDataLoading} onClick={() => void loadMyData()}>
              Refresh from database
            </ErkButton>
            {myData ? (
              <div className="space-y-3">
                <div className="rounded-2xl border border-erk-line bg-erk/6 p-4">
                  <NDotText className="text-[11px] font-semibold text-erk-dim">Account row</NDotText>
                  <div className="mt-2 space-y-1.5 text-[13px]">
                    <Row k="Name" v={myData.account.displayName} />
                    <Row k="@handle" v={myData.account.username ? `@${myData.account.username}` : '—'} />
                    <Row k="User id" v={myData.account.id.slice(0, 14) + '…'} mono />
                    <Row k="Registered" v={format(new Date(myData.account.createdAt), 'dd MMM yyyy, HH:mm')} />
                    <Row k="Profile picture" v={myData.account.hasAvatar ? 'Set' : 'None'} />
                  </div>
                </div>
                <div className="rounded-2xl border border-erk-line bg-erk/6 p-4">
                  <NDotText className="text-[11px] font-semibold text-erk-dim">Your data — live counts</NDotText>
                  <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[13px]">
                    <Row k="Chats" v={String(myData.counts.conversations)} />
                    <Row k="Direct chats" v={String(myData.counts.direct)} />
                    <Row k="Groups" v={String(myData.counts.groups)} />
                    <Row k="Messages sent" v={String(myData.counts.messagesSent)} />
                    <Row k="Files & photos" v={String(myData.counts.mediaAssets)} />
                    <Row k="Contacts" v={String(myData.counts.contacts)} />
                    <Row k="Devices" v={String(myData.counts.sessions)} />
                    <Row k="Ledger signals" v={String(myData.counts.ledgerEntries)} />
                  </div>
                </div>
                <div className="rounded-2xl border border-erk-line bg-erk/6 p-4">
                  <NDotText className="text-[11px] font-semibold text-erk-dim">Storage footprint</NDotText>
                  <div className="mt-2 space-y-1.5 text-[13px]">
                    <Row k="Inline (DB rows)" v={formatBytes(myData.storage.inlineBytes)} />
                    <Row k="Disk files (5 GB pipeline)" v={String(myData.storage.diskFiles)} />
                    <Row k="Disk bytes" v={formatBytes(myData.storage.diskBytes)} />
                  </div>
                </div>
                <div className="rounded-2xl border border-erk-line bg-erk/6 p-4">
                  <NDotText className="text-[11px] font-semibold text-erk-dim">Durability anchor</NDotText>
                  <div className="mt-2 space-y-1.5 text-[13px]">
                    <Row k="Ledger chain" v={myData.ledger.chainOk ? 'Intact ✓' : 'BROKEN'} />
                    <Row k="Disk snapshot" v={myData.ledger.diskSnapshot ? 'Verified ✓' : 'Missing'} />
                    <Row k="Account status" v={myData.ledger.permanent ? 'Permanent — survives updates' : 'Test artifact'} />
                    {myData.ledger.firstSignalAt ? (
                      <Row k="First signal" v={format(new Date(myData.ledger.firstSignalAt), 'dd MMM yyyy')} />
                    ) : null}
                  </div>
                </div>
              </div>
            ) : myDataLoading ? (
              <p className="py-6 text-center text-[13px] font-semibold text-erk-dim">Pulling your rows…</p>
            ) : (
              <p className="py-6 text-center text-[13px] text-erk-dim">Press refresh to pull your data.</p>
            )}
            <DurabilityPanel />
          </div>
        )

      case 'appearance':
        return (
          <div className="space-y-5">
            <ThemePicker onclose={onClose} />
            <div className="hairline divide-y divide-white/10">
              <ErkSettingRow
                title="NOTIFICATION SOUND"
                description="Web Audio synth — played for incoming signals (custom, no assets)"
              >
                <div className="flex max-w-[240px] flex-wrap justify-end gap-1">
                  {SOUND_CATALOG.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      title={s.blurb}
                      onClick={() => {
                        void updateSettings({ notificationSound: s.id })
                        playSound(s.id)
                      }}
                      className={
                        'font-ndot h-6 border px-1.5 text-[8px] tracking-[0.1em] transition-colors ' +
                        (settings.notificationSound === s.id
                          ? 'border-white bg-white text-black'
                          : 'border-white/25 text-white/60 hover:border-white/60 hover:text-white')
                      }
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </ErkSettingRow>
              <ErkSettingRow
                title="CALL RINGTONE"
                description="Web Audio ring for incoming calls"
              >
                <div className="flex max-w-[240px] flex-wrap justify-end gap-1">
                  {SOUND_CATALOG.map((s) => {
                    // CUSTOM is only selectable when a ringtone is loaded
                    const customAvailable = s.id === 'custom' ? !!customRingtoneMeta : true
                    return (
                      <button
                        key={s.id}
                        type="button"
                        title={s.blurb}
                        disabled={!customAvailable}
                        onClick={() => {
                          void updateSettings({ ringtone: s.id })
                          playSound(s.id)
                        }}
                        className={
                          'font-ndot h-6 border px-1.5 text-[8px] tracking-[0.1em] transition-colors disabled:cursor-not-allowed disabled:opacity-30 ' +
                          (settings.ringtone === s.id
                            ? 'border-white bg-white text-black'
                            : 'border-white/25 text-white/60 hover:border-white/60 hover:text-white')
                        }
                      >
                        {s.label}
                      </button>
                    )
                  })}
                </div>
              </ErkSettingRow>
              <CustomRingtoneRow
                meta={customRingtoneMeta}
                onMetaChange={setCustomRingtoneMeta}
              />
              <ErkSettingRow
                title="DEVICE PERMISSIONS"
                description="What this browser may access for encrypted calls + alerts"
              >
                <span className="font-ndot text-[8px] tracking-[0.14em] text-white/35">
                  [MIC · CAM · NOTIFY]
                </span>
              </ErkSettingRow>
              <div className="px-4 py-1">
                <PermRow kind="microphone" />
                <DotRule className="my-1" />
                <PermRow kind="camera" />
                <DotRule className="my-1" />
                <PermRow kind="notifications" />
              </div>
              <ErkSettingRow
                title="BACKGROUND ALERTS"
                description="Sound + desktop notification when the tab is hidden"
              >
                <DotSwitch
                  checked={settings.backgroundAlerts}
                  onChange={(v) => void updateSettings({ backgroundAlerts: v })}
                  label="Background alerts"
                />
              </ErkSettingRow>
              <ErkSettingRow
                title="CALL QUALITY"
                description="WebRTC send profile — HD / UHD"
              >
                <div className="flex gap-1">
                  {(['720p', '1080p', '2160p'] as const).map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void updateSettings({ callQuality: q })}
                      className={
                        'font-ndot h-6 border px-2 text-[9px] tracking-[0.12em] transition-colors ' +
                        (settings.callQuality === q
                          ? 'border-white bg-white text-black'
                          : 'border-white/25 text-white/60 hover:border-white/60 hover:text-white')
                      }
                    >
                      {q === '1080p' ? 'HD' : q === '2160p' ? 'UHD' : q}
                    </button>
                  ))}
                </div>
              </ErkSettingRow>
              <ErkSettingRow
                title="IP SHIELD"
                description="Hide emails behind handles, strip raw-IP call candidates, no IP logging"
              >
                <DotSwitch
                  checked={settings.ipShield}
                  onChange={(v) => void updateSettings({ ipShield: v })}
                  label="IP shield"
                />
              </ErkSettingRow>
            </div>
          </div>
        )

      case 'privacy':
        return (
          <div className="hairline divide-y divide-white/10">
            <ErkSettingRow
              title="READ RECEIPTS"
              description="Broadcast when you read signals"
            >
              <DotSwitch
                checked={settings.readReceipts}
                onChange={(v) => void updateSettings({ readReceipts: v })}
                label="Read receipts"
              />
            </ErkSettingRow>
            <ErkSettingRow
              title="TYPING INDICATOR"
              description="Broadcast while composing"
            >
              <DotSwitch
                checked={settings.typingIndicators}
                onChange={(v) => void updateSettings({ typingIndicators: v })}
                label="Typing indicator"
              />
            </ErkSettingRow>
            <ErkSettingRow
              title="PRESENCE"
              description="Show online state of others"
            >
              <DotSwitch
                checked={settings.presence}
                onChange={(v) => void updateSettings({ presence: v })}
                label="Presence"
              />
            </ErkSettingRow>
            <ErkSettingRow
              title="CIPHERSCOPE"
              description="Expose the live ciphertext inspector"
            >
              <DotSwitch
                checked={settings.cipherScope}
                onChange={(v) => void updateSettings({ cipherScope: v })}
                label="Cipherscope"
              />
            </ErkSettingRow>
            <ErkSettingRow
              title="SELF-DESTRUCT DEFAULT"
              description="Default lifetime applied to outgoing signals."
            >
              <div className="flex gap-1">
                {TTL_OPTIONS.map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    onClick={() => void updateSettings({ defaultTtl: o.value })}
                    className={
                      'font-ndot h-6 border px-2 text-[9px] tracking-[0.12em] transition-colors ' +
                      (settings.defaultTtl === o.value
                        ? 'border-white bg-white text-black'
                        : 'border-white/25 text-white/60 hover:border-white/60 hover:text-white')
                    }
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </ErkSettingRow>
          </div>
        )

      case 'security':
        return (
          <div className="space-y-5">
            <div className="hairline divide-y divide-white/10">
              <ErkSettingRow
                title="SECURITY MONITOR"
                description="Live shield state, auto-lockdown, real HIBP breach intel, event log"
              >
                <ErkButton size="sm" variant="ghost" onClick={onOpenMonitor}>
                  OPEN MONITOR
                </ErkButton>
              </ErkSettingRow>
              <ErkSettingRow
                title="KEY SHIELD — E2EE KEYS"
                description="Rotate keys, passphrase-sealed backups, .ucxpbak download/restore"
              >
                <ErkButton size="sm" variant="ghost" onClick={onOpenKeyShield}>
                  OPEN KEY SHIELD
                </ErkButton>
              </ErkSettingRow>
            </div>
            <DurabilityPanel />
            <div>
              <ErkSectionTitle>IDENTITY KEY FINGERPRINT (SHA-256)</ErkSectionTitle>
              <div className="hairline bg-white/[0.03] px-4 py-3">
                <p className="break-all font-mono text-[11px] tracking-[0.18em] text-white">
                  {thumbprint ? thumbprint.replace(/(.{4})/g, '$1 ').trim() : 'COMPUTING…'}
                </p>
                <p className="mt-1 font-ndot text-[9px] text-white/35">
                  FIRST 128 BITS OF YOUR PUBLIC IDENTITY DIGEST
                </p>
              </div>
            </div>
            <div>
              <ErkSectionTitle>E2EE PROOF LAB</ErkSectionTitle>
              <E2eeSelfTest />
            </div>
            <div>
              <ErkSectionTitle>PEER VERIFICATIONS</ErkSectionTitle>
              {peers.length === 0 ? (
                <p className="py-6 text-center font-ndot text-[10px] tracking-[0.14em] text-white/30">
                  NO PEERS YET — START A CONVERSATION FIRST
                </p>
              ) : (
                <div className="hairline divide-y divide-white/10">
                  {peers.map((p) => (
                    <div key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                      <ErAvatar name={p.displayName} accent={p.accent} size={28} />
                      <span className="min-w-0 flex-1 truncate text-[13px] text-white">
                        {p.displayName}
                      </span>
                      {verified[p.id] ? (
                        <ErkBadge tone="white">[VERIFIED]</ErkBadge>
                      ) : (
                        <ErkBadge tone="dim">[UNVERIFIED]</ErkBadge>
                      )}
                      <ErkButton size="sm" variant="ghost" onClick={() => onVerifyUser(p.id)}>
                        {verified[p.id] ? 'RE-VERIFY' : 'VERIFY'}
                      </ErkButton>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )

      case 'sessions':
        return (
          <div className="space-y-3">
            {sessionsLoading && !sessions ? (
              <div className="flex items-center justify-center gap-2 py-8">
                <span className="erk-blink font-ndot text-[10px] tracking-[0.14em] text-white/50">
                  LOADING SESSIONS…
                </span>
              </div>
            ) : (
              <div className="hairline divide-y divide-white/10">
                {(sessions ?? []).map((s) => (
                  <div key={s.id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <NDotText className="block text-[10px] text-white" weight={700}>
                        {deviceLabel(s.userAgent)}
                      </NDotText>
                      <span className="font-ndot text-[9px] text-white/40">
                        {format(new Date(s.createdAt), 'dd MMM yyyy HH:mm')}
                      </span>
                    </div>
                    {s.current ? (
                      <ErkBadge tone="white">[THIS DEVICE]</ErkBadge>
                    ) : (
                      <ErkButton
                        size="sm"
                        variant="ghost"
                        loading={sessionsBusy === s.id}
                        onClick={() => void revoke(s.id)}
                      >
                        REVOKE
                      </ErkButton>
                    )}
                  </div>
                ))}
                {(sessions ?? []).length === 0 ? (
                  <p className="py-6 text-center font-ndot text-[10px] text-white/30">
                    NO SESSIONS
                  </p>
                ) : null}
              </div>
            )}
            <ErkButton
              variant="ghost"
              className="w-full"
              loading={sessionsBusy === 'others'}
              onClick={() => void revokeOthers()}
            >
              REVOKE ALL OTHER SESSIONS
            </ErkButton>
          </div>
        )

      case 'glyph':
        return (
          <div className="space-y-4">
            <p className="text-[12px] leading-relaxed text-white/50">
              Nothing Glyph simulation — back-panel light patterns for encrypted events.
            </p>
            <div className="flex flex-wrap gap-2">
              {(['pulse', 'cylon', 'heartbeat'] as const).map((p) => (
                <ErkButton key={p} size="sm" variant="ghost" onClick={() => playGlyph(p)}>
                  {p}
                </ErkButton>
              ))}
            </div>
            <div className="hairline bg-white/[0.02] p-4">
              <ErkSectionTitle>STRIP PREVIEW</ErkSectionTitle>
              <div key={labPlay} className="flex h-8 items-end gap-1.5">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className={'h-6 w-[3px] rounded-[1px] bg-white glyph-anim-' + labPattern}
                    style={{ animationDelay: `${i * 90}ms` }}
                  />
                ))}
              </div>
            </div>
          </div>
        )

      case 'legal':
        return (
          <div className="space-y-4">
            <p className="text-[12px] leading-relaxed text-white/50">
              UCXP MESSENGER is BETA software — use at your own risk. The Z.ai
              hosting layer may run platform trackers we cannot block; the UCXP
              PROJECT itself collects no data. Passwords are unrecoverable by
              design. Accounts are PERMANENT — they survive updates and removals
              via the durability ledger and can never be deleted.
            </p>
            <div className="hairline divide-y divide-white/10">
              <ErkSettingRow title="TERMS OF SERVICE" description="30 articles — beta terms, at-own-risk">
                <ErkButton size="sm" variant="ghost" onClick={onOpenTerms}>
                  READ
                </ErkButton>
              </ErkSettingRow>
              <ErkSettingRow title="PRIVACY & POLICY" description="30 articles — zero-knowledge, trackers, data rights">
                <ErkButton size="sm" variant="ghost" onClick={onOpenPrivacy}>
                  READ
                </ErkButton>
              </ErkSettingRow>
            </div>
          </div>
        )

      case 'danger':
        return (
          <div className="border-t border-[#D71921]">
            <div className="hairline divide-y divide-white/10">
              <ErkSettingRow
                title="SIGN OUT"
                description="End session. Device vault is cleared."
              >
                <ErkButton variant="ghost" onClick={() => void logout()}>
                  SIGN OUT
                </ErkButton>
              </ErkSettingRow>
              <ErkSettingRow
                tone="red"
                title="DELETE ACCOUNT — DISABLED BY POLICY"
                description="Accounts are PERMANENT on this deployment. The durability ledger preserves your identity across updates and removals."
              >
                <ErkButton variant="ghost" onClick={onOpenKeyShield}>
                  VIEW POLICY
                </ErkButton>
              </ErkSettingRow>
              <ErkSettingRow
                tone="red"
                title="PANIC WIPE"
                description="Purge ALL local keys, vault, sessions and reload. Server ciphertext becomes permanently undecryptable on this device."
              >
                <ErkButton variant="danger" onClick={armWipe}>
                  {wipeArmed ? 'CLICK AGAIN TO CONFIRM' : 'WIPE DEVICE'}
                </ErkButton>
              </ErkSettingRow>
            </div>
          </div>
        )
    }
  }

  return (
    <div>
      {/* header */}
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <NDotText className="text-[13px] tracking-[0.24em]" weight={900}>
            SETTINGS
          </NDotText>
          {me?.username ? (
            <ErkBadge tone="outline">@{me.username}</ErkBadge>
          ) : me?.email ? (
            <ErkBadge tone="outline">@{me.email.split('@')[0]}</ErkBadge>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="flex h-7 w-7 shrink-0 items-center justify-center border border-white/20 text-[12px] text-white/60 transition-colors hover:bg-white/10 hover:text-white"
        >
          ✕
        </button>
      </div>

      {/* mobile tab row */}
      <div className="mb-4 flex gap-1 overflow-x-auto pb-1 sm:hidden">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSection(s.id)}
            className={
              'shrink-0 font-ndot border px-3 py-1.5 text-[9px] tracking-[0.16em] transition-colors ' +
              (section === s.id
                ? 'border-white bg-white text-black'
                : 'border-white/20 text-white/50 hover:text-white')
            }
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="flex gap-5">
        {/* desktop nav column */}
        <nav className="hidden w-40 shrink-0 sm:block" aria-label="Settings sections">
          <div className="flex flex-col gap-1">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSection(s.id)}
                className={
                  'font-ndot px-3 py-2 text-left text-[10px] tracking-[0.18em] transition-colors ' +
                  (section === s.id
                    ? 'bg-white text-black'
                    : 'text-white/50 hover:bg-white/5 hover:text-white')
                }
              >
                {s.label}
              </button>
            ))}
          </div>
        </nav>

        {/* section content */}
        <div className="min-w-0 flex-1">{renderSection()}</div>
      </div>

      {/* about footer */}
      <div className="mt-6">
        <DotRule className="mb-3" />
        <p className="text-center font-ndot text-[9px] tracking-[0.16em] text-white/35">
          UCXP MESSENGER v2.0 BETA — MADE BY THE UCXP PROJECT × GHOST PROJECT — KAYAN ERKAMA
        </p>
      </div>
    </div>
  )
}
