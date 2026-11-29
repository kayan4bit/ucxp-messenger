'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — QR LINK scanner (TRUSTED device, signed in).
// Fixed-overlay modal opened from Settings → Security → LINK A DEVICE.
//
//   input    — BarcodeDetector camera scan (or the 8-char manual
//              code as the universal fallback)
//   confirm  — GET /pair/lookup → verify SHA-256(linkPub) fragment
//              against the QR before any approval
//   working  — store.linkApproveAndDeliver(): approve + ECIES-seal
//              the vault to the joining device's link key + deliver
//   done     — the other device can now sign in without a password
//
// Camera lifecycle is strict: every state transition out of scanning
// and every unmount stops all MediaStream tracks.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { CheckCheck, QrCode, X } from 'lucide-react'
import jsQR from 'jsqr'
import { api } from '@/lib/api'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import {
  isValidLinkCode,
  linkFragOf,
  normalizeLinkCode,
  parseLinkQrPayload,
} from '@/lib/link-crypto'
import {
  DotSpinner,
  ErkBadge,
  ErkButton,
  ErkInput,
  NDotText,
} from '@/components/ucxp/primitives'
import type { PairLookupResponse } from '@/lib/contracts'

type ScanState = 'input' | 'confirm' | 'working' | 'done'

// Minimal structural types for the experimental BarcodeDetector API
// (not in the DOM lib — typed locally, nothing global is patched).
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

export default function LinkScanner({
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

  const [state, setState] = React.useState<ScanState>('input')
  const [code, setCode] = React.useState('')
  const [manual, setManual] = React.useState('')
  const [manualErr, setManualErr] = React.useState<string | null>(null)
  const [lookup, setLookup] = React.useState<PairLookupResponse | null>(null)
  const [fragOk, setFragOk] = React.useState<boolean | null>(null)
  const [lookupBusy, setLookupBusy] = React.useState(false)
  const [lookupErr, setLookupErr] = React.useState<string | null>(null)
  // BUGFIX (camera scannable on Firefox/Safari): camera availability is
  // about getUserMedia — BarcodeDetector is Chromium-only, jsQR covers the
  // rest, so the two scanners no longer gate on its presence.
  const [camSupported, setCamSupported] = React.useState<boolean>(
    () =>
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function',
  )
  const [camOn, setCamOn] = React.useState(false)
  const [now, setNow] = React.useState(() => Date.now())

  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  const streamRef = React.useRef<MediaStream | null>(null)
  const badQrToastAt = React.useRef(0)

  // ── camera lifecycle — never leave a stream running ──
  const stopCamera = React.useCallback(() => {
    const s = streamRef.current
    if (s) {
      for (const track of s.getTracks()) track.stop()
      streamRef.current = null
    }
    if (videoRef.current) videoRef.current.srcObject = null
    setCamOn(false)
  }, [])

  // BUG SWEEP R3-F9: unmount latch (same fix as contact-scanner) —
  // getUserMedia can resolve AFTER the modal was closed (permission dialog
  // open across unmount); without this guard the late stream leaks a live
  // camera track with no UI to stop it.
  const mountedRef = React.useRef(true)
  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopCamera()
    }
  }, [stopCamera])

  const startCamera = async () => {
    setManualErr(null)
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
  }

  // Resolve a scanned or typed code → lookup + key-fragment verification.
  const beginConfirm = React.useCallback(
    async (rawCode: string) => {
      const next = normalizeLinkCode(rawCode)
      if (!isValidLinkCode(next)) return
      stopCamera()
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
    [stopCamera],
  )

  // QR hit → parse; foreign QR content toasts once, scanning continues.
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

  // Camera preview + 400 ms detect loop while the camera is on.
  // Detector tier 1: BarcodeDetector (Chromium). Tier 2: jsQR canvas
  // decoding (Firefox/Safari/older Chromium). Neither → manual code only.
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

    // jsQR fallback — offscreen canvas frame grabber.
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
    const tick = () => {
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
    }
    const iv = setInterval(tick, 400)
    return () => {
      alive = false
      clearInterval(iv)
    }
  }, [camOn, onDetect, stopCamera])

  const submitManual = () => {
    const next = normalizeLinkCode(manual)
    if (!isValidLinkCode(next)) {
      setManualErr('ENTER THE 8-CHAR CODE SHOWN UNDER THE QR')
      return
    }
    void beginConfirm(next)
  }

  const backToInput = React.useCallback(() => {
    stopCamera()
    setState('input')
    setManual('')
    setManualErr(null)
    setLookup(null)
    setFragOk(null)
    setLookupErr(null)
  }, [stopCamera])

  const handleClose = React.useCallback(() => {
    stopCamera()
    onClose()
  }, [onClose, stopCamera])

  const approve = async () => {
    if (!lookup || fragOk !== true) return
    stopCamera()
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
      className="fixed inset-0 z-[95] flex items-center justify-center bg-erk-bg/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={t('link.scanTitle')}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose()
      }}
    >
      <div className="erk-modal-in max-h-[88vh] w-full max-w-md overflow-y-auto erk-scroll rounded-3xl border border-erk-line bg-erk-surface p-4 shadow-2xl">
        {/* header */}
        <div className="flex items-center justify-between pb-3">
          <NDotText className="text-[16px] font-bold" weight={700}>
            {t('link.scanTitle')}
          </NDotText>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t('common.close')}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-erk/10 text-erk-dim hover:bg-erk/20 hover:text-erk"
          >
            <X size={16} />
          </button>
        </div>

        {/* signed-out guard */}
        {!me ? (
          <div className="flex flex-col items-center gap-4 py-8">
            <QrCode size={28} className="text-erk-dim" strokeWidth={1.5} aria-hidden />
            <NDotText
              className="text-center text-[11px] tracking-[0.14em] text-erk-red"
              weight={700}
            >
              {t('link.notAllowed')}
            </NDotText>
            <ErkButton variant="ghost" onClick={onClose} aria-label={t('common.close')}>
              {t('common.close')}
            </ErkButton>
          </div>
        ) : null}

        {/* ── input: camera scan + manual code ── */}
        {me && state === 'input' ? (
          <>
            <p className="text-[11px] leading-snug text-erk-dim">{t('link.scanHint')}</p>

            {camSupported ? (
              <div className="mt-4">
                {camOn ? (
                  <>
                    <video
                      ref={videoRef}
                      muted
                      playsInline
                      autoPlay
                      aria-label={t('link.scanTitle')}
                      className="max-h-64 w-full rounded-lg bg-black object-cover"
                    />
                    <ErkButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="mt-2 w-full"
                      onClick={stopCamera}
                      aria-label={t('link.scanStop')}
                    >
                      {t('link.scanStop')}
                    </ErkButton>
                  </>
                ) : (
                  <ErkButton
                    type="button"
                    variant="ghost"
                    className="w-full"
                    onClick={() => void startCamera()}
                    aria-label={t('link.scanStart')}
                  >
                    <QrCode size={15} strokeWidth={1.5} aria-hidden />
                    {t('link.scanStart')}
                  </ErkButton>
                )}
              </div>
            ) : (
              <p className="mt-4 text-[10px] leading-snug text-erk-dim">{t('link.scanNoCamera')}</p>
            )}

            {/* manual code — universal fallback */}
            <form
              className="mt-4 border-t border-erk-line pt-4"
              onSubmit={(e) => {
                e.preventDefault()
                submitManual()
              }}
            >
              <ErkInput
                label={t('link.codeLabel')}
                value={manual}
                onChange={(e) => setManual(e.target.value.toUpperCase())}
                placeholder="ABCD2345"
                maxLength={8}
                autoComplete="off"
                spellCheck={false}
                className="font-ndot tracking-[0.35em] uppercase"
              />
              {manualErr ? (
                <p role="alert" className="mt-2 text-[11px] text-erk-red">
                  {manualErr}
                </p>
              ) : null}
              <ErkButton
                type="submit"
                variant="primary"
                className="mt-3 w-full"
                disabled={!isValidLinkCode(normalizeLinkCode(manual))}
                aria-label={t('link.confirm')}
              >
                {t('link.confirm')}
              </ErkButton>
            </form>
          </>
        ) : null}

        {/* ── confirm: verify fragment, then approve ── */}
        {me && state === 'confirm' ? (
          <>
            {lookupBusy ? (
              <div className="flex flex-col items-center gap-3 py-10">
                <DotSpinner />
              </div>
            ) : null}

            {!lookupBusy && lookupErr ? (
              <div className="py-6 text-center">
                <p
                  role="alert"
                  className="font-ndot text-[11px] tracking-[0.08em] text-erk-red"
                >
                  {lookupErr}
                </p>
                <ErkButton
                  type="button"
                  variant="ghost"
                  className="mt-4 w-full"
                  onClick={backToInput}
                  aria-label={t('common.cancel')}
                >
                  {t('common.cancel')}
                </ErkButton>
              </div>
            ) : null}

            {!lookupBusy && lookup ? (
              <div className="mt-1 flex flex-col items-center gap-3 text-center">
                <NDotText className="text-[13px] tracking-[0.14em] text-erk-bright" weight={900}>
                  {t('link.confirm')}
                </NDotText>
                <p className="font-ndot text-2xl tracking-[0.35em] text-erk-bright">{code}</p>
                {fragOk ? (
                  <ErkBadge tone="white">{t('link.fragOk')}</ErkBadge>
                ) : (
                  <p
                    role="alert"
                    className="font-ndot text-[11px] leading-snug tracking-[0.08em] text-erk-red"
                  >
                    {t('link.fragBad')}
                  </p>
                )}
                <NDotText className="text-[9px] tracking-[0.22em] text-erk-dim" weight={400}>
                  {t('link.confirmExpires', { secs: secsLeft })}
                </NDotText>
                <div className="mt-1 flex w-full flex-col gap-2">
                  <ErkButton
                    type="button"
                    variant="danger"
                    size="lg"
                    className="w-full"
                    disabled={fragOk !== true || secsLeft <= 0}
                    onClick={() => void approve()}
                    aria-label={t('link.approve')}
                  >
                    {t('link.approve')}
                  </ErkButton>
                  <ErkButton
                    type="button"
                    variant="ghost"
                    className="w-full"
                    onClick={backToInput}
                    aria-label={t('common.cancel')}
                  >
                    {t('common.cancel')}
                  </ErkButton>
                </div>
              </div>
            ) : null}
          </>
        ) : null}

        {/* ── working: sealing + delivering the vault ── */}
        {me && state === 'working' ? (
          <div className="flex flex-col items-center gap-3 py-10">
            <DotSpinner className="text-erk-red" />
            <NDotText className="text-center text-[10px] tracking-[0.18em] text-erk" weight={700}>
              {t('link.working')}
            </NDotText>
          </div>
        ) : null}

        {/* ── done ── */}
        {me && state === 'done' ? (
          <div className="flex flex-col items-center gap-4 py-8">
            <CheckCheck size={28} className="text-erk-bright" strokeWidth={1.5} aria-hidden />
            <p className="max-w-[20rem] text-center text-[12px] leading-relaxed text-erk">
              {t('link.linked')}
            </p>
            <ErkButton
              type="button"
              variant="primary"
              className="w-full"
              onClick={handleClose}
              aria-label={t('common.close')}
            >
              {t('common.close')}
            </ErkButton>
          </div>
        ) : null}
      </div>
    </div>
  )
}
