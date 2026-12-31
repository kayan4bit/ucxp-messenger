// ─────────────────────────────────────────────────────────────
// THE BLOOD COMPONENT FORGE — catalog index.
// 100 UI components whose logic is written in the Blood language
// (blood-lang.org) and verified by the real Blood compiler — in
// the visitor's browser on /blood/components, and in CI-style
// verification here via scripts/verify-blood-components.mjs
// (which also emits verified.json, the build-time manifest the
// forge ships so every card shows its CI verdict instantly,
// with zero compiler download). The E2EE protocol layer is NOT
// part of this: it keeps its own audited cryptographic runtime.
// ─────────────────────────────────────────────────────────────
import type { BloodComponent, BloodFamily } from './types'
import { CORE_COMPONENTS } from './core'
import { LAYOUT_COMPONENTS } from './layout'
import { DATA_COMPONENTS } from './data'
import { CONTROL_COMPONENTS } from './controls'
import { NAV_COMPONENTS } from './nav'
import { FEEDBACK_COMPONENTS } from './feedback'
import { OVERLAY_COMPONENTS } from './overlay'
import { UCXP_COMPONENTS } from './ucxp'

export type { BloodComponent, BloodFamily, BloodDemo, DemoValue } from './types'
export {
  CORE_COMPONENTS,
  LAYOUT_COMPONENTS,
  DATA_COMPONENTS,
  CONTROL_COMPONENTS,
  NAV_COMPONENTS,
  FEEDBACK_COMPONENTS,
  OVERLAY_COMPONENTS,
  UCXP_COMPONENTS,
}

export const BLOOD_COMPONENTS: BloodComponent[] = [
  ...CORE_COMPONENTS,
  ...LAYOUT_COMPONENTS,
  ...DATA_COMPONENTS,
  ...CONTROL_COMPONENTS,
  ...NAV_COMPONENTS,
  ...FEEDBACK_COMPONENTS,
  ...OVERLAY_COMPONENTS,
  ...UCXP_COMPONENTS,
]

export const FAMILY_ORDER: BloodFamily[] = [
  'core',
  'layout',
  'data',
  'controls',
  'nav',
  'feedback',
  'overlay',
  'ucxp',
]

export const FAMILY_META: Record<BloodFamily, { label: string; blurb: string }> = {
  core: { label: 'CORE', blurb: 'Primitives: badges, chips, counters, toggles, glyphs, presence.' },
  layout: { label: 'LAYOUT', blurb: 'Rhythm and geometry: stacks, grids, shells, z-order, tokens.' },
  data: { label: 'DATA', blurb: 'Numbers into pixels: meters, sparklines, gauges, heat, tables, QR grids.' },
  controls: { label: 'CONTROLS', blurb: 'Input machinery: tabs, sliders, search, menus, dials, PIN pads.' },
  nav: { label: 'NAV', blurb: 'Wayfinding: breadcrumbs, rails, wizards, page dots, skip links.' },
  feedback: { label: 'FEEDBACK', blurb: 'The system speaks: alerts, skeletons, errors, strength, offline bands.' },
  overlay: { label: 'OVERLAY', blurb: 'Above the page: tooltips, modals, sheets, drawers, scrims, badges.' },
  ucxp: { label: 'UCXP', blurb: 'Messenger domain: trust, sessions, PQ ciphers, receipts, seals.' },
}
