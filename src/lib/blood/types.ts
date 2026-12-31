// ─────────────────────────────────────────────────────────────
// Blood component catalog — shared types.
// Every `blood` field is REAL Blood source (Blood 0.0.26 via
// blood-web 0.4.0 — the newest npm release of the compiler):
// the gallery compiles it live in the visitor's browser and runs
// its tests; CI (scripts/verify-blood-components.mjs) does the
// same on every push. Keep sources inside the verified language
// surface (see scripts/probe-blood*.mjs) — no print, no string
// `+`, no array push, no field mutation on borrowed params, test
// names must not collide with fn names.
// ─────────────────────────────────────────────────────────────

export type BloodFamily = 'core' | 'layout' | 'data' | 'controls' | 'nav' | 'feedback' | 'overlay' | 'ucxp'

export type DemoValue = string | number | boolean | string[] | number[] | (string | number | boolean)[][]

export interface BloodDemo {
  kind: string
  [key: string]: DemoValue
}

export interface BloodComponent {
  /** URL-safe id, also used as the Blood namespace tail: ucxp.ui.<id> */
  id: string
  name: string
  family: BloodFamily
  blurb: string
  /** Full Blood source, self-contained (namespace + pub fns + tests). */
  blood: string
  /** Mirror demo for the visual stage (values match the Blood logic). */
  demo: BloodDemo
}
