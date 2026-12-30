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
import { BLOOD_COMPONENTS } from '@/lib/blood'
import './blood.css'

const FORGE_COUNT = BLOOD_COMPONENTS.length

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

test "t_adds" { assert total([1, 2, 3, 4]) == 10 }
`,
  STRUCT: `namespace app

// Records are structs; rebuild them, never mutate a borrow.
struct Ctr { n: i64, min: i64, max: i64 }

pub fn inc(c: Ctr) -> Ctr {
  Ctr { n: std.num.min(c.n + 1, c.max), min: c.min, max: c.max }
}

test "t_clamps" { assert inc(inc(Ctr { n: 0, min: 0, max: 1 })).n == 1 }
`,
  ENUM: `namespace app

// Match is the switch of Blood: patterns bare, values qualified.
enum State { Queued, Sent, Read }

pub fn glyph(s: State) -> str {
  match s { Queued => "◔", Sent => "○", _ => "●" }
}

test "t_sent" { assert glyph(State.Sent) == "○" }
test "t_read" { assert glyph(State.Read) == "●" }
`,
  STRINGS: `namespace app

// Strings interpolate "\${x}" — there is no + for str.
pub fn label(name: str, n: i64) -> str {
  "\${name} · \${n * 2} bytes"
}

pub fn shout(s: str) -> str { let out = s.clone()
out.push("!")
out }

test "t_label" { assert label("KEY", 21) == "KEY · 42 bytes" }
test "t_shout" { assert shout("RUN") == "RUN!" }
`,
  GRID: `namespace app

// Responsive columns are pure math — no media query can disagree.
pub fn cols(width: i64) -> i64 {
  if width < 480 { 1 } else if width < 768 { 2 } else if width < 1100 { 3 } else { 4 }
}

test "t_phone" { assert cols(390) == 1 }
test "t_tablet" { assert cols(820) == 3 }
test "t_desk" { assert cols(1440) == 4 }
`,
  METER: `namespace app

// One number becomes a ratio, a band and a label.
pub fn band(v: i64) -> str {
  if v < 34 { "low" } else if v < 67 { "mid" } else { "high" }
}

pub fn label(v: i64) -> str {
  "\${v}% · \${band(v)}"
}

test "t_band" { assert band(82) == "high" }
test "t_label" { assert label(82) == "82% · high" }
`,
  WHILE: `namespace app

// u64 walks arrays: .len() is u64, so count with u64.
pub fn sum(xs: [i64]) -> i64 {
  let i: u64 = 0
  let s: i64 = 0
  while i < xs.len() {
    s = s + xs[i]
    i = i + 1
  }
  s
}

test "t_sum" { assert sum([3, 8, 5, 12]) == 28 }
`,
  QRGRID: `namespace app

// A checkerboard from parity — data, not randomness.
pub fn dark(x: i64, y: i64) -> bool { (x * 7 + y * 13) % 2 == 0 }

test "t_parity" { assert dark(0, 0) && !dark(1, 0) }
test "t_diag" { assert dark(2, 2) }
`,
}

const CODE_KEY = 'ucxp.blood.code'
const SHARE_MAX = 20_000

/** Read a #p=<base64url> shared program from the URL — one-shot, on
 *  first mount only. Length-capped; malformed payloads fall back to
 *  the default sample. The decoded text only ever enters the <textarea>
 *  value (React text node), never markup — no XSS surface. */
function readSharedProgram(): string | null {
  try {
    const m = /(?:^|[#&])p=([A-Za-z0-9_-]+)/.exec(window.location.hash)
    if (!m) return null
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/')
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const text = new TextDecoder().decode(bytes)
    if (!text || text.length > SHARE_MAX) return null
    return text
  } catch {
    return null
  }
}

function encodeShareProgram(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

interface BloodLike {
  check: (files: Record<string, string>) => Promise<Answer>
  close: () => void
}

export default function BloodPage() {
  const [code, setCode] = useState(() => {
    const shared = readSharedProgram()
    if (shared) return shared
    try {
      const saved = window.localStorage.getItem(CODE_KEY)
      if (saved) return saved
    } catch {
      /* private mode — default sample */
    }
    return SAMPLES.HELLO
  })
  const [copied, setCopied] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const bloodRef = useRef<BloodLike | null>(null)

  // The editor is the visitor's scratchpad — keep it across reloads.
  useEffect(() => {
    try {
      window.localStorage.setItem(CODE_KEY, code)
    } catch {
      /* storage full or private mode — session-only */
    }
  }, [code])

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

  const share = useCallback(async () => {
    const url = `${window.location.origin}/blood#p=${encodeShareProgram(code)}`
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // Clipboard blocked (older browser / permissions) — show the URL
      // in the note row so the visitor can copy it by hand.
      setNote(url.length > 90 ? `${url.slice(0, 90)}…` : url)
    }
  }, [code])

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
            IN YOUR BROWSER AND YOUR CODE NEVER LEAVES THIS DEVICE. WANT MORE? THE{' '}
            <a href="/blood/components">COMPONENT FORGE</a>{' '}
            SHIPS {FORGE_COUNT} REAL UI COMPONENTS IN BLOOD.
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
            <button type="button" className="ucxp-blood-share" onClick={() => void share()} title="Copy a link to this exact program">
              {copied ? 'LINK COPIED ✓' : 'SHARE'}
            </button>
            <a className="ucxp-blood-share" href="/blood/components" title={`${FORGE_COUNT} UI components written in Blood`}>
              FORGE ◈
            </a>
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
