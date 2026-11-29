'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — CONTACT QR panel (MY QR — show to be added).
// Fixed-overlay modal opened from Settings → CONTACT QR → SHOW MY QR.
//
// The QR carries THIS account's @handle + FULL canonical identity
// public key. Whoever scans it adds the contact AND auto-verifies
// the identity key out-of-band (the server copy must match the QR).
// Nothing secret is exposed: identity PUBLIC keys and handles are
// directory data — the QR leaks nothing the server doesn't have.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { QRCodeCanvas } from 'qrcode.react'
import { Check, Copy, UserRoundCheck, X } from 'lucide-react'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { contactFragOf, makeContactQrLink, makeContactQrPayload } from '@/lib/contact-qr'
import { DotSpinner, NDotText } from '@/components/ucxp/primitives'

export default function ContactQrPanel({ onClose }: { onClose: () => void }) {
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

  const displayName = me?.displayName ?? '?'
  const handle = me?.username ? `@${me.username}` : ''

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-erk-bg/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={t('contactQr.myTitle')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="erk-modal-in max-h-[88vh] w-full max-w-md overflow-y-auto erk-scroll rounded-3xl border border-erk-line bg-erk-surface p-4 shadow-2xl">
        {/* header */}
        <div className="flex items-center justify-between pb-3">
          <NDotText className="text-[16px] font-bold" weight={700}>
            {t('contactQr.myTitle')}
          </NDotText>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-erk/10 text-erk-dim hover:bg-erk/20 hover:text-erk"
          >
            <X size={16} />
          </button>
        </div>

        {err ? (
          <p role="alert" className="py-8 text-center font-ndot text-[11px] text-erk-red">
            {err}
          </p>
        ) : !payload ? (
          <div className="flex flex-col items-center gap-3 py-10">
            <DotSpinner />
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 pb-2 text-center">
            {/* QR — dark-on-white for scannability, Nothing-red scan beam */}
            <div className="relative overflow-hidden rounded-lg bg-white p-3">
              <QRCodeCanvas
                value={link ?? payload}
                size={200}
                includeMargin={false}
                role="img"
                aria-label={t('contactQr.myTitle')}
              />
              <span
                aria-hidden
                className="ucxp-link-beam pointer-events-none absolute left-0 top-[6%] h-[2px] w-full"
              />
            </div>
            <NDotText className="text-[15px] tracking-[0.1em] text-erk-bright" weight={900}>
              {displayName}
            </NDotText>
            <p className="font-ndot text-[11px] tracking-[0.22em] text-erk-dim">{handle}</p>
            {frag ? (
              <p className="font-mono text-[10px] tracking-[0.2em] text-erk-dim">
                {t('contactQr.keyFrag')} {frag}
              </p>
            ) : null}
            {safety ? (
              <p className="font-mono text-[10px] leading-relaxed text-erk-dim/80">
                {t('contactQr.safetyHint')} {safety.slice(0, 25)}
              </p>
            ) : null}
            <p className="mt-1 max-w-[24rem] text-[11px] leading-snug text-erk-dim">
              {t('contactQr.myHint')}
            </p>
            <div className="mt-1 flex items-center gap-1.5 text-erk-dim/80">
              <UserRoundCheck size={13} strokeWidth={1.5} aria-hidden />
              <span className="font-ndot text-[9px] tracking-[0.18em]">
                {t('contactQr.autoVerify')}
              </span>
            </div>
            {/* QR LINK — copy the shareable URL (same content the QR encodes). */}
            <button
              type="button"
              onClick={() => void copyLink()}
              className="mt-2 flex h-9 items-center gap-2 rounded-full border border-erk-line px-4 text-erk transition-colors hover:bg-erk/10"
              aria-label={t('contactQr.copyLink')}
            >
              {copied ? <Check size={14} className="text-erk-red" /> : <Copy size={14} />}
              <span className="font-ndot text-[10px] tracking-[0.18em]">
                {copied ? t('contactQr.linkCopied') : t('contactQr.copyLink')}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
