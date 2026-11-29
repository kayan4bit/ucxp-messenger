'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER BY KAYAN ERKAMA — Greeting gate (first run).
// The owner's design language: editorial hero on flowing silk,
// white glass disclosure card, accent CTA. Before entering the app
// the user must explicitly accept the Terms of Service and Privacy
// & Policy — the four honest disclosures stay (E2EE by design,
// unrecoverable passwords, Z.ai hosting-layer trackers we cannot
// block, zero UCXP-side data collection). Acceptance persists in
// localStorage under 'ucxp.beta-accepted'; this component only
// renders the gate and reports intent via onAccept().
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import { motion } from 'framer-motion'
import { useI18n } from '@/lib/i18n'
import { DotSwitch } from '@/components/ucxp/primitives'
import { AmbientBackground, Sheen, useSpecular } from '@/components/glass/glass'
import { SilkGlassTopBar } from '@/components/ucxp/auth-chrome'

const GATE_CREDITS = 'MADE BY THE UCXP PROJECT × GHOST PROJECT'
const FULL_CREDITS =
  'UCXP MESSENGER BY KAYAN ERKAMA — MADE BY THE UCXP PROJECT AND GHOST PROJECT — KAYAN ERKAMA'

/** The four honest disclosures — i18n keys, resolved at render time. */
const GATE_BULLET_KEYS: readonly string[] = [
  'beta.bulletE2EE',
  'beta.bulletPasswords',
  'beta.bulletTrackers',
  'beta.bulletBugs',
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
  const { t } = useI18n()
  const [accepted, setAccepted] = React.useState(false)
  const showLegalRow = Boolean(onOpenTerms || onOpenPrivacy)
  const cardSpec = useSpecular()

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-erk-bg text-erk-fg">
      <AmbientBackground />

      <SilkGlassTopBar />

      {/* hero + gate column */}
      <main className="relative z-[1] flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-3xl">
          {/* editorial hero — the owner's Figma voice */}
          <div className="erk-fade-up mx-auto max-w-3xl text-center">
            <p className="lg-hero-eyebrow">{t('gate.heroEyebrow')}</p>
            <h1 className="lg-hero-title mt-4">
              {t('gate.heroLine1')}
              <br />
              {t('gate.heroLine2')}
            </h1>
            <p className="lg-hero-sub mx-auto mt-5 max-w-md">{t('gate.heroSub')}</p>
          </div>

          {/* gate column — card, legal row, CTA */}
          <div className="mx-auto mt-9 w-full max-w-md">

          {/* disclosure card — floating Liquid Glass panel */}
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 26, delay: 0.12 }}
            className="lg-panel mt-9"
            {...cardSpec}
          >
            <Sheen />
            <div className="relative z-[1] px-1.5 py-1.5">
              {GATE_BULLET_KEYS.map((k) => (
                <div
                  key={k}
                  className="flex items-start gap-3 border-b border-erk-line/50 px-4 py-3 last:border-b-0"
                >
                  <span
                    aria-hidden
                    className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-erk-accent"
                  />
                  <p className="text-[12px] leading-relaxed text-erk/85">{t(k)}</p>
                </div>
              ))}

              {/* acceptance switch — inside the same glass card */}
              <div className="flex items-center justify-between gap-3 border-t border-erk-line/60 px-4 py-3.5">
                <span className="text-[12px] font-medium text-erk">
                  {t('beta.acceptance')}
                </span>
                <DotSwitch
                  checked={accepted}
                  onChange={setAccepted}
                  label={t('beta.acceptance')}
                />
              </div>
            </div>
          </motion.div>

          {/* legal document links — ghost glass pills */}
          {showLegalRow ? (
            <div className="mt-4 flex gap-3">
              {onOpenTerms ? (
                <button
                  type="button"
                  onClick={onOpenTerms}
                  className="lg-glass-btn flex-1 rounded-full px-4 py-3 text-[12px] font-semibold text-erk"
                >
                  {t('beta.readTerms')}
                </button>
              ) : null}
              {onOpenPrivacy ? (
                <button
                  type="button"
                  onClick={onOpenPrivacy}
                  className="lg-glass-btn flex-1 rounded-full px-4 py-3 text-[12px] font-semibold text-erk"
                >
                  {t('beta.readPrivacy')}
                </button>
              ) : null}
            </div>
          ) : null}

          {/* enter — accent CTA pill (the Figma blue button) */}
          <motion.button
            type="button"
            disabled={!accepted}
            onClick={onAccept}
            whileTap={accepted ? { scale: 0.96 } : undefined}
            className="lg-cta mt-4 flex w-full items-center justify-center rounded-full px-6 py-4 text-[13px] font-bold tracking-[0.14em]"
          >
            {t('gate.stepInside')}
          </motion.button>
          <p
            className={
              'mt-3 text-center text-[10px] tracking-[0.2em] ' +
              (accepted ? 'text-erk-ok' : 'text-erk-dim/70')
            }
          >
            {accepted ? '✓ ' + t('beta.acceptance') : t('beta.enter')}
          </p>
          </div>
        </div>
      </main>

      {/* bottom strip — full credits & brand */}
      <footer className="relative z-[1] mt-auto px-4 pb-5 pt-2 text-center sm:px-6">
        <p className="text-[9px] tracking-[0.22em] text-erk-dim">{GATE_CREDITS}</p>
        <p className="mt-1 text-[9px] leading-[13px] tracking-[0.18em] text-erk-dim/70">
          {FULL_CREDITS}
        </p>
      </footer>
    </div>
  )
}
