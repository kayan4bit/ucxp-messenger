'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Matrix SAS verification modal (real emoji challenge)
// Renders the state machine produced by the bridge's Rust crypto:
//   requested → sas (emoji/decimal shown, human decides) → done
//   or cancelled. The bridge NEVER auto-confirms — the human here
//   compares emojis with the other device and confirms/mismatches.
// ─────────────────────────────────────────────────────────────

import { NDotText, ErkButton, ErModal, DotSpinner } from '@/components/ucxp/primitives'
import { useMatrixStore } from '@/lib/matrix-store'
import { ShieldCheck, ShieldAlert, ShieldX } from 'lucide-react'

export function MatrixVerifyModal({
  open,
  roomId,
  onClose,
}: {
  open: boolean
  roomId: string
  onClose: () => void
}) {
  const verification = useMatrixStore((s) => s.verify[roomId] ?? null)
  const busy = useMatrixStore((s) => s.busy)
  const requestVerify = useMatrixStore((s) => s.requestVerify)
  const confirmVerify = useMatrixStore((s) => s.confirmVerify)
  const cancelVerify = useMatrixStore((s) => s.cancelVerify)

  const stage = verification?.stage ?? 'none'

  return (
    <ErModal open={open} onClose={onClose} title="[VERIFY::DEVICE]" width="max-w-sm">
      <div className="erk-fade-up">
        <NDotText className="mb-3 block text-[10px] tracking-[0.24em] text-erk-dim">
          {verification?.otherUserId || 'MATRIX PEER'}
        </NDotText>

        {/* ── REQUESTED: waiting for the other side ── */}
        {stage === 'none' || stage === 'requested' ? (
          <div className="flex flex-col items-center gap-3 py-6">
            <DotSpinner className="text-erk-bright" />
            <NDotText className="text-[12px] tracking-[0.2em] text-erk-bright" weight={700}>
              AWAITING OTHER DEVICE…
            </NDotText>
            <p className="text-center text-[11px] leading-snug text-erk-dim">
              THE SAS HANDSHAKE IS LIVE IN THIS DM. ACCEPT IT ON THE OTHER SIDE TO CONTINUE.
            </p>
            <ErkButton variant="danger" size="sm" loading={busy} onClick={() => void cancelVerify(roomId)}>
              CANCEL REQUEST
            </ErkButton>
          </div>
        ) : null}

        {/* ── SAS: emoji + decimal challenge ── */}
        {stage === 'sas' ? (
          <div className="space-y-4">
            <div
              className="grid grid-cols-4 gap-2 border border-erk-line bg-erk-surface p-3"
              aria-label="Emoji verification challenge"
            >
              {(verification?.sasEmojis ?? []).map((e, i) => (
                <div key={`${e.name}-${i}`} className="flex flex-col items-center gap-1">
                  <span className="text-[26px] leading-none" aria-hidden>
                    {e.emoji}
                  </span>
                  <span className="font-ndot text-[8px] tracking-[0.1em] text-erk-dim">{e.name}</span>
                </div>
              ))}
            </div>

            {verification?.sasDecimal?.length ? (
              <div className="hairline flex items-center justify-between px-3 py-2">
                <NDotText className="text-[9px] tracking-[0.2em] text-erk-dim">[DECIMAL]</NDotText>
                <span className="font-ndot text-[13px] tracking-[0.3em] text-erk-bright">
                  {verification.sasDecimal.join(' ')}
                </span>
              </div>
            ) : null}

            <p className="text-center text-[11px] leading-snug text-erk-dim">
              COMPARE THE SEQUENCE WITH THE OTHER DEVICE. CONFIRM ONLY IF IT MATCHES EXACTLY.
            </p>

            <div className="flex gap-2">
              <ErkButton
                variant="primary"
                size="md"
                className="flex-1"
                loading={busy}
                onClick={() => void confirmVerify(roomId)}
              >
                CONFIRM MATCH
              </ErkButton>
              <ErkButton
                variant="danger"
                size="md"
                className="flex-1"
                loading={busy}
                onClick={() => void cancelVerify(roomId)}
              >
                MISMATCH
              </ErkButton>
            </div>
          </div>
        ) : null}

        {/* ── DONE ── */}
        {stage === 'done' ? (
          <div className="flex flex-col items-center gap-3 py-6">
            <ShieldCheck size={40} className="text-erk-bright" aria-hidden />
            <NDotText className="text-[14px] tracking-[0.2em] text-erk-bright" weight={900}>
              DEVICE VERIFIED
            </NDotText>
            <p className="text-center text-[11px] leading-snug text-erk-dim">
              CROSS-SIGNING TRUST ESTABLISHED. THE OTHER DEVICE IS MARKED VERIFIED IN YOUR KEYS.
            </p>
            <ErkButton variant="ghost" size="sm" onClick={onClose}>
              CLOSE
            </ErkButton>
          </div>
        ) : null}

        {/* ── CANCELLED ── */}
        {stage === 'cancelled' ? (
          <div className="flex flex-col items-center gap-3 py-6">
            <ShieldX size={40} className="text-erk-red" aria-hidden />
            <NDotText className="flex items-center gap-2 text-[12px] tracking-[0.16em] text-erk-red" weight={700}>
              <ShieldAlert size={14} aria-hidden /> VERIFICATION CANCELLED
            </NDotText>
            <p className="text-center text-[11px] leading-snug text-erk-dim">
              THE FLOW WAS REJECTED OR TIMED OUT. YOU CAN START AGAIN.
            </p>
            <div className="flex gap-2">
              <ErkButton variant="ghost" size="sm" loading={busy} onClick={() => void requestVerify(roomId)}>
                RESTART
              </ErkButton>
              <ErkButton variant="dark" size="sm" onClick={onClose}>
                CLOSE
              </ErkButton>
            </div>
          </div>
        ) : null}
      </div>
    </ErModal>
  )
}
