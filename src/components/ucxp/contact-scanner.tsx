'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — CONTACT QR scanner (scan-to-add + auto-verify).
// Fixed-overlay modal opened from Settings → CONTACT QR → SCAN.
//
//   input    — BarcodeDetector camera scan; manual @handle fallback
//              (handle-only adds are NEVER auto-verified)
//   confirm  — server lookup by handle + identity-key comparison:
//              scanned QR key === server publicIdentityKey?
//              MATCH → verified add; MISMATCH → red tamper alert, refused
//   working  — store.addContact() (+ store.confirmVerifyViaQr on match)
//   done     — contact saved
//
// Camera lifecycle is strict: every transition out of scanning and
// every unmount stops all MediaStream tracks.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { CheckCheck, QrCode, ScanLine, ShieldAlert, X } from 'lucide-react'
import jsQR from 'jsqr'
import { api } from '@/lib/api'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import {
  contactKeysMatch,
  parseContactQrPayload,
  type ContactQrPayload,
} from '@/lib/contact-qr'
import {
  DotSpinner,
  ErAvatar,
  ErkBadge,
  ErkButton,
  ErkInput,
  NDotText,
} from '@/components/ucxp/primitives'
import type { PublicUser } from '@/lib/contracts'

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

const HANDLE_INPUT_RE = /^[a-z0-9_]{3,24}$/

export default function ContactScanner({
  onClose,
  /** Deep-link entry (?add=): a scanned QR payload/link to confirm on
   *  mount — skips the camera surface entirely (native-camera flow). */
  initialPayload,
}: {
  onClose: () => void
  initialPayload?: string | null
}) {
  const { t } = useI18n()
  const me = useErkama((s) => s.me)
  const pushToast = useErkama((s) => s.pushToast)
  const fingerprintWith = useErkama((s) => s.fingerprintWith)
  const confirmVerifyViaQr = useErkama((s) => s.confirmVerifyViaQr)
  const addContact = useErkama((s) => s.addContact)

  const [state, setState] = React.useState<ScanState>('input')
  const [manual, setManual] = React.useState('')
  const [manualErr, setManualErr] = React.useState<string | null>(null)
  /** The parsed QR payload being confirmed (null = manual handle mode). */
  const [qrPayload, setQrPayload] = React.useState<ContactQrPayload | null>(null)
  /** The server user resolved for the handle. */
  const [resolved, setResolved] = React.useState<PublicUser | null>(null)
  const [keysOk, setKeysOk] = React.useState<boolean | null>(null)
  const [lookupBusy, setLookupBusy] = React.useState(false)
  const [lookupErr, setLookupErr] = React.useState<string | null>(null)

  const videoRef = React.useRef<HTMLVideoElement | null>(null)
  const streamRef = React.useRef<MediaStream | null>(null)
  const badQrToastAt = React.useRef(0)

  const [camSupported, setCamSupported] = React.useState<boolean>(
    () =>
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function',
  )
  const [camOn, setCamOn] = React.useState(false)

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

  // BUG SWEEP R3-F9: unmount latch — getUserMedia can resolve AFTER the
  // modal was closed (permission dialog open across unmount); without this
  // guard the late stream leaks a live camera track with no UI to stop it.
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
      setCamSupported(false)
    }
  }

  // Resolve a handle against the server directory. When `payload` is
  // present the server key is compared against the QR-embedded key.
  const beginConfirm = React.useCallback(
    async (handle: string, payload: ContactQrPayload | null) => {
      stopCamera()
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
        const users = await api.searchUsers(q)
        const exact = users.find((u) => u.username?.toLowerCase() === q.toLowerCase())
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
    [stopCamera, t],
  )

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

  // QR hit → parse; foreign QR content toasts once, scanning continues.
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
  }, [camOn, onDetect, stopCamera])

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
    stopCamera()
    setState('input')
    setManual('')
    setManualErr(null)
    setQrPayload(null)
    setResolved(null)
    setKeysOk(null)
    setLookupErr(null)
  }, [stopCamera])

  const handleClose = React.useCallback(() => {
    stopCamera()
    onClose()
  }, [onClose, stopCamera])

  // ADD — persists the contact and, when the QR key matched the server
  // copy, anchors the verification fingerprint (out-of-band key proof).
  const add = async () => {
    if (!resolved) return
    stopCamera()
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
    !!resolved &&
    resolved.id !== me?.id &&
    (qrPayload === null || keysOk === true)

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-erk-bg/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={t('contactQr.scanTitle')}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose()
      }}
    >
      <div className="erk-modal-in max-h-[88vh] w-full max-w-md overflow-y-auto erk-scroll rounded-3xl border border-erk-line bg-erk-surface p-4 shadow-2xl">
        {/* header */}
        <div className="flex items-center justify-between pb-3">
          <NDotText className="text-[16px] font-bold" weight={700}>
            {t('contactQr.scanTitle')}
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
              {t('contactQr.notAllowed')}
            </NDotText>
            <ErkButton variant="ghost" onClick={onClose} aria-label={t('common.close')}>
              {t('common.close')}
            </ErkButton>
          </div>
        ) : null}

        {/* ── input: camera scan + manual handle ── */}
        {me && state === 'input' ? (
          <>
            <p className="text-[11px] leading-snug text-erk-dim">{t('contactQr.scanHint')}</p>

            {camSupported ? (
              <div className="mt-4">
                {camOn ? (
                  <>
                    <video
                      ref={videoRef}
                      muted
                      playsInline
                      autoPlay
                      aria-label={t('contactQr.scanTitle')}
                      className="max-h-64 w-full rounded-lg bg-black object-cover"
                    />
                    <ErkButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="mt-2 w-full"
                      onClick={stopCamera}
                      aria-label={t('contactQr.scanStop')}
                    >
                      {t('contactQr.scanStop')}
                    </ErkButton>
                  </>
                ) : (
                  <ErkButton
                    type="button"
                    variant="ghost"
                    className="w-full"
                    onClick={() => void startCamera()}
                    aria-label={t('contactQr.scanStart')}
                  >
                    <ScanLine size={15} strokeWidth={1.5} aria-hidden />
                    {t('contactQr.scanStart')}
                  </ErkButton>
                )}
              </div>
            ) : (
              <p className="mt-4 text-[10px] leading-snug text-erk-dim">
                {t('contactQr.scanNoCamera')}
              </p>
            )}

            {/* manual handle — universal fallback (adds WITHOUT verify) */}
            <form
              className="mt-4 border-t border-erk-line pt-4"
              onSubmit={(e) => {
                e.preventDefault()
                submitManual()
              }}
            >
              <ErkInput
                label={t('contactQr.handleLabel')}
                value={manual}
                onChange={(e) => setManual(e.target.value.toLowerCase())}
                placeholder="@handle"
                maxLength={24}
                autoComplete="off"
                spellCheck={false}
                className="font-ndot tracking-[0.2em] lowercase"
              />
              {manualErr ? (
                <p role="alert" className="mt-2 text-[11px] text-erk-red">
                  {manualErr}
                </p>
              ) : null}
              <p className="mt-2 text-[10px] leading-snug text-erk-dim/80">
                {t('contactQr.manualHint')}
              </p>
              <ErkButton
                type="submit"
                variant="primary"
                className="mt-3 w-full"
                disabled={!HANDLE_INPUT_RE.test(manual.trim().toLowerCase().replace(/^@/, ''))}
                aria-label={t('contactQr.lookup')}
              >
                {t('contactQr.lookup')}
              </ErkButton>
            </form>
          </>
        ) : null}

        {/* ── confirm: server lookup + identity-key comparison ── */}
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

            {!lookupBusy && resolved ? (
              <div className="mt-1 flex flex-col items-center gap-3 text-center">
                <ErAvatar
                  name={resolved.displayName}
                  accent={resolved.accent ?? '#D71921'}
                  size={56}
                />
                <NDotText className="text-[15px] tracking-[0.1em] text-erk-bright" weight={900}>
                  {resolved.displayName}
                </NDotText>
                <p className="font-ndot text-[11px] tracking-[0.22em] text-erk-dim">
                  @{resolved.username}
                </p>

                {qrPayload === null ? (
                  <>
                    <ErkBadge tone="outline">{t('contactQr.unverifiedAdd')}</ErkBadge>
                    <p className="max-w-[22rem] text-[10px] leading-snug text-erk-dim">
                      {t('contactQr.manualNote')}
                    </p>
                  </>
                ) : keysOk ? (
                  <>
                    <ErkBadge tone="white">{t('contactQr.keysOk')}</ErkBadge>
                    <p className="max-w-[22rem] text-[10px] leading-snug text-erk-dim">
                      {t('contactQr.keysOkNote')}
                    </p>
                  </>
                ) : (
                  <div
                    role="alert"
                    className="flex flex-col items-center gap-2 border-l-2 border-erk-red bg-erk-red/10 px-3 py-2.5"
                  >
                    <ShieldAlert size={18} className="text-erk-red" strokeWidth={1.5} aria-hidden />
                    <p className="font-ndot text-[11px] leading-snug tracking-[0.08em] text-erk-red">
                      {t('contactQr.keysBad')}
                    </p>
                    <p className="max-w-[22rem] text-[10px] leading-snug text-erk-red/80">
                      {t('contactQr.keysBadNote')}
                    </p>
                  </div>
                )}

                <div className="mt-1 flex w-full flex-col gap-2">
                  <ErkButton
                    type="button"
                    variant={qrPayload && !keysOk ? 'ghost' : 'primary'}
                    className="w-full"
                    disabled={!canAdd}
                    onClick={() => void add()}
                    aria-label={t('contactQr.add')}
                  >
                    {t('contactQr.add')}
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

        {/* ── working ── */}
        {me && state === 'working' ? (
          <div className="flex flex-col items-center gap-3 py-10">
            <DotSpinner className="text-erk-red" />
            <NDotText className="text-center text-[10px] tracking-[0.18em] text-erk" weight={700}>
              {t('contactQr.working')}
            </NDotText>
          </div>
        ) : null}

        {/* ── done ── */}
        {me && state === 'done' ? (
          <div className="flex flex-col items-center gap-4 py-8">
            <CheckCheck size={28} className="text-erk-bright" strokeWidth={1.5} aria-hidden />
            <p className="max-w-[20rem] text-center text-[12px] leading-relaxed text-erk">
              {qrPayload && keysOk
                ? t('contactQr.addedVerified')
                : t('contactQr.addedPlain')}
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
