// Verify EVERY Blood component in the catalog with the real Blood
// compiler (blood-web/node — same compiler the browser runs, 0.0.26).
// Gates the gallery: a component that does not compile or fails a
// test must not ship. Also emits src/lib/blood/verified.json — the
// CI manifest the forge ships so cards render their verdict
// instantly WITHOUT downloading the 17.6 MB in-browser compiler
// (the VERIFY ALL button remains for on-device proof).
import { openCompiler } from 'blood-web/node'
import { CORE_COMPONENTS } from '../src/lib/blood/core.ts'
import { LAYOUT_COMPONENTS } from '../src/lib/blood/layout.ts'
import { DATA_COMPONENTS } from '../src/lib/blood/data.ts'
import { CONTROL_COMPONENTS } from '../src/lib/blood/controls.ts'
import { NAV_COMPONENTS } from '../src/lib/blood/nav.ts'
import { FEEDBACK_COMPONENTS } from '../src/lib/blood/feedback.ts'
import { OVERLAY_COMPONENTS } from '../src/lib/blood/overlay.ts'
import { UCXP_COMPONENTS } from '../src/lib/blood/ucxp.ts'

const ALL = [
  ...CORE_COMPONENTS,
  ...LAYOUT_COMPONENTS,
  ...DATA_COMPONENTS,
  ...CONTROL_COMPONENTS,
  ...NAV_COMPONENTS,
  ...FEEDBACK_COMPONENTS,
  ...OVERLAY_COMPONENTS,
  ...UCXP_COMPONENTS,
]

const compiler = await openCompiler()
let okCount = 0
let failCount = 0
let testTotal = 0

// Also verify the playground samples (extracted from the TSX so there
// is exactly one source of truth for them too).
const { readFileSync, writeFileSync } = await import('node:fs')
const tsx = readFileSync(new URL('../src/app/blood/page.tsx', import.meta.url), 'utf8')
const sampleBlock = /const SAMPLES: Record<string, string> = \{([\s\S]*?)\n\}\n\nconst CODE_KEY/.exec(tsx)?.[1] ?? ''
const samples = []
for (const m of sampleBlock.matchAll(/\n  ([A-Z_]+): `((?:[^`\\]|\\.)*)`/g)) {
  const code = m[2].replace(/\\n/g, '\n').replace(/\\\$/g, '$')
  samples.push({ id: `playground:${m[1]}`, blood: code })
}
console.log(`playground samples found: ${samples.length}`)

const TARGETS = [...ALL, ...samples]

// CI manifest: per-component verdicts shipped to the browser.
const manifest = {
  compiler: 'blood-web 0.4.0 (Blood 0.0.26, WebAssembly)',
  verifiedAt: new Date().toISOString(),
  components: {},
}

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
      manifest.components[c.id] = { ok: true, tests: tests.length }
      console.log(`[OK  ] ${c.id} — ${passed}/${tests.length} tests`)
    } else {
      failCount++
      manifest.components[c.id] = { ok: false, tests: tests.length }
      console.log(`[TEST-FAIL] ${c.id} — ${passed}/${tests.length} tests`)
      for (const t of tests.filter((t) => !t.passed)) console.log(`    "${t.name}": ${t.message}`)
    }
  } else {
    failCount++
    manifest.components[c.id] = { ok: false, tests: 0 }
    const diags = (answer.diagnostics ?? []).map((d) => (typeof d === 'string' ? d : JSON.stringify(d))).join(' | ')
    console.log(`[REJECTED] ${c.id}: ${diags.slice(0, 300)}`)
  }
}

const totalTests = Object.values(manifest.components).reduce((a, c) => a + c.tests, 0)
manifest.totalComponents = okCount
manifest.totalTestsCount = totalTests

if (failCount === 0) {
  writeFileSync(
    new URL('../src/lib/blood/verified.json', import.meta.url),
    JSON.stringify(manifest, null, 2) + '\n',
  )
  console.log(`\nwrote src/lib/blood/verified.json (${okCount} components, ${totalTests} tests)`)
}

console.log(`\n=== ${okCount}/${TARGETS.length} compile (components + playground samples), ${testTotal} tests total, ${failCount} rejected`)
process.exit(failCount === 0 ? 0 : 1)
