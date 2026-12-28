'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Beta gate (first-run acceptance overlay).
// UCXP MESSENGER is BETA software: before entering the app the
// user must explicitly accept the Terms of Service and Privacy &
// Policy — and the four honest disclosures (E2EE by design,
// unrecoverable passwords, Z.ai hosting-layer trackers we cannot
// block, zero UCXP-side data collection). The integrator persists
// acceptance in localStorage under 'ucxp.beta-accepted'; this
// component only renders the gate and reports intent via
// onAccept().
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { cn } from '@/lib/utils'
import {
  DotRule,
  DotSwitch,
  ErkBadge,
  ErkButton,
  NDotText,
} from '@/components/ucxp/primitives'

const BRAND_BY = 'BY KAYAN ERKAMA'
const GATE_CREDITS = 'MADE BY THE UCXP PROJECT × GHOST PROJECT'
const FULL_CREDITS =
  'UCXP MESSENGER BY KAYAN ERKAMA — MADE BY THE UCXP PROJECT AND GHOST PROJECT — KAYAN ERKAMA'

/** 8×8 dot-matrix diamond — one Nothing-red (#D71921) square in the center row. */
const LOGO_ROWS: readonly string[] = [
  '00011000',
  '00111100',
  '01111110',
  '11121111',
  '11111111',
  '01111110',
  '00111100',
  '00011000',
]

function GateLogo() {
  // 64 cells — '1' white, '2' red (center row), '0' dim.
  const cells = LOGO_ROWS.flatMap((row, r) =>
    row.split('').map((ch, c) => ({ id: `${r}:${c}`, on: ch === '1', red: ch === '2' })),
  )
  return (
    <div
      role="img"
      aria-label="UCXP MESSENGER glyph"
      className="grid w-fit grid-cols-8 gap-[3px] drop-shadow-[0_0_10px_var(--erk-shadow)]"
    >
      {cells.map((cell) => (
        <span
          key={cell.id}
          className={cn(
            'h-2 w-2',
            cell.red && 'bg-erk-red shadow-[0_0_6px_rgba(215,25,33,0.9)]',
            !cell.red && cell.on && 'bg-erk-glyph',
            !cell.on && 'bg-erk/10',
          )}
        />
      ))}
    </div>
  )
}

/** The four honest disclosures, verbatim intent of the product owner. */
const GATE_BULLETS: readonly string[] = [
  'E2EE BY DESIGN — MESSAGES, CALLS AND FILES ARE ENCRYPTED END-TO-END',
  'FORGOTTEN PASSWORDS CANNOT BE RECOVERED — NOT BY US, NOT BY ANYONE',
  'Z.AI PLATFORM TRACKERS MAY EXIST AND CANNOT BE BLOCKED — THE UCXP PROJECT ITSELF COLLECTS NO DATA',
  'REPORT BUGS — EVERYTHING IS BETA, EVERYTHING MAY CHANGE',
]

export function BetaGate({
  onAccept,
  onOpenTerms,
  onOpenPrivacy,
}: {
  onAccept: () => void
  onOpenTerms?: () => void
  onOpenPrivacy?: () => void
}) {
  const [accepted, setAccepted] = React.useState(false)
  const showLegalRow = Boolean(onOpenTerms || onOpenPrivacy)

  return (
    <div className="erk-scroll fixed inset-0 z-[110] flex flex-col overflow-y-auto bg-erk-bg dot-grid-bg">
      {/* top strip */}
      <header className="hairline-b flex shrink-0 items-center justify-between px-4 py-2.5 sm:px-6">
        <NDotText weight={400} className="text-[9px] tracking-[0.22em] text-erk-dim">
          [SYS::UCXP_MESSENGER_v2.0]
        </NDotText>
        <NDotText
          weight={400}
          className="erk-blink text-[9px] tracking-[0.22em] text-erk-red"
        >
          [BETA::FIRST_RUN]
        </NDotText>
      </header>

      {/* centered gate column */}
      <section className="flex flex-1 items-center justify-center px-4 py-8 sm:px-6">
        <div className="erk-fade-up w-full max-w-md">
          {/* 8×8 diamond glyph */}
          <GateLogo />

          {/* identity */}
          <NDotText
            as="h1"
            weight={900}
            className="mt-5 text-xl leading-tight tracking-[0.18em] text-erk-bright sm:text-2xl"
          >
            UCXP MESSENGER
          </NDotText>
          <NDotText
            weight={400}
            className="mt-1.5 block text-[10px] tracking-[0.3em] text-erk-dim"
          >
            {BRAND_BY}
          </NDotText>
          <NDotText
            weight={400}
            className="mt-1 block text-[8px] tracking-[0.2em] text-erk-dim"
          >
            {GATE_CREDITS}
          </NDotText>

          <div className="mt-4">
            <ErkBadge tone="red">[BETA::USE AT OWN RISK]</ErkBadge>
          </div>

          {/* honest disclosures */}
          <div className="hairline mt-4 bg-erk-surface">
            {GATE_BULLETS.map((b) => (
              <div
                key={b}
                className="flex items-start gap-2.5 border-b border-erk-line px-3.5 py-2.5 last:border-b-0"
              >
                <span aria-hidden className="mt-[5px] h-[3px] w-[3px] shrink-0 bg-erk-dim" />
                <NDotText
                  weight={400}
                  className="text-[9px] leading-[15px] tracking-[0.1em] text-erk-dim"
                >
                  {b}
                </NDotText>
              </div>
            ))}
          </div>

          <DotRule className="my-5" />

          {/* acceptance switch */}
          <div className="hairline flex items-center justify-between gap-3 bg-erk-surface px-3.5 py-3">
            <NDotText
              weight={400}
              className="text-[10px] leading-[15px] tracking-[0.12em] text-erk"
            >
              I ACCEPT THE BETA TERMS & PRIVACY POLICY
            </NDotText>
            <DotSwitch
              checked={accepted}
              onChange={setAccepted}
              label="I accept the beta terms and privacy policy"
            />
          </div>

          {/* legal document links — only when the parent wires them */}
          {showLegalRow ? (
            <div className="mt-2 flex gap-2">
              {onOpenTerms ? (
                <ErkButton
                  size="sm"
                  variant="dark"
                  className="flex-1"
                  onClick={onOpenTerms}
                >
                  READ TERMS
                </ErkButton>
              ) : null}
              {onOpenPrivacy ? (
                <ErkButton
                  size="sm"
                  variant="dark"
                  className="flex-1"
                  onClick={onOpenPrivacy}
                >
                  READ PRIVACY
                </ErkButton>
              ) : null}
            </div>
          ) : null}

          {/* enter */}
          <ErkButton
            size="lg"
            variant="primary"
            className="mt-3 w-full"
            disabled={!accepted}
            onClick={onAccept}
          >
            ENTER MESSENGER
          </ErkButton>
          <NDotText
            weight={400}
            className="mt-2.5 block text-center text-[8px] tracking-[0.22em] text-erk-dim"
          >
            {accepted
              ? '[GATE::ACCEPTED — PROCEED AT OWN RISK]'
              : '[GATE::ACCEPTANCE REQUIRED TO PROCEED]'}
          </NDotText>
        </div>
      </section>

      {/* bottom strip — full credits & brand */}
      <footer className="hairline-t mt-auto shrink-0 px-4 py-2.5 sm:px-6">
        <NDotText
          weight={400}
          className="block text-center text-[8px] leading-[13px] tracking-[0.18em] text-erk-dim"
        >
          {FULL_CREDITS}
        </NDotText>
      </footer>
    </div>
  )
}
