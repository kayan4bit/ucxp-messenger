'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — SAS (Short Authentication String) peer verification.
// Matrix-style emoji safety number derived from the combined
// identity fingerprint. Compare over a trusted side channel.
// Inner panels are mount-keyed so state resets per open/target.
// ─────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { useErkama } from '@/lib/store'
import { useI18n } from '@/lib/i18n'
import { decimalSAS, emojiSAS } from '@/lib/e2ee/core'
import {
  DotSpinner,
  ErAvatar,
  ErkBadge,
  ErkButton,
  ErModal,
  NDotText,
} from '@/components/ucxp/primitives'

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

export default function VerifyModal({
  open,
  onClose,
  userIds,
}: {
  open: boolean
  onClose: () => void
  userIds: string[]
}) {
  const { t } = useI18n()
  return (
    <ErModal open={open} onClose={onClose} width="max-w-md" title={t('verify.title')}>
      {open ? <VerifyBody userIds={userIds} onClose={onClose} /> : null}
    </ErModal>
  )
}

function VerifyBody({
  userIds,
  onClose,
}: {
  userIds: string[]
  onClose: () => void
}) {
  const users = useErkama((s) => s.users)
  const verified = useErkama((s) => s.verified)
  const { t } = useI18n()
  const [picked, setPicked] = useState<string | null>(null)

  // Single-target usage skips the picker step entirely.
  const target = userIds.length === 1 ? userIds[0] : picked

  if (!target) {
    return (
      <div>
        <NDotText className="mb-3 block text-[10px] tracking-[0.2em] text-erk-dim">
          {t('verify.selectPeer')}
        </NDotText>
        <div className="hairline divide-y divide-erk-line">
          {userIds.map((id) => {
            const u = users[id]
            return (
              <button
                key={id}
                type="button"
                onClick={() => setPicked(id)}
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-erk/5"
              >
                <ErAvatar name={u?.displayName ?? '?'} accent={u?.accent ?? '#D71921'} size={34} />
                <span className="min-w-0 flex-1 truncate text-[13px] text-erk">
                  {u?.displayName ?? id.slice(0, 10)}
                </span>
                {verified[id] ? <ErkBadge tone="white">[VERIFIED]</ErkBadge> : null}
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

  const [fp, setFp] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [qrSvg, setQrSvg] = useState<string | null>(null)

  // Compute the combined fingerprint for this peer.
  useEffect(() => {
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
  useEffect(() => {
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
    <div>
      {/* header */}
      <div className="flex items-center gap-3">
        <ErAvatar name={peerName} accent={peer?.accent ?? '#D71921'} size={44} />
        <div className="min-w-0 flex-1">
          <NDotText className="block truncate text-[12px] text-erk-bright" weight={900}>
            {peerName}
          </NDotText>
          <span className="font-ndot text-[9px] text-erk-dim">
            {me?.displayName ?? t('verify.me')} ⇄ {peerName}
          </span>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <ErkBadge tone="outline">[SAS::EMOJI]</ErkBadge>
          {isVerified ? <ErkBadge tone="white">[VERIFIED]</ErkBadge> : null}
        </div>
      </div>

      {/* body */}
      {error ? (
        <div className="py-10 text-center">
          <NDotText className="text-[11px] text-erk-red" weight={700}>
            {error}
          </NDotText>
        </div>
      ) : !fp ? (
        <div className="flex items-center justify-center gap-2 py-10">
          <DotSpinner />
          <NDotText className="text-[10px] text-erk-dim">{t('verify.computing')}</NDotText>
        </div>
      ) : (
        <>
          {keyChanged ? (
            <div
              role="alert"
              className="font-ndot mt-4 border-l-2 border-erk-red bg-erk-red/10 px-3 py-2 text-[10px] tracking-[0.08em] text-erk-red"
            >
              {t('unverified.warn')}
            </div>
          ) : null}
          <div className="mt-5 flex justify-center gap-2">
            {emojiSAS(fp).map((e, i) => (
              <div
                key={i}
                className="hairline flex h-11 w-11 items-center justify-center text-3xl leading-none"
              >
                {e}
              </div>
            ))}
          </div>
          <p className="mt-4 text-center font-ndot text-lg tracking-[0.3em] text-erk-bright">
            {decimalSAS(fp)}
          </p>

          {/* 60-digit safety number (WhatsApp-style) */}
          <div className="mt-4">
            <NDotText className="mb-1.5 block text-center text-[10px] tracking-[0.2em] text-erk-dim">
              {t('verify.safetyNumber')}
            </NDotText>
            <p className="break-all text-center font-mono text-[12px] leading-relaxed tracking-[0.06em] text-erk">
              {safetyDigits}
            </p>
          </div>

          {/* QR of the safety payload — scan to compare out-of-band */}
          <div className="mt-4 flex flex-col items-center gap-2">
            <div
              className="hairline flex h-[188px] w-[188px] items-center justify-center bg-white p-1"
              aria-label={t('verify.qr')}
            >
              {qrSvg && safetyDigits ? (
                <div
                  className="[&_svg]:h-full [&_svg]:w-full"
                  // Self-generated SVG from our own safety payload (not user content).
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
              ) : (
                <DotSpinner className="text-erk-dim" />
              )}
            </div>
            <NDotText className="text-[9px] tracking-[0.16em] text-erk-dim">
              {t('verify.qr')}
            </NDotText>
          </div>

          <p className="mt-3 break-all text-center font-mono text-[10px] text-erk-dim">{fp}</p>
          <p className="mt-4 text-center text-[12px] leading-relaxed text-erk">
            {t('verify.compareHint', { name: peerName })}
          </p>
        </>
      )}

      {/* actions */}
      <div className="mt-6 flex flex-col gap-2">
        {isVerified ? (
          <ErkButton
            variant="ghost"
            onClick={removeVerification}
            aria-label="Remove verification"
            style={{ borderColor: 'rgba(215, 25, 33, 0.45)', color: '#D71921' }}
          >
            {t('verify.removeVerification')}
          </ErkButton>
        ) : null}
        <div className="flex gap-2">
          <ErkButton
            variant="primary"
            className="flex-1"
            disabled={!fp || !!error}
            onClick={doVerify}
          >
            {t('verify.theyMatch')}
          </ErkButton>
          <ErkButton variant="ghost" className="flex-1" onClick={decline}>
            {t('verify.noMatch')}
          </ErkButton>
        </div>
      </div>
    </div>
  )
}
