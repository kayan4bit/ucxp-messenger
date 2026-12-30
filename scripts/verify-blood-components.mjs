// Verify EVERY Blood component in the catalog with the real Blood
// compiler (blood-web/node — same compiler the browser runs, 0.0.26).
// Gates the gallery: a component that does not compile or fails a
// test must not ship.
import { openCompiler } from 'blood-web/node'
import { CORE_COMPONENTS } from '../src/lib/blood/core.ts'
import { LAYOUT_COMPONENTS } from '../src/lib/blood/layout.ts'
import { DATA_COMPONENTS } from '../src/lib/blood/data.ts'
import { CONTROL_COMPONENTS } from '../src/lib/blood/controls.ts'
import { UCXP_COMPONENTS } from '../src/lib/blood/ucxp.ts'

const ALL = [
  ...CORE_COMPONENTS,
  ...LAYOUT_COMPONENTS,
  ...DATA_COMPONENTS,
  ...CONTROL_COMPONENTS,
  ...UCXP_COMPONENTS,
]

const compiler = await openCompiler()
let okCount = 0
let failCount = 0
let testTotal = 0

// Also verify the playground samples (extracted from the TSX so there
// is exactly one source of truth for them too).
const { readFileSync } = await import('node:fs')
const tsx = readFileSync(new URL('../src/app/blood/page.tsx', import.meta.url), 'utf8')
const sampleBlock = /const SAMPLES: Record<string, string> = \{([\s\S]*?)\n\}\n\nconst CODE_KEY/.exec(tsx)?.[1] ?? ''
const samples = []
for (const m of sampleBlock.matchAll(/\n  ([A-Z_]+): `((?:[^`\\]|\\.)*)`/g)) {
  const code = m[2].replace(/\\n/g, '\n').replace(/\\\$/g, '$')
  samples.push({ id: `playground:${m[1]}`, blood: code })
}
console.log(`playground samples found: ${samples.length}`)

const TARGETS = [...ALL, ...samples]

for (const c of TARGETS) {
  let answer
  try {
    answer = await compiler.check({ 'app.blood': c.blood })
  } catch (err) {
    failCount++
    console.log(`[CRASH] ${c.id}: ${err.message?.slice(0, 200)}`)
    continue
  }
  if (answer.ok) {
    const tests = answer.tests || []
    const passed = tests.filter((t) => t.passed).length
    testTotal += tests.length
    if (passed === tests.length) {
      okCount++
      console.log(`[OK  ] ${c.id} — ${passed}/${tests.length} tests`)
    } else {
      failCount++
      console.log(`[TEST-FAIL] ${c.id} — ${passed}/${tests.length} tests`)
      for (const t of tests.filter((t) => !t.passed)) console.log(`    "${t.name}": ${t.message}`)
    }
  } else {
    failCount++
    console.log(`[REJ ] ${c.id}`)
    for (const d of answer.diagnostics || []) {
      console.log('    ' + String(d).split('\n').slice(0, 3).join('\n    '))
    }
  }
}

console.log(`\n=== ${okCount}/${TARGETS.length} compile (components + playground samples), ${testTotal} tests total, ${failCount} rejected`)
process.exitCode = failCount === 0 ? 0 : 1
compiler.close?.()
