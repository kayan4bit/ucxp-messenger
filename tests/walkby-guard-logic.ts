// Walk-by guard v2 decision-logic test (no camera, no mediapipe).
// Drives the guard's evaluate() with synthetic detections while
// faking Date.now, verifying the scenarios that matter:
//   A. user moves freely in seat          → NEVER veiled
//   B. user leaves + returns             → brief veil, self-heals
//   C. genuine walk-by behind the user   → veiled, lifts after settle
//   D. phantom single-poll face          → never veiled
//   E. two unknown faces                 → veiled (no adoption)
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
  clearSince: number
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
poll([face(CORNER)]) // streak 2 → bystander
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
poll([face(CENTER), face(CORNER)]) // streak 2 → veil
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

console.log('')
if (failures === 0) {
  console.log('ALL WALK-BY GUARD LOGIC TESTS PASSED')
} else {
  console.log(`${failures} TEST(S) FAILED`)
  process.exit(1)
}
