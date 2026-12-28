'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — SAS (Short Authentication String) peer verification.
// Matrix-style emoji safety number derived from the combined
// identity fingerprint. Compare over a trusted side channel.
// Inner panels are mount-keyed so state resets per open/target.
// ─────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react'
import { useErkama } from '@/lib/store'
import { decimalSAS, emojiSAS } from '@/lib/e2ee/core'
import {
  DotSpinner,
  ErAvatar,
  ErkBadge,
  ErkButton,
  ErModal,
  NDotText,
} from '@/components/ucxp/primitives'

export default function VerifyModal({
  open,
  onClose,
  userIds,
}: {
  open: boolean
  onClose: () => void
  userIds: string[]
}) {
  return (
    <ErModal open={open} onClose={onClose} width="max-w-md" title="VERIFY PEER">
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
  const [picked, setPicked] = useState<string | null>(null)

  // Single-target usage skips the picker step entirely.
  const target = userIds.length === 1 ? userIds[0] : picked

  if (!target) {
    return (
      <div>
        <NDotText className="mb-3 block text-[10px] tracking-[0.2em] text-erk-dim">
          SELECT PEER TO VERIFY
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

  const [fp, setFp] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Compute the combined fingerprint for this peer.
  useEffect(() => {
    let cancelled = false
    fingerprintWith(userId)
      .then((f) => {
        if (cancelled) return
        if (!f) setError('PEER KEYS UNREACHABLE')
        else setFp(f)
      })
      .catch(() => {
        if (!cancelled) setError('PEER KEYS UNREACHABLE')
      })
    return () => {
      cancelled = true
    }
  }, [userId, fingerprintWith])

  const isVerified = verified[userId] != null
  const peer = users[userId]
  const peerName = peer?.displayName ?? 'PEER'

  const doVerify = () => {
    if (!fp) return
    confirmVerify(userId, fp)
    onClose()
  }

  const decline = () => {
    pushToast('error', 'VERIFICATION DECLINED — DO NOT TRUST THIS CHANNEL')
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
            {me?.displayName ?? 'ME'} ⇄ {peerName}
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
          <NDotText className="text-[10px] text-erk-dim">COMPUTING SAFETY NUMBER…</NDotText>
        </div>
      ) : (
        <>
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
          <p className="mt-3 break-all text-center font-mono text-[10px] text-erk-dim">{fp}</p>
          <p className="mt-4 text-center text-[12px] leading-relaxed text-erk">
            Compare these 6 emoji with {peerName} over another trusted channel. If they match,
            the channel is MitM-safe.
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
            REMOVE VERIFICATION
          </ErkButton>
        ) : null}
        <div className="flex gap-2">
          <ErkButton
            variant="primary"
            className="flex-1"
            disabled={!fp || !!error}
            onClick={doVerify}
          >
            THEY MATCH — VERIFY
          </ErkButton>
          <ErkButton variant="ghost" className="flex-1" onClick={decline}>
            NO MATCH
          </ErkButton>
        </div>
      </div>
    </div>
  )
}
