'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — CIPHERSCOPE. Live proof-of-E2EE inspector: shows the
// raw opaque envelopes the relay server actually stores.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { format } from 'date-fns'
import { useErkama } from '@/lib/store'
import { DotRule, ErkBadge, ErkSectionTitle, NDotText } from './primitives'

function group4(hex: string): string {
  return hex.match(/.{1,4}/g)?.join(' ') ?? hex
}

export default function CipherScope({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useErkama((s) => s.me)
  const conversations = useErkama((s) => s.conversations)
  const activeId = useErkama((s) => s.activeId)
  const cipherLog = useErkama((s) => s.cipherLog)

  // SHA-256 thumbprint of my public identity JWK (WebCrypto, live).
  const [thumb, setThumb] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!me) {
      setThumb(null)
      return
    }
    let alive = true
    const bytes = new TextEncoder().encode(JSON.stringify(me.publicIdentityKey))
    crypto.subtle
      .digest('SHA-256', bytes)
      .then((buf) => {
        if (!alive) return
        const hex = Array.from(new Uint8Array(buf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
        setThumb(group4(hex.slice(0, 16).toUpperCase()))
      })
      .catch(() => {
        if (alive) setThumb(null)
      })
    return () => {
      alive = false
    }
  }, [me])

  if (!open || !me) return null

  const activeConv = activeId ? conversations.find((c) => c.id === activeId) : undefined
  const keyMode = activeConv
    ? activeConv.type === 'GROUP'
      ? 'MEGOLM-STYLE GROUP KEY (WRAPPED PER MEMBER)'
      : 'STATIC-STATIC ECDH → HKDF-SHA256'
    : 'NO ACTIVE SESSION'
  const envelopes = [...cipherLog].reverse()

  return (
    <>
      {/* backdrop (mobile + desktop) */}
      <div className="fixed inset-0 z-[65] bg-erk-bg/60" onClick={onClose} aria-hidden />

      <aside
        className="erk-scroll fixed inset-y-0 right-0 z-[70] w-full overflow-y-auto border-l border-erk-line bg-erk-bg/95 backdrop-blur-sm sm:w-[380px]"
        role="complementary"
        aria-label="CipherScope inspector"
      >
        {/* header */}
        <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-erk-line bg-erk-bg/95 px-4 py-3 backdrop-blur-sm">
          <div className="flex items-center gap-2">
            <NDotText className="text-[12px] tracking-[0.24em] text-erk-bright" weight={900}>
              CIPHERSCOPE
            </NDotText>
            <ErkBadge tone="red">[LIVE]</ErkBadge>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="font-ndot flex h-7 w-7 items-center justify-center border border-erk-line text-[12px] text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk"
          >
            ✕
          </button>
        </header>

        <div className="p-4 pb-8">
          {/* ── session crypto ── */}
          <section>
            <ErkSectionTitle>SESSION CRYPTO</ErkSectionTitle>
            <DotRule className="mb-3" />
            <div className="space-y-2 font-mono text-[10px] leading-relaxed text-erk">
              <div className="flex items-baseline justify-between gap-3">
                <span className="shrink-0 text-erk-dim">ID.KEY.X</span>
                <span className="truncate">{me.publicIdentityKey.x?.slice(0, 24) ?? '—'}…</span>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <span className="shrink-0 text-erk-dim">CURVE</span>
                <span>ECDH P-256</span>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <span className="shrink-0 text-erk-dim">CONTENT.KEY</span>
                <span className="text-right">{keyMode}</span>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <span className="shrink-0 text-erk-dim">JWK.SHA256</span>
                <span className={thumb ? '' : 'text-erk-dim'}>{thumb ?? 'COMPUTING…'}</span>
              </div>
            </div>
          </section>

          {/* ── outgoing envelopes ── */}
          <section className="mt-7">
            <ErkSectionTitle
              right={<span className="font-ndot text-[9px] text-erk-dim">{cipherLog.length}</span>}
            >
              OUTGOING ENVELOPES
            </ErkSectionTitle>
            <DotRule className="mb-3" />
            {envelopes.length === 0 ? (
              <div className="text-[11px] text-erk-dim">No envelopes captured yet — send a signal.</div>
            ) : (
              envelopes.map((env) => (
                <div key={`${env.id}-${env.createdAt}`} className="mb-2 border border-erk-line bg-erk-bg p-2.5">
                  <div className="flex items-center justify-between gap-2 font-ndot text-[9px] text-erk-dim">
                    <span>[{env.id.slice(0, 10)}]</span>
                    <span>{format(new Date(env.createdAt), 'HH:mm:ss')}</span>
                  </div>
                  <div className="mt-1.5 break-all font-mono text-[10px] text-erk">IV {env.iv}</div>
                  <div className="mt-0.5 break-all font-mono text-[10px] text-erk-dim">
                    CT {env.ciphertext.slice(0, 64)}…
                  </div>
                  <div className="mt-1.5 font-mono text-[10px] text-erk-dim/70">
                    {env.bytes} B :: {env.algorithm}
                  </div>
                </div>
              ))
            )}
          </section>

          {/* ── relay reality check ── */}
          <div className="mt-7 border border-erk-red/50 bg-erk-red/5 p-3 text-[11px] leading-relaxed text-erk">
            THIS IS EXACTLY WHAT THE RELAY SERVER SEES. WITHOUT YOUR PRIVATE KEY THESE BYTES ARE INERT.
            <div className="erk-scan relative mt-3 h-[30px] overflow-hidden hairline" />
          </div>
        </div>
      </aside>
    </>
  )
}
