'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — QR LINK panel (JOINING device, unauthenticated).
// Rendered on the sign-in screen under the LINK VIA QR tab.
//
//   generateLinkKeypair() → frag = SHA-256(linkPub)[0:16]
//   POST /pair/request {linkPub, deviceToken} → {code, expiresAt}
//   QR = ucxp-link|v1|CODE|frag   +  8-char manual code below it
//   GET /pair/poll every 2 s → PENDING … APPROVED → store.linkFinish()
//
// The vault arrives ECIES-sealed to THIS device's ephemeral link key;
// the relay transports nothing it can open. On APPROVED the store
// unwraps, persists the vault device-sealed and flips phase to 'app'.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { QRCodeCanvas } from 'qrcode.react'
import { RefreshCw } from 'lucide-react'
import { api } from '@/lib/api'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { deviceToken as getDeviceToken } from '@/lib/safety-guard'
import {
  generateLinkKeypair,
  linkFragOf,
  makeLinkQrLink,
  type LinkKeypair,
} from '@/lib/link-crypto'

type LinkPhase = 'boot' | 'ready' | 'approved' | 'expired' | 'error'

/** mm:ss countdown label for the live code window. */
function mmss(total: number): string {
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** Blue scanning beam sweeping the live QR card (self-contained CSS). */
const PANEL_CSS = `
@keyframes ucxp-link-beam {
  0% { top: 7%; opacity: 0 }
  12% { opacity: 1 }
  88% { opacity: 1 }
  100% { top: 93%; opacity: 0 }
}
.ucxp-link-beam {
  position: absolute;
  left: 11px;
  right: 11px;
  height: 2.5px;
  border-radius: 2px;
  background: linear-gradient(90deg, rgba(0,120,252,0), rgba(0,120,252,0.85) 18%, rgba(0,120,252,0.85) 82%, rgba(0,120,252,0));
  box-shadow: 0 0 10px rgba(0, 120, 252, 0.6);
  animation: ucxp-link-beam 2.4s ease-in-out infinite;
}
`

function PanelSpinner({ size = 24, danger = false }: { size?: number; danger?: boolean }) {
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

/** Neutral placeholder shell while no QR is on screen. */
function PanelShell({
  children,
  minHeight = 240,
}: {
  children: React.ReactNode
  minHeight?: number
}) {
  return (
    <div
      style={{
        width: '100%',
        minHeight,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        borderRadius: 20,
        background: 'var(--track)',
        border: '1px solid rgba(255, 255, 255, 0.7)',
      }}
    >
      {children}
    </div>
  )
}

export default function LinkQrPanel() {
  const { t } = useI18n()
  const authPhase = useErkama((s) => s.phase)

  const [phase, setPhase] = React.useState<LinkPhase>('boot')
  const [kp, setKp] = React.useState<LinkKeypair | null>(null)
  const [frag, setFrag] = React.useState('')
  const [code, setCode] = React.useState('')
  const [expiresAt, setExpiresAt] = React.useState<number | null>(null)
  const [now, setNow] = React.useState(() => Date.now())
  const [errMsg, setErrMsg] = React.useState<string | null>(null)

  // Session guard: every async step checks the run id so a stale
  // keypair/request/poll can never advance a newer session.
  const runRef = React.useRef(0)
  // Double-advance guard: the APPROVED poll response processes exactly once.
  const handledRef = React.useRef(false)

  const start = React.useCallback(async () => {
    const run = ++runRef.current
    handledRef.current = false
    setErrMsg(null)
    setPhase('boot')
    setKp(null)
    setFrag('')
    setCode('')
    setExpiresAt(null)
    try {
      const k = await generateLinkKeypair()
      if (runRef.current !== run) return
      const f = await linkFragOf(k.pubJwk)
      if (runRef.current !== run) return
      const token = await getDeviceToken()
      if (runRef.current !== run) return
      const res = await api.pairRequest({ linkPub: k.pubJwk, deviceToken: token })
      if (runRef.current !== run) return
      setKp(k)
      setFrag(f)
      setCode(res.code)
      setExpiresAt(new Date(res.expiresAt).getTime())
      setNow(Date.now())
      setPhase('ready')
    } catch (err) {
      if (runRef.current !== run) return
      setErrMsg(err instanceof Error && err.message ? err.message : 'LINK REQUEST FAILED')
      setPhase('error')
    }
  }, [])

  // Start on mount; invalidate everything in flight on unmount.
  React.useEffect(() => {
    void start()
    return () => {
      runRef.current++
    }
  }, [start])

  // linkFinish succeeded → the store flips phase to 'app' and SignIn
  // unmounts. Guard: kill all in-flight work, stop the loop.
  React.useEffect(() => {
    if (authPhase === 'app') {
      runRef.current++
      handledRef.current = true
    }
  }, [authPhase])

  // 1 s tick driving the expiry countdown while a code is live.
  React.useEffect(() => {
    if (phase !== 'ready') return
    const iv = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [phase])

  // Countdown hit zero → expired (the poll's own EXPIRED result backstops).
  React.useEffect(() => {
    if (phase === 'ready' && expiresAt && now >= expiresAt) setPhase('expired')
  }, [phase, expiresAt, now])

  // Poll loop: every 2 s while a code is live.
  // APPROVED → linkFinish(payload, kp) — errors toast + restart the flow.
  React.useEffect(() => {
    if (phase !== 'ready' || !code || !kp) return
    const run = runRef.current
    let stopped = false
    const iv = setInterval(() => {
      void (async () => {
        try {
          const payload = await api.pairPoll(code)
          if (stopped || runRef.current !== run) return
          if (payload.status === 'PENDING') return
          if (payload.status === 'EXPIRED') {
            setPhase('expired')
            return
          }
          if (handledRef.current) return
          handledRef.current = true
          setPhase('approved')
          try {
            await useErkama.getState().linkFinish(payload, kp)
          } catch (err) {
            useErkama
              .getState()
              .pushToast(
                'error',
                err instanceof Error && err.message ? err.message : 'LINK FAILED — TRY AGAIN',
              )
            if (runRef.current === run) void start()
          }
        } catch {
          /* transient poll failure — keep waiting */
        }
      })()
    }, 2000)
    return () => {
      stopped = true
      clearInterval(iv)
    }
  }, [phase, code, kp, start])

  const secsLeft = expiresAt ? Math.max(0, Math.ceil((expiresAt - now) / 1000)) : 0

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 14,
        textAlign: 'center',
      }}
    >
      <style>{PANEL_CSS}</style>

      <p className="ucxp-eyebrow">{t('link.title')}</p>

      {/* boot — forging the ephemeral link keypair */}
      {phase === 'boot' ? (
        <PanelShell>
          <PanelSpinner />
        </PanelShell>
      ) : null}

      {/* live pairing — QR (AS A LINK) + manual code + countdown */}
      {phase === 'ready' && code && kp ? (
        <>
          <div
            role="img"
            aria-label={t('link.title')}
            style={{
              position: 'relative',
              background: '#fff',
              padding: 12,
              borderRadius: 22,
              boxShadow: 'var(--shadow-card)',
            }}
          >
            {/* QR AS A REAL LINK — a native phone camera opens UCXP with the
                pairing payload pre-loaded (?pair=CODE|frag) instead of inert
                text. The raw ucxp-link payload stays parseable everywhere a
                scanned URL arrives. */}
            <QRCodeCanvas
              value={makeLinkQrLink(
                typeof window !== 'undefined' ? window.location.origin : '',
                code,
                frag,
              )}
              size={196}
              marginSize={0}
            />
            <span aria-hidden className="ucxp-link-beam" />
          </div>
          <p
            style={{
              maxWidth: 320,
              fontSize: 12.5,
              lineHeight: 1.5,
              color: 'var(--muted)',
            }}
          >
            {t('link.hint')}
          </p>
          <div style={{ width: '100%', maxWidth: 280 }}>
            <p
              style={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.14em',
                textTransform: 'uppercase',
                color: 'var(--faint)',
              }}
            >
              {t('link.codeLabel')}
            </p>
            <div
              className="ucxp-fp"
              style={{
                marginTop: 6,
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
          </div>
          <p
            style={{
              maxWidth: 320,
              fontSize: 12.5,
              lineHeight: 1.5,
              color: 'var(--muted)',
            }}
          >
            {t('link.manualHint')}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <PanelSpinner size={15} />
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--body)' }}>
              {t('link.waiting')}
            </span>
          </div>
          <p
            style={{
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              fontSize: 13,
              letterSpacing: '0.3em',
              color: 'var(--faint)',
            }}
          >
            {mmss(secsLeft)}
          </p>
        </>
      ) : null}

      {/* approved — unwrapping the sealed vault */}
      {phase === 'approved' ? (
        <PanelShell>
          <PanelSpinner danger />
          <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--red)' }}>
            {t('link.approved')}
          </p>
        </PanelShell>
      ) : null}

      {/* expired / failed — regenerate with a fresh ephemeral keypair */}
      {phase === 'expired' || phase === 'error' ? (
        <PanelShell minHeight={0} >
          <div
            style={{
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 14,
              padding: '22px 4px',
            }}
          >
            {phase === 'error' && errMsg ? (
              <div
                role="alert"
                className="ucxp-gate-note is-error"
                style={{ marginTop: 0, width: '100%' }}
              >
                {errMsg}
              </div>
            ) : (
              <p style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--muted)' }}>
                {t('link.expired')}
              </p>
            )}
            <button
              type="button"
              className="ucxp-cta"
              style={{ height: 44, padding: '0 22px', borderRadius: 22, fontSize: 15 }}
              onClick={() => void start()}
              aria-label={t('link.refresh')}
            >
              <RefreshCw strokeWidth={2.1} />
              {t('link.refresh')}
            </button>
          </div>
        </PanelShell>
      ) : null}
    </div>
  )
}
