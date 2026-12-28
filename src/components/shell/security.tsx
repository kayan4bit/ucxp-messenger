'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — security surfaces (Liquid Glass design).
//   · SecurityMonitor — live shield state (auto-lockdown), breach
//     intelligence (real HaveIBeenPwned public catalog), key
//     transparency, the live cipher-envelope log and the own
//     audit trail. Every value comes from the API — zero mocks.
//   · KeyShield — THE E2EE key management console: passphrase-
//     sealed key backup (create / download / restore), full
//     identity rotation (fresh ECDH + ECDSA pairs, vault re-seal,
//     every GROUP room key re-wrapped for all members) and
//     password-confirmed account deletion via the store.
//   · CipherScope — raw envelope inspector: exactly what the
//     relay server actually stores (store cipherLog).
//   · OwnerConsole — admin tools for @ucxp only: AI audit
//     (AccountLedger + SecurityEvents + log tail), ban control
//     and system health via /api/owner.
// All crypto runs client-side on the WebCrypto e2ee core; the
// server only ever sees ciphertext blobs and public JWKs.
// ─────────────────────────────────────────────────────────────

import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { format } from 'date-fns'
import {
  Activity,
  AlertTriangle,
  Ban,
  Database,
  Download,
  FileUp,
  Fingerprint,
  KeyRound,
  Lock,
  RefreshCw,
  ScrollText,
  Search,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import * as e2ee from '@/lib/e2ee/core'
import { bytesToUtf8, canonicalJWK, fromB64, toB64, utf8ToBytes } from '@/lib/e2ee/core'
import { packVault, saveVault, type Vault } from '@/lib/e2ee/vault'
import type {
  BreachInfoDTO,
  CipherEnvelope,
  ConversationDTO,
  DurabilityStatus,
  ErJWK,
  KeyBackupStatus,
  PublicUser,
  RotateKeysBody,
  SecurityEventDTO,
  SecurityEventKind,
  SecurityMonitorDTO,
  WrappedKeyDTO,
} from '@/lib/contracts'
import { Avatar, Segmented, Toggle } from '@/components/shell/chrome'

/* ═══════════════════════ shared atoms (design language) ═══════════════════════ */

type Tone = 'green' | 'red' | 'blue' | 'muted'

const TONE_STYLE: Record<Tone, CSSProperties> = {
  green: { color: 'var(--green)', background: 'rgba(36, 128, 104, 0.12)' },
  red: { color: 'var(--red)', background: 'rgba(228, 72, 84, 0.12)' },
  blue: { color: 'var(--blue)', background: 'rgba(0, 120, 252, 0.10)' },
  muted: { color: 'var(--muted)', background: 'rgba(102, 114, 132, 0.12)' },
}

const MONO: CSSProperties = {
  fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  letterSpacing: '0.04em',
}

function Pill({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        height: 26,
        padding: '0 11px',
        borderRadius: 13,
        fontSize: 12,
        fontWeight: 600,
        whiteSpace: 'nowrap',
        flexShrink: 0,
        ...TONE_STYLE[tone],
      }}
    >
      {children}
    </span>
  )
}

function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <section className="ucxp-card" style={{ padding: '16px 18px', ...style }}>
      {children}
    </section>
  )
}

function CardHead({
  icon,
  title,
  right,
}: {
  icon?: ReactNode
  title: string
  right?: ReactNode
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <h3
        className="ucxp-eyebrow is-muted"
        style={{ display: 'flex', alignItems: 'center', gap: 7, margin: 0, minWidth: 0 }}
      >
        {icon}
        {title}
      </h3>
      {right ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
          }}
        >
          {right}
        </div>
      ) : null}
    </div>
  )
}

function Note({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <p style={{ margin: 0, fontSize: 13.5, color: 'var(--muted)', lineHeight: 1.55, ...style }}>
      {children}
    </p>
  )
}

function Row({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 14 }}>
      <span style={{ fontSize: 13, color: 'var(--muted)', flexShrink: 0 }}>{label}</span>
      <span
        style={
          mono
            ? { ...MONO, fontSize: 11.5, color: 'var(--ink)', textAlign: 'right', overflowWrap: 'anywhere', minWidth: 0 }
            : { fontSize: 13.5, color: 'var(--ink)', fontWeight: 600, textAlign: 'right', overflowWrap: 'anywhere', minWidth: 0 }
        }
      >
        {value}
      </span>
    </div>
  )
}

/** Compact ghost pill for secondary in-card actions. */
function MiniButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  const { style, ...rest } = props
  return (
    <button
      type="button"
      className="ucxp-ghost-pill"
      style={{ height: 34, padding: '0 16px', fontSize: 13, ...style }}
      {...rest}
    />
  )
}

/* ═══════════ containment boundary ═══════════
 * A security panel must NEVER take the whole app down to the
 * route error boundary (the "something went wrong" crash report).
 * Any unexpected throw inside a panel body is contained here: the
 * panel itself renders a fault card with the error message and a
 * retry — the shell, navigation and every other surface stay
 * fully alive. Defense in depth for a security dashboard. */
class SafeBody extends Component<
  { children: ReactNode; title: string; retryLabel?: string },
  { failed: Error | null }
> {
  state: { failed: Error | null } = { failed: null }

  static getDerivedStateFromError(error: Error): { failed: Error } {
    return { failed: error }
  }

  componentDidCatch(error: Error): void {
    // Contained on purpose — log for diagnosis, never escalate.
    console.error('[ucxp/security] panel crash contained:', error)
  }

  render() {
    if (this.state.failed) {
      return (
        <Card style={{ border: '1px solid rgba(228, 72, 84, 0.35)' }}>
          <CardHead
            icon={<AlertTriangle size={14} style={{ color: 'var(--red)' }} aria-hidden />}
            title={this.props.title}
          />
          <Note
            style={{
              marginTop: 8,
              ...MONO,
              fontSize: 11.5,
              overflowWrap: 'anywhere',
            }}
          >
            {this.state.failed.message || 'UNKNOWN'}
          </Note>
          <MiniButton
            style={{ marginTop: 12 }}
            onClick={() => this.setState({ failed: null })}
          >
            <RefreshCw size={13} aria-hidden />
            {this.props.retryLabel ?? 'RETRY'}
          </MiniButton>
        </Card>
      )
    }
    return this.props.children
  }
}

/** date-fns `format` throws RangeError("Invalid time value") on an
 *  Invalid Date — restored/synced rows can carry unusual timestamp
 *  shapes, so every panel date goes through this guarded helper. */
function safeFmt(value: unknown, pattern: string): string {
  try {
    if (value === null || value === undefined) return '—'
    const d = new Date(value as string | number)
    if (Number.isNaN(d.getTime())) return '—'
    return format(d, pattern)
  } catch {
    return '—'
  }
}

/** Locale-aware relative time (event log). Guarded: an invalid
 *  timestamp or an unsupported locale can never throw. */
function relTime(date: Date, lang: string): string {
  try {
    if (Number.isNaN(date.getTime())) return '—'
    const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
    const diffSec = Math.round((date.getTime() - Date.now()) / 1000)
    if (Math.abs(diffSec) < 60) return rtf.format(diffSec, 'second')
    const diffMin = Math.round(diffSec / 60)
    if (Math.abs(diffMin) < 60) return rtf.format(diffMin, 'minute')
    const diffH = Math.round(diffMin / 60)
    if (Math.abs(diffH) < 24) return rtf.format(diffH, 'hour')
    return rtf.format(Math.round(diffH / 24), 'day')
  } catch {
    return '—'
  }
}

const pwnFmt = new Intl.NumberFormat('en-US')

function group4(hex: string): string {
  return hex.match(/.{1,4}/g)?.join(' ') ?? hex
}

/** Runtime array guard — request() resolves to `{}` when a 200 response
 *  carries a non-JSON / truncated body (JSON parse failures are silently
 *  swallowed into `{}`), so an array-typed DTO field can arrive missing
 *  at runtime. Every list a security panel renders is coerced through
 *  this guard: degraded to an empty list (its empty-state note shows)
 *  instead of a TypeError that trips the panel fault card — the reported
 *  "Cannot read properties of undefined (reading 'length')" monitor crash. */
function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

/** Number-or-default guard for numeric DTO fields (undefined/NaN →
 *  fallback instead of leaking NaN into the render). */
function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Defensive normalizer for GET /api/security/monitor — guarantees every
 *  field the render tree touches has the documented shape even when the
 *  response was truncated or reshaped by an intermediary. */
function normalizeMonitor(raw: SecurityMonitorDTO | null): SecurityMonitorDTO | null {
  if (!raw || typeof raw !== 'object') return null
  return {
    failedLoginCount: Math.max(0, Math.trunc(finiteOr(raw.failedLoginCount, 0))),
    lockedUntil: typeof raw.lockedUntil === 'string' ? raw.lockedUntil : null,
    locked: raw.locked === true,
    activeSessions: Math.max(0, Math.trunc(finiteOr(raw.activeSessions, 0))),
    keyBackupAt: typeof raw.keyBackupAt === 'string' ? raw.keyBackupAt : null,
    keyBackupHint: typeof raw.keyBackupHint === 'string' ? raw.keyBackupHint : null,
    lastEvents: asArray<SecurityEventDTO>(raw.lastEvents),
  }
}

/** One captured cipher envelope rendered as a mono block. Every
 *  field is guarded — an envelope with any missing/odd field must
 *  degrade to placeholders, never crash the panel. */
function EnvelopeBlock({ env }: { env: CipherEnvelope }) {
  return (
    <div className="ucxp-fp" style={{ fontSize: 11.5, lineHeight: 1.7 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: 10,
          color: 'var(--faint)',
          fontSize: 10.5,
        }}
      >
        <span>[{env.id?.slice(0, 10) ?? '—'}]</span>
        <span>{safeFmt(env.createdAt, 'HH:mm:ss')}</span>
      </div>
      <div>IV {env.iv ?? '—'}</div>
      <div style={{ color: 'var(--faint)' }}>CT {env.ciphertext ? `${env.ciphertext.slice(0, 64)}…` : '—'}</div>
      <div style={{ color: 'var(--faint)', fontSize: 10.5 }}>
        {env.bytes ?? 0} B · {env.algorithm ?? '—'}
      </div>
    </div>
  )
}

/** Escape-to-close for the modal overlays. */
function useEscapeClose(open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
}

/* ═══════════════════════ SECURITY MONITOR ═══════════════════════ */

const KIND_META: Record<SecurityEventKind, { label: string; tone: Tone }> = {
  LOGIN_OK: { label: 'LOGIN OK', tone: 'blue' },
  LOGIN_FAIL: { label: 'LOGIN FAIL', tone: 'red' },
  LOGIN_NEW_DEVICE: { label: 'NEW DEVICE', tone: 'blue' },
  LOCKDOWN: { label: 'LOCKDOWN', tone: 'red' },
  UNLOCK: { label: 'UNLOCK', tone: 'muted' },
  KEY_ROTATION: { label: 'ROTATION', tone: 'blue' },
  KEY_BACKUP: { label: 'BACKUP', tone: 'green' },
  KEY_BACKUP_RESTORE: { label: 'RESTORE', tone: 'muted' },
  ACCOUNT_DELETION: { label: 'DELETE', tone: 'red' },
  SESSIONS_PURGED: { label: 'PURGE', tone: 'muted' },
  BREACH_CHECK: { label: 'BREACH', tone: 'muted' },
  BAN_ENFORCED: { label: 'BANNED', tone: 'red' },
  GROUP_DISBANDED: { label: 'DISBAND', tone: 'muted' },
  TOTP_FAIL: { label: 'TOTP FAIL', tone: 'red' },
  TOTP_ENABLED: { label: 'TOTP ON', tone: 'green' },
  TOTP_DISABLED: { label: 'TOTP OFF', tone: 'muted' },
  PRIVACY_CHANGED: { label: 'PRIVACY', tone: 'muted' },
  USER_BLOCKED: { label: 'BLOCK', tone: 'muted' },
  USER_UNBLOCKED: { label: 'UNBLOCK', tone: 'muted' },
  LINK_APPROVED: { label: 'LINK', tone: 'blue' },
  LINK_DELIVERED: { label: 'LINKED', tone: 'blue' },
  OWNER_IMMUNITY_REVIEW: { label: 'OWNER', tone: 'muted' },
  OWNER_IMMUNITY_SELFHEAL: { label: 'SELFHEAL', tone: 'muted' },
  OWNER_IMMUNITY_REPORT: { label: 'OWNER', tone: 'muted' },
  MOD_REVIEW_BAN: { label: 'MOD BAN', tone: 'red' },
  MOD_REVIEW_PASS: { label: 'MOD PASS', tone: 'green' },
  UNBAN_BY_OWNER: { label: 'UNBAN', tone: 'green' },
}

/** Unknown-kind guard: the server may always be newer than this client —
 *  an unmapped kind renders as a plain muted chip instead of crashing the
 *  whole monitor (the crash users saw as "something went wrong"). */
function KindChip({ kind }: { kind: SecurityEventKind }) {
  const meta = KIND_META[kind] ?? {
    // The server may always be newer than this client — an unmapped kind
    // degrades to a plain muted chip. A NON-STRING kind (malformed row)
    // must never reach .replace() either.
    label: typeof kind === 'string' && kind ? kind.replace(/_/g, ' ') : 'EVENT',
    tone: 'muted' as Tone,
  }
  return <Pill tone={meta.tone}>{meta.label}</Pill>
}

function BreachCard({ b }: { b: BreachInfoDTO }) {
  const { t } = useI18n()
  const dataClasses = asArray<string>(b.dataClasses)
  return (
    <div
      style={{
        padding: '12px 14px',
        borderRadius: 14,
        background: 'rgba(255, 255, 255, 0.6)',
        border: '1px solid rgba(255, 255, 255, 0.7)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)', overflowWrap: 'anywhere' }}>{b.name}</span>
        {b.verified ? <Pill tone="green">{t('monitor.verified')}</Pill> : <Pill tone="muted">{t('monitor.unverified')}</Pill>}
      </div>
      <div
        style={{
          ...MONO,
          display: 'flex',
          flexWrap: 'wrap',
          gap: '4px 14px',
          marginTop: 5,
          fontSize: 10.5,
          color: 'var(--faint)',
        }}
      >
        {b.domain ? <span>[{b.domain.toUpperCase()}]</span> : null}
        {b.breachDate ? <span>{t('monitor.breachedOn', { date: b.breachDate })}</span> : null}
        <span style={{ color: 'var(--red)' }}>{t('monitor.pwned', { count: pwnFmt.format(b.pwnCount ?? 0) })}</span>
      </div>
      {dataClasses.length > 0 ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 9 }}>
          {dataClasses.slice(0, 6).map((dc) => (
            <Pill key={dc} tone="muted">
              {dc.toUpperCase()}
            </Pill>
          ))}
          {dataClasses.length > 6 ? (
            <Pill tone="muted">{t('monitor.more', { count: dataClasses.length - 6 })}</Pill>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function CatalogRow({ b }: { b: BreachInfoDTO }) {
  const { t } = useI18n()
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '10px 12px',
        borderRadius: 14,
        background: 'rgba(255, 255, 255, 0.55)',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {b.name}
        </div>
        <div style={{ ...MONO, fontSize: 10.5, color: 'var(--faint)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {(b.domain || 'NO DOMAIN').toUpperCase()} · {b.breachDate || '—'}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        {b.verified ? <Pill tone="green">{t('monitor.verified')}</Pill> : null}
        <span style={{ ...MONO, fontSize: 11, color: 'var(--muted)' }}>{pwnFmt.format(b.pwnCount ?? 0)}</span>
      </div>
    </div>
  )
}

export function SecurityMonitor({
  open,
  onClose,
  onOpenKeyShield,
}: {
  open: boolean
  onClose: () => void
  onOpenKeyShield: () => void
}) {
  const { t } = useI18n()
  useEscapeClose(open, onClose)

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
        aria-label={t('monitor.title')}
        style={{ maxWidth: 640 }}
      >
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title">{t('monitor.title')}</h2>
          <button type="button" className="ucxp-modal-close" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body ucxp-scroll">
          <SafeBody title={t('common.panelCrash')} retryLabel={t('monitor.retry')}>
            <MonitorBody onOpenKeyShield={onOpenKeyShield} />
          </SafeBody>
        </div>
      </div>
    </div>
  )
}

/** Mount-keyed body — all state resets on every open. */
function MonitorBody({ onOpenKeyShield }: { onOpenKeyShield: () => void }) {
  const { t, lang } = useI18n()
  const me = useErkama((s) => s.me)
  const pushToast = useErkama((s) => s.pushToast)
  const cipherLog = useErkama((s) => s.cipherLog)

  const [mon, setMon] = useState<SecurityMonitorDTO | null>(null)
  const [events, setEvents] = useState<SecurityEventDTO[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  // breach intelligence
  const [catalog, setCatalog] = useState<{
    breaches: BreachInfoDTO[]
    catalogSize: number
    source: string
  } | null>(null)
  const [q, setQ] = useState('')

  // key transparency — auditable key-directory chain for the own account
  const [kt, setKt] = useState<{
    entries: Array<{ seq: number; hash: string; createdAt: string }>
    chainOk: boolean
    headHash: string | null
  } | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    setErr(null)
    try {
      const [m, ev] = await Promise.all([api.securityMonitor(), api.securityEvents(100)])
      // Defensive shape guards: a reshaped/truncated 200 body (request()
      // resolves to `{}` on a JSON parse failure) must degrade to empty
      // states, never to a render TypeError inside the monitor.
      setMon(normalizeMonitor(m))
      setEvents(asArray<SecurityEventDTO>(ev).filter((e) => !!e && typeof e.id === 'string'))
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : t('monitor.offline')
      setErr(msg)
      pushToast('error', msg)
    } finally {
      setLoading(false)
    }
  }, [pushToast, t])

  useEffect(() => {
    void reload()
  }, [reload])

  // Verify the own key-transparency chain on open.
  useEffect(() => {
    if (!me?.id) return
    let alive = true
    api
      .keyTransparency(me.id)
      .then((res) => {
        if (alive) {
          setKt({
            entries: asArray<{ seq: number; hash: string; createdAt: string }>(res?.entries),
            chainOk: res?.chainOk === true,
            headHash: typeof res?.headHash === 'string' ? res.headHash : null,
          })
        }
      })
      .catch(() => {
        if (alive) setKt(null)
      })
    return () => {
      alive = false
    }
  }, [me?.id])

  // catalog browser — initial load + debounced search
  useEffect(() => {
    let alive = true
    const tmr = setTimeout(
      () => {
        void (async () => {
          try {
            const res = await api.breachCatalog(q.trim() || undefined)
            if (alive) {
              setCatalog({
                breaches: asArray<BreachInfoDTO>(res?.breaches),
                catalogSize: Math.max(0, Math.trunc(finiteOr(res?.catalogSize, 0))),
                source:
                  typeof res?.source === 'string' && res.source
                    ? res.source
                    : 'HAVEIBEEPWNED-PUBLIC-CATALOG',
              })
            }
          } catch (e) {
            if (alive && e instanceof ApiError) pushToast('error', e.message)
          }
        })()
      },
      q ? 350 : 0,
    )
    return () => {
      alive = false
      clearTimeout(tmr)
    }
  }, [q, pushToast])

  const ipShieldOn = me?.settings?.ipShield !== false
  const lockedUntilMs = mon?.lockedUntil ? new Date(mon.lockedUntil).getTime() : NaN
  const lockedMinutes =
    mon?.lockedUntil && Number.isFinite(lockedUntilMs)
      ? Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 60000))
      : 0
  const witnessed = events?.length ?? mon?.lastEvents?.length ?? 0

  const legendCounts = new Map<SecurityEventKind, number>()
  for (const e of events ?? []) {
    legendCounts.set(e.kind, (legendCounts.get(e.kind) ?? 0) + 1)
  }

  const recentEnvelopes = useMemo(() => [...cipherLog].reverse().slice(0, 8), [cipherLog])

  // Render-side guard for the breach list: never call .length/.map on a
  // possibly-missing `breaches` array (root cause of the reported monitor
  // fault card). Rows without a usable name are dropped, not rendered.
  const catalogBreaches = useMemo(
    () =>
      asArray<BreachInfoDTO>(catalog?.breaches).filter((b) => !!b && typeof b.name === 'string'),
    [catalog],
  )

  return (
    <>
      {loading && !mon ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 4px', color: 'var(--muted)' }}>
          <RefreshCw size={15} className="animate-spin" aria-hidden />
          <span style={{ fontSize: 13.5 }}>{t('monitor.syncing')}</span>
        </div>
      ) : null}

      {err ? (
        <Card style={{ border: '1px solid rgba(228, 72, 84, 0.35)' }}>
          <CardHead
            icon={<AlertTriangle size={14} style={{ color: 'var(--red)' }} aria-hidden />}
            title={t('monitor.offline')}
          />
          <Note style={{ marginTop: 8 }}>{err}</Note>
          <MiniButton style={{ marginTop: 12 }} onClick={() => void reload()}>
            <RefreshCw size={13} aria-hidden />
            {t('monitor.retry')}
          </MiniButton>
        </Card>
      ) : null}

      {mon ? (
        <Card>
          <CardHead
            icon={<ShieldCheck size={14} aria-hidden />}
            title={t('monitor.shieldState')}
            right={
              mon.locked ? (
                <Pill tone="red">{t('monitor.locked', { min: lockedMinutes })}</Pill>
              ) : (
                <Pill tone="green">{t('monitor.active')}</Pill>
              )
            }
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 12 }}>
            <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t('monitor.failedLogins')}</span>
            <div style={{ display: 'flex', flex: 1, alignItems: 'center', gap: 10, maxWidth: 300 }}>
              <div
                className="ucxp-scroll"
                style={{ display: 'flex', flex: 1, gap: 4 }}
                role="img"
                aria-label={`${mon.failedLoginCount} / 5`}
              >
                {[0, 1, 2, 3, 4].map((i) => (
                  <span
                    key={i}
                    style={{
                      height: 8,
                      flex: 1,
                      borderRadius: 4,
                      background: i < mon.failedLoginCount ? 'var(--red)' : 'var(--track)',
                    }}
                  />
                ))}
              </div>
              <span
                style={{
                  ...MONO,
                  fontSize: 11.5,
                  color: mon.failedLoginCount > 0 ? 'var(--red)' : 'var(--faint)',
                }}
              >
                {Math.min(mon.failedLoginCount, 5)}/5
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
            <Row label={t('monitor.activeSessions')} value={mon.activeSessions} />
            <Pill tone={ipShieldOn ? 'blue' : 'red'}>
              {t('monitor.ipShield')} · {ipShieldOn ? 'ON' : 'OFF'}
            </Pill>
          </div>
          <Note style={{ marginTop: 10, fontSize: 12.5 }}>{t('monitor.noIpLogging')}</Note>
        </Card>
      ) : null}

      {mon ? (
        <Card>
          <CardHead
            icon={<Lock size={14} aria-hidden />}
            title={t('monitor.lockdownTitle')}
            right={<Pill tone="muted">{t('monitor.lockdownBadge')}</Pill>}
          />
          <Note style={{ marginTop: 8 }}>{t('monitor.lockdownHint')}</Note>
          <Note style={{ marginTop: 8, fontSize: 12.5, color: 'var(--faint)' }}>
            {t('monitor.witnessed', { count: witnessed })}
          </Note>
        </Card>
      ) : null}

      {mon ? (
        <Card>
          <CardHead
            icon={<KeyRound size={14} aria-hidden />}
            title={t('monitor.keyBackup')}
            right={
              mon.keyBackupAt ? (
                <Pill tone="green">{t('monitor.armed')}</Pill>
              ) : (
                <Pill tone="red">{t('monitor.unarmed')}</Pill>
              )
            }
          />
          {mon.keyBackupAt ? (
            <>
              <div style={{ marginTop: 10 }}>
                <Row
                  label={t('monitor.sealedLabel')}
                  value={t('monitor.sealedAt', { date: safeFmt(mon.keyBackupAt, 'yyyy-MM-dd HH:mm') })}
                  mono
                />
              </div>
              <Note style={{ marginTop: 6 }}>
                {mon.keyBackupHint ? t('monitor.hintLabel', { hint: mon.keyBackupHint }) : t('monitor.noHint')}
              </Note>
            </>
          ) : (
            <>
              <Note style={{ marginTop: 8 }}>{t('monitor.backupMissing')}</Note>
              <button type="button" className="ucxp-cta" style={{ marginTop: 12, width: '100%' }} onClick={onOpenKeyShield}>
                <KeyRound size={17} aria-hidden />
                {t('monitor.openKeyShield')}
              </button>
            </>
          )}
        </Card>
      ) : null}

      <Card>
        <CardHead
          icon={<Database size={14} aria-hidden />}
          title={t('monitor.breachTitle')}
          right={
            catalog ? (
              <Pill tone="blue">{t('monitor.breachCount', { count: catalog.catalogSize })}</Pill>
            ) : (
              <RefreshCw size={13} className="animate-spin" aria-hidden style={{ color: 'var(--faint)' }} />
            )
          }
        />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
          <label className="ucxp-search-field">
            <Search strokeWidth={2.1} aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('monitor.searchCatalog')}
              aria-label={t('monitor.searchCatalog')}
              spellCheck={false}
            />
          </label>
        </div>

        <div
          className="ucxp-scroll"
          style={{ marginTop: 12, maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          {catalog ? (
            catalogBreaches.length > 0 ? (
              catalogBreaches.map((b) => <CatalogRow key={`${b.name}-${b.breachDate}`} b={b} />)
            ) : (
              <Note style={{ padding: '10px 2px' }}>{t('monitor.noMatches')}</Note>
            )
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 2px', color: 'var(--muted)' }}>
              <RefreshCw size={14} className="animate-spin" aria-hidden />
              <span style={{ fontSize: 13 }}>{t('monitor.catalogSyncing')}</span>
            </div>
          )}
        </div>
        <Note style={{ marginTop: 8, fontSize: 11.5, color: 'var(--faint)' }}>
          {t('monitor.sourceNote', { source: catalog?.source ?? 'HAVEIBEEPWNED-PUBLIC-CATALOG' })}
        </Note>
      </Card>

      <Card>
        <CardHead
          icon={<Fingerprint size={14} aria-hidden />}
          title={t('monitor.ktTitle')}
          right={
            kt ? (
              kt.chainOk ? (
                <Pill tone="green">{t('monitor.chainIntact')}</Pill>
              ) : (
                <Pill tone="red">{t('monitor.chainBroken')}</Pill>
              )
            ) : undefined
          }
        />
        {kt ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              <Pill tone="muted">{t('monitor.keyVersions', { count: kt.entries.length })}</Pill>
              {kt.headHash ? (
                <span className="ucxp-fp" style={{ fontSize: 11, padding: '5px 10px' }} title={kt.headHash}>
                  HEAD {kt.headHash.slice(0, 16).toUpperCase()}
                </span>
              ) : null}
            </div>
            <Note style={{ marginTop: 9, fontSize: 12.5 }}>{t('monitor.ktExpl')}</Note>
          </>
        ) : (
          <Note style={{ marginTop: 8 }}>{t('monitor.ktEmpty')}</Note>
        )}
      </Card>

      <Card>
        <CardHead
          icon={<Activity size={14} aria-hidden />}
          title={t('monitor.cipherTitle')}
          right={<Pill tone="red">{t('scope.live')}</Pill>}
        />
        <Note style={{ marginTop: 8, fontSize: 12.5 }}>{t('monitor.cipherHint')}</Note>
        {recentEnvelopes.length > 0 ? (
          <div
            className="ucxp-scroll"
            style={{ marginTop: 10, maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            {recentEnvelopes.map((env) => (
              <EnvelopeBlock key={`${env.id}-${env.createdAt}`} env={env} />
            ))}
          </div>
        ) : (
          <Note style={{ marginTop: 8, color: 'var(--faint)' }}>{t('monitor.noEnvelopes')}</Note>
        )}
      </Card>

      <Card>
        <CardHead
          icon={<ScrollText size={14} aria-hidden />}
          title={t('monitor.eventsTitle')}
          right={
            <MiniButton onClick={() => void reload()}>
              <RefreshCw size={13} aria-hidden />
              {t('monitor.refresh')}
            </MiniButton>
          }
        />
        <div
          className="ucxp-scroll"
          style={{ marginTop: 10, maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          {loading && !events ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 2px', color: 'var(--muted)' }}>
              <RefreshCw size={14} className="animate-spin" aria-hidden />
              <span style={{ fontSize: 13 }}>{t('monitor.syncing')}</span>
            </div>
          ) : events && events.length > 0 ? (
            events.map((e) => (
              <div
                key={e.id}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 14,
                  background: 'rgba(255, 255, 255, 0.55)',
                }}
              >
                <KindChip kind={e.kind} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, color: 'var(--ink)', lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                    {e.detail ?? t('monitor.noDetail')}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--faint)', marginTop: 2 }}>
                    {relTime(new Date(e.createdAt), lang)}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <Note style={{ padding: '10px 2px' }}>{t('monitor.noEvents')}</Note>
          )}
        </div>

        {/* kind legend */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
          {(Object.keys(KIND_META) as SecurityEventKind[]).map((k) => (
            <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <KindChip kind={k} />
              {legendCounts.get(k) ? (
                <span style={{ ...MONO, fontSize: 10.5, color: 'var(--faint)' }}>×{legendCounts.get(k)}</span>
              ) : null}
            </span>
          ))}
        </div>
      </Card>
    </>
  )
}

/* ═══════════════════════ KEY-SHIELD ═══════════════════════ */

const LS_KEYBACKUP = 'erkama.keybackup' // device-local copy of the sealed backup (ciphertext only)
const BACKUP_ITERATIONS = 210_000 // PBKDF2-SHA256 for the passphrase-sealed backup

type RoomKeyEntry = { keyB64: string; version: number }
type RoomKeysMap = Record<string, RoomKeyEntry>

interface KeyExport {
  format: 'UCXP-KEY-EXPORT'
  version: 1
  userId: string
  createdAt: string
  publicIdentityKey: ErJWK
  signingPublicKey: ErJWK
  privateIdentityKey: ErJWK
  signingPrivateKey: ErJWK
  roomKeys: RoomKeysMap
}

interface BackupEnvelope {
  v: number
  iters: number
  iv: string
  ct: string
}

interface SealedBackup {
  backupBlob: string
  backupSalt: string
  createdAt: string
  hint: string | null
}

type ShieldTab = 'backup' | 'rotation' | 'danger'

// ── device-local storage helpers (private-mode safe) ─────────

function lsGetRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function lsSet(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage blocked — sealed copy just stays server-side */
  }
}

/** Room keys come from the zustand store (the single source of truth,
 *  persisted SEALED under the device key per user — audit 6-b #2). */
function readRoomKeys(): RoomKeysMap {
  const state = useErkama.getState().roomKeys ?? {}
  const out: RoomKeysMap = {}
  for (const [id, e] of Object.entries(state)) {
    if (typeof e?.keyB64 === 'string' && typeof e?.version === 'number') {
      out[id] = { keyB64: e.keyB64, version: e.version }
    }
  }
  return out
}

function readLocalBackup(): SealedBackup | null {
  const raw = lsGetRaw(LS_KEYBACKUP)
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const o = parsed as Record<string, unknown>
    if (typeof o.backupBlob !== 'string' || typeof o.backupSalt !== 'string') return null
    return {
      backupBlob: o.backupBlob,
      backupSalt: o.backupSalt,
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
      hint: typeof o.hint === 'string' ? o.hint : null,
    }
  } catch {
    return null
  }
}

// ── client-side crypto (PBKDF2-SHA256 210k → AES-256-GCM) ─────

function subtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c || !c.subtle) {
    throw new Error('WEB CRYPTO UNAVAILABLE — SECURE CONTEXT REQUIRED')
  }
  return c.subtle
}

/** TS ≥5.7 lib.dom BufferSource bridge (same safe cast as e2ee/core.ts). */
function bs(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return b as unknown as Uint8Array<ArrayBuffer>
}

function randomB64(n: number): string {
  const out = new Uint8Array(n)
  globalThis.crypto.getRandomValues(out)
  return toB64(out)
}

async function deriveBackupKey(passphrase: string, saltB64: string, iterations: number): Promise<CryptoKey> {
  const s = subtle()
  const base = await s.importKey('raw', bs(utf8ToBytes(passphrase)), 'PBKDF2', false, ['deriveBits'])
  const bits = await s.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bs(fromB64(saltB64)), iterations },
    base,
    256,
  )
  return s.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** Seal the JSON key export under the passphrase → { backupBlob, backupSalt }. */
async function sealBackup(
  exportJson: string,
  passphrase: string,
): Promise<{ backupBlob: string; backupSalt: string }> {
  const s = subtle()
  const backupSalt = randomB64(16)
  const key = await deriveBackupKey(passphrase, backupSalt, BACKUP_ITERATIONS)
  const iv = randomB64(12)
  const ct = await s.encrypt({ name: 'AES-GCM', iv: bs(fromB64(iv)) }, key, bs(utf8ToBytes(exportJson)))
  const env: BackupEnvelope = { v: 1, iters: BACKUP_ITERATIONS, iv, ct: toB64(new Uint8Array(ct)) }
  return { backupBlob: toB64(utf8ToBytes(JSON.stringify(env))), backupSalt }
}

function isJwk(v: unknown): v is ErJWK {
  return !!v && typeof v === 'object' && typeof (v as ErJWK).kty === 'string' && typeof (v as ErJWK).crv === 'string'
}

function parseKeyExport(v: unknown): KeyExport {
  if (!v || typeof v !== 'object') throw new Error('BACKUP PAYLOAD MALFORMED')
  const o = v as Record<string, unknown>
  if (
    !isJwk(o.publicIdentityKey) ||
    !isJwk(o.signingPublicKey) ||
    !isJwk(o.privateIdentityKey) ||
    !isJwk(o.signingPrivateKey)
  ) {
    throw new Error('BACKUP MISSING IDENTITY KEYS')
  }
  const roomKeys: RoomKeysMap = {}
  if (o.roomKeys && typeof o.roomKeys === 'object') {
    for (const [id, e] of Object.entries(o.roomKeys as Record<string, unknown>)) {
      const entry = e as { keyB64?: unknown; version?: unknown }
      if (typeof entry?.keyB64 === 'string' && typeof entry?.version === 'number') {
        roomKeys[id] = { keyB64: entry.keyB64, version: entry.version }
      }
    }
  }
  return {
    format: 'UCXP-KEY-EXPORT',
    version: 1,
    userId: typeof o.userId === 'string' ? o.userId : '',
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
    publicIdentityKey: o.publicIdentityKey,
    signingPublicKey: o.signingPublicKey,
    privateIdentityKey: o.privateIdentityKey,
    signingPrivateKey: o.signingPrivateKey,
    roomKeys,
  }
}

/**
 * Open a sealed backup. Throws on a wrong passphrase (AES-GCM auth
 * failure) — that is exactly the "keys unrecoverable by design" case.
 */
async function openBackup(backupBlob: string, backupSalt: string, passphrase: string): Promise<KeyExport> {
  const s = subtle()
  let env: Partial<BackupEnvelope>
  try {
    env = JSON.parse(bytesToUtf8(fromB64(backupBlob))) as Partial<BackupEnvelope>
  } catch {
    throw new Error('BACKUP FILE CORRUPT')
  }
  if (typeof env.iv !== 'string' || typeof env.ct !== 'string') throw new Error('BACKUP FILE CORRUPT')
  const iters = typeof env.iters === 'number' && env.iters > 0 ? env.iters : BACKUP_ITERATIONS
  const key = await deriveBackupKey(passphrase, backupSalt, iters)
  const pt = await s.decrypt({ name: 'AES-GCM', iv: bs(fromB64(env.iv)) }, key, bs(fromB64(env.ct)))
  return parseKeyExport(JSON.parse(bytesToUtf8(new Uint8Array(pt))))
}

function buildKeyExport(me: PublicUser, vault: Vault, roomKeys: RoomKeysMap): KeyExport {
  return {
    format: 'UCXP-KEY-EXPORT',
    version: 1,
    userId: me.id,
    createdAt: new Date().toISOString(),
    publicIdentityKey: me.publicIdentityKey,
    signingPublicKey: me.signingPublicKey,
    privateIdentityKey: vault.identityPrivJwk,
    signingPrivateKey: vault.signingPrivJwk,
    roomKeys,
  }
}

/** <username>-<date>.ucxpbak download via Blob + a.click(). */
function downloadBackupFile(me: PublicUser, sealed: SealedBackup): void {
  const handle =
    (me.username ?? me.displayName ?? 'user')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'user'
  const name = `${handle}-${format(new Date(), 'yyyy-MM-dd')}.ucxpbak`
  const file = JSON.stringify(
    {
      format: 'UCXPBAK',
      version: 1,
      userId: me.id,
      createdAt: sealed.createdAt,
      hint: sealed.hint,
      backupBlob: sealed.backupBlob,
      backupSalt: sealed.backupSalt,
    },
    null,
    2,
  )
  const url = URL.createObjectURL(new Blob([file], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

function scorePassphrase(p: string): number {
  let s = 0
  if (p.length >= 10) s++
  if (p.length >= 16) s++
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++
  if (/\d/.test(p) && /[^A-Za-z0-9]/.test(p)) s++
  return Math.min(4, s)
}

function PassStrength({ pass }: { pass: string }) {
  const { t } = useI18n()
  const score = scorePassphrase(pass)
  const labels = [t('shield.strengthEmpty'), t('shield.strengthWeak'), t('shield.strengthWeak'), t('shield.strengthFair'), t('shield.strengthHardened')]
  return (
    <div
      style={{ display: 'flex', alignItems: 'center', gap: 10 }}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={4}
      aria-valuenow={score}
      aria-label={t('shield.strength')}
    >
      <div style={{ display: 'flex', flex: 1, gap: 4 }}>
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            style={{
              height: 4,
              flex: 1,
              borderRadius: 2,
              background: i < score ? 'var(--blue)' : 'var(--track-off)',
            }}
          />
        ))}
      </div>
      <span style={{ ...MONO, fontSize: 10.5, color: 'var(--faint)', letterSpacing: '0.08em' }}>
        [{labels[score]}]
      </span>
    </div>
  )
}

/** Two-step armed helper: arm() arms for 4s, then auto-resets. */
function useArmedTimer(): [boolean, () => void, (v: boolean) => void] {
  const [armed, setArmed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const arm = () => {
    if (armed) return
    setArmed(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setArmed(false), 4000)
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  return [armed, arm, setArmed]
}

function roomLabel(conv: ConversationDTO, meId: string): string {
  if (conv.name) return conv.name
  const peer = conv.members.find((m) => m.id !== meId) ?? conv.members[0]
  return peer?.displayName ?? 'DIRECT CHANNEL'
}

/** Pre-rotation key healing: unwrap the latest stored group key with the CURRENT identity. */
async function healGroupKey(
  conv: ConversationDTO,
  vault: Vault,
  users: Record<string, PublicUser>,
): Promise<RoomKeyEntry | null> {
  try {
    const { keys } = await api.keys(conv.id)
    if (!keys.length) return null
    keys.sort((a, b) => b.keyVersion - a.keyVersion)
    const top: WrappedKeyDTO = keys[0]
    let from = users[top.fromUserId]
    if (!from?.publicIdentityKey) {
      try {
        from = await api.getUser(top.fromUserId)
      } catch {
        return null
      }
    }
    const keyB64 = await e2ee.unwrapWrappedKey(
      top.wrappedKey,
      top.iv,
      vault.identityPrivJwk,
      from.publicIdentityKey,
      conv.id,
    )
    return { keyB64, version: top.keyVersion }
  } catch {
    return null
  }
}

export function KeyShield({
  open,
  onClose,
  onDeleted,
}: {
  open: boolean
  onClose: () => void
  /** Called after successful account annihilation — the shell resets app state. */
  onDeleted: () => void
}) {
  const { t } = useI18n()
  useEscapeClose(open, onClose)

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
        aria-label={t('shield.title')}
        style={{ maxWidth: 640 }}
      >
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title">{t('shield.title')}</h2>
          <button type="button" className="ucxp-modal-close" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body ucxp-scroll">
          {/* mount-keyed body — the active section resets on every open */}
          <SafeBody title={t('common.panelCrash')} retryLabel={t('monitor.retry')}>
            <KeyShieldBody onDeleted={onDeleted} />
          </SafeBody>
        </div>
      </div>
    </div>
  )
}

function KeyShieldBody({ onDeleted }: { onDeleted: () => void }) {
  const { t } = useI18n()
  const [tab, setTab] = useState<ShieldTab>('backup')

  return (
    <>
      <Segmented
        value={tab}
        options={[
          { id: 'backup', label: t('shield.tabBackup') },
          { id: 'rotation', label: t('shield.tabRotation') },
          { id: 'danger', label: t('shield.tabDanger') },
        ]}
        onChange={setTab}
        ariaLabel={t('shield.title')}
      />
      {tab === 'backup' ? <BackupTab /> : null}
      {tab === 'rotation' ? <RotationTab /> : null}
      {tab === 'danger' ? <DangerTab onDeleted={onDeleted} /> : null}
    </>
  )
}

/* ── SECTION A — passphrase backup ─────────────────────────── */

function BackupTab() {
  const { t } = useI18n()
  const pushToast = useErkama((s) => s.pushToast)
  const vault = useErkama((s) => s.vault)
  const me = useErkama((s) => s.me)

  const [status, setStatus] = useState<KeyBackupStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(true)
  const [mode, setMode] = useState<'view' | 'create'>('view')

  // create / replace form
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [hint, setHint] = useState('')
  const [busy, setBusy] = useState(false)

  // device-local sealed copy (for offline download)
  const [localSealed, setLocalSealed] = useState<SealedBackup | null>(null)

  // restore flow
  const [file, setFile] = useState<{ name: string; blob: string; salt: string; hint: string | null } | null>(null)
  const [restorePass, setRestorePass] = useState('')
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [restoreErr, setRestoreErr] = useState<string | null>(null)
  const [restoreSummary, setRestoreSummary] = useState<{ rooms: number; identityMatch: boolean; at: string } | null>(null)
  const fileInput = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let alive = true
    setLocalSealed(readLocalBackup())
    void (async () => {
      try {
        const st = await api.keyBackupStatus()
        if (alive) setStatus(st)
      } catch (e) {
        if (alive) pushToast('error', e instanceof ApiError ? e.message : t('shield.toastStatusFailed'))
      } finally {
        if (alive) setStatusLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [pushToast, t])

  const createBackup = async () => {
    if (pass.length < 10) {
      pushToast('error', t('shield.toastPassShort'))
      return
    }
    if (pass !== confirm) {
      pushToast('error', t('shield.toastMismatch'))
      return
    }
    if (hint.length > 64) {
      pushToast('error', t('shield.toastHintLong'))
      return
    }
    const s = useErkama.getState()
    if (!s.me || !s.vault) {
      pushToast('error', t('shield.toastVaultMissing'))
      return
    }
    setBusy(true)
    try {
      const roomKeys: RoomKeysMap = { ...readRoomKeys(), ...s.roomKeys }
      const exportJson = JSON.stringify(buildKeyExport(s.me, s.vault, roomKeys))
      const sealed = await sealBackup(exportJson, pass)
      await api.createKeyBackup({ backupBlob: sealed.backupBlob, backupSalt: sealed.backupSalt, hint: hint || null })
      const sealedMeta: SealedBackup = {
        backupBlob: sealed.backupBlob,
        backupSalt: sealed.backupSalt,
        createdAt: new Date().toISOString(),
        hint: hint || null,
      }
      lsSet(LS_KEYBACKUP, sealedMeta)
      setLocalSealed(sealedMeta)
      downloadBackupFile(s.me, sealedMeta)
      setStatus({ hasBackup: true, hint: hint || null, createdAt: sealedMeta.createdAt })
      setMode('view')
      setPass('')
      setConfirm('')
      setHint('')
      pushToast('ok', t('shield.toastSealed'))
    } catch (e) {
      pushToast('error', e instanceof ApiError ? e.message : t('shield.toastBackupFailed'))
    } finally {
      setBusy(false)
    }
  }

  const pickFile = async (f: File | null) => {
    setRestoreErr(null)
    setRestoreSummary(null)
    if (!f) return
    try {
      const text = await f.text()
      const parsed: unknown = JSON.parse(text)
      if (!parsed || typeof parsed !== 'object') throw new Error(t('shield.notBackupFile'))
      const o = parsed as Record<string, unknown>
      if (typeof o.backupBlob !== 'string' || typeof o.backupSalt !== 'string') {
        throw new Error(t('shield.notBackupFile'))
      }
      setFile({
        name: f.name,
        blob: o.backupBlob,
        salt: o.backupSalt,
        hint: typeof o.hint === 'string' ? o.hint : null,
      })
    } catch (e) {
      setRestoreErr(e instanceof Error ? e.message : t('shield.notBackupFile'))
    }
  }

  const runRestore = async () => {
    if (!file || !restorePass) {
      setRestoreErr(t('shield.toastNeedFile'))
      return
    }
    setRestoreBusy(true)
    setRestoreErr(null)
    try {
      const exportData = await openBackup(file.blob, file.salt, restorePass)

      // reinstate room keys — per room, the higher keyVersion wins
      const s = useErkama.getState()
      const merged: RoomKeysMap = { ...readRoomKeys(), ...s.roomKeys }
      let rooms = 0
      for (const [id, entry] of Object.entries(exportData.roomKeys)) {
        const cur = merged[id]
        if (!cur || entry.version >= cur.version) {
          merged[id] = entry
          rooms++
        }
      }
      // SECURITY (audit 6-b #1): persist through the store's sanctioned
      // action — updates live state AND seals the map under the device key.
      // Never write room keys to localStorage directly.
      s.updateRoomKeys(merged)

      // identity sanity check against the CURRENT server identity
      const meNow = s.me
      let identityMatch = false
      if (meNow) {
        try {
          identityMatch = canonicalJWK(exportData.publicIdentityKey) === canonicalJWK(meNow.publicIdentityKey)
        } catch {
          identityMatch = false
        }
      }

      // If the backup identity IS the current one (lost-device case),
      // reinstate the vault locally so DIRECT channels work again too.
      if (identityMatch && exportData.userId === meNow?.id) {
        const restoredVault: Vault = {
          identityPrivJwk: exportData.privateIdentityKey,
          signingPrivJwk: exportData.signingPrivateKey,
          userId: exportData.userId,
          savedAt: Date.now(),
        }
        saveVault(restoredVault, s.rememberMe)
        try {
          useErkama.setState({ vault: restoredVault, roomKeys: merged, keyCache: {} })
        } catch {
          /* best effort — next boot re-reads the persisted stores */
        }
      } else {
        try {
          useErkama.setState({ roomKeys: merged, keyCache: {} })
        } catch {
          /* best effort */
        }
      }

      setRestoreSummary({ rooms, identityMatch, at: exportData.createdAt })
      pushToast('ok', t('shield.toastRestored'))
      setFile(null)
      setRestorePass('')
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      setRestoreErr(
        /CORRUPT|MALFORMED|MISSING/.test(msg) ? msg : t('shield.wrongPass'),
      )
    } finally {
      setRestoreBusy(false)
    }
  }

  const hasBackup = status?.hasBackup ?? false

  return (
    <>
      {statusLoading ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 2px', color: 'var(--muted)' }}>
          <RefreshCw size={15} className="animate-spin" aria-hidden />
          <span style={{ fontSize: 13.5 }}>{t('monitor.syncing')}</span>
        </div>
      ) : null}

      {/* sealed status */}
      {status && !statusLoading ? (
        <Card>
          <CardHead
            icon={<KeyRound size={14} aria-hidden />}
            title={t('shield.backupTitle')}
            right={hasBackup ? <Pill tone="green">{t('shield.sealed')}</Pill> : <Pill tone="red">{t('shield.unarmed')}</Pill>}
          />
          {hasBackup ? (
            <>
              <div style={{ marginTop: 10 }}>
                <Row
                  label={t('monitor.sealedLabel')}
                  value={t('shield.sealedAt', { date: safeFmt(status.createdAt, 'yyyy-MM-dd HH:mm') })}
                  mono
                />
              </div>
              <Note style={{ marginTop: 6 }}>
                {status.hint ? t('monitor.hintLabel', { hint: status.hint }) : t('shield.noHint')}
              </Note>
              <Note style={{ marginTop: 8, fontSize: 12 }}>{t('shield.cryptoLine')}</Note>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                <button
                  type="button"
                  className="ucxp-cta"
                  style={{ width: '100%' }}
                  disabled={!localSealed || !me}
                  onClick={() => me && localSealed && downloadBackupFile(me, localSealed)}
                >
                  <Download size={16} aria-hidden />
                  {t('shield.download')}
                </button>
                {!localSealed ? (
                  <Note style={{ fontSize: 11.5, color: 'var(--red)' }}>{t('shield.noLocalCopy')}</Note>
                ) : null}
                <MiniButton style={{ width: '100%' }} onClick={() => setMode(mode === 'view' ? 'create' : 'view')}>
                  <RefreshCw size={13} aria-hidden />
                  {t('shield.replace')}
                </MiniButton>
              </div>
            </>
          ) : null}
        </Card>
      ) : null}

      {/* create / replace form (also shown when the status fetch failed —
          creating a backup still works, the server accepts the POST) */}
      {mode === 'create' || (!statusLoading && !hasBackup) ? (
        <Card>
          <CardHead
            icon={<KeyRound size={14} aria-hidden />}
            title={t('shield.backupTitle')}
            right={hasBackup ? <Pill tone="muted">{t('shield.replaces')}</Pill> : undefined}
          />
          <Note style={{ marginTop: 8 }}>{t('shield.backupExpl')}</Note>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
            <label className="ucxp-field">
              <span className="ucxp-field-label">{t('shield.passphrase')}</span>
              <input
                className="ucxp-input"
                type="password"
                autoComplete="new-password"
                value={pass}
                onChange={(e) => setPass(e.target.value)}
                placeholder={t('shield.passphrasePlaceholder')}
                disabled={busy}
              />
            </label>
            <PassStrength pass={pass} />
            <label className="ucxp-field">
              <span className="ucxp-field-label">{t('shield.confirmPassphrase')}</span>
              <input
                className="ucxp-input"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={t('shield.confirmPlaceholder')}
                disabled={busy}
                aria-invalid={confirm ? confirm !== pass : undefined}
              />
            </label>
            <label className="ucxp-field">
              <span className="ucxp-field-label">{t('shield.hintField')}</span>
              <input
                className="ucxp-input"
                type="text"
                maxLength={64}
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                placeholder={t('shield.hintPlaceholder')}
                disabled={busy}
              />
            </label>
            {confirm && confirm !== pass ? (
              <Note style={{ fontSize: 12, color: 'var(--red)' }}>{t('shield.mismatch')}</Note>
            ) : null}
            {!vault ? <Note style={{ fontSize: 12, color: 'var(--red)' }}>{t('shield.vaultLocked')}</Note> : null}
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="ucxp-cta"
                style={{ flex: 1 }}
                disabled={!vault || pass.length < 10 || !confirm || pass !== confirm}
                onClick={() => void createBackup()}
              >
                {busy ? <RefreshCw size={16} className="animate-spin" aria-hidden /> : <KeyRound size={16} aria-hidden />}
                {t('shield.create')}
              </button>
              {hasBackup && mode === 'create' ? (
                <MiniButton onClick={() => setMode('view')} disabled={busy}>
                  {t('common.cancel')}
                </MiniButton>
              ) : null}
            </div>
          </div>
        </Card>
      ) : null}

      {/* restore flow */}
      <Card>
        <CardHead
          icon={<FileUp size={14} aria-hidden />}
          title={t('shield.restoreTitle')}
          right={<Pill tone="muted">{t('shield.clientDecrypt')}</Pill>}
        />
        <Note style={{ marginTop: 8 }}>{t('shield.restoreExpl')}</Note>
        <input
          ref={fileInput}
          type="file"
          accept=".ucxpbak,.json,application/json"
          style={{ display: 'none' }}
          aria-label={t('shield.pickFile')}
          onChange={(e) => {
            void pickFile(e.target.files?.[0] ?? null)
            e.target.value = ''
          }}
        />
        <MiniButton style={{ width: '100%', marginTop: 12 }} onClick={() => fileInput.current?.click()}>
          <FileUp size={14} aria-hidden />
          {t('shield.pickFile')}
        </MiniButton>

        {file ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '12px 14px',
                borderRadius: 14,
                background: 'rgba(255, 255, 255, 0.6)',
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ ...MONO, fontSize: 11.5, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {file.name}
                </div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
                  {file.hint ? t('monitor.hintLabel', { hint: file.hint }) : t('shield.noHintInFile')}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFile(null)}
                style={{
                  background: 'none',
                  border: 0,
                  padding: '4px 6px',
                  fontSize: 12.5,
                  fontWeight: 600,
                  color: 'var(--muted)',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                {t('monitor.clear')}
              </button>
            </div>
            <label className="ucxp-field">
              <span className="ucxp-field-label">{t('shield.restorePassLabel')}</span>
              <input
                className="ucxp-input"
                type="password"
                autoComplete="current-password"
                value={restorePass}
                onChange={(e) => setRestorePass(e.target.value)}
                placeholder={t('shield.confirmPlaceholder')}
                disabled={restoreBusy}
              />
            </label>
            <button
              type="button"
              className="ucxp-cta"
              style={{ width: '100%' }}
              disabled={!restorePass}
              onClick={() => void runRestore()}
            >
              {restoreBusy ? <RefreshCw size={16} className="animate-spin" aria-hidden /> : <Lock size={16} aria-hidden />}
              {t('shield.unseal')}
            </button>
          </div>
        ) : null}

        {restoreErr ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              marginTop: 12,
              padding: '12px 14px',
              borderRadius: 14,
              background: 'rgba(228, 72, 84, 0.08)',
              border: '1px solid rgba(228, 72, 84, 0.25)',
            }}
          >
            <AlertTriangle size={14} style={{ color: 'var(--red)', flexShrink: 0, marginTop: 1 }} aria-hidden />
            <span style={{ fontSize: 12.5, color: 'var(--red)', lineHeight: 1.5 }}>{restoreErr}</span>
          </div>
        ) : null}

        {restoreSummary ? (
          <div
            style={{
              marginTop: 12,
              padding: '14px 16px',
              borderRadius: 14,
              background: 'rgba(36, 128, 104, 0.07)',
              border: '1px solid rgba(36, 128, 104, 0.22)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <Pill tone="green">{t('shield.restored')}</Pill>
              {restoreSummary.identityMatch ? (
                <Pill tone="blue">{t('shield.identityCurrent')}</Pill>
              ) : (
                <Pill tone="muted">{t('shield.identityStale')}</Pill>
              )}
            </div>
            <Note>
              {restoreSummary.identityMatch
                ? t('shield.restoreSummaryMatch', { count: restoreSummary.rooms })
                : t('shield.restoreSummaryStale', { count: restoreSummary.rooms })}
            </Note>
            <Note style={{ fontSize: 11.5, color: 'var(--faint)' }}>
              {t('shield.restoreNote', { date: safeFmt(restoreSummary.at, 'yyyy-MM-dd HH:mm') })}
            </Note>
          </div>
        ) : null}
      </Card>
    </>
  )
}

/* ── SECTION B — key rotation ───────────────────────────────── */

type RotationRoomStatus = 'ECDH' | 'REWRAPPED' | 'HEAL_PENDING' | 'SKIP'

interface RotationRoom {
  id: string
  label: string
  status: RotationRoomStatus
  members?: number
  keyVersion?: number
}

const ROOM_STATUS_TONE: Record<RotationRoomStatus, Tone> = {
  ECDH: 'blue',
  REWRAPPED: 'green',
  HEAL_PENDING: 'red',
  SKIP: 'muted',
}

const ROOM_STATUS_KEY: Record<RotationRoomStatus, string> = {
  ECDH: 'shield.roomEcdh',
  REWRAPPED: 'shield.roomRewrapped',
  HEAL_PENDING: 'shield.roomHeal',
  SKIP: 'shield.roomSkipped',
}

function RotationTab() {
  const { t } = useI18n()
  const pushToast = useErkama((s) => s.pushToast)
  const [password, setPassword] = useState('')
  const [totp, setTotp] = useState('')
  const [withBackup, setWithBackup] = useState(false)
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [hint, setHint] = useState('')
  const [busy, setBusy] = useState(false)
  const [armed, arm, setArmed] = useArmedTimer()
  const [report, setReport] = useState<{
    rooms: RotationRoom[]
    roomsRekeyed: number
    rotatedAt: string
    withBackup: boolean
  } | null>(null)

  const rotate = async () => {
    if (!armed) {
      arm()
      return
    }
    if (!password) {
      pushToast('error', t('shield.toastPasswordRequired'))
      return
    }
    if (withBackup && pass.length < 10) {
      pushToast('error', t('shield.toastPassShort'))
      return
    }
    if (withBackup && pass !== confirm) {
      pushToast('error', t('shield.toastMismatch'))
      return
    }
    if (withBackup && hint.length > 64) {
      pushToast('error', t('shield.toastHintLong'))
      return
    }

    setBusy(true)
    setArmed(false)
    try {
      const s = useErkama.getState()
      if (!s.me) throw new Error(t('shield.notSignedIn'))

      const me = s.me
      // 1. FRESH identity: new ECDH P-256 + ECDSA P-256 pairs.
      const fresh = await e2ee.generateIdentityKeys()
      // Preserve the ML-KEM-1024 pair (or generate one for legacy accounts)
      // so rotation never drops post-quantum hybrid wraps.
      const pq = s.vault?.pqPub && s.vault?.pqPriv
        ? { pub: s.vault.pqPub, priv: s.vault.pqPriv }
        : e2ee.generatePQKeyPair()
      // 2. New SSSS-style vault sealed with the current password (vault.ts packVault).
      const packed = await packVault(fresh.identityPrivJwk, fresh.signingPrivJwk, password, pq)

      const wrappedKeys: RotateKeysBody['wrappedKeys'] = []
      const rooms: RotationRoom[] = []
      const nextRoomKeys: RoomKeysMap = { ...readRoomKeys(), ...s.roomKeys }

      for (const conv of s.conversations) {
        if (conv.type === 'DIRECT') {
          const peer = conv.members.find((m) => m.id !== me.id) ?? conv.members[0]
          if (!peer?.publicIdentityKey?.kty) {
            rooms.push({ id: conv.id, label: roomLabel(conv, me.id), status: 'SKIP' })
            continue
          }
          // The new DIRECT room key = ECDH(fresh priv, peer pub) → HKDF(salt=conversationId).
          // Derive it once to prove the fresh identity genuinely re-keys the room —
          // both peers re-derive this automatically once the server publishes the new
          // public key; nothing is stored server-side for DIRECT rooms.
          await e2ee.deriveConversationKey(fresh.identityPrivJwk, peer.publicIdentityKey, conv.id)
          rooms.push({ id: conv.id, label: roomLabel(conv, me.id), status: 'ECDH' })
          continue
        }

        // GROUP — re-wrap the room key under the FRESH identity. Only a room
        // governor may publish a NEW session version (ISA-008); everyone
        // else replaces only their OWN row at the current version.
        let entry: RoomKeyEntry | undefined = nextRoomKeys[conv.id]
        if (!entry && s.vault) {
          entry = (await healGroupKey(conv, s.vault, s.users)) ?? undefined
          if (entry) nextRoomKeys[conv.id] = entry
        }
        if (!entry) {
          rooms.push({ id: conv.id, label: roomLabel(conv, me.id), status: 'HEAL_PENDING' })
          continue
        }
        // Fresh max version from the server (a stale list snapshot must not
        // produce a version the server would skip).
        let maxVersion = conv.keyVersion
        try {
          const { keys: roomKeyRows } = await api.keys(conv.id)
          maxVersion = roomKeyRows.reduce((m, k) => Math.max(m, k.keyVersion), maxVersion)
        } catch {
          /* fall back to the list snapshot */
        }
        const roles = conv.memberRoles ?? {}
        const hasGovernor = Object.values(roles).some((r) => r === 'OWNER' || r === 'ADMIN')
        const isGovernor = hasGovernor
          ? roles[me.id] === 'OWNER' || roles[me.id] === 'ADMIN'
          : conv.members[0]?.id === me.id
        if (!isGovernor) {
          if (entry.version !== maxVersion) {
            rooms.push({ id: conv.id, label: roomLabel(conv, me.id), status: 'HEAL_PENDING' })
            continue
          }
          // Self-heal row only — own new identity, no room-wide rotation.
          const sealed = await e2ee.wrapKeyFor(entry.keyB64, fresh.identityPrivJwk, fresh.identityPubJwk, conv.id, pq.pub)
          wrappedKeys.push({
            conversationId: conv.id,
            forUserId: me.id,
            wrappedKey: sealed.wrappedKey,
            iv: sealed.iv,
            keyVersion: entry.version,
            pqCt: sealed.pqCt,
          })
          nextRoomKeys[conv.id] = { keyB64: entry.keyB64, version: entry.version }
          rooms.push({
            id: conv.id,
            label: roomLabel(conv, me.id),
            status: 'REWRAPPED',
            members: 1,
            keyVersion: entry.version,
          })
          continue
        }
        const keyVersion = Math.max(maxVersion, conv.keyVersion, 1) + 1
        for (const member of conv.members) {
          const pub =
            member.id === me.id
              ? fresh.identityPubJwk
              : member.publicIdentityKey && member.publicIdentityKey.kty
                ? member.publicIdentityKey
                : (await api.getUser(member.id)).publicIdentityKey
          const pqPub = member.id === me.id ? pq.pub : (member.pqPublicKey ?? null)
          const sealed = await e2ee.wrapKeyFor(entry.keyB64, fresh.identityPrivJwk, pub, conv.id, pqPub)
          wrappedKeys.push({
            conversationId: conv.id,
            forUserId: member.id,
            wrappedKey: sealed.wrappedKey,
            iv: sealed.iv,
            keyVersion,
            pqCt: sealed.pqCt,
          })
        }
        nextRoomKeys[conv.id] = { keyB64: entry.keyB64, version: keyVersion }
        rooms.push({
          id: conv.id,
          label: roomLabel(conv, me.id),
          status: 'REWRAPPED',
          members: conv.members.length,
          keyVersion,
        })
      }

      // 3. Optional passphrase backup in the same atomic action.
      let backupBlob: string | undefined
      let backupSalt: string | undefined
      let backupHint: string | null | undefined
      if (withBackup) {
        const exportJson = JSON.stringify({
          format: 'UCXP-KEY-EXPORT' as const,
          version: 1 as const,
          userId: me.id,
          createdAt: new Date().toISOString(),
          publicIdentityKey: fresh.identityPubJwk,
          signingPublicKey: fresh.signingPubJwk,
          privateIdentityKey: fresh.identityPrivJwk,
          signingPrivateKey: fresh.signingPrivJwk,
          roomKeys: nextRoomKeys,
        } satisfies KeyExport)
        const sealed = await sealBackup(exportJson, pass)
        backupBlob = sealed.backupBlob
        backupSalt = sealed.backupSalt
        backupHint = hint || null
      }

      // 4. One atomic server update: vault + public keys + every wrapped room key.
      const res = await api.rotateKeys({
        vaultBlob: packed.blob,
        vaultSalt: packed.salt,
        publicIdentityKey: fresh.identityPubJwk,
        signingPublicKey: fresh.signingPubJwk,
        wrappedKeys,
        password,
        totp: totp.trim() || undefined,
        pqPublicKey: pq.pub,
        backupBlob,
        backupSalt,
        backupHint,
      })

      // 5. Best-effort local adoption of the fresh identity.
      try {
        const st = useErkama.getState()
        const newVault: Vault = {
          identityPrivJwk: fresh.identityPrivJwk,
          signingPrivJwk: fresh.signingPrivJwk,
          pqPub: pq.pub,
          pqPriv: pq.priv,
          userId: me.id,
          savedAt: Date.now(),
        }
        saveVault(newVault, st.rememberMe)
        st.updateRoomKeys(nextRoomKeys)
        useErkama.setState({
          vault: newVault,
          roomKeys: nextRoomKeys,
          keyCache: {},
          ...(st.me
            ? {
                me: {
                  ...st.me,
                  publicIdentityKey: fresh.identityPubJwk,
                  signingPublicKey: fresh.signingPubJwk,
                  pqPublicKey: pq.pub,
                },
              }
            : {}),
        })
      } catch {
        /* best effort — next boot re-unlocks with the new vault */
      }
      if (withBackup) {
        lsSet(LS_KEYBACKUP, {
          backupBlob,
          backupSalt,
          createdAt: res.rotatedAt,
          hint: backupHint ?? null,
        })
      }

      setReport({ rooms, roomsRekeyed: res.roomsRekeyed, rotatedAt: res.rotatedAt, withBackup: !!backupBlob })
      pushToast('ok', t('shield.toastRotated', { count: res.roomsRekeyed }))
      useErkama.getState().triggerGlyph('confirm')
      setPassword('')
      setTotp('')
      setPass('')
      setConfirm('')
      setHint('')
    } catch (e) {
      pushToast('error', e instanceof ApiError ? e.message : t('shield.toastRotationFailed'))
    } finally {
      setBusy(false)
    }
  }

  const canRotate = password.length > 0 && (!withBackup || (pass.length >= 10 && pass === confirm))

  return (
    <>
      <Card>
        <CardHead
          icon={<RefreshCw size={14} aria-hidden />}
          title={t('shield.rotationTitle')}
          right={<Pill tone="blue">ECDH P-256 + ECDSA P-256</Pill>}
        />
        <Note style={{ marginTop: 8 }}>{t('shield.rotationExpl')}</Note>
        <Note style={{ marginTop: 8, fontSize: 11.5, color: 'var(--faint)' }}>{t('shield.rotationNote')}</Note>
      </Card>

      <Card style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label className="ucxp-field">
          <span className="ucxp-field-label">{t('shield.currentPassword')}</span>
          <input
            className="ucxp-input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t('shield.passwordPlaceholder')}
            disabled={busy}
          />
        </label>

        <label className="ucxp-field">
          <span className="ucxp-field-label">TOTP CODE (IF 2FA IS ON)</span>
          <input
            className="ucxp-input"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={totp}
            onChange={(e) => setTotp(e.target.value)}
            placeholder="6-DIGIT CODE"
            disabled={busy}
          />
        </label>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
            paddingBottom: 12,
            borderBottom: '1px solid var(--divider)',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--ink)' }}>{t('shield.alsoBackup')}</div>
            <Note style={{ marginTop: 2, fontSize: 12.5 }}>{t('shield.alsoBackupHint')}</Note>
          </div>
          <Toggle on={withBackup} onChange={setWithBackup} disabled={busy} label={t('shield.alsoBackup')} />
        </div>

        {withBackup ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label className="ucxp-field">
              <span className="ucxp-field-label">{t('shield.passphrase')}</span>
              <input
                className="ucxp-input"
                type="password"
                autoComplete="new-password"
                value={pass}
                onChange={(e) => setPass(e.target.value)}
                placeholder={t('shield.passphrasePlaceholder')}
                disabled={busy}
              />
            </label>
            <PassStrength pass={pass} />
            <label className="ucxp-field">
              <span className="ucxp-field-label">{t('shield.confirmPassphrase')}</span>
              <input
                className="ucxp-input"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={t('shield.confirmPlaceholder')}
                disabled={busy}
                aria-invalid={confirm ? confirm !== pass : undefined}
              />
            </label>
            <label className="ucxp-field">
              <span className="ucxp-field-label">{t('shield.hintField')}</span>
              <input
                className="ucxp-input"
                type="text"
                maxLength={64}
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                placeholder={t('shield.hintPlaceholder')}
                disabled={busy}
              />
            </label>
          </div>
        ) : null}

        <button
          type="button"
          className={armed ? 'ucxp-danger-pill' : 'ucxp-cta'}
          style={{ width: '100%' }}
          disabled={!canRotate || busy}
          onClick={() => void rotate()}
        >
          {busy ? <RefreshCw size={17} className="animate-spin" aria-hidden /> : null}
          {armed ? t('shield.rotateArmed') : t('shield.rotateNow')}
        </button>
        {!canRotate ? (
          <Note style={{ fontSize: 11.5, color: 'var(--faint)', textAlign: 'center' }}>{t('shield.armHint')}</Note>
        ) : null}
      </Card>

      {report ? (
        <Card>
          <CardHead
            icon={<RefreshCw size={14} aria-hidden />}
            title={t('shield.rotationDone')}
            right={
              <>
                <Pill tone="green">{t('shield.rotatedAt', { time: safeFmt(report.rotatedAt, 'HH:mm:ss') })}</Pill>
                {report.withBackup ? <Pill tone="blue">{t('shield.backupResealed')}</Pill> : null}
              </>
            }
          />
          <div
            className="ucxp-scroll"
            style={{ marginTop: 10, maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            {report.rooms.length > 0 ? (
              report.rooms.map((r) => (
                <div
                  key={r.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 14,
                    background: 'rgba(255, 255, 255, 0.55)',
                  }}
                >
                  <span
                    style={{
                      fontSize: 13,
                      color: 'var(--ink)',
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {r.label}
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    {r.status === 'REWRAPPED' && r.members ? (
                      <span style={{ ...MONO, fontSize: 10.5, color: 'var(--faint)' }}>
                        {t('shield.membersV', { members: r.members, version: r.keyVersion ?? 0 })}
                      </span>
                    ) : null}
                    <Pill tone={ROOM_STATUS_TONE[r.status]}>{t(ROOM_STATUS_KEY[r.status])}</Pill>
                  </span>
                </div>
              ))
            ) : (
              <Note>{t('shield.noRooms')}</Note>
            )}
          </div>
          <Note style={{ marginTop: 10, fontSize: 11.5, color: 'var(--red)' }}>{t('shield.oldDevices')}</Note>
        </Card>
      ) : null}
    </>
  )
}

/* ── SECTION C — account deletion ──────────────────────────── */

function DangerTab({ onDeleted }: { onDeleted: () => void }) {
  const { t } = useI18n()
  const pushToast = useErkama((s) => s.pushToast)
  const deleteAccount = useErkama((s) => s.deleteAccount)
  const [durability, setDurability] = useState<DurabilityStatus | null>(null)
  const [typed, setTyped] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [armed, arm, setArmed] = useArmedTimer()

  // Account-permanence policy: fetch the live durability status. Real
  // accounts are PERMANENT — the server refuses deletion with 403, so the
  // form is replaced by the policy panel. Only test artifacts get the form.
  useEffect(() => {
    let alive = true
    api
      .durabilityStatus()
      .then((s) => {
        if (alive) setDurability(s)
      })
      .catch(() => {
        /* status unavailable — assume permanence (safe default) */
        if (alive) setDurability(null)
      })
    return () => {
      alive = false
    }
  }, [])

  const permanent = durability?.permanent !== false

  const ready = typed.trim() === 'DELETE' && password.length > 0

  const annihilate = async () => {
    if (!armed) {
      arm()
      return
    }
    if (!ready) {
      pushToast('error', t('shield.toastNeedDelete'))
      return
    }
    setBusy(true)
    setArmed(false)
    try {
      // Store action: server wipe + full device vault/room-key cleanup + toast.
      const ok = await deleteAccount(password)
      // The device-local sealed backup copy dies with the account too.
      try {
        window.localStorage.removeItem(LS_KEYBACKUP)
      } catch {
        /* ignore */
      }
      if (ok) onDeleted()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Card style={{ borderTop: '3px solid var(--red)' }}>
        <CardHead
          icon={<AlertTriangle size={14} style={{ color: 'var(--red)' }} aria-hidden />}
          title={t('shield.permanence')}
          right={<Pill tone="muted">{t('shield.permanentByDesign')}</Pill>}
        />
        <Note style={{ marginTop: 8 }}>{t('shield.permanenceExpl')}</Note>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
          <Pill tone="muted">{t('shield.fLedger')}</Pill>
          <Pill tone="muted">{t('shield.fSnapshots')}</Pill>
          <Pill tone="muted">{t('shield.fReconcile')}</Pill>
          <Pill tone="muted">{t('shield.fRecovery')}</Pill>
        </div>
        <Note style={{ marginTop: 10, fontSize: 12.5 }}>{t('shield.permanenceNote')}</Note>
      </Card>

      {permanent ? (
        <Card style={{ border: '1px solid rgba(36, 128, 104, 0.3)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={15} style={{ color: 'var(--green)' }} aria-hidden />
            <span style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--green)' }}>{t('shield.deletionDisabled')}</span>
          </div>
          <Note style={{ marginTop: 8 }}>{t('shield.deletionDisabledExpl')}</Note>
          <Note style={{ marginTop: 8, fontSize: 11.5, color: 'var(--faint)' }}>{t('shield.onlyTest')}</Note>
        </Card>
      ) : (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label className="ucxp-field">
            <span className="ucxp-field-label">{t('shield.typeDelete')}</span>
            <input
              className="ucxp-input"
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="DELETE"
              disabled={busy}
              aria-invalid={typed ? typed.trim() !== 'DELETE' : undefined}
            />
          </label>
          <label className="ucxp-field">
            <span className="ucxp-field-label">{t('shield.accountPassword')}</span>
            <input
              className="ucxp-input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('shield.passwordPlaceholder')}
              disabled={busy}
            />
          </label>
          <button
            type="button"
            className="ucxp-danger-pill"
            style={{ width: '100%' }}
            disabled={!ready || busy}
            onClick={() => void annihilate()}
          >
            {busy ? <RefreshCw size={17} className="animate-spin" aria-hidden /> : <Trash2 size={17} aria-hidden />}
            {armed ? t('shield.delete') : t('shield.arm')}
          </button>
          <Note
            style={{
              fontSize: 11.5,
              textAlign: 'center',
              color: armed ? 'var(--red)' : 'var(--faint)',
            }}
          >
            {armed ? t('shield.armedNote') : t('shield.twoStep')}
          </Note>
        </Card>
      )}
    </>
  )
}

/* ═══════════════════════ CIPHERSCOPE ═══════════════════════ */

export function CipherScope({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  const conversations = useErkama((s) => s.conversations)
  const activeId = useErkama((s) => s.activeId)
  const cipherLog = useErkama((s) => s.cipherLog)

  // SHA-256 thumbprint of my public identity JWK (WebCrypto, live).
  // Keyed to the user id — a stale value is never shown for a
  // different identity.
  const [thumb, setThumb] = useState<{ userId: string; value: string } | null>(null)
  useEffect(() => {
    if (!me) return
    let alive = true
    const bytes = new TextEncoder().encode(JSON.stringify(me.publicIdentityKey))
    crypto.subtle
      .digest('SHA-256', bytes)
      .then((buf) => {
        if (!alive) return
        const hex = Array.from(new Uint8Array(buf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
        setThumb({ userId: me.id, value: group4(hex.slice(0, 16).toUpperCase()) })
      })
      .catch(() => {
        /* unavailable — the row keeps showing the computing state */
      })
    return () => {
      alive = false
    }
  }, [me])

  useEscapeClose(open, onClose)

  if (!open || !me) return null

  const activeConv = activeId ? conversations.find((c) => c.id === activeId) : undefined
  const keyMode = activeConv
    ? activeConv.type === 'GROUP'
      ? t('scope.keyGroup')
      : 'STATIC-STATIC ECDH → HKDF-SHA256'
    : t('scope.keyNone')
  const envelopes = [...cipherLog].reverse()
  const thumbNow = thumb && thumb.userId === me.id ? thumb.value : null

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
        aria-label={t('scope.title')}
        style={{ maxWidth: 640 }}
      >
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {t('scope.title')}
            <Pill tone="red">{t('scope.live')}</Pill>
          </h2>
          <button type="button" className="ucxp-modal-close" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body ucxp-scroll">
          <SafeBody title={t('common.panelCrash')} retryLabel={t('monitor.retry')}>
            <CipherScopeBody
              publicKeyX={me.publicIdentityKey?.x?.slice(0, 24) ?? '—'}
              keyMode={keyMode}
              thumbNow={thumbNow}
              envelopes={envelopes}
              total={cipherLog.length}
            />
          </SafeBody>
        </div>
      </div>
    </div>
  )
}

/** Extracted CipherScope content — rendered inside the containment
 *  boundary so even an unexpected fault stays a panel-local card. */
function CipherScopeBody({
  publicKeyX,
  keyMode,
  thumbNow,
  envelopes,
  total,
}: {
  publicKeyX: string
  keyMode: string
  thumbNow: string | null
  envelopes: CipherEnvelope[]
  total: number
}) {
  const { t } = useI18n()
  return (
    <>
          {/* ── session crypto ── */}
          <Card>
            <CardHead icon={<Fingerprint size={14} aria-hidden />} title={t('scope.sessionCrypto')} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 12 }}>
              <Row label={t('scope.idKey')} value={`${publicKeyX}…`} mono />
              <Row label={t('scope.curve')} value="ECDH P-256" mono />
              <Row label={t('scope.contentKey')} value={keyMode} />
              <Row
                label={t('scope.thumb')}
                value={thumbNow ?? t('scope.computing')}
                mono
              />
            </div>
          </Card>

          {/* ── outgoing envelopes ── */}
          <Card>
            <CardHead
              icon={<Activity size={14} aria-hidden />}
              title={t('scope.envelopes')}
              right={<Pill tone="muted">{String(total)}</Pill>}
            />
            {envelopes.length === 0 ? (
              <Note style={{ marginTop: 8 }}>{t('scope.noEnvelopes')}</Note>
            ) : (
              <div
                className="ucxp-scroll"
                style={{ marginTop: 10, maxHeight: 340, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                {envelopes.map((env) => (
                  <EnvelopeBlock key={`${env.id}-${env.createdAt}`} env={env} />
                ))}
              </div>
            )}
          </Card>

          {/* ── relay reality check ── */}
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 16,
              background: 'rgba(228, 72, 84, 0.06)',
              border: '1px solid rgba(228, 72, 84, 0.22)',
              fontSize: 13,
              lineHeight: 1.55,
              color: 'var(--body)',
            }}
          >
            {t('scope.relayNote')}
          </div>
    </>
  )
}

/* ═══════════════════════ OWNER CONSOLE ═══════════════════════ */

interface AuditUser {
  id: string
  username: string | null
  displayName: string
  status: string
  bannedReason: string | null
  bannedAt: string | null
  lockedUntil: string | null
  failedLoginCount: number
  lastSeenAt: string | null
  createdAt: string
  isOwner: boolean
}
interface LedgerEntry {
  kind: string
  username: string | null
  hash: string
  createdAt: string
}
interface SecurityEventEntry {
  kind: string
  detail: string | null
  createdAt: string
  user?: { username: string | null }
}
interface BanEntry {
  id: string
  username: string | null
  category: string
  reason: string
  confidence: number
  active: boolean
  createdAt: string
}
interface Audit {
  users: AuditUser[]
  ledger: LedgerEntry[]
  securityEvents: SecurityEventEntry[]
  bans: BanEntry[]
  chain: { ok: boolean; entries: number; brokenAt: string | null }
  system: {
    uptimeSec: number
    sync: { ok: boolean; finishedAt: string | null; tail: string }
    pushConfigured: boolean
    logTail: string[]
    generatedAt: string
  }
}

type OwnerTab = 'audit' | 'bans' | 'system'

const dt = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—'

/** Defensive normalizer for the owner audit payload — every list/section
 *  the tabs render is coerced to its documented shape, so a truncated or
 *  reshaped 200 body degrades to empty states, never to a render TypeError
 *  (data.ledger.map / data.system.logTail.join / data.chain.ok are all
 *  guarded here instead of at ten render sites). */
function normalizeAudit(raw: Audit | null): Audit | null {
  if (!raw || typeof raw !== 'object') return null
  const chain =
    raw.chain && typeof raw.chain === 'object'
      ? {
          ok: raw.chain.ok === true,
          entries: Math.max(0, Math.trunc(finiteOr(raw.chain.entries, 0))),
          brokenAt: typeof raw.chain.brokenAt === 'string' ? raw.chain.brokenAt : null,
        }
      : { ok: false, entries: 0, brokenAt: null }
  const sync =
    raw.system?.sync && typeof raw.system.sync === 'object'
      ? {
          ok: raw.system.sync.ok === true,
          finishedAt:
            typeof raw.system.sync.finishedAt === 'string' ? raw.system.sync.finishedAt : null,
          tail: typeof raw.system.sync.tail === 'string' ? raw.system.sync.tail : '',
        }
      : { ok: false, finishedAt: null, tail: '' }
  return {
    ...raw,
    users: asArray<AuditUser>(raw.users),
    ledger: asArray<LedgerEntry>(raw.ledger),
    securityEvents: asArray<SecurityEventEntry>(raw.securityEvents),
    bans: asArray<BanEntry>(raw.bans),
    chain,
    system: {
      uptimeSec: Math.max(0, Math.trunc(finiteOr(raw.system?.uptimeSec, 0))),
      sync,
      pushConfigured: raw.system?.pushConfigured === true,
      logTail: asArray<string>(raw.system?.logTail),
      generatedAt: typeof raw.system?.generatedAt === 'string' ? raw.system.generatedAt : '',
    },
  }
}

export function OwnerConsole({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  // Owner detection — server ALSO enforces 403 for anyone else.
  const isOwner = me?.isOwner === true

  useEscapeClose(open, onClose)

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
        aria-label={t('owner.title')}
        style={{ maxWidth: 720 }}
      >
        <div className="ucxp-modal-head">
          <h2 className="ucxp-modal-title">{t('owner.title')}</h2>
          <button type="button" className="ucxp-modal-close" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
        <div className="ucxp-modal-body ucxp-scroll">
          {!isOwner ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
                padding: '34px 10px',
                color: 'var(--muted)',
                textAlign: 'center',
              }}
            >
              <Server size={26} strokeWidth={1.8} style={{ color: 'var(--faint)' }} aria-hidden />
              <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.5 }}>{t('owner.notAvailable')}</p>
            </div>
          ) : (
            /* mount-keyed body — every section resets on each open */
            <SafeBody title={t('common.panelCrash')} retryLabel={t('monitor.retry')}>
              <OwnerConsoleBody />
            </SafeBody>
          )}
        </div>
      </div>
    </div>
  )
}

function OwnerConsoleBody() {
  const { t } = useI18n()
  const [tab, setTab] = useState<OwnerTab>('audit')
  const [data, setData] = useState<Audit | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [feedErr, setFeedErr] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const r = await fetch('/api/owner/audit', { cache: 'no-store' })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      setData(normalizeAudit((await r.json()) as Audit | null))
      setFeedErr(false)
    } catch {
      setFeedErr(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const iv = setInterval(() => void load(), 30000) // live while open
    return () => clearInterval(iv)
  }, [load])

  const unban = useCallback(
    async (username: string) => {
      if (!username) return
      setBusy(username)
      setNote(null)
      try {
        const r = await fetch('/api/owner/unban', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username }),
        })
        const j = (await r.json()) as { ok?: boolean; error?: string; banRecordsDeactivated?: number }
        if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
        setNote(t('owner.unbanOk', { username, count: j.banRecordsDeactivated ?? 0 }))
        await load()
      } catch (e) {
        setNote(t('owner.unbanFailed', { error: e instanceof Error ? e.message : 'ERROR' }))
      } finally {
        setBusy(null)
      }
    },
    [load, t],
  )

  return (
    <>
      <Segmented
        value={tab}
        options={[
          { id: 'audit', label: t('owner.tabAudit') },
          { id: 'bans', label: t('owner.tabBans') },
          { id: 'system', label: t('owner.tabSystem') },
        ]}
        onChange={setTab}
        ariaLabel={t('owner.title')}
      />

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
        {loading ? (
          <RefreshCw size={14} className="animate-spin" aria-hidden style={{ color: 'var(--faint)' }} />
        ) : null}
        <button
          type="button"
          onClick={() => void load()}
          style={{
            background: 'none',
            border: 0,
            padding: '4px 2px',
            fontSize: 12.5,
            fontWeight: 600,
            color: 'var(--muted)',
            cursor: 'pointer',
          }}
        >
          {t('owner.refresh')}
        </button>
      </div>

      {note ? (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 12,
            fontSize: 12.5,
            fontWeight: 600,
            lineHeight: 1.5,
            background: 'rgba(0, 120, 252, 0.08)',
            color: 'var(--blue)',
          }}
        >
          {note}
        </div>
      ) : null}

      {feedErr ? (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 12,
            fontSize: 12.5,
            fontWeight: 600,
            background: 'rgba(228, 72, 84, 0.08)',
            color: 'var(--red)',
          }}
        >
          {t('owner.feedUnavailable')}
        </div>
      ) : null}

      {!data && loading ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, padding: '34px 0', color: 'var(--muted)' }}>
          <RefreshCw size={15} className="animate-spin" aria-hidden />
        </div>
      ) : null}

      {data && tab === 'audit' ? <OwnerAuditTab data={data} /> : null}
      {data && tab === 'bans' ? <OwnerBansTab data={data} busy={busy} onUnban={unban} /> : null}
      {data && tab === 'system' ? <OwnerSystemTab data={data} /> : null}

      <div
        style={{
          borderTop: '1px solid var(--divider)',
          paddingTop: 10,
          fontSize: 12,
          color: 'var(--faint)',
        }}
      >
        {data ? t('owner.updated', { time: dt(data.system.generatedAt) }) : '—'}
      </div>
    </>
  )
}

function OwnerAuditTab({ data }: { data: Audit }) {
  const { t } = useI18n()
  return (
    <>
      <Card>
        <CardHead
          icon={<ScrollText size={14} aria-hidden />}
          title={t('owner.ledger')}
          right={
            <>
              {data.chain.ok ? (
                <Pill tone="green">{t('owner.chainIntact', { count: data.chain.entries })}</Pill>
              ) : (
                <Pill tone="red">{t('owner.chainBroken', { at: dt(data.chain.brokenAt) })}</Pill>
              )}
              <Pill tone="muted">{t('owner.recent', { count: data.ledger.length })}</Pill>
            </>
          }
        />
        <div
          className="ucxp-scroll"
          style={{ marginTop: 10, maxHeight: 240, overflowY: 'auto' }}
        >
          {data.ledger.map((e, i) => (
            <div
              key={i}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '8px 2px',
                borderTop: i === 0 ? 'none' : '1px solid var(--divider)',
                fontSize: 12.5,
              }}
            >
              <span
                style={{
                  ...MONO,
                  fontSize: 10.5,
                  fontWeight: 600,
                  color: e.kind === 'REGISTER' ? 'var(--blue)' : 'var(--muted)',
                  width: 92,
                  flexShrink: 0,
                }}
              >
                {e.kind}
              </span>
              <span style={{ fontWeight: 600, color: 'var(--ink)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                @{e.username ?? '—'}
              </span>
              <span style={{ ...MONO, fontSize: 10.5, color: 'var(--faint)', marginLeft: 'auto', flexShrink: 0 }}>
                {e.hash.slice(0, 10)}…
              </span>
              <span style={{ width: 86, textAlign: 'right', fontSize: 11.5, color: 'var(--faint)', flexShrink: 0 }}>
                {dt(e.createdAt)}
              </span>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHead icon={<Activity size={14} aria-hidden />} title={t('owner.securityEvents')} />
        <div className="ucxp-scroll" style={{ marginTop: 10, maxHeight: 200, overflowY: 'auto' }}>
          {data.securityEvents.map((e, i) => (
            <div
              key={i}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '8px 2px',
                borderTop: i === 0 ? 'none' : '1px solid var(--divider)',
                fontSize: 12.5,
              }}
            >
              <span style={{ ...MONO, fontSize: 10.5, fontWeight: 600, color: 'var(--muted)', width: 118, flexShrink: 0 }}>
                {e.kind}
              </span>
              <span style={{ color: 'var(--ink)', fontWeight: 600, flexShrink: 0 }}>@{e.user?.username ?? '—'}</span>
              <span
                style={{
                  color: 'var(--muted)',
                  fontSize: 11.5,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {e.detail ?? ''}
              </span>
              <span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--faint)', flexShrink: 0 }}>
                {dt(e.createdAt)}
              </span>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHead icon={<Server size={14} aria-hidden />} title={t('owner.logTail')} />
        <pre
          className="ucxp-fp"
          style={{ margin: '10px 0 0', fontSize: 10.5, maxHeight: 180, overflowY: 'auto', whiteSpace: 'pre-wrap' }}
        >
          {data.system.logTail.join('\n') || t('owner.noLog')}
        </pre>
      </Card>
    </>
  )
}

function OwnerBansTab({
  data,
  busy,
  onUnban,
}: {
  data: Audit
  busy: string | null
  onUnban: (username: string) => Promise<void>
}) {
  const { t } = useI18n()
  return (
    <>
      <Card>
        <CardHead icon={<Ban size={14} aria-hidden />} title={t('owner.accounts')} />
        <div
          className="ucxp-scroll"
          style={{ marginTop: 10, maxHeight: 340, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          {data.users.map((u) => {
            const banned = u.status !== 'ACTIVE'
            return (
              <div
                key={u.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 14,
                  background: 'rgba(255, 255, 255, 0.55)',
                }}
              >
                <Avatar user={{ displayName: u.displayName, avatar: null, accent: '' }} size={36} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'baseline',
                      gap: 8,
                      flexWrap: 'wrap',
                      fontSize: 14,
                      fontWeight: 600,
                      color: 'var(--ink)',
                    }}
                  >
                    @{u.username ?? '—'}
                    {u.isOwner ? (
                      <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--faint)', letterSpacing: '0.06em' }}>
                        {t('owner.ownerImmune')}
                      </span>
                    ) : null}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 1, overflowWrap: 'anywhere' }}>
                    {banned
                      ? u.bannedReason ?? t('owner.restricted')
                      : u.lockedUntil
                        ? t('owner.lockedUntil', { time: dt(u.lockedUntil) })
                        : u.displayName}
                  </div>
                </div>
                <Pill tone={banned ? 'red' : 'green'}>{u.status}</Pill>
                {!u.isOwner && banned ? (
                  <MiniButton disabled={busy === u.username} onClick={() => void onUnban(u.username ?? '')}>
                    {busy === u.username ? '…' : t('owner.unban')}
                  </MiniButton>
                ) : null}
                {u.isOwner ? (
                  <span style={{ fontSize: 10.5, color: 'var(--faint)', letterSpacing: '0.06em', flexShrink: 0 }}>
                    {t('owner.selfHeals')}
                  </span>
                ) : null}
              </div>
            )
          })}
        </div>
      </Card>

      {data.bans.length > 0 ? (
        <Card>
          <CardHead icon={<Ban size={14} aria-hidden />} title={t('owner.banRecords')} />
          <div className="ucxp-scroll" style={{ marginTop: 10, maxHeight: 220, overflowY: 'auto' }}>
            {data.bans.map((b) => (
              <div
                key={b.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '8px 2px',
                  borderTop: '1px solid var(--divider)',
                  fontSize: 12.5,
                }}
              >
                <Pill tone={b.active ? 'red' : 'muted'}>{b.active ? t('owner.active') : t('owner.lifted')}</Pill>
                <span style={{ color: 'var(--ink)', fontWeight: 600, flexShrink: 0 }}>@{b.username ?? '—'}</span>
                <span style={{ color: 'var(--muted)', fontSize: 11.5, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {b.category} · {(b.confidence * 100).toFixed(0)}%
                </span>
                <span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--faint)', flexShrink: 0 }}>
                  {dt(b.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </>
  )
}

function StatCard({ label, value, tone }: { label: string; value: ReactNode; tone?: Tone }) {
  return (
    <Card style={{ padding: '14px 16px' }}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--faint)' }}>
        {label}
      </div>
      <div
        style={{
          ...MONO,
          marginTop: 6,
          fontSize: 13,
          fontWeight: 600,
          color: tone ? (TONE_STYLE[tone].color as string) : 'var(--ink)',
        }}
      >
        {value}
      </div>
    </Card>
  )
}

function OwnerSystemTab({ data }: { data: Audit }) {
  const { t } = useI18n()
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
        <StatCard
          label={t('owner.durabilityChain')}
          value={data.chain.ok ? t('owner.intact', { count: data.chain.entries }) : t('owner.broken')}
          tone={data.chain.ok ? 'green' : 'red'}
        />
        <StatCard
          label={t('owner.syncDaemon')}
          value={data.system.sync.ok ? t('owner.healthy') : t('owner.noHeartbeat')}
          tone={data.system.sync.ok ? 'green' : 'red'}
        />
        <StatCard
          label={t('owner.push')}
          value={data.system.pushConfigured ? t('owner.configured') : t('owner.notConfigured')}
          tone={data.system.pushConfigured ? 'green' : 'red'}
        />
        <StatCard
          label={t('owner.uptime')}
          value={`${Math.floor(data.system.uptimeSec / 3600)}H ${Math.floor((data.system.uptimeSec % 3600) / 60)}M`}
        />
      </div>
      <Card>
        <CardHead icon={<RefreshCw size={14} aria-hidden />} title={t('owner.syncTail')} />
        <div className="ucxp-fp" style={{ marginTop: 10, fontSize: 10.5, overflowWrap: 'anywhere' }}>
          {data.system.sync.tail || '—'}
        </div>
        <Note style={{ marginTop: 8, fontSize: 11.5, color: 'var(--faint)' }}>{dt(data.system.sync.finishedAt)}</Note>
      </Card>
    </>
  )
}
