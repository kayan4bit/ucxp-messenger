// Probe round 2 — refined syntax with non-colliding test names, one statement per line.
import { openCompiler } from 'blood-web/node'
import { writeFileSync } from 'node:fs'

const probes = [
  { id: 'struct', code: `namespace app\n\nstruct Point { x: i64, y: i64 }\n\npub fn px(p: Point) -> i64 { p.x }\n\ntest "t_px" { assert px(Point { x: 3, y: 4 }) == 3 }` },
  { id: 'struct-nested', code: `namespace app\n\nstruct Inner { v: i64 }\nstruct Outer { inner: Inner }\n\npub fn deep(o: Outer) -> i64 { o.inner.v }\n\ntest "t_deep" { assert deep(Outer { inner: Inner { v: 9 } }) == 9 }` },
  { id: 'struct-array', code: `namespace app\n\nstruct Item { w: i64 }\n\npub fn total(xs: [Item]) -> i64 { let s: i64 = 0\nfor x in xs { s = s + x.w }\ns }\n\ntest "t_total" { assert total([Item { w: 2 }, Item { w: 3 }]) == 5 }` },
  { id: 'enum-qualified', code: `namespace app\n\nenum Color { Red, Blue }\n\npub fn pick(c: Color) -> i64 { match c { Red => 1, Blue => 2 } }\n\ntest "t_red" { assert pick(Color.Red) == 1 }` },
  { id: 'enum-data', code: `namespace app\n\nenum Shape { Dot(i64), Wide(i64, i64) }\n\npub fn area(s: Shape) -> i64 { match s { Dot(r) => r, Wide(w, h) => w * h } }\n\ntest "t_wide" { assert area(Shape.Wide(3, 4)) == 12 }` },
  { id: 'print-newline', code: `namespace app\n\npub fn hello() -> str { "hi" }\n\ntest "t_print" {\n  print(hello())\n  assert true\n}` },
  { id: 'println-newline', code: `namespace app\n\npub fn hello() -> str { "hi" }\n\ntest "t_println" {\n  println(hello())\n  assert true\n}` },
  { id: 'and-op', code: `namespace app\n\npub fn both(a: bool, b: bool) -> bool { a && b }\n\ntest "t_both" { assert both(true, true) }` },
  { id: 'f64-arith', code: `namespace app\n\npub fn half(x: f64) -> f64 { x / 2.0 }\n\ntest "t_half" { assert half(5.0) == 2.5 }` },
  { id: 'str-concat-plus', code: `namespace app\n\npub fn join(a: str, b: str) -> str { a + b }\n\ntest "t_join" { assert join("a", "b") == "ab" }` },
  { id: 'str-elem-interp', code: `namespace app\n\npub fn first(xs: [str]) -> str { "\${xs[0]}" }\n\ntest "t_first" { assert first(["a", "b"]) == "a" }` },
  { id: 'to-i64', code: `namespace app\n\npub fn size(s: str) -> i64 { s.len().to_i64() }\n\ntest "t_size" { assert size("abcd") == 4 }` },
  { id: 'arr-len-method', code: `namespace app\n\npub fn count(xs: [i64]) -> i64 { xs.len().to_i64() }\n\ntest "t_count" { assert count([1, 2, 3]) == 3 }` },
  { id: 'arr-push', code: `namespace app\n\npub fn grow(xs: [i64]) -> [i64] { let out: [i64] = []\nfor x in xs { out.push(x) }\nout }\n\ntest "t_grow" { assert grow([1, 2]).len().to_i64() == 2 }` },
  { id: 'arr-rev-idx', code: `namespace app\n\npub fn last(xs: [i64]) -> i64 { xs[xs.len().to_i64() - 1] }\n\ntest "t_last" { assert last([4, 5, 6]) == 6 }` },
  { id: 'str-slice-range', code: `namespace app\n\npub fn head3(s: str) -> str { "\${s[0:3]}" }\n\ntest "t_head" { assert head3("abcdef") == "abc" }` },
  { id: 'str-slice-method', code: `namespace app\n\npub fn head3(s: str) -> str { s.slice(0, 3) }\n\ntest "t_head" { assert head3("abcdef") == "abc" }` },
  { id: 'std-min', code: `namespace app\n\npub fn smaller(a: i64, b: i64) -> i64 { min(a, b) }\n\ntest "t_min" { assert smaller(3, 7) == 3 }` },
  { id: 'std-clamp', code: `namespace app\n\npub fn clamped(n: i64) -> i64 { clamp(n, 0, 100) }\n\ntest "t_clamp" { assert clamped(150) == 100 }` },
  { id: 'interf-expr', code: `namespace app\n\npub fn label(n: i64) -> str { "\${n * 2}px" }\n\ntest "t_label" { assert label(21) == "42px" }` },
  { id: 'map-entry', code: `namespace app\n\npub fn get() -> i64 { let m: map[str, i64] = map { "a": 1 }\nm["a"] }\n\ntest "t_get" { assert get() == 1 }` },
  { id: 'dict-bracket', code: `namespace app\n\npub fn get() -> i64 { let m = ["a": 1]\nm["a"] }\n\ntest "t_get" { assert get() == 1 }` },
  { id: 'str-contains', code: `namespace app\n\npub fn has(s: str) -> bool { s.contains("x") }\n\ntest "t_has" { assert has("axb") }` },
  { id: 'str-starts', code: `namespace app\n\npub fn yes(s: str) -> bool { s.starts_with("ab") }\n\ntest "t_yes" { assert yes("abc") }` },
  { id: 'while-break', code: `namespace app\n\npub fn find(xs: [i64], want: i64) -> bool { let i: i64 = 0\nlet got: bool = false\nwhile i < xs.len().to_i64() {\n  if xs[i] == want { got = true }\n  i = i + 1\n}\ngot }\n\ntest "t_find" { assert find([1, 2, 3], 2) }` },
  { id: 'str-if-interp', code: `namespace app\n\npub fn tag(on: bool) -> str { "state-\${if on { "on" } else { "off" }}" }\n\ntest "t_tag" { assert tag(true) == "state-on" }` },
  { id: 'compare-chained', code: `namespace app\n\npub fn mid(n: i64) -> bool { n > 0 && n < 10 }\n\ntest "t_mid" { assert mid(5) }` },
  { id: 'bool-interp', code: `namespace app\n\npub fn show(b: bool) -> str { "\${b}" }\n\ntest "t_show" { assert show(true) == "true" }` },
]

const compiler = await openCompiler()
const results = []
let receipt = null
for (const p of probes) {
  try {
    const answer = await compiler.check({ 'app.blood': p.code })
    results.push({ id: p.id, ok: answer.ok, diags: (answer.diagnostics || []).map((d) => String(d).split('\n')[0]) })
    if (answer.ok && answer.receipt && !receipt) receipt = answer.receipt
  } catch (err) {
    results.push({ id: p.id, ok: false, diags: [err.message?.slice(0, 150) || 'throw'] })
  }
}
for (const r of results) {
  console.log(`[${r.ok ? 'OK  ' : 'REJ '}] ${r.id}`)
  if (!r.ok) for (const d of r.diags) console.log('   ', d)
}
writeFileSync('/tmp/blood-receipt.json', JSON.stringify(receipt, null, 2))
console.log('\nreceipt keys:', receipt ? Object.keys(receipt).join(', ') : 'none')
const choices = receipt?.choices?.[0]
console.log('receipt.choices[0] keys:', choices ? Object.keys(choices).join(', ') : 'none')
console.log('receipt.choices[0]:', JSON.stringify(choices)?.slice(0, 500))
compiler.close?.()
