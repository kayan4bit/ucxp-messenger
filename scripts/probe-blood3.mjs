// Probe round 3 — essentials for component authoring.
import { openCompiler } from 'blood-web/node'

const probes = [
  { id: 'u64-loop', code: `namespace app\n\npub fn sum(xs: [i64]) -> i64 { let i: u64 = 0\nlet s: i64 = 0\nwhile i < xs.len() {\n  s = s + xs[i]\n  i = i + 1\n}\ns }\n\ntest "t_sum" { assert sum([1, 2, 3]) == 6 }` },
  { id: 'u64-lit-cmp', code: `namespace app\n\npub fn first(xs: [i64]) -> i64 { xs[0] }\n\ntest "t_one" { assert first([9]) == 9 }` },
  { id: 'std-num-min', code: `namespace app\n\npub fn smaller(a: i64, b: i64) -> i64 { std.num.min(a, b) }\n\ntest "t_min" { assert smaller(3, 7) == 3 }` },
  { id: 'std-num-clamp', code: `namespace app\n\npub fn clamped(n: i64) -> i64 { std.num.clamp(n, 0, 100) }\n\ntest "t_clamp" { assert clamped(150) == 100 }` },
  { id: 'str-clone-push', code: `namespace app\n\npub fn join(a: str, b: str) -> str { let s = a.clone()\ns.push(b)\ns }\n\ntest "t_join" { assert join("a", "b") == "ab" }` },
  { id: 'map-new-insert', code: `namespace app\n\npub fn get() -> i64 { let m = Map.new()\nm.insert("a", 1)\nm["a"] }\n\ntest "t_get" { assert get() == 1 }` },
  { id: 'map-get-method', code: `namespace app\n\npub fn get() -> i64 { let m = Map.new()\nm.insert("a", 7)\nm.get("a") }\n\ntest "t_get" { assert get() == 7 }` },
  { id: 'for-range', code: `namespace app\n\npub fn count(n: i64) -> i64 { let c: i64 = 0\nfor i in 0..n { c = c + 1 }\nc }\n\ntest "t_count" { assert count(5) == 5 }` },
  { id: 'struct-rebuild', code: `namespace app\n\nstruct Ctr { n: i64 }\n\npub fn bump(c: Ctr) -> Ctr { Ctr { n: c.n + 1 } }\n\ntest "t_bump" { assert bump(Ctr { n: 4 }).n == 5 }` },
  { id: 'struct-field-set', code: `namespace app\n\nstruct Ctr { n: i64 }\n\npub fn bump(c: Ctr) -> Ctr { c.n = c.n + 1\nc }\n\ntest "t_bump" { assert bump(Ctr { n: 4 }).n == 5 }` },
  { id: 'match-default', code: `namespace app\n\nenum State { On, Off, Idle }\n\npub fn code(s: State) -> i64 { match s { On => 1, _ => 0 } }\n\ntest "t_idle" { assert code(State.Idle) == 0 }` },
  { id: 'match-let', code: `namespace app\n\nenum State { On, Off }\n\npub fn label(s: State) -> str { let w = match s { On => "ON", Off => "OFF" }\nw }\n\ntest "t_on" { assert label(State.On) == "ON" }` },
  { id: 'const-def', code: `namespace app\n\npub const MAX: i64 = 100\n\npub fn top() -> i64 { MAX }\n\ntest "t_top" { assert top() == 100 }` },
  { id: 'ends-with', code: `namespace app\n\npub fn tail(s: str) -> bool { s.ends_with("px") }\n\ntest "t_tail" { assert tail("12px") }` },
  { id: 'f64-to-str-interp', code: `namespace app\n\npub fn show(x: f64) -> str { "\${x}" }` + `\n\ntest "t_show" { assert show(2.5) == "2.5" }` },
  { id: 'i64-to-f64', code: `namespace app\n\npub fn ratio(a: i64, b: i64) -> f64 { a.to_f64() / b.to_f64() }\n\ntest "t_ratio" { assert ratio(1, 4) == 0.25 }` },
  { id: 'str-cmp-ord', code: `namespace app\n\npub fn before(a: str, b: str) -> bool { a < b }\n\ntest "t_ord" { assert before("a", "b") }` },
  { id: 'nested-enum-in-struct', code: `namespace app\n\nenum Mood { Calm, Alert }\nstruct Bell { mood: Mood, times: i64 }\n\npub fn ring(b: Bell) -> i64 { match b.mood { Calm => b.times, Alert => b.times * 3 } }\n\ntest "t_ring" { assert ring(Bell { mood: Mood.Alert, times: 2 }) == 6 }` },
  { id: 'recursion-struct', code: `namespace app\n\nstruct Node { val: i64, next: [Node] }\n\npub fn depth(n: Node) -> i64 { if n.next.len() == 0u64 { 1 } else { 1 + depth(n.next[0]) } }\n\ntest "t_depth" { assert depth(Node { val: 0, next: [Node { val: 1, next: [] }] }) == 2 }` },
  { id: 'u64-literal', code: `namespace app\n\npub fn third(xs: [i64]) -> i64 { xs[2u64] }\n\ntest "t_third" { assert third([1, 2, 3]) == 3 }` },
]

const compiler = await openCompiler()
for (const p of probes) {
  try {
    const answer = await compiler.check({ 'app.blood': p.code })
    console.log(`[${answer.ok ? 'OK  ' : 'REJ '}] ${p.id}`)
    if (!answer.ok) for (const d of answer.diagnostics || []) console.log('   ', String(d).split('\n')[0])
  } catch (err) {
    console.log(`[ERR ] ${p.id}: ${err.message?.slice(0, 150)}`)
  }
}
compiler.close?.()
