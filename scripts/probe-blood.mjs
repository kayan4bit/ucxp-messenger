// Probe Blood 0.0.26 (via blood-web/node) for the exact language surface.
// One check per feature; records ok / diagnostics / receipt shape.
import { openCompiler } from 'blood-web/node'

const probes = [
  { id: 'struct-type', code: `namespace app\n\ntype Point { x: i64, y: i64 }\n\npub fn px(p: Point) -> i64 { p.x }\n\ntest "px" { assert px(Point { x: 3, y: 4 }) == 3 }` },
  { id: 'struct-kw', code: `namespace app\n\nstruct Point { x: i64, y: i64 }\n\npub fn px(p: Point) -> i64 { p.x }\n\ntest "px" { assert px(Point { x: 3, y: 4 }) == 3 }` },
  { id: 'struct-pubtype', code: `namespace app\n\npub type Point { x: i64, y: i64 }\n\npub fn px(p: Point) -> i64 { p.x }\n\ntest "px" { assert px(Point { x: 3, y: 4 }) == 3 }` },
  { id: 'enum', code: `namespace app\n\nenum Color { Red, Blue }\n\npub fn pick(c: Color) -> i64 { match c { Red => 1, Blue => 2 } }\n\ntest "red" { assert pick(Red) == 1 }` },
  { id: 'enum-variant-data', code: `namespace app\n\nenum Shape { Dot(i64), Wide(i64, i64) }\n\npub fn area(s: Shape) -> i64 { match s { Dot(r) => r, Wide(w, h) => w * h } }\n\ntest "wide" { assert area(Wide(3, 4)) == 12 }` },
  { id: 'print', code: `namespace app\n\npub fn hello() -> str { "hi" }\n\ntest "prints" { print(hello()) assert true }` },
  { id: 'println', code: `namespace app\n\npub fn hello() -> str { "hi" }\n\ntest "prints" { println(hello()) assert true }` },
  { id: 'str-plus', code: `namespace app\n\npub fn join(a: str, b: str) -> str { a + b }\n\ntest "join" { assert join("a", "b") == "ab" }` },
  { id: 'str-len', code: `namespace app\n\npub fn size(s: str) -> i64 { len(s) }\n\ntest "len" { assert size("abcd") == 4 }` },
  { id: 'str-method-len', code: `namespace app\n\npub fn size(s: str) -> i64 { s.len() }\n\ntest "len" { assert size("abcd") == 4 }` },
  { id: 'f64', code: `namespace app\n\npub fn half(x: f64) -> f64 { x / 2.0 }\n\ntest "half" { assert half(5.0) == 2.5 }` },
  { id: 'bool-ops', code: `namespace app\n\npub fn both(a: bool, b: bool) -> bool { a && b }\n\ntest "both" { assert both(true, true) == true }` },
  { id: 'else-if', code: `namespace app\n\npub fn grade(n: i64) -> i64 { if n >= 90 { 1 } else if n >= 50 { 2 } else { 3 } }\n\ntest "b" { assert grade(75) == 2 }` },
  { id: 'elif', code: `namespace app\n\npub fn grade(n: i64) -> i64 { if n >= 90 { 1 } elif n >= 50 { 2 } else { 3 } }\n\ntest "b" { assert grade(75) == 2 }` },
  { id: 'while', code: `namespace app\n\npub fn loop3() -> i64 { let i: i64 = 0\nwhile i < 3 { i = i + 1 }\ni }\n\ntest "w" { assert loop3() == 3 }` },
  { id: 'map-literal', code: `namespace app\n\npub fn lookup() -> i64 { let m = { a: 1, b: 2 }\nm.a }\n\ntest "m" { assert lookup() == 1 }` },
  { id: 'modulo', code: `namespace app\n\npub fn rem(n: i64) -> i64 { n % 3 }\n\ntest "r" { assert rem(10) == 1 }` },
  { id: 'str-eq', code: `namespace app\n\npub fn isYes(s: str) -> bool { s == "yes" }\n\ntest "y" { assert isYes("yes") }` },
  { id: 'closure-fn', code: `namespace app\n\npub fn apply(f: fn(i64) -> i64, x: i64) -> i64 { f(x) }\n\ntest "c" { assert apply(fn(n: i64) -> i64 { n * 3 }, 4) == 12 }` },
  { id: 'array-len', code: `namespace app\n\npub fn count(xs: [i64]) -> i64 { len(xs) }\n\ntest "c" { assert count([1, 2, 3]) == 3 }` },
  { id: 'empty-array', code: `namespace app\n\npub fn blank() -> [i64] { [] }\n\ntest "e" { assert len(blank()) == 0 }` },
  { id: 'str-array', code: `namespace app\n\npub fn first(xs: [str]) -> str { xs[0] }\n\ntest "f" { assert first(["a", "b"]) == "a" }` },
  { id: 'block-comment', code: `namespace app\n\n/* a block comment */ pub fn one() -> i64 { 1 }\n\ntest "o" { assert one() == 1 }` },
  { id: 'return-kw', code: `namespace app\n\npub fn early(n: i64) -> i64 { if n > 0 { return n } 0 }\n\ntest "r" { assert early(5) == 5 }` },
  { id: 'neg-num', code: `namespace app\n\npub fn neg() -> i64 { -5 }\n\ntest "n" { assert neg() == -5 }` },
  { id: 'str-escape', code: `namespace app\n\npub fn nl() -> str { "a\\nb" }\n\ntest "n" { assert len(nl()) == 3 }` },
  { id: 'int-div', code: `namespace app\n\npub fn halfInt(n: i64) -> i64 { n / 2 }\n\ntest "h" { assert halfInt(7) == 3 }` },
  { id: 'not-op', code: `namespace app\n\npub fn invert(b: bool) -> bool { !b }\n\ntest "i" { assert invert(false) }` },
  { id: 'or-op', code: `namespace app\n\npub fn either(a: bool, b: bool) -> bool { a || b }\n\ntest "o" { assert either(false, true) }` },
]

const compiler = await openCompiler()
let pass = 0
let fail = 0
let receiptShown = false
for (const p of probes) {
  try {
    const answer = await compiler.check({ 'app.blood': p.code })
    const ok = answer.ok
    if (ok) pass++; else fail++
    console.log(`[${ok ? 'OK  ' : 'REJ '}] ${p.id}`)
    if (!ok) {
      for (const d of answer.diagnostics || []) console.log('   ', String(d).split('\n')[0])
    }
    if (ok && !receiptShown && answer.receipt) {
      receiptShown = true
      console.log('RECEIPT SAMPLE:', JSON.stringify(answer.receipt).slice(0, 600))
    }
  } catch (err) {
    fail++
    console.log(`[ERR ] ${p.id}: ${err.message?.slice(0, 120)}`)
  }
}
console.log(`\n=== ${pass} accepted, ${fail} rejected of ${probes.length}`)
compiler.close?.()
