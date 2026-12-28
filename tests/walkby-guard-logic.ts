// Walk-by guard v4 decision-logic test (no camera, no mediapipe).
// Drives the guard's evaluate() with synthetic detections while
// faking Date.now, verifying the scenarios that matter:
//   A. user moves freely in seat          → NEVER veiled
//   B. user leaves + returns             → brief veil, self-heals
//   C. genuine walk-by behind the user   → veiled, lifts after settle
//   D. phantom single-poll face          → never veiled
//   E. two unknown faces                 → veiled (no adoption)
//   F. cold start (slow detector warmup) → user registered, NEVER veiled
//   G. seat loss on fast movement        → seat inherited, NEVER veiled
//   H. activity fast-track adoption      → veil lifts in ~1.5 s not 4 s
//   I. v4 ACTIVE SOLO EXEMPTION          → typing return NEVER veils at all
//   J. one stray input event             → NOT a burst — normal probation
//   K. two faces while typing            → still veiled (exemption is solo-only)
// Run: npx tsx tests/walkby-guard-logic.ts
import { walkByGuard } from '../src/lib/privacy/walk-by-guard'
import type { DetectedFace } from '../src/lib/privacy/face-engine'

let fakeNow = 0
Date.now = () => fakeNow

const g = walkByGuard as unknown as {
  evaluate: (faces: DetectedFace[]) => void
  tracker: { reset: () => void }
  residents: Set<number>
  streaks: Map<number, number>
  state: string
  detail: string
  faces: number
  adoptId: number
  baselineUntil: number
  startedAt: number
  everSeated: boolean
  seatBox: { x: number; y: number; w: number; h: number } | null
  seatAt: number
  lastUserActivity: number
  clearSince: number
  activityEvents: number[]
}

function reset(): void {
  fakeNow = 0
  g.tracker.reset()
  g.residents.clear()
  g.streaks.clear()
  g.adoptId = -1
  g.clearSince = 0
  g.state = 'watching'
  g.baselineUntil = fakeNow + 4000
  g.startedAt = 0
  g.everSeated = false
  g.seatBox = null
  g.seatAt = 0
  g.lastUserActivity = 0
  g.activityEvents = []
}

function face(box: { x: number; y: number; w: number; h: number }): DetectedFace {
  return { id: -1, box, confidence: 0.9, manual: false }
}

const CENTER = { x: 0.4, y: 0.3, w: 0.2, h: 0.3 }
const CORNER = { x: 0.02, y: 0.02, w: 0.1, h: 0.14 }

let failures = 0
function check(name: string, cond: boolean, extra = ''): void {
  if (cond) {
    console.log(`  PASS  ${name}`)
  } else {
    failures++
    console.log(`  FAIL  ${name}${extra ? ` — ${extra}` : ''}`)
  }
}

function poll(faces: DetectedFace[], dt = 600): void {
  fakeNow += dt
  g.evaluate(faces)
}

console.log('A. User seated, baseline window, then moves freely — must never veil')
reset()
// startup window: same face, slowly moving (tracker keeps id)
for (let i = 0; i < 6; i++) {
  poll([face({ x: CENTER.x + i * 0.01, y: CENTER.y, w: 0.2, h: 0.3 })])
}
check('A1 residents registered at arm time', g.residents.size === 1)
check('A2 no veil during startup', g.state === 'watching')
// after window: keep drifting (each poll moves 1% — IoU stays high)
for (let i = 0; i < 12; i++) {
  poll([face({ x: CENTER.x + 0.06 + i * 0.01, y: CENTER.y + Math.sin(i) * 0.02, w: 0.2, h: 0.3 })])
}
check('A3 never veiled while moving in seat', g.state === 'watching')
check('A4 still exactly one resident seat', g.residents.size === 1, `residents=${g.residents.size}`)

console.log('B. Seat lost (user away > tracker grace, returns to a new position) — veil then self-heal')
reset()
poll([face(CENTER)]) // t=600 — resident registered during startup window
// away longer than the tracker grace (15 polls ≈ 9 s): seat id dies
for (let i = 0; i < 16; i++) poll([])
check('B1 seat pruned after long absence', g.residents.size === 0, `residents=${g.residents.size}`)
poll([face(CORNER)]) // return at a new position, streak 1, adoption candidate
check('B2 not veiled on first sighting (debounce)', g.state === 'watching')
poll([face(CORNER)]) // streak 2 → bystander (too far from old seat to inherit)
check('B3 veiled (unknown face after baseline lost)', g.state === 'veiled', `state=${g.state}`)
// stays alone, holding id — adoption after 4 s of continuous lone presence
let t = 0
do {
  poll([face(CORNER)])
  t += 600
} while (g.state === 'veiled' && t < 10000)
check('B4 self-healed: veil lifted without leaving the desk', g.state === 'watching', `t=${t}ms state=${g.state}`)
check('B5 returned face adopted as resident', g.residents.size === 1, `residents=${g.residents.size}`)
poll([face(CORNER)])
poll([face(CORNER)])
check('B6 no veil after adoption', g.state === 'watching')

console.log('C. Genuine walk-by behind a seated user — veiled, then lifts after settle')
reset()
for (let i = 0; i < 7; i++) poll([face(CENTER)]) // baseline + beyond
check('C1 watching before walk-by', g.state === 'watching')
poll([face(CENTER), face(CORNER)]) // stranger enters, streak 1
check('C2 debounce holds one poll', g.state === 'watching')
poll([face(CENTER), face(CORNER)]) // streak 2 → veil (no seat theft: far + small)
check('C3 veiled on walk-by', g.state === 'veiled')
poll([face(CENTER), face(CORNER)])
check('C4 veil persists while stranger present', g.state === 'veiled')
poll([face(CENTER)]) // stranger gone
poll([face(CENTER)], 1100) // still clear (2.2 s settle)
poll([face(CENTER)], 1100)
check('C5 veil lifted after settle window', g.state === 'watching')

console.log('D. Phantom single-poll face — never veils')
reset()
for (let i = 0; i < 7; i++) poll([face(CENTER)])
poll([face(CENTER), face(CORNER)]) // phantom appears once
poll([face(CENTER)]) // and is gone
poll([face(CENTER)])
poll([face(CENTER)])
check('D1 phantom never veiled', g.state === 'watching')

console.log('E. Two unknown faces (no baseline) — veiled, no adoption')
reset()
poll([]); poll([]); poll([]); poll([]); poll([]); poll([]); poll([]) // window passes empty
for (let i = 0; i < 12; i++) poll([face(CENTER), face(CORNER)])
check('E1 veiled with two unknown faces', g.state === 'veiled')
check('E2 nothing adopted while crowd present', g.residents.size === 0, `residents=${g.residents.size}`)

console.log('F. Cold start — detector warmup misses the baseline clock, lone user arrives late')
reset()
// baseline window passes with ZERO detections (WASM still compiling)
poll([]); poll([]); poll([]); poll([]); poll([]); poll([]); poll([]) // t=4200 > 4000
check('F1 no seat from empty frames', g.residents.size === 0)
// first LONE face appears at t=4800 — within the cold-start cap (12 s)
poll([face(CENTER)])
check('F2 no veil on first lone sighting', g.state === 'watching', `state=${g.state}`)
poll([face(CENTER)]) // streak 2 → registered as the user, no veil ever
check('F3 lone late user registered', g.residents.size === 1, `residents=${g.residents.size}`)
check('F4 never veiled (cold-start rescue)', g.state === 'watching', `state=${g.state}`)
poll([face(CENTER)])
poll([face(CENTER)])
check('F5 stays watching', g.state === 'watching')

console.log('G. Seat loss on fast movement (lean breaks tracker IoU) — seat inherited, no veil')
reset()
for (let i = 0; i < 6; i++) poll([face(CENTER)]) // user registered at center
check('G1 seat registered', g.residents.size === 1)
// one-poll fast lean to the side: no IoU overlap → fresh tracker id
const LEAN = { x: 0.75, y: 0.3, w: 0.22, h: 0.33 }
poll([face(LEAN)]) // streak 1 — debounce holds
check('G2 no veil while lean id is fresh', g.state === 'watching', `state=${g.state}`)
poll([face(LEAN)]) // streak 2 → seat inheritance (same place, similar size)
check('G3 new id inherited the seat', g.residents.size === 1, `residents=${g.residents.size}`)
check('G4 NEVER veiled on fast movement', g.state === 'watching', `state=${g.state}`)
poll([face(LEAN)])
poll([face(LEAN)])
check('G5 stays watching', g.state === 'watching')

console.log('H. Activity fast-track — typing user re-locks in ~1.5 s instead of 4 s')
reset()
poll([face(CENTER)]) // resident registered
for (let i = 0; i < 16; i++) poll([]) // away past grace — seat dies
poll([face(CORNER)]) // return, streak 1
poll([face(CORNER)]) // streak 2 → veiled (far from dead seat)
check('H1 veiled before fast-track', g.state === 'veiled')
g.lastUserActivity = fakeNow // user is at the keyboard (ONE event — not a burst)
let ht = 0
do {
  poll([face(CORNER)])
  ht += 600
} while (g.state === 'veiled' && ht < 5000)
check('H2 veil lifted fast (active user)', g.state === 'watching', `t=${ht}ms state=${g.state}`)
check('H3 fast-track healed within ~1.5-2 s', ht <= 1800, `took ${ht}ms`)

console.log('I. v4 ACTIVE SOLO EXEMPTION — user returns typing → NEVER veiled at all')
reset()
poll([face(CENTER)]) // resident registered
for (let i = 0; i < 16; i++) poll([]) // away past grace — seat dies
// the user comes back to the keyboard and is TYPING (burst of events)
g.activityEvents = [fakeNow - 400, fakeNow - 200, fakeNow - 80]
g.lastUserActivity = fakeNow - 80
poll([face(CORNER)]) // streak 1 — no veil (debounce)
check('I1 first sighting does not veil', g.state === 'watching', `state=${g.state}`)
poll([face(CORNER)]) // streak 2 + burst → seat re-locked INSTANTLY
check('I2 NEVER veiled while typing alone', g.state === 'watching', `state=${g.state}`)
check('I3 seat re-locked by exemption', g.residents.size === 1, `residents=${g.residents.size}`)
poll([face(CORNER)])
poll([face(CORNER)])
check('I4 stays watching', g.state === 'watching')

console.log('J. One stray input event is NOT a burst — normal probation applies')
reset()
poll([face(CENTER)]) // resident registered
for (let i = 0; i < 16; i++) poll([]) // away past grace — seat dies
g.activityEvents = [fakeNow - 100] // single stray click
poll([face(CORNER)]) // streak 1
poll([face(CORNER)]) // streak 2, no burst → ordinary bystander path
check('J1 veiled without a typing burst', g.state === 'veiled', `state=${g.state}`)
check('J2 no instant seat', g.residents.size === 0, `residents=${g.residents.size}`)
// user starts typing for real → veil must lift immediately via exemption
for (let i = 0; i < 3; i++) g.activityEvents.push(fakeNow - i * 120)
poll([face(CORNER)])
check('J3 burst lifts the veil instantly', g.state === 'watching', `state=${g.state}`)
check('J4 seat adopted after burst', g.residents.size === 1, `residents=${g.residents.size}`)

console.log('K. Two faces while typing — exemption is SOLO-ONLY, still veiled')
reset()
for (let i = 0; i < 7; i++) poll([face(CENTER)]) // user seated + resident
// user typing, but a stranger is behind them (2 faces)
g.activityEvents = [fakeNow - 300, fakeNow - 150, fakeNow - 50]
g.lastUserActivity = fakeNow - 50
poll([face(CENTER), face(CORNER)]) // streak 1
poll([face(CENTER), face(CORNER)]) // streak 2 → veil (solo exemption must NOT fire)
check('K1 veiled with a bystander present even while typing', g.state === 'veiled', `state=${g.state}`)
poll([face(CENTER), face(CORNER)])
check('K2 veil persists while stranger stays', g.state === 'veiled')
// stranger leaves → settle window lifts it
poll([face(CENTER)], 1100)
poll([face(CENTER)], 1100)
poll([face(CENTER)], 1100)
check('K3 veil lifted after stranger left', g.state === 'watching')

console.log('')
if (failures === 0) {
  console.log('ALL WALK-BY GUARD LOGIC TESTS PASSED')
} else {
  console.log(`${failures} TEST(S) FAILED`)
  process.exit(1)
}
