// ─────────────────────────────────────────────────────────────
// THE BLOOD COMPONENT FORGE — catalog index.
// 33 UI components whose logic is written in the Blood language
// (blood-lang.org) and verified by the real Blood compiler — in
// the visitor's browser on /blood/components, and in CI-style
// verification here via scripts/verify-blood-components.mjs.
// The E2EE protocol layer is NOT part of this: it keeps its own
// audited cryptographic runtime.
// ─────────────────────────────────────────────────────────────
import type { BloodComponent, BloodFamily } from './types'
import { CORE_COMPONENTS } from './core'
import { LAYOUT_COMPONENTS } from './layout'
import { DATA_COMPONENTS } from './data'
import { CONTROL_COMPONENTS } from './controls'
import { UCXP_COMPONENTS } from './ucxp'

export type { BloodComponent, BloodFamily, BloodDemo, DemoValue } from './types'
export { CORE_COMPONENTS, LAYOUT_COMPONENTS, DATA_COMPONENTS, CONTROL_COMPONENTS, UCXP_COMPONENTS }

export const BLOOD_COMPONENTS: BloodComponent[] = [
  ...CORE_COMPONENTS,
  ...LAYOUT_COMPONENTS,
  ...DATA_COMPONENTS,
  ...CONTROL_COMPONENTS,
  ...UCXP_COMPONENTS,
]

export const FAMILY_META: Record<BloodFamily, { label: string; blurb: string }> = {
  core: { label: 'CORE', blurb: 'Primitives: badges, chips, counters, toggles, toasts.' },
  layout: { label: 'LAYOUT', blurb: 'Rhythm and geometry: stacks, grids, spacers, tokens.' },
  data: { label: 'DATA', blurb: 'Numbers into pixels: meters, sparklines, tables, QR grids.' },
  controls: { label: 'CONTROLS', blurb: 'Input machinery: tabs, sliders, search, accordions.' },
  ucxp: { label: 'UCXP', blurb: 'Messenger domain: trust, sessions, PQ ciphers, receipts.' },
}
