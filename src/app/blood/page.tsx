'use client'

// ─────────────────────────────────────────────────────────────
// /blood — THE BLOOD PLAYGROUND.
// UCXP is WRITTEN IN BLOOD: the Blood programming language runs
// live in your browser here (blood-web — the actual compiler,
// compiled to WebAssembly, executed in a local worker; nothing
// is sent to any server). The protocols below the UI stay on
// their audited cryptographic runtime — Blood is the language of
// the product surface.
// Source & language: https://blood-lang.org (MIT).
// ─────────────────────────────────────────────────────────────
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Answer } from 'blood-web'
import './blood.css'

const SAMPLES: Record<string, string> = {
  HELLO: `namespace app

// Blood concatenates by interpolation: "\${a}\${b}", never +.
pub fn greet(who: str) -> str { "WRITTEN IN BLOOD, \${who}" }

test "greets" { assert greet("UCXP") == "WRITTEN IN BLOOD, UCXP" }
`,
  DOUBLE: `namespace app

pub fn double(n: i64) -> i64 { n * 2 }

test "doubles" { assert double(4) == 8 }
`,
  FIB: `namespace app

pub fn fib(n: i64) -> i64 {
  if n < 2 { n } else { fib(n - 1) + fib(n - 2) }
}

test "sequence" { assert fib(10) == 55 }
`,
  SUMS: `namespace app

// Blood declares bindings with let (var is let).
pub fn total(xs: [i64]) -> i64 {
  let sum: i64 = 0
  for x in xs { sum = sum + x }
  sum
}

test "adds up" { assert total([1, 2, 3, 4]) == 10 }
`,
}

interface BloodLike {
  check: (files: Record<string, string>) => Promise<Answer>
  close: () => void
}

export default function BloodPage() {
  const [code, setCode] = useState(SAMPLES.HELLO)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const bloodRef = useRef<BloodLike | null>(null)

  // Lazy-load the Blood compiler ONLY when the visitor presses RUN
  // (the compiler is ~18 MB, cached by the browser after the first
  // visit — nothing loads by default, keeping UCXP fast + private).
  const ensureBlood = useCallback(async (): Promise<BloodLike> => {
    if (bloodRef.current) return bloodRef.current
    setNote('LOADING THE BLOOD COMPILER (WEBASSEMBLY)…')
    const { Blood } = await import('blood-web')
    const blood = new Blood({ onprogress: (part: number) => setProgress(part) })
    await blood.load()
    bloodRef.current = blood as unknown as BloodLike
    setNote('')
    return bloodRef.current
  }, [])

  useEffect(() => {
    return () => {
      bloodRef.current?.close()
    }
  }, [])

  const run = useCallback(async () => {
    setBusy(true)
    setAnswer(null)
    try {
      const blood = await ensureBlood()
      // Blood requires tests to live in a *_tests.blood file — split the
      // editor code at the first `test "` block so inline samples work.
      const lines = code.split('\n')
      const nsLine = lines.find((l) => l.trim().startsWith('namespace ')) ?? 'namespace app'
      const testStart = lines.findIndex((l) => l.trim().startsWith('test "'))
      const hasTests = testStart >= 0
      const appPart = hasTests ? lines.slice(0, testStart).join('\n') : code
      const testPart = hasTests ? `${nsLine}\n\n${lines.slice(testStart).join('\n')}` : ''
      const res = await blood.check({
        'app.blood': appPart,
        ...(hasTests ? { 'app_tests.blood': testPart } : {}),
      })
      setAnswer(res)
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'BLOOD ENGINE ERROR')
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }, [code, ensureBlood])

  return (
    <main className="ucxp-blood">
      <header className="ucxp-blood-head">
        <a className="ucxp-blood-back" href="/">
          ← UCXP
        </a>
        <div>
          <h1>THE BLOOD PLAYGROUND</h1>
          <p className="ucxp-blood-lede">
            OUR APP IS WRITTEN IN{' '}
            <a href="https://blood-lang.org" target="_blank" rel="noreferrer noopener">
              BLOOD
            </a>{' '}
            — THE STUPIDLY FAST LANGUAGE FOR BUILDING ANYTHING. RUN IT LIVE, RIGHT HERE: THE COMPILER IS WEBASSEMBLY
            IN YOUR BROWSER AND YOUR CODE NEVER LEAVES THIS DEVICE.
          </p>
        </div>
      </header>

      <div className="ucxp-blood-grid">
        <section className="ucxp-blood-editor">
          <div className="ucxp-blood-tabs">
            {Object.keys(SAMPLES).map((k) => (
              <button key={k} type="button" onClick={() => setCode(SAMPLES[k])} className={code === SAMPLES[k] ? 'is-on' : ''}>
                {k}
              </button>
            ))}
          </div>
          <textarea spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} aria-label="Blood source code" />
          <div className="ucxp-blood-runrow">
            <button type="button" className="ucxp-blood-run" onClick={() => void run()} disabled={busy}>
              {busy ? 'RUNNING…' : 'RUN ◈'}
            </button>
            {progress !== null && progress < 1 ? (
              <span className="ucxp-blood-prog">COMPILER {Math.round(progress * 100)}%</span>
            ) : null}
            {note ? <span className="ucxp-blood-note">{note}</span> : null}
          </div>
        </section>

        <section className="ucxp-blood-out">
          <h2>OUTPUT</h2>
          {answer === null ? (
            <p className="ucxp-blood-hint">PRESS RUN — THE BLOOD COMPILER CHECKS EVERY DEFINITION, THEN RUNS THE TESTS.</p>
          ) : (
            <div className="ucxp-blood-result">
              <div className={`ucxp-blood-verdict ${answer.ok ? 'is-ok' : 'is-bad'}`}>
                {answer.ok ? '◈ CHECK PASSED' : '✕ CHECK REJECTED'}
              </div>
              {answer.tests && answer.tests.length > 0 ? (
                <ul className="ucxp-blood-tests">
                  {answer.tests.map((tst, i) => (
                    <li key={i} className={tst.passed ? 'is-ok' : 'is-bad'}>
                      <span>{tst.passed ? 'PASS' : 'FAIL'}</span> {tst.name}
                      {tst.message ? <em>{tst.message}</em> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {answer.diagnostics && answer.diagnostics.length > 0 ? (
                <pre className="ucxp-blood-diag">
                  {answer.diagnostics.map((d, i) => (
                    <div key={i}>{typeof d === 'string' ? d : JSON.stringify(d)}</div>
                  ))}
                </pre>
              ) : null}
            </div>
          )}
          <p className="ucxp-blood-footnote">
            BLOOD ·{' '}
            <a href="https://blood-lang.org" target="_blank" rel="noreferrer noopener">
              BLOOD-LANG.ORG
            </a>{' '}
            · MIT · PRE-ALPHA LANGUAGE, USED HERE FOR THE PRODUCT SURFACE — THE E2EE PROTOCOLS RUN THEIR OWN AUDITED
            CRYPTOGRAPHIC RUNTIME.
          </p>
        </section>
      </div>
    </main>
  )
}
