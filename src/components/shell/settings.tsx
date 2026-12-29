'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Settings sheet (Liquid Glass design).
// One scrollable glass modal holding everything the account
// owner can tune: profile (avatar / name / bio / accent),
// account shortcuts (search · QR · link device · owner console),
// privacy toggles, notifications & sound (Web Audio catalog +
// custom ringtone), security (monitor · key shield · identity
// fingerprint · peer verifications), sessions, live data pull,
// legal docs and the danger zone (sign out · delete account ·
// panic wipe). Every control writes the real store or API —
// the logic is preserved verbatim from the previous sheet.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import {
  Camera,
  ChevronRight,
  DatabaseZap,
  FileText,
  Activity,
  KeyRound,
  Lock,
  LogOut,
  MonitorSmartphone,
  Music,
  Play,
  QrCode,
  ScanLine,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useErkama } from '@/lib/store'
import { packVault, type Vault } from '@/lib/e2ee/vault'
import { E2eeSelfTest } from '@/components/ucxp/e2ee-self-test'
import {
  generateRecoveryPhrase,
  isValidRecoveryPhrase,
  normalizePhrase,
  buildRecoveryRegistration,
  duressVerifier,
  newSalt,
} from '@/lib/recovery'
import { generatePQKeyPair, isValidPQPub, isValidPQPriv, type PQPub, type PQPriv } from '@/lib/e2ee/pq'
import { LANGUAGES, useI18n } from '@/lib/i18n'
import { canonicalJWK } from '@/lib/e2ee/core'
import { formatBytes } from '@/lib/e2ee/file-crypto'
import { requestNotificationPermission, showSystemNotification } from '@/lib/notify'
import {
  SOUND_CATALOG,
  clearCustomRingtone,
  importCustomRingtone,
  playSound,
  restoreCustomRingtone,
  type CustomRingtoneMeta,
} from '@/lib/sound'
import { Avatar, Segmented, Toggle } from '@/components/shell/chrome'
import { ThemePicker } from '@/components/ucxp/theme-picker'
import { SystemHealthPanel } from '@/components/ucxp/self-healer'
import { DurabilityPanel } from '@/components/ucxp/durability-panel'
import {
  DEFAULT_SETTINGS,
  type GlyphPattern,
  type MyDataDTO,
  type PublicUser,
  type SessionDTO,
  type SoundId,
} from '@/lib/contracts'

/* ═══════════════════════ constants / helpers ═══════════════════════ */

const ACCENTS = ['#D71921', '#FFFFFF', '#22C55E', '#EAB308', '#F97316', '#EC4899']
const DEFAULT_ACCENT = '#D71921'

const TTL_OPTIONS: Array<{ id: number; label: string }> = [
  { id: 0, label: 'OFF' },
  { id: 30, label: '30S' },
  { id: 60, label: '1M' },
  { id: 300, label: '5M' },
]

const MONO_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

/** Downscale any image file to a compact JPEG data URL (≤ ~60 KB at
 *  256px) — profile pictures stay small enough to ship in every
 *  PublicUser payload. Center cover-crop, exactly like before. */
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

/** Rough device fingerprint from the session user-agent string. */
function deviceLabel(ua: string | null): string {
  if (!ua) return 'Desktop agent'
  if (ua.includes('Mobile')) return 'Mobile device'
  if (ua.includes('Chrome')) return 'Chrome'
  if (ua.includes('Firefox')) return 'Firefox'
  if (ua.includes('Safari')) return 'Safari'
  return 'Desktop agent'
}

function dt(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/* ═══════════════════════ small building blocks ═══════════════════════ */

/** Navigation row — the design system's menu row with chevron. */
function MenuRow({
  icon,
  title,
  sub,
  onClick,
}: {
  icon: React.ReactNode
  title: string
  sub?: string
  onClick: () => void
}) {
  return (
    <button type="button" className="ucxp-menu-row" onClick={onClick}>
      {icon}
      <span className="ucxp-menu-row-main">
        <span className="ucxp-menu-row-title">{title}</span>
        {sub ? <span className="ucxp-menu-row-sub">{sub}</span> : null}
      </span>
      <ChevronRight className="ucxp-chev" aria-hidden />
    </button>
  )
}

/** Tiny key/value row for the "Your data" cards. */
function DataRow({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
      <span style={{ flexShrink: 0, fontSize: 13.5, color: 'var(--muted)' }}>{k}</span>
      <span
        style={{
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          textAlign: 'right',
          fontSize: 14,
          fontWeight: 600,
          color: 'var(--ink)',
          fontFamily: mono ? MONO_STACK : undefined,
        }}
      >
        {v}
      </span>
    </div>
  )
}

/** Stacked settings row (label/sub above, controls below). */
function StackRow({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="ucxp-set-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 10 }}>
      <div className="ucxp-set-row-main" style={{ minWidth: '100%' }}>
        <div className="ucxp-set-row-title">{title}</div>
        {sub ? <div className="ucxp-set-row-sub">{sub}</div> : null}
      </div>
      {children}
    </div>
  )
}

/** Standard toggle row (label left, switch right). */
function ToggleRow({
  title,
  sub,
  on,
  onChange,
}: {
  title: string
  sub: string
  on: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="ucxp-set-row">
      <div className="ucxp-set-row-main">
        <div className="ucxp-set-row-title">{title}</div>
        <div className="ucxp-set-row-sub">{sub}</div>
      </div>
      <Toggle on={on} onChange={onChange} label={title} />
    </div>
  )
}

/** Selection chips (sounds, TTL, languages, glyph patterns). */
function Chips<T extends string | number>({
  value,
  options,
  onPick,
  disabledIds,
}: {
  value: T
  options: Array<{ id: T; label: string; blurb?: string }>
  onPick: (id: T) => void
  disabledIds?: Set<string>
}) {
  return (
    <div className="ucxp-chips" style={{ marginTop: 0, flexWrap: 'wrap' }}>
      {options.map((o) => {
        const key = String(o.id)
        const disabled = disabledIds?.has(key) ?? false
        return (
          <button
            key={key}
            type="button"
            className={`ucxp-chip ${value === o.id ? 'is-active' : ''}`}
            title={o.blurb}
            disabled={disabled}
            style={disabled ? { opacity: 0.35, cursor: 'not-allowed' } : undefined}
            onClick={() => onPick(o.id)}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** CHANGE PASSWORD — personal account (was team-only for months). Verifies the
 *  current password server-side, updates the scrypt2 hash and revokes every
 *  OTHER session; this device stays signed in. */
function PasswordChangeCard() {
  const { t } = useI18n()
  const [cur, setCur] = React.useState('')
  const [next, setNext] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [done, setDone] = React.useState<string | null>(null)
  const [err, setErr] = React.useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const current = cur
    const nextPw = next.trim()
    if (!current || nextPw.length < 10 || busy) return
    setBusy(true)
    setErr(null)
    setDone(null)
    try {
      // VAULT RE-SEAL (ISA2-001): the vault is sealed under the login
      // password — re-pack it under the NEW one so the next sign-in (any
      // device) still opens. One PBKDF2(600k) derivation, then both
      // writes land atomically in the password-change request.
      const vault = useErkama.getState().vault
      const repacked = vault
        ? await packVault(vault.identityPrivJwk, vault.signingPrivJwk, nextPw)
        : undefined
      await api.changeAccountPassword(current, nextPw, repacked)
      setCur('')
      setNext('')
      setDone(t('settings.passwordChanged'))
      useErkama.getState().pushToast('ok', t('settings.passwordChanged'))
    } catch {
      setErr(t('settings.passwordChangeFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ucxp-set-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <div className="ucxp-set-row-main">
        <div className="ucxp-set-row-title">{t('settings.changePassword')}</div>
        <div className="ucxp-set-row-sub">{t('settings.changePasswordHint')}</div>
      </div>
      <form onSubmit={submit} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input
          type="password"
          value={cur}
          onChange={(e) => setCur(e.target.value)}
          placeholder={t('settings.currentPassword')}
          autoComplete="current-password"
          aria-label={t('settings.currentPassword')}
          className="ucxp-input"
          style={{ flex: '1 1 140px' }}
          required
        />
        <input
          type="password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          placeholder={t('settings.newPassword')}
          autoComplete="new-password"
          aria-label={t('settings.newPassword')}
          className="ucxp-input"
          style={{ flex: '1 1 140px' }}
          minLength={10}
          maxLength={128}
          required
        />
        <button type="submit" className="ucxp-chip is-active" disabled={busy || next.trim().length < 10}>
          {busy ? t('common.loading') : t('settings.changePassword')}
        </button>
      </form>
      {done ? <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--green)' }}>{done}</div> : null}
      {err ? <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--red)' }}>{err}</div> : null}
    </div>
  )
}


/** ═════════════════════════════════════════════════════════════
 * RECOVERY KIT CARD — zero-knowledge BIP-39 password reset.
 * Generates the 24-word phrase locally; the server receives ONLY
 * (a) the phrase-sealed key-bundle wrap and (b) a PBKDF2 fingerprint
 * it can verify but never invert. Shown once, never again.
 * ═════════════════════════════════════════════════════════════ */
function RecoveryKitCard() {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  const vault = useErkama((s) => s.vault)
  const pushToast = useErkama((s) => s.pushToast)
  const [phrase, setPhrase] = React.useState<string | null>(null)
  const [savedAt, setSavedAt] = React.useState<string | null>(null)
  const [confirmed, setConfirmed] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [err, setErr] = React.useState<string | null>(null)
  // Re-auth: saving/rotating the recovery kit requires the account password.
  const [pw, setPw] = React.useState('')

  // Existing kit state (best-effort probe — 404-ish states just mean "none").
  React.useEffect(() => {
    let cancelled = false
    if (!me?.username) return
    void api.recoveryStatus(me.username).then((st) => {
      if (!cancelled) setSavedAt(st.hasRecovery ? 'saved' : null)
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [me?.username])

  const generate = async () => {
    if (!vault || !me) return
    if (!pw) {
      setErr(t('vault.password'))
      return
    }
    setBusy(true)
    setErr(null)
    try {
      // 1. Fresh 24-word phrase (BIP-39, 256-bit entropy, checksummed).
      const newPhrase = generateRecoveryPhrase()
      // 2. PQ keypair when the vault lacks one (upgrade-in-place, stored in
      //    the sealed vault + published with the kit).
      const pqKeys =
        isValidPQPub(vault.pqPub) && isValidPQPriv(vault.pqPriv)
          ? { pub: vault.pqPub as PQPub, priv: vault.pqPriv as PQPriv }
          : generatePQKeyPair()
      // 3. Seal the FULL key bundle under the phrase.
      const reg = await buildRecoveryRegistration(newPhrase, {
        v: 2,
        identityPrivJwk: vault.identityPrivJwk,
        signingPrivJwk: vault.signingPrivJwk,
        pqPub: pqKeys.pub,
        pqPriv: pqKeys.priv,
      })
      // 4. Upload wrap + verifier (+ publish the lattice public key).
      await api.saveRecoveryKit({ ...reg, pqPublicKey: JSON.stringify(pqKeys.pub), password: pw })
      // 5. Keep the PQ halves in the local vault so wraps use them now.
      const upgraded: Vault = { ...vault, pqPub: pqKeys.pub, pqPriv: pqKeys.priv }
      useErkama.getState().setVaultLocal(upgraded)
      setSavedAt('saved')
      setPhrase(newPhrase)
      setConfirmed(false)
      setPw('')
    } catch {
      setErr(t('settings.recoveryFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ucxp-set-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <div className="ucxp-set-row-main">
        <div className="ucxp-set-row-title">{t('settings.recoveryKit')}</div>
        <div className="ucxp-set-row-sub">
          {savedAt ? t('settings.recoverySavedAt') + ' · ' + t('settings.recoveryKitHint') : t('settings.recoveryKitHint')}
        </div>
      </div>
      {phrase ? (
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--red)' }}>{t('settings.recoveryWords')}</div>
          <div
            className="ucxp-input"
            style={{ padding: 12, lineHeight: 1.7, wordBreak: 'break-word', fontVariantNumeric: 'tabular-nums' }}
            aria-live="polite"
          >
            {normalizePhrase(phrase)}
          </div>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>{t('settings.recoveryWordsHint')}</div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>{t('settings.recoveryConfirm')}</span>
          </label>
          <button type="button" className="ucxp-chip is-active" disabled={!confirmed} onClick={() => { setPhrase(null); pushToast('ok', t('settings.recoveryDone')) }}>
            {t('common.done')}
          </button>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          <input
            className="ucxp-input"
            type="password"
            autoComplete="current-password"
            placeholder={t('vault.password')}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            style={{ padding: 10 }}
          />
          <button type="button" className="ucxp-chip is-active" disabled={!vault || busy || !pw} onClick={() => void generate()}>
            {busy ? t('common.loading') : savedAt ? t('settings.recoveryRotate') : t('settings.recoveryGenerate')}
          </button>
        </div>
      )}
      {err ? <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--red)' }}>{err}</div> : null}
    </div>
  )
}

/** DURESS PIN CARD — zero-knowledge panic-wipe arming. */
function DuressPinCard() {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  const [pin, setPin] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [armed, setArmed] = React.useState<boolean | null>(null)
  const [err, setErr] = React.useState<string | null>(null)

  const arm = async () => {
    if (!/^\d{4,12}$/.test(pin)) return
    setBusy(true)
    setErr(null)
    try {
      const salt = newSalt()
      const verifier = await duressVerifier(pin, salt)
      const res = await api.duressArm({ verifier, salt })
      setArmed(res.armed)
      setPin('')
    } catch {
      setErr(t('settings.recoveryFailed'))
    } finally {
      setBusy(false)
    }
  }

  const disarm = async () => {
    setBusy(true)
    try {
      const res = await api.duressDisarm()
      setArmed(res.armed)
    } catch {
      setErr(t('settings.recoveryFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ucxp-set-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <div className="ucxp-set-row-main">
        <div className="ucxp-set-row-title">{t('settings.duress')}</div>
        <div className="ucxp-set-row-sub">{t('settings.duressHint')}</div>
      </div>
      {armed ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--green)' }}>{t('settings.duressArmed')}</span>
          <button type="button" className="ucxp-chip" disabled={busy} onClick={() => void disarm()}>
            {t('settings.duressDisarm')}
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => { e.preventDefault(); void arm() }}
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
        >
          <input
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
            placeholder={t('settings.duressPin')}
            aria-label={t('settings.duressPin')}
            className="ucxp-input"
            style={{ flex: '1 1 140px' }}
            autoComplete="off"
            required
          />
          <button type="submit" className="ucxp-chip is-active" disabled={busy || !/^\d{4,12}$/.test(pin)}>
            {busy ? t('common.loading') : t('settings.duressArm')}
          </button>
        </form>
      )}
      {err ? <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--red)' }}>{err}</div> : null}
    </div>
  )
}

/** POST-QUANTUM STATUS CARD — shows hybrid wrap state. */
function PostQuantumCard() {
  const { t } = useI18n()
  const vault = useErkama((s) => s.vault)
  const me = useErkama((s) => s.me)
  const active = !!vault?.pqPub && !!vault?.pqPriv && !!me?.pqPublicKey
  return (
    <div className="ucxp-set-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <div className="ucxp-set-row-main">
        <div className="ucxp-set-row-title">{t('settings.pqUpgrade')}</div>
        <div className="ucxp-set-row-sub">{t('settings.pqUpgradeHint')}</div>
      </div>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: active ? 'var(--green)' : 'var(--muted)' }}>
        {active ? t('settings.pqActive') : t('settings.pqInactive')}
      </div>
    </div>
  )
}

/** Soft status pill (verified / this device / …). */
function Pill({ tone, children }: { tone: 'ok' | 'blue' | 'muted'; children: React.ReactNode }) {
  const color = tone === 'ok' ? 'var(--green)' : tone === 'blue' ? 'var(--blue)' : 'var(--muted)'
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        flexShrink: 0,
        height: 26,
        padding: '0 11px',
        borderRadius: 13,
        fontSize: 12.5,
        fontWeight: 600,
        color,
        background: 'var(--card-strong)',
        boxShadow: 'var(--shadow-card)',
      }}
    >
      {children}
    </span>
  )
}

/** Small quiet text action (Revoke / Verify / Remove). */
function TextAction({
  label,
  onClick,
  tone = 'ink',
  disabled,
  ariaLabel,
}: {
  label: string
  onClick: () => void
  tone?: 'ink' | 'red'
  disabled?: boolean
  ariaLabel?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      style={{
        flexShrink: 0,
        height: 32,
        padding: '0 14px',
        borderRadius: 16,
        border: 0,
        background: 'var(--card-strong)',
        boxShadow: 'var(--shadow-card)',
        color: tone === 'red' ? 'var(--red)' : 'var(--blue)',
        fontSize: 13.5,
        fontWeight: 600,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {label}
    </button>
  )
}

/* ═══════════════════════ delete account ═══════════════════════ */

/** Delete Account — password-confirmed, two-step armed, 3-second
 *  countdown auto-execute (auto-shreds the crypto vault server-side
 *  through the store's deleteAccount action). */
function DeleteAccountCard() {
  const { t } = useI18n()
  const deleteAccount = useErkama((s) => s.deleteAccount)
  const [password, setPassword] = React.useState('')
  const [armed, setArmed] = React.useState(false)
  const [countdown, setCountdown] = React.useState(3)
  const [busy, setBusy] = React.useState(false)
  const [wrong, setWrong] = React.useState(false)
  const cdRef = React.useRef<ReturnType<typeof setInterval> | null>(null)

  const clearTimers = React.useCallback(() => {
    if (cdRef.current) {
      clearInterval(cdRef.current)
      cdRef.current = null
    }
  }, [])

  React.useEffect(() => clearTimers, [clearTimers])

  const execute = React.useCallback(() => {
    if (busy) return
    clearTimers()
    setArmed(false)
    setBusy(true)
    setWrong(false)
    // Store action: server wipe + local vault purge on success; it
    // toasts either way and flips the app to the auth phase.
    void deleteAccount(password).then((ok) => {
      setBusy(false)
      if (!ok) {
        // 401 / failed confirmation — inline wrong-password state.
        setWrong(true)
        setCountdown(3)
      }
    })
  }, [busy, clearTimers, deleteAccount, password])

  // Countdown reached zero while armed → fire automatically.
  React.useEffect(() => {
    if (armed && countdown <= 0) execute()
  }, [armed, countdown, execute])

  const disarm = () => {
    clearTimers()
    setArmed(false)
    setCountdown(3)
  }

  const arm = () => {
    if (armed) {
      execute()
      return
    }
    if (!password || busy) return
    setWrong(false)
    setArmed(true)
    setCountdown(3)
    clearTimers()
    cdRef.current = setInterval(() => {
      setCountdown((n) => (n <= 0 ? 0 : n - 1))
    }, 1000)
  }

  return (
    <div className="ucxp-set-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}>
      <div>
        <div className="ucxp-set-row-title" style={{ color: 'var(--red)' }}>
          {t('delete.title')}
        </div>
        <div className="ucxp-set-row-sub">{t('delete.warning')}</div>
      </div>
      <label className="ucxp-field">
        <span className="ucxp-field-label">{t('delete.password')}</span>
        <input
          className="ucxp-input"
          type="password"
          value={password}
          autoComplete="current-password"
          placeholder="••••••••"
          disabled={busy}
          onChange={(e) => {
            setPassword(e.target.value)
            setWrong(false)
          }}
        />
      </label>
      {wrong ? (
        <div
          role="alert"
          style={{
            borderRadius: 12,
            background: 'rgba(228,72,84,0.1)',
            color: 'var(--red)',
            fontSize: 13.5,
            fontWeight: 600,
            padding: '9px 14px',
          }}
        >
          {t('delete.wrongPassword')}
        </div>
      ) : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <button type="button" className="ucxp-danger-pill" disabled={!password || busy} onClick={arm}>
          {armed ? `${t('delete.confirm')} · ${countdown}` : t('delete.confirm')}
        </button>
        <button
          type="button"
          className="ucxp-ghost-pill"
          disabled={busy && !armed}
          onClick={() => {
            disarm()
            setPassword('')
            setWrong(false)
          }}
        >
          {t('delete.cancel')}
        </button>
      </div>
    </div>
  )
}

/* ═══════════════════════ the sheet ═══════════════════════ */

export default function SettingsSheet({
  open,
  onClose,
  onVerifyUser,
  onOpenMonitor,
  onOpenKeyShield,
  onOpenOwnerConsole,
  onOpenTerms,
  onOpenPrivacyDoc,
  onOpenMyQr,
  onOpenContactScan,
  onOpenLinkScan,
  onOpenSearch,
}: {
  open: boolean
  onClose: () => void
  onVerifyUser: (userId: string) => void
  onOpenMonitor: () => void
  onOpenKeyShield: () => void
  onOpenOwnerConsole: () => void
  onOpenTerms: () => void
  onOpenPrivacyDoc: () => void
  onOpenMyQr: () => void
  onOpenContactScan: () => void
  onOpenLinkScan: () => void
  onOpenSearch: () => void
}) {
  const { t } = useI18n()

  // Escape closes the sheet (same pattern as the search modal).
  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const [themesOpen, setThemesOpen] = React.useState(false)

  if (!open) return null

  return (
    <div
      className="ucxp-modal-root"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {themesOpen ? (
        <ThemePicker onClose={() => setThemesOpen(false)} />
      ) : null}
      <div className="ucxp-modal" role="dialog" aria-modal="true" aria-label={t('common.settings')} style={{ maxWidth: 560 }}>
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title">{t('common.settings')}</h2>
          <button type="button" className="ucxp-modal-close" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body ucxp-scroll">
          <SettingsBody
            onVerifyUser={onVerifyUser}
            onOpenThemes={() => setThemesOpen(true)}
            onOpenMonitor={onOpenMonitor}
            onOpenKeyShield={onOpenKeyShield}
            onOpenOwnerConsole={onOpenOwnerConsole}
            onOpenTerms={onOpenTerms}
            onOpenPrivacyDoc={onOpenPrivacyDoc}
            onOpenMyQr={onOpenMyQr}
            onOpenContactScan={onOpenContactScan}
            onOpenLinkScan={onOpenLinkScan}
            onOpenSearch={onOpenSearch}
            onClose={onClose}
          />
        </div>
      </div>
    </div>
  )
}

function SettingsBody({
  onVerifyUser,
  onOpenThemes,
  onOpenMonitor,
  onOpenKeyShield,
  onOpenOwnerConsole,
  onOpenTerms,
  onOpenPrivacyDoc,
  onOpenMyQr,
  onOpenContactScan,
  onOpenLinkScan,
  onOpenSearch,
  onClose,
}: {
  onVerifyUser: (userId: string) => void
  onOpenThemes: () => void
  onOpenMonitor: () => void
  onOpenKeyShield: () => void
  onOpenOwnerConsole: () => void
  onOpenTerms: () => void
  onOpenPrivacyDoc: () => void
  onOpenMyQr: () => void
  onOpenContactScan: () => void
  onOpenLinkScan: () => void
  onOpenSearch: () => void
  onClose: () => void
}) {
  const { t, lang, setLang } = useI18n()
  const me = useErkama((s) => s.me)
  const conversations = useErkama((s) => s.conversations)
  const verified = useErkama((s) => s.verified)
  const contacts = useErkama((s) => s.contacts)
  const contactsLoading = useErkama((s) => s.contactsLoading)
  const loadContacts = useErkama((s) => s.loadContacts)
  const removeContact = useErkama((s) => s.removeContact)
  const updateProfile = useErkama((s) => s.updateProfile)
  const updateSettings = useErkama((s) => s.updateSettings)
  const logout = useErkama((s) => s.logout)
  const panicWipe = useErkama((s) => s.panicWipe)
  const triggerGlyph = useErkama((s) => s.triggerGlyph)
  const pushToast = useErkama((s) => s.pushToast)

  // ── profile form ──
  const [displayName, setDisplayName] = React.useState(me?.displayName ?? '')
  const [bio, setBio] = React.useState(me?.bio ?? '')
  const [accent, setAccent] = React.useState(me?.accent ?? DEFAULT_ACCENT)
  const [savingProfile, setSavingProfile] = React.useState(false)
  const [avatarBusy, setAvatarBusy] = React.useState(false)
  const avatarInputRef = React.useRef<HTMLInputElement | null>(null)

  // ── security ──
  const [thumbprint, setThumbprint] = React.useState<string | null>(null)

  // ── sessions ──
  const [sessions, setSessions] = React.useState<SessionDTO[] | null>(null)
  const [healthPanelOpen, setHealthPanelOpen] = React.useState(false)
  const [durabilityPanelOpen, setDurabilityPanelOpen] = React.useState(false)
  const [sessionsLoading, setSessionsLoading] = React.useState(true)

  // ── my data (live DB pull) ──
  const [myData, setMyData] = React.useState<MyDataDTO | null>(null)
  const [myDataLoading, setMyDataLoading] = React.useState(false)

  // ── danger ──
  const [wipeArmed, setWipeArmed] = React.useState(false)
  const wipeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  // ── custom ringtone (reactive meta — module state is not a store) ──
  const [customRingtoneMeta, setCustomRingtoneMeta] = React.useState<CustomRingtoneMeta | null>(null)
  const [ringtoneBusy, setRingtoneBusy] = React.useState(false)
  const ringtoneInputRef = React.useRef<HTMLInputElement | null>(null)

  const settings = me?.settings ?? DEFAULT_SETTINGS

  // PANIC LOCK — close the sheet then re-seal the vault immediately.
  const panicLockNow = () => {
    onClose()
    void useErkama.getState().lockNow()
  }

  // TEST ALERT — real end-to-end check of the system notification stack
  // (permission → SW → notification), with actionable feedback.
  const testNotification = async () => {
    try {
      const perm = await requestNotificationPermission()
      if (perm !== 'granted') {
        pushToast('info', 'ALLOW NOTIFICATIONS IN THE BROWSER PROMPT TO SEE LOCK-SCREEN ALERTS')
        return
      }
      const shown = await showSystemNotification({
        title: 'UCXP — TEST ALERT',
        body: 'THIS IS WHAT AN ENCRYPTED MESSAGE ALERT LOOKS LIKE',
        tag: 'ucxp-test-alert',
        autoCloseMs: 6000,
      })
      pushToast(
        shown ? 'ok' : 'info',
        shown ? 'TEST ALERT DELIVERED' : 'SYSTEM ALERTS UNAVAILABLE HERE — IN-APP ALERTS STILL WORK',
      )
    } catch {
      pushToast('error', 'TEST ALERT FAILED')
    }
  }

  // Owner console — visible ONLY to @ucxp (same check as the old shell).
  const isOwner = me?.isOwner === true

  React.useEffect(() => {
    return () => {
      if (wipeTimer.current) clearTimeout(wipeTimer.current)
    }
  }, [])

  // Restore the device-local custom ringtone once the sheet mounts.
  React.useEffect(() => {
    void restoreCustomRingtone().then((m) => setCustomRingtoneMeta((cur) => cur ?? m))
  }, [])

  // Load the address book + sessions once per open.
  React.useEffect(() => {
    void loadContacts()
  }, [loadContacts])

  const loadSessions = React.useCallback(async () => {
    setSessionsLoading(true)
    try {
      setSessions(await api.sessions())
    } catch {
      pushToast('error', 'Failed to load sessions')
    } finally {
      setSessionsLoading(false)
    }
  }, [pushToast])

  React.useEffect(() => {
    void loadSessions()
  }, [loadSessions])

  // Identity thumbprint: SHA-256 hex over the canonical public identity JWK.
  React.useEffect(() => {
    if (!me) return
    let cancelled = false
    const canonical = canonicalJWK(me.publicIdentityKey)
    crypto.subtle
      .digest('SHA-256', new TextEncoder().encode(canonical))
      .then((buf) => {
        if (cancelled) return
        const hex = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
        setThumbprint(hex.slice(0, 32).toUpperCase())
      })
      .catch(() => {
        if (!cancelled) setThumbprint(null)
      })
    return () => {
      cancelled = true
    }
  }, [me])

  // Unique peers across all conversations (self excluded) for the
  // peer-verification list.
  const peers = React.useMemo(() => {
    if (!me) return []
    const map = new Map<string, PublicUser>()
    for (const c of conversations) {
      for (const m of c.members) {
        if (m.id !== me.id && !map.has(m.id)) map.set(m.id, m)
      }
    }
    return Array.from(map.values())
  }, [conversations, me])

  const loadMyData = React.useCallback(async () => {
    setMyDataLoading(true)
    try {
      const { data } = await api.myData()
      setMyData(data)
    } catch (err) {
      // BUG FIX (user report: "failed to pull data"): a momentary rate limit
      // used to surface as a scary generic failure. Distinguish the causes —
      // and for a 429, retry once silently after a short backoff before
      // ever showing anything.
      const status = err instanceof ApiError ? err.status : 0
      if (status === 429) {
        await new Promise((r) => setTimeout(r, 1500))
        try {
          const { data } = await api.myData()
          setMyData(data)
          return
        } catch {
          /* fall through to the specific toast */
        }
      }
      const detail = status === 401
        ? 'Session expired — sign in again to pull your data.'
        : status === 429
          ? 'Data pull rate-limited — try again in a few seconds.'
          : 'Could not reach the vault right now — try again.'
      pushToast('error', detail)
    } finally {
      setMyDataLoading(false)
    }
  }, [pushToast])

  React.useEffect(() => {
    void loadMyData()
  }, [loadMyData])

  const saveProfile = async () => {
    if (!displayName.trim()) return
    setSavingProfile(true)
    await updateProfile({
      displayName: displayName.trim(),
      bio: bio.trim() === '' ? null : bio,
      accent,
    })
    setSavingProfile(false)
  }

  // ── PROFILE PICTURE — pick → downscale to 256×256 JPEG data URL → PATCH ──
  const pickAvatar = (file: File | undefined) => {
    if (!file || avatarBusy) return
    if (!file.type.startsWith('image/')) {
      pushToast('error', 'Profile picture must be an image')
      return
    }
    if (file.size > 12 * 1024 * 1024) {
      pushToast('error', 'Image too large (max 12 MB before resize)')
      return
    }
    setAvatarBusy(true)
    void (async () => {
      try {
        const dataUrl = await resizeImageToDataUrl(file, 256)
        if (!dataUrl) throw new Error('RESIZE_FAILED')
        await updateProfile({ avatar: dataUrl })
      } catch {
        pushToast('error', 'Profile picture upload failed')
      } finally {
        setAvatarBusy(false)
      }
    })()
  }

  // INSTANT REVOKE — optimistic removal: the row disappears the moment you
  // click (the old code awaited DELETE + a full list reload before clearing
  // the busy state, which users read as "slow"). The DELETE still runs in
  // the background; on failure the authoritative list is re-pulled and the
  // row reappears.
  const revoke = async (id: string) => {
    setSessions((s) => (s ?? []).filter((x) => x.id !== id))
    try {
      await api.revokeSession(id)
      pushToast('ok', 'Session revoked')
    } catch {
      pushToast('error', 'Session revoke failed')
      void loadSessions()
    }
  }

  const revokeOthers = async () => {
    setSessions((s) => (s ?? []).filter((x) => x.current))
    try {
      const { revoked } = await api.revokeOtherSessions()
      pushToast('ok', `Revoked ${revoked} other session${revoked === 1 ? '' : 's'}`)
    } catch {
      pushToast('error', 'Session revoke failed')
      void loadSessions()
    }
  }

  // ── custom ringtone import (Web Audio decode, device-local storage) ──
  const onRingtoneFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-importing the same file
    if (!file) return
    setRingtoneBusy(true)
    try {
      const m = await importCustomRingtone(file)
      setCustomRingtoneMeta(m)
      pushToast('ok', `Custom ringtone loaded: ${m.name}`)
      playSound('custom', { volume: 0.6 })
    } catch (err) {
      const code = (err as Error)?.message
      const msg =
        code === 'TOO_LARGE'
          ? 'Audio file too large — max 3 MB'
          : code === 'UNSUPPORTED_AUDIO'
            ? 'Browser cannot decode this audio format'
            : code === 'STORAGE_FULL'
              ? 'Device storage full — remove something first'
              : 'Could not load audio'
      pushToast('error', msg)
    } finally {
      setRingtoneBusy(false)
    }
  }

  const removeRingtone = () => {
    clearCustomRingtone()
    setCustomRingtoneMeta(null)
    pushToast('info', 'Custom ringtone removed')
  }

  // ── PANIC WIPE — two-step armed, 4s auto-disarm ──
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

  const playGlyph = (p: GlyphPattern) => triggerGlyph(p)

  const pristine =
    displayName.trim() === (me?.displayName ?? '') &&
    bio === (me?.bio ?? '') &&
    accent === (me?.accent ?? DEFAULT_ACCENT)

  return (
    <div className="erk-stagger">
      {/* ═══════════ PROFILE ═══════════ */}
      <section>
        <div className="ucxp-eyebrow is-muted">{t('settings.profile')}</div>
        <div className="ucxp-priv-settings" style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* profile picture — tap to upload, shows the live avatar */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              disabled={avatarBusy}
              title={t('settings.uploadPhoto')}
              aria-label={t('settings.uploadPhoto')}
              className="group relative rounded-full transition-transform hover:scale-[1.03] active:scale-95 disabled:opacity-50"
              style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer' }}
            >
              <Avatar
                user={{
                  displayName: displayName || me?.displayName || '?',
                  avatar: me?.avatar ?? null,
                  accent,
                }}
                size={72}
              />
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                <Camera size={22} className="text-white" aria-hidden />
              </span>
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <TextAction
                label={avatarBusy ? t('settings.saving') : me?.avatar ? t('settings.changePhoto') : t('settings.uploadPhoto')}
                disabled={avatarBusy}
                onClick={() => avatarInputRef.current?.click()}
              />
              {me?.avatar ? (
                <TextAction
                  label={t('settings.removePhoto')}
                  tone="red"
                  disabled={avatarBusy}
                  onClick={() => void updateProfile({ avatar: null })}
                />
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

          <label className="ucxp-field">
            <span className="ucxp-field-label">{t('auth.displayName')}</span>
            <input
              className="ucxp-input"
              value={displayName}
              maxLength={32}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </label>
          {me?.username ? (
            <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: -6 }}>@{me.username}</p>
          ) : null}

          <label className="ucxp-field">
            <span className="ucxp-field-label">{t('settings.bio')}</span>
            <textarea
              className="ucxp-input"
              value={bio}
              maxLength={240}
              placeholder={t('settings.bioHint')}
              onChange={(e) => setBio(e.target.value)}
            />
          </label>

          <div>
            <div className="ucxp-field-label">{t('settings.accent')}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
              {ACCENTS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`${t('settings.accent')} ${c}`}
                  onClick={() => setAccent(c)}
                  className="relative h-8 w-8 rounded-full transition-transform hover:scale-110"
                  style={{
                    backgroundColor: c,
                    border: '1px solid rgba(24,35,47,0.18)',
                    boxShadow: '0 2px 8px rgba(24,46,82,0.12)',
                    cursor: 'pointer',
                  }}
                >
                  {accent === c ? (
                    <span className="absolute left-1/2 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-1 ring-black/50" />
                  ) : null}
                </button>
              ))}
            </div>
            <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 8 }}>{t('settings.accentHint')}</p>

            {/* ── THEME ENGINE — 40 skins, live preview (was UI-orphaned) ── */}
            <div style={{ marginTop: 14 }}>
              <button
                type="button"
                className="ucxp-set-row"
                style={{ width: '100%', cursor: 'pointer' }}
                onClick={onOpenThemes}
              >
                <span className="ucxp-set-row-main">
                  <span className="ucxp-set-row-title">{t('settings.themes')}</span>
                  <span className="ucxp-set-row-sub">{t('settings.themesHint')}</span>
                </span>
                <span className="ucxp-chev" aria-hidden>›</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            className="ucxp-cta"
            style={{ width: '100%' }}
            disabled={!displayName.trim() || pristine || savingProfile}
            onClick={() => void saveProfile()}
          >
            {savingProfile ? t('settings.saving') : t('common.save')}
          </button>
        </div>
      </section>

      {/* ═══════════ ACCOUNT ═══════════ */}
      <section>
        <div className="ucxp-eyebrow is-muted">{t('settings.account')}</div>
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column' }}>
          <MenuRow
            icon={<Search strokeWidth={2} />}
            title={t('common.search')}
            sub={t('settings.searchSub')}
            onClick={onOpenSearch}
          />
          <MenuRow
            icon={<QrCode strokeWidth={2} />}
            title={t('settings.myQr')}
            sub={t('settings.myQrSub')}
            onClick={onOpenMyQr}
          />
          <MenuRow
            icon={<ScanLine strokeWidth={2} />}
            title={t('settings.scanContact')}
            sub={t('settings.scanContactSub')}
            onClick={onOpenContactScan}
          />
          <MenuRow
            icon={<MonitorSmartphone strokeWidth={2} />}
            title={t('settings.linkDeviceSoft')}
            sub={t('settings.linkDeviceSoftSub')}
            onClick={onOpenLinkScan}
          />
          {/* ── CHANGE PASSWORD (personal account; revokes other sessions) ── */}
          <PasswordChangeCard />
          <RecoveryKitCard />
          <PostQuantumCard />
          <DuressPinCard />
          {isOwner ? (
            <>
              <MenuRow
                icon={<Terminal strokeWidth={2} />}
                title={t('settings.ownerConsole')}
                sub={t('settings.ownerConsoleSub')}
                onClick={onOpenOwnerConsole}
              />
              <MenuRow
                icon={<Activity strokeWidth={2} />}
                title="System self-heal"
                sub="Run the 10-point auto-repair battery"
                onClick={() => setHealthPanelOpen(true)}
              />
              <MenuRow
                icon={<DatabaseZap strokeWidth={2} />}
                title="Account durability"
                sub="Ledger chain, disk mirror, self-test"
                onClick={() => setDurabilityPanelOpen(true)}
              />
            </>
          ) : null}
        </div>

        {healthPanelOpen ? (
          <div style={{ marginTop: 14 }}>
            <SystemHealthPanel onDone={() => undefined} />
          </div>
        ) : null}
        {durabilityPanelOpen ? (
          <div style={{ marginTop: 14 }}>
            <DurabilityPanel />
          </div>
        ) : null}

        {/* contacts — the personal address book */}
        <div className="ucxp-field-label" style={{ marginTop: 16 }}>
          {t('sidebar.contactsCount', { count: contacts.length })}
        </div>
        {contactsLoading && contacts.length === 0 ? (
          <p style={{ fontSize: 13.5, color: 'var(--muted)', padding: '10px 2px' }}>{t('common.loading')}…</p>
        ) : contacts.length === 0 ? (
          <p style={{ fontSize: 13.5, color: 'var(--muted)', padding: '10px 2px' }}>{t('settings.noContacts')}</p>
        ) : (
          <div
            className="ucxp-scroll"
            style={{
              marginTop: 8,
              maxHeight: 264,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              paddingRight: 4,
            }}
          >
            {contacts.map((c) => (
              <div
                key={c.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '9px 12px',
                  borderRadius: 14,
                  background: 'rgba(255,255,255,0.72)',
                  border: '1px solid rgba(255,255,255,0.7)',
                }}
              >
                <Avatar user={c.user} size={36} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 14.5, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.user.displayName}
                  </span>
                  <span style={{ display: 'block', fontSize: 12.5, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    @{c.user.username ?? '—'}
                  </span>
                </span>
                <TextAction
                  label={t('settings.removeContact')}
                  tone="red"
                  ariaLabel={`${t('settings.removeContact')} @${c.user.username ?? c.user.displayName}`}
                  onClick={() => void removeContact(c.targetUserId)}
                />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ═══════════ PRIVACY ═══════════ */}
      <section>
        <div className="ucxp-eyebrow is-muted">{t('shell.privacy')}</div>
        <div className="ucxp-priv-settings" style={{ marginTop: 10 }}>
          <ToggleRow
            title={t('shell.privCurtain')}
            sub={t('shell.privCurtainHint')}
            on={settings.privacyCurtain ?? true}
            onChange={(v) => void updateSettings({ privacyCurtain: v })}
          />
          {/* ── WALK-BY GUARD — camera bystander shield (opt-in) ── */}
          <ToggleRow
            title={t('shell.walkByGuard')}
            sub={t('shell.walkByGuardHint')}
            on={settings.walkByGuard === true}
            onChange={(v) => void updateSettings({ walkByGuard: v })}
          />
          <ToggleRow
            title={t('shell.privGhost')}
            sub={t('shell.privGhostHint')}
            on={settings.ghostMode ?? false}
            onChange={(v) => void updateSettings({ ghostMode: v })}
          />

          {/* ── MESSAGING & DISPLAY (user toggles) ── */}
          <ToggleRow
            title={t('settings.sendWithEnter')}
            sub={t('settings.sendWithEnterHint')}
            on={settings.sendWithEnter !== false}
            onChange={(v) => void updateSettings({ sendWithEnter: v })}
          />
          <ToggleRow
            title={t('settings.compactChats')}
            sub={t('settings.compactChatsHint')}
            on={settings.compactChats === true}
            onChange={(v) => void updateSettings({ compactChats: v })}
          />
          <ToggleRow
            title={t('settings.reducedMotion')}
            sub={t('settings.reducedMotionHint')}
            on={settings.reducedMotion === true}
            onChange={(v) => void updateSettings({ reducedMotion: v })}
          />
          {/* ── MARKDOWN-LITE rendering (default on) ── */}
          <ToggleRow
            title={t('settings.markdown')}
            sub={t('settings.markdownHint')}
            on={settings.markdown !== false}
            onChange={(v) => void updateSettings({ markdown: v })}
          />
          {/* ── 24-HOUR CLOCK ── */}
          <ToggleRow
            title={t('settings.clock24')}
            sub={t('settings.clock24Hint')}
            on={settings.clock24 === true}
            onChange={(v) => void updateSettings({ clock24: v })}
          />
          {/* ── COMPOSER SPELLCHECK ── */}
          <ToggleRow
            title={t('settings.spellcheck')}
            sub={t('settings.spellcheckHint')}
            on={settings.spellcheck !== false}
            onChange={(v) => void updateSettings({ spellcheck: v })}
          />
          {/* ── CHAT FONT SCALE (accessibility) ── */}
          <div className="ucxp-set-row">
            <div className="ucxp-set-row-main">
              <div className="ucxp-set-row-title">{t('settings.fontScale')}</div>
              <div className="ucxp-set-row-sub">{t('settings.fontScaleHint')}</div>
              <div style={{ marginTop: 10 }}>
                <Chips
                  value={settings.fontScale ?? 'm'}
                  options={[
                    { id: 's', label: 'A' },
                    { id: 'm', label: 'AA' },
                    { id: 'l', label: 'AAA' },
                    { id: 'xl', label: 'AAAA' },
                  ]}
                  onPick={(id) => void updateSettings({ fontScale: id })}
                />
              </div>
            </div>
          </div>

          {/* ── PANIC LOCK — one-tap vault re-seal + idle auto-lock ── */}
          <div className="ucxp-set-row">
            <div className="ucxp-set-row-main">
              <div className="ucxp-set-row-title">Panic lock</div>
              <div className="ucxp-set-row-sub">
                Instantly re-seal the vault and wipe every key, ratchet and decrypted message from
                memory — the password brings everything back. Hotkey: Ctrl/Cmd + Shift + L.
              </div>
              <div style={{ marginTop: 10 }}>
                <Chips
                  value={settings.autoLockMinutes ?? 0}
                  options={[
                    { id: 0, label: 'AUTO-LOCK OFF' },
                    { id: 1, label: '1 MIN' },
                    { id: 5, label: '5 MIN' },
                    { id: 15, label: '15 MIN' },
                  ]}
                  onPick={(id) => void updateSettings({ autoLockMinutes: id })}
                />
              </div>
            </div>
            <button
              type="button"
              className="ucxp-chip"
              style={{ background: 'var(--ink)', color: '#fff', fontWeight: 700, flexShrink: 0 }}
              onClick={() => {
                panicLockNow()
              }}
            >
              <Lock strokeWidth={2} style={{ width: 14, height: 14 }} />
              LOCK NOW
            </button>
          </div>

          {/* ── UI ZOOM (accessibility) ── */}
          <div className="ucxp-set-row">
            <div className="ucxp-set-row-main">
              <div className="ucxp-set-row-title">{t('settings.uiZoom')}</div>
              <div className="ucxp-set-row-sub">{t('settings.uiZoomHint')}</div>
              <div style={{ marginTop: 10 }}>
                <Chips<'90' | '100' | '110'>
                  value={settings.uiZoom ?? '100'}
                  options={[
                    { id: '90' as const, label: '90%' },
                    { id: '100' as const, label: '100%' },
                    { id: '110' as const, label: '110%' },
                  ]}
                  onPick={(id) => void updateSettings({ uiZoom: id })}
                />
              </div>
            </div>
          </div>

          {/* ── NOTIFICATION PRIVACY — how much alerts may reveal ── */}
          <div className="ucxp-set-row">
            <div className="ucxp-set-row-main">
              <div className="ucxp-set-row-title">Notification privacy</div>
              <div className="ucxp-set-row-sub">
                FULL shows sender + chat name, SENDER hides the chat, STEALTH shows a generic
                &quot;new message&quot; with zero content — even on the lock screen.
              </div>
              <div style={{ marginTop: 10 }}>
                <Chips<'full' | 'sender' | 'stealth'>
                  value={settings.notifPrivacy ?? 'full'}
                  options={[
                    { id: 'full', label: 'FULL' },
                    { id: 'sender', label: 'SENDER ONLY' },
                    { id: 'stealth', label: 'STEALTH' },
                  ]}
                  onPick={(id) => void updateSettings({ notifPrivacy: id })}
                />
              </div>
            </div>
            <button
              type="button"
              className="ucxp-chip"
              style={{ flexShrink: 0 }}
              onClick={() => {
                void testNotification()
              }}
            >
              TEST ALERT
            </button>
          </div>
          <ToggleRow
            title={t('shell.privReceipts')}
            sub={t('shell.privReceiptsHint')}
            on={settings.readReceipts}
            onChange={(v) => void updateSettings({ readReceipts: v })}
          />
          <ToggleRow
            title={t('shell.privTyping')}
            sub={t('shell.privTypingHint')}
            on={settings.typingIndicators}
            onChange={(v) => void updateSettings({ typingIndicators: v })}
          />
          <ToggleRow
            title={t('shell.privPresence')}
            sub={t('shell.privPresenceHint')}
            on={settings.presence}
            onChange={(v) => void updateSettings({ presence: v })}
          />
          <ToggleRow
            title={t('shell.privIpShield')}
            sub={t('shell.privIpShieldHint')}
            on={settings.ipShield}
            onChange={(v) => void updateSettings({ ipShield: v })}
          />
          <ToggleRow
            title={t('settings.cipherScope')}
            sub={t('settings.cipherScopeSub')}
            on={settings.cipherScope}
            onChange={(v) => void updateSettings({ cipherScope: v })}
          />
          <div className="ucxp-set-row">
            <div className="ucxp-set-row-main">
              <div className="ucxp-set-row-title">{t('shell.privQuality')}</div>
              <div className="ucxp-set-row-sub">{t('shell.privQualityHint')}</div>
            </div>
            <div className="ucxp-set-row-ctl">
              <Segmented
                value={settings.callQuality}
                options={[
                  { id: '720p', label: '720p' },
                  { id: '1080p', label: 'HD' },
                  { id: '2160p', label: 'UHD' },
                ]}
                onChange={(q) => void updateSettings({ callQuality: q })}
                ariaLabel={t('shell.privQuality')}
              />
            </div>
          </div>
          <StackRow title={t('settings.defaultTtl')} sub={t('settings.defaultTtlSub')}>
            <Chips<number>
              value={settings.defaultTtl}
              options={TTL_OPTIONS}
              onPick={(v) => void updateSettings({ defaultTtl: v })}
            />
          </StackRow>
        </div>
      </section>

      {/* ═══════════ NOTIFICATIONS & SOUND ═══════════ */}
      <section>
        <div className="ucxp-eyebrow is-muted">{t('settings.notifications')}</div>
        <div className="ucxp-priv-settings" style={{ marginTop: 10 }}>
          <StackRow title={t('settings.language')} sub={t('settings.languageHint')}>
            <div className="ucxp-chips" style={{ marginTop: 0, flexWrap: 'wrap' }} role="group" aria-label={t('settings.language')}>
              {LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  lang={l.code}
                  className={`ucxp-chip ${lang === l.code ? 'is-active' : ''}`}
                  aria-pressed={lang === l.code}
                  onClick={() => setLang(l.code)}
                >
                  {l.native}
                </button>
              ))}
            </div>
          </StackRow>
          <StackRow title={t('settings.notificationSound')} sub={t('settings.notificationSoundSub')}>
            <Chips<SoundId>
              value={settings.notificationSound as SoundId}
              options={SOUND_CATALOG}
              onPick={(id) => {
                void updateSettings({ notificationSound: id })
                playSound(id)
              }}
            />
          </StackRow>
          <StackRow title={t('settings.ringtone')} sub={t('settings.ringtoneSub')}>
            <Chips<SoundId>
              value={settings.ringtone as SoundId}
              options={SOUND_CATALOG}
              onPick={(id) => {
                void updateSettings({ ringtone: id })
                playSound(id)
              }}
              disabledIds={customRingtoneMeta ? undefined : new Set(['custom'])}
            />
          </StackRow>

          {/* custom ringtone — Web Audio decode, device-local only */}
          <div className="ucxp-set-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 10 }}>
            <div className="ucxp-set-row-main" style={{ minWidth: '100%' }}>
              <div className="ucxp-set-row-title">{t('settings.customRingtone')}</div>
              <div className="ucxp-set-row-sub">{t('settings.customRingtoneSub')}</div>
            </div>
            {customRingtoneMeta ? (
              <Pill tone="ok">
                <Music strokeWidth={2.2} style={{ width: 12, height: 12 }} aria-hidden />
                {t('settings.customLoaded', {
                  name: customRingtoneMeta.name,
                  secs: customRingtoneMeta.durationSec.toFixed(1),
                })}
              </Pill>
            ) : (
              <p style={{ fontSize: 13, color: 'var(--muted)' }}>{t('settings.noCustom')}</p>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                ref={ringtoneInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => void onRingtoneFile(e)}
                aria-hidden
                tabIndex={-1}
              />
              <button
                type="button"
                className="ucxp-ghost-pill"
                style={{ height: 40, padding: '0 20px', fontSize: 14 }}
                disabled={ringtoneBusy}
                onClick={() => ringtoneInputRef.current?.click()}
              >
                <Upload strokeWidth={2} aria-hidden />
                {ringtoneBusy ? `${t('common.loading')}…` : t('settings.import')}
              </button>
              {customRingtoneMeta ? (
                <>
                  <button
                    type="button"
                    className="ucxp-iconbtn-sm"
                    title={t('settings.previewRingtone')}
                    aria-label={t('settings.previewRingtone')}
                    onClick={() => playSound('custom', { volume: 0.7 })}
                  >
                    <Play strokeWidth={2} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="ucxp-iconbtn-sm"
                    title={t('settings.removeRingtone')}
                    aria-label={t('settings.removeRingtone')}
                    onClick={removeRingtone}
                    style={{ color: 'var(--red)' }}
                  >
                    <Trash2 strokeWidth={2} aria-hidden />
                  </button>
                </>
              ) : null}
            </div>
          </div>

          <ToggleRow
            title={t('shell.privBgAlerts')}
            sub={t('shell.privBgAlertsHint')}
            on={settings.backgroundAlerts}
            onChange={(v) => void updateSettings({ backgroundAlerts: v })}
          />
          <StackRow title={t('settings.glyphTest')} sub={t('settings.glyphTestSub')}>
            <div className="ucxp-chips" style={{ marginTop: 0, flexWrap: 'wrap' }}>
              {(['pulse', 'cylon', 'heartbeat'] as const).map((p) => (
                <button key={p} type="button" className="ucxp-chip" onClick={() => playGlyph(p)}>
                  {p.toUpperCase()}
                </button>
              ))}
            </div>
          </StackRow>
        </div>
      </section>

      {/* ═══════════ SECURITY ═══════════ */}
      <section>
        <div className="ucxp-eyebrow is-muted">{t('settings.security')}</div>
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column' }}>
          <MenuRow
            icon={<ShieldCheck strokeWidth={2} />}
            title={t('settings.securityMonitor')}
            sub={t('settings.securityMonitorSub')}
            onClick={onOpenMonitor}
          />
          <MenuRow
            icon={<KeyRound strokeWidth={2} />}
            title={t('settings.keyShield')}
            sub={t('settings.keyShieldSub')}
            onClick={onOpenKeyShield}
          />
        </div>

        {/* identity key fingerprint */}
        <div className="ucxp-card" style={{ marginTop: 10, padding: '14px 18px' }}>
          <div className="ucxp-field-label">{t('settings.fingerprint')}</div>
          <p
            style={{
              marginTop: 9,
              fontFamily: MONO_STACK,
              fontSize: 12.5,
              letterSpacing: '0.14em',
              wordBreak: 'break-all',
              color: 'var(--ink)',
              fontWeight: 600,
            }}
          >
            {thumbprint ? thumbprint.replace(/(.{4})/g, '$1 ').trim() : `${t('common.loading')}…`}
          </p>
          <p style={{ marginTop: 6, fontSize: 12.5, color: 'var(--muted)' }}>{t('settings.fingerprintHint')}</p>
        </div>

        {/* LIVE CRYPTOGRAPHIC PROOFS — the E2EE self-test now includes the
            PQXDH suite (quad-DH + ML-KEM-1024 hybrid root derivation, KEM
            ciphertext tamper divergence, downgrade-strip rejection). */}
        <E2eeSelfTest />

        {/* peer verifications */}
        <div className="ucxp-field-label" style={{ marginTop: 16 }}>
          {t('settings.peerVerifications')}
        </div>
        {peers.length === 0 ? (
          <p style={{ fontSize: 13.5, color: 'var(--muted)', padding: '10px 2px' }}>{t('settings.noPeers')}</p>
        ) : (
          <div
            className="ucxp-scroll"
            style={{
              marginTop: 8,
              maxHeight: 264,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              paddingRight: 4,
            }}
          >
            {peers.map((p) => (
              <div
                key={p.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '9px 12px',
                  borderRadius: 14,
                  background: 'rgba(255,255,255,0.72)',
                  border: '1px solid rgba(255,255,255,0.7)',
                }}
              >
                <Avatar user={p} size={36} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 14.5, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.displayName}
                  </span>
                  <span style={{ display: 'block', fontSize: 12.5, color: 'var(--muted)' }}>
                    @{p.username ?? '—'}
                  </span>
                </span>
                <Pill tone={verified[p.id] ? 'ok' : 'muted'}>
                  {verified[p.id] ? t('settings.verifiedBadge') : t('settings.unverifiedBadge')}
                </Pill>
                <TextAction
                  label={verified[p.id] ? t('verify.reverify') : t('verify.action')}
                  onClick={() => onVerifyUser(p.id)}
                />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ═══════════ SESSIONS ═══════════ */}
      <section>
        <div className="ucxp-eyebrow is-muted">{t('settings.sessions')}</div>
        <div className="ucxp-priv-settings" style={{ marginTop: 10 }}>
          {sessionsLoading && !sessions ? (
            <p style={{ fontSize: 13.5, color: 'var(--muted)', padding: '8px 0' }}>{t('common.loading')}…</p>
          ) : (
            (sessions ?? []).map((s) => (
              <div key={s.id} className="ucxp-set-row">
                <div className="ucxp-set-row-main">
                  <div className="ucxp-set-row-title">{deviceLabel(s.userAgent)}</div>
                  <div className="ucxp-set-row-sub">{dt(s.createdAt)}</div>
                </div>
                {s.current ? (
                  <Pill tone="blue">{t('settings.thisDevice')}</Pill>
                ) : (
                  <TextAction
                    label={t('settings.revoke')}
                    tone="red"
                    onClick={() => void revoke(s.id)}
                  />
                )}
              </div>
            ))
          )}
          {(sessions ?? []).length === 0 && !sessionsLoading ? (
            <p style={{ fontSize: 13.5, color: 'var(--muted)', padding: '8px 0' }}>{t('settings.noSessions')}</p>
          ) : null}
          <button
            type="button"
            className="ucxp-ghost-pill"
            style={{ width: '100%', marginTop: 6 }}
            onClick={() => void revokeOthers()}
          >
            <LogOut strokeWidth={2} aria-hidden />
            {t('settings.revokeOthers')}
          </button>
        </div>
      </section>

      {/* ═══════════ YOUR DATA ═══════════ */}
      <section>
        <div className="ucxp-eyebrow is-muted">{t('settings.myData')}</div>
        <p style={{ fontSize: 13.5, color: 'var(--muted)', margin: '8px 2px 0' }}>{t('settings.myDataSub')}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
          <button
            type="button"
            className="ucxp-ghost-pill"
            style={{ height: 40, padding: '0 20px', fontSize: 14, alignSelf: 'flex-start' }}
            disabled={myDataLoading}
            onClick={() => void loadMyData()}
          >
            {myDataLoading ? `${t('common.loading')}…` : t('settings.refresh')}
          </button>
          {myData ? (
            <>
              <div className="ucxp-card" style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="ucxp-field-label">{t('settings.accountRow')}</div>
                <DataRow k={t('auth.displayName')} v={myData.account.displayName} />
                <DataRow k="@handle" v={myData.account.username ? `@${myData.account.username}` : '—'} />
                <DataRow k={t('settings.userId')} v={myData.account.id.slice(0, 14) + '…'} mono />
                <DataRow k={t('settings.registered')} v={dt(myData.account.createdAt)} />
                <DataRow k={t('settings.profilePicture')} v={myData.account.hasAvatar ? t('settings.set') : t('settings.none')} />
              </div>
              <div className="ucxp-card" style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="ucxp-field-label">{t('settings.liveCounts')}</div>
                <DataRow k={t('sidebar.chats')} v={String(myData.counts.conversations)} />
                <DataRow k={t('settings.directChats')} v={String(myData.counts.direct)} />
                <DataRow k={t('shell.filterGroups')} v={String(myData.counts.groups)} />
                <DataRow k={t('settings.messagesSent')} v={String(myData.counts.messagesSent)} />
                <DataRow k={t('settings.filesPhotos')} v={String(myData.counts.mediaAssets)} />
                <DataRow k={t('settings.contactsRow')} v={String(myData.counts.contacts)} />
                <DataRow k={t('settings.devices')} v={String(myData.counts.sessions)} />
                <DataRow k={t('settings.ledgerSignals')} v={String(myData.counts.ledgerEntries)} />
              </div>
              <div className="ucxp-card" style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="ucxp-field-label">{t('settings.storage')}</div>
                <DataRow k={t('settings.inlineDb')} v={formatBytes(myData.storage.inlineBytes)} />
                <DataRow k={t('settings.diskFiles')} v={String(myData.storage.diskFiles)} />
                <DataRow k={t('settings.diskBytes')} v={formatBytes(myData.storage.diskBytes)} />
              </div>
              <div className="ucxp-card" style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="ucxp-field-label">{t('settings.durability')}</div>
                <DataRow k={t('settings.ledgerChain')} v={myData.ledger.chainOk ? t('settings.intact') : t('settings.broken')} />
                <DataRow k={t('settings.diskSnapshot')} v={myData.ledger.diskSnapshot ? t('settings.snapshotOk') : t('settings.missing')} />
                <DataRow
                  k={t('settings.accountStatus')}
                  v={myData.ledger.permanent ? t('settings.permanent') : t('settings.testArtifact')}
                />
                {myData.ledger.firstSignalAt ? (
                  <DataRow k={t('settings.firstSignal')} v={dt(myData.ledger.firstSignalAt)} />
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </section>

      {/* ═══════════ LEGAL ═══════════ */}
      <section>
        <div className="ucxp-eyebrow is-muted">{t('settings.legal')}</div>
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column' }}>
          <MenuRow
            icon={<FileText strokeWidth={2} />}
            title={t('settings.terms')}
            sub={t('settings.termsSub')}
            onClick={onOpenTerms}
          />
          <MenuRow
            icon={<Lock strokeWidth={2} />}
            title={t('settings.privacyDoc')}
            sub={t('settings.privacyDocSub')}
            onClick={onOpenPrivacyDoc}
          />
        </div>
      </section>

      {/* ═══════════ DANGER ═══════════ */}
      <section>
        <div className="ucxp-eyebrow is-muted">{t('settings.danger')}</div>
        <div className="ucxp-priv-settings" style={{ marginTop: 10 }}>
          <div className="ucxp-set-row">
            <div className="ucxp-set-row-main">
              <div className="ucxp-set-row-title">{t('settings.signOut')}</div>
              <div className="ucxp-set-row-sub">{t('settings.signOutSub')}</div>
            </div>
            <button type="button" className="ucxp-ghost-pill" style={{ height: 44 }} onClick={() => void logout()}>
              <LogOut strokeWidth={2} aria-hidden />
              {t('settings.signOut')}
            </button>
          </div>
          <DeleteAccountCard />
          <div className="ucxp-set-row">
            <div className="ucxp-set-row-main">
              <div className="ucxp-set-row-title" style={{ color: 'var(--red)' }}>
                {t('settings.panicWipe')}
              </div>
              <div className="ucxp-set-row-sub">{t('settings.panicWipeSub')}</div>
            </div>
            <button type="button" className="ucxp-danger-pill" style={{ height: 44 }} onClick={armWipe}>
              {wipeArmed ? t('settings.panicWipeConfirm') : t('settings.wipeDevice')}
            </button>
          </div>
        </div>
      </section>

      {/* about footer */}
      <p style={{ fontSize: 12.5, color: 'var(--faint)', textAlign: 'center', letterSpacing: '0.06em' }}>
        {t('brand.creditsSoft')}
      </p>
    </div>
  )
}
