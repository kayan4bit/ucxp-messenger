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
import { DotSpinner, ErkButton, NDotText } from '@/components/ucxp/primitives'

type LinkPhase = 'boot' | 'ready' | 'approved' | 'expired' | 'error'

/** mm:ss countdown label for the live code window. */
function mmss(total: number): string {
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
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
    <div className="flex flex-col items-center gap-3 pb-1 pt-1 text-center">
      {/* scanning beam — minimal inline keyframes, Nothing-red on the white QR box */}
      <style>{`
        @keyframes ucxp-link-beam {
          0% { top: 6%; opacity: 0 }
          12% { opacity: 1 }
          88% { opacity: 1 }
          100% { top: 94%; opacity: 0 }
        }
        .ucxp-link-beam {
          background: linear-gradient(90deg, rgba(215,25,33,0), #D71921 18%, #D71921 82%, rgba(215,25,33,0));
          box-shadow: 0 0 8px rgba(215, 25, 33, 0.85);
          animation: ucxp-link-beam 2.4s ease-in-out infinite;
        }
      `}</style>

      <NDotText as="h2" weight={900} className="text-[12px] tracking-[0.3em] text-erk-bright">
        {t('link.title')}
      </NDotText>

      {/* boot — forging the ephemeral link keypair */}
      {phase === 'boot' ? (
        <div className="flex h-[236px] w-full flex-col items-center justify-center gap-3 border border-erk-line bg-erk-surface">
          <DotSpinner />
        </div>
      ) : null}

      {/* live pairing — QR (AS A LINK) + manual code + countdown */}
      {phase === 'ready' && code && kp ? (
        <>
          <div role="img" aria-label={t('link.title')} className="relative rounded-lg bg-white p-3">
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
              size={200}
              includeMargin={false}
            />
            <span aria-hidden className="ucxp-link-beam absolute left-2 right-2 top-[6%] h-[2px]" />
          </div>
          <p className="max-w-[19rem] text-[10px] leading-snug text-erk-dim">{t('link.hint')}</p>
          <div className="mt-1">
            <NDotText className="block text-[9px] tracking-[0.28em] text-erk-dim" weight={700}>
              {t('link.codeLabel')}
            </NDotText>
            <p className="font-ndot mt-1 text-2xl tracking-[0.35em] text-erk-bright">{code}</p>
          </div>
          <p className="max-w-[19rem] text-[10px] leading-snug text-erk-dim">{t('link.manualHint')}</p>
          <div className="mt-1 flex items-center gap-2">
            <DotSpinner />
            <NDotText className="text-[9px] tracking-[0.18em] text-erk" weight={700}>
              {t('link.waiting')}
            </NDotText>
          </div>
          <NDotText className="font-ndot text-[11px] tracking-[0.3em] text-erk-dim" weight={400}>
            {mmss(secsLeft)}
          </NDotText>
        </>
      ) : null}

      {/* approved — unwrapping the sealed vault */}
      {phase === 'approved' ? (
        <div className="flex h-[236px] w-full flex-col items-center justify-center gap-3 border border-erk-line bg-erk-surface">
          <DotSpinner className="text-erk-red" />
          <NDotText className="text-[9px] tracking-[0.18em] text-erk-red" weight={700}>
            {t('link.approved')}
          </NDotText>
        </div>
      ) : null}

      {/* expired / failed — regenerate with a fresh ephemeral keypair */}
      {phase === 'expired' || phase === 'error' ? (
        <div className="flex w-full flex-col items-center gap-3 border border-erk-line bg-erk-surface px-4 py-6">
          {phase === 'error' && errMsg ? (
            <div
              role="alert"
              className="font-ndot border-l-2 border-erk-red bg-erk-red/10 px-3 py-2 text-left text-[11px] tracking-[0.08em] text-erk-red"
            >
              {errMsg}
            </div>
          ) : (
            <NDotText className="text-center text-[10px] tracking-[0.14em] text-erk-dim" weight={700}>
              {t('link.expired')}
            </NDotText>
          )}
          <ErkButton
            type="button"
            variant="primary"
            size="lg"
            className="w-full"
            onClick={() => void start()}
            aria-label={t('link.refresh')}
          >
            {t('link.refresh')}
          </ErkButton>
        </div>
      ) : null}
    </div>
  )
}
