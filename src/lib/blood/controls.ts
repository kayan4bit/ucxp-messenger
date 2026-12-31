// Blood components — CONTROLS family.
import type { BloodComponent } from './types'

export const CONTROL_COMPONENTS: BloodComponent[] = [
  {
    id: 'accordion',
    name: 'ACCORDION',
    family: 'controls',
    blurb: 'Single-open discipline: −1 sentinel, chevron and shown rows.',
    blood: `namespace ucxp.ui.accordion

// ACCORDION — one section open at a time; -1 means none.
pub fn toggled(open: i64, want: i64) -> i64 {
  if open == want { -1 } else { want }
}

pub fn shown(open: i64, idx: i64) -> i64 {
  if open == idx { 1 } else { 0 }
}

pub fn chevron(open: i64, idx: i64) -> str {
  if open == idx { "▾" } else { "▸" }
}

test "t_collapse" { assert toggled(2, 2) == -1 }
test "t_expand" { assert toggled(-1, 3) == 3 }
test "t_chevron" { assert chevron(1, 1) == "▾" }
test "t_hidden" { assert shown(1, 2) == 0 }
`,
    demo: {
      kind: 'accordion',
      items: [
        ['SESSION KEYS', 0],
        ['VAULT PASS', 1],
        ['RELAY LOG', 2],
      ],
      open: 0,
    },
  },
  {
    id: 'slider',
    name: 'SLIDER',
    family: 'controls',
    blurb: 'Value → percent fill and nearest tick of a stepped rail.',
    blood: `namespace ucxp.ui.slider

// SLIDER — fill percent and the nearest tick of the rail.
pub fn pct(value: i64, lo: i64, hi: i64) -> i64 {
  if hi <= lo { 0 } else { ((std.num.clamp(value, lo, hi) - lo) * 100) / (hi - lo) }
}

pub fn fill(value: i64, lo: i64, hi: i64) -> str {
  "\${pct(value, lo, hi)}%"
}

pub fn tick(value: i64, lo: i64, hi: i64, steps: i64) -> i64 {
  ((pct(value, lo, hi) * steps) + 50) / 100
}

test "t_mid" { assert pct(50, 0, 200) == 25 }
test "t_fill" { assert fill(200, 0, 200) == "100%" }
test "t_tick" { assert tick(100, 0, 200, 4) == 2 }
`,
    demo: { kind: 'slider', value: 50, pct: 25, fill: '25%', ticks: 4, active: 1 },
  },
  {
    id: 'search',
    name: 'SEARCH',
    family: 'controls',
    blurb: 'Match scoring: exact → prefix → contains → miss.',
    blood: `namespace ucxp.ui.search

// SEARCH — score a hit: exact 100, prefix 80, contains 50, miss 0.
pub fn hit(query: str, target: str) -> bool {
  if query.len() == 0u64 { true } else { target.starts_with(query) || target.contains(query) }
}

pub fn score(query: str, target: str) -> i64 {
  if !hit(query, target) { 0 } else if target == query { 100 } else if target.starts_with(query) { 80 } else { 50 }
}

pub fn rank(query: str, a: str, b: str) -> str {
  if score(query, a) >= score(query, b) { a.clone() } else { b.clone() }
}

test "t_prefix_wins" { assert score("pq", "pq handshake") == 80 }
test "t_miss" { assert score("zz", "sessions") == 0 }
test "t_rank" { assert rank("se", "sessions", "keys") == "sessions" }
`,
    demo: {
      kind: 'search',
      query: 'se',
      rows: [
        ['SESSIONS', 80],
        ['SETTINGS', 50],
        ['KEYS', 0],
      ],
      best: 'SESSIONS',
    },
  },
  {
    id: 'tabs',
    name: 'TABS',
    family: 'controls',
    blurb: 'Active-tab clamp + underline thickness per segment.',
    blood: `namespace ucxp.ui.tabs

// TABS — the wanted tab is clamped into range, always.
pub fn active(want: i64, count: i64) -> i64 {
  if count <= 0 { 0 } else { std.num.clamp(want, 0, count - 1) }
}

pub fn underline(idx: i64, active: i64) -> i64 {
  if idx == active { 2 } else { 0 }
}

pub fn enabled(idx: i64, count: i64) -> bool { idx >= 0 && idx < count }

test "t_clamps_high" { assert active(9, 4) == 3 }
test "t_clamps_low" { assert active(-2, 4) == 0 }
test "t_underline" { assert underline(1, 1) == 2 && underline(2, 1) == 0 }
`,
    demo: {
      kind: 'tabs',
      items: ['KEYS', 'SESSIONS', 'LOGS'],
      active: 1,
      underline: [0, 2, 0],
    },
  },
  {
    id: 'segment',
    name: 'SEGMENTED',
    family: 'controls',
    blurb: 'Cycle index, edge detection and the i/n position label.',
    blood: `namespace ucxp.ui.segment

// SEGMENTED — one of n, cycling forever.
pub fn next_idx(cur: i64, n: i64) -> i64 { if n <= 0 { 0 } else { (cur + 1) % n } }

pub fn is_edge(i: i64, n: i64) -> bool { i == 0 || i == n - 1 }

pub fn label(i: i64, n: i64) -> str { "\${i + 1}/\${n}" }

test "t_cycle" { assert next_idx(2, 3) == 0 && next_idx(0, 3) == 1 }
test "t_edge" { assert is_edge(0, 3) && is_edge(2, 3) && !is_edge(1, 3) }
test "t_label" { assert label(1, 3) == "2/3" }
`,
    demo: { kind: 'seg', items: ['KEYS', 'VAULT', 'LOGS'], active: 2, meta: 'next_idx(2, 3) = 0 — cycles forever · label = "3/3"' },
  },
  {
    id: 'menu',
    name: 'MENU',
    family: 'controls',
    blurb: 'Selected-row checkmark, arrow and the has-below flag.',
    blood: `namespace ucxp.ui.menu

// MENU — a list of verbs, one of them chosen.
pub fn check(idx: i64, sel: i64) -> str { if idx == sel { "✓" } else { "·" } }

pub fn arrow(idx: i64, sel: i64) -> str { if idx == sel { "→" } else { " " } }

pub fn below(sel: i64, n: i64) -> bool { sel < n - 1 }

test "t_check" { assert check(1, 1) == "✓" && check(0, 1) == "·" }
test "t_arrow" { assert arrow(2, 2) == "→" }
test "t_below" { assert below(0, 3) && !below(2, 3) }
`,
    demo: {
      kind: 'rows',
      items: [
        ['· NEW SESSION', ''],
        ['→ ROTATE KEYS ✓', 'sel'],
        ['· VERIFY', ''],
      ],
      meta: 'below(2, 3) = false — the last row never points down',
    },
  },
  {
    id: 'dropdown',
    name: 'DROPDOWN',
    family: 'controls',
    blurb: 'Open state → visible rows, max height and the chevron flip.',
    blood: `namespace ucxp.ui.dropdown

// DROPDOWN — closed is one line; open is the whole list.
pub fn rows(open: bool, n: i64) -> i64 { if open { std.num.clamp(n, 1, 16) } else { 0 } }

pub fn maxh(open: bool, n: i64) -> i64 { rows(open, n) * 32 + 44 }

pub fn chevron(open: bool) -> str { if open { "▲" } else { "▼" } }

test "t_rows" { assert rows(true, 4) == 4 && rows(false, 4) == 0 }
test "t_maxh" { assert maxh(true, 3) == 140 }
test "t_chevron" { assert chevron(true) == "▲" && chevron(false) == "▼" }
`,
    demo: { kind: 'mono', text: '▼ closed · 44px', meta: 'maxh(true, 3) = 140px — rows × 32 + 44 chrome' },
  },
  {
    id: 'cmdk',
    name: 'COMMAND K',
    family: 'controls',
    blurb: 'Fuzzy rank: empty shows all, prefix beats contains, hotkeys.',
    blood: `namespace ucxp.ui.cmdk

// COMMAND K — the everything bar.
pub fn rank(q: str, t: str) -> i64 {
  if q.len() == 0u64 { 0 } else if t.starts_with(q) { 2 } else if t.contains(q) { 1 } else { -1 }
}

pub fn shown(q: str, t: str) -> bool { rank(q, t) >= 0 }

pub fn hotkey(i: i64) -> str { if i == 0 { "↵" } else { "⌘\${i}" } }

test "t_empty_shows_all" { assert rank("", "anything") == 0 }
test "t_prefix_wins" { assert rank("ke", "keys") == 2 && rank("ey", "keys") == 1 }
test "t_miss" { assert rank("zz", "keys") == -1 && shown("zz", "keys") == false }
test "t_hotkey" { assert hotkey(0) == "↵" && hotkey(2) == "⌘2" }
`,
    demo: {
      kind: 'rows',
      items: [
        ['NEW SESSION ↵', 'rank 2'],
        ['ROTATE KEYS ⌘1', 'rank 1'],
        ['VERIFY ⌘2', 'rank -1 · hidden'],
      ],
      meta: 'rank(q, t): 0 show · 1 contains · 2 prefix · -1 hide',
    },
  },
  {
    id: 'dial',
    name: 'DIAL',
    family: 'controls',
    blurb: '15° snap grid, percent across the circle and compass glyph.',
    blood: `namespace ucxp.ui.dial

// DIAL — angles land on a 15 degree grid, always.
pub fn snap(angle: i64) -> i64 { angle / 15 * 15 }

pub fn pct(angle: i64) -> i64 { std.num.clamp(angle, 0, 360) * 100 / 360 }

pub fn glyph(angle: i64) -> str {
  let q = snap(angle) / 15
  match q { 0 => "↑", 6 => "→", 12 => "↓", _ => "·" }
}

test "t_snap" { assert snap(47) == 45 && snap(0) == 0 }
test "t_pct" { assert pct(180) == 50 && pct(400) == 100 }
test "t_glyph" { assert glyph(0) == "↑" && glyph(90) == "→" && glyph(200) == "·" }
`,
    demo: { kind: 'glyphs', glyphs: ['↑', '→', '↓', '·'], meta: 'snap(47) = 45° — angles land on a 15° grid, always' },
  },
  {
    id: 'pinpad',
    name: 'PIN PAD',
    family: 'controls',
    blurb: 'Digit count → masked string, the READY gate and the n/6 label.',
    blood: `namespace ucxp.ui.pinpad

// PIN PAD — six dots of patience.
pub fn masked(n: i64) -> str {
  let out = "".clone()
  let i = std.num.clamp(n, 0, 8)
  while i > 0 {
    out.push("•")
    i = i - 1
  }
  out
}

pub fn ready(n: i64) -> bool { n == 6 }

pub fn label(n: i64) -> str { if ready(n) { "READY" } else { "\${n}/6" } }

test "t_masked" { assert masked(4) == "••••" && masked(0) == "" }
test "t_clamps" { assert masked(99) == "••••••••" }
test "t_ready" { assert ready(6) && !ready(5) }
test "t_label" { assert label(3) == "3/6" && label(6) == "READY" }
`,
    demo: { kind: 'mono', text: '••••••', meta: 'masked(6) · label(6) = "READY" — six dots of patience' },
  },
  {
    id: 'rate',
    name: 'RATING',
    family: 'controls',
    blurb: 'Star row built glyph by glyph, tone by score.',
    blood: `namespace ucxp.ui.rate

// RATING — five stars, honestly earned.
pub fn glyph(stars: i64, i: i64) -> str { if i < stars { "★" } else { "☆" } }

pub fn row(stars: i64) -> str {
  let out = "".clone()
  let i: i64 = 0
  let s = std.num.clamp(stars, 0, 5)
  while i < 5 {
    out.push(glyph(s, i))
    i = i + 1
  }
  out
}

pub fn tone(stars: i64) -> str {
  if stars >= 4 { "#2fc98d" } else if stars >= 3 { "#ffb454" } else { "#ff5c68" }
}

test "t_glyph" { assert glyph(3, 2) == "★" && glyph(3, 3) == "☆" }
test "t_row" { assert row(3) == "★★★☆☆" && row(0) == "☆☆☆☆☆" }
test "t_tone" { assert tone(4) == "#2fc98d" }
`,
    demo: { kind: 'glyphs', glyphs: ['★', '★', '★', '☆', '☆'], meta: 'row(3) = "★★★☆☆" — five stars, honestly earned' },
  },
  {
    id: 'picker',
    name: 'WHEEL PICKER',
    family: 'controls',
    blurb: 'Row height by total, snap-to-valid and center offset math.',
    blood: `namespace ucxp.ui.picker

// WHEEL PICKER — the wheel has one valid value under the glass.
pub fn row_h(total: i64) -> i64 { if total > 8 { 36 } else { 44 } }

pub fn snap_to(idx: i64, total: i64) -> i64 { if total <= 0 { 0 } else { std.num.clamp(idx, 0, total - 1) } }

pub fn offset(idx: i64, total: i64) -> i64 { snap_to(idx, total) * row_h(total) }

pub fn window(total: i64) -> str { "\${std.num.min(total, 5)} of \${total}" }

test "t_row_h" { assert row_h(12) == 36 && row_h(4) == 44 }
test "t_snap" { assert snap_to(9, 4) == 3 && snap_to(-1, 4) == 0 }
test "t_offset" { assert offset(2, 12) == 72 }
test "t_window" { assert window(12) == "5 of 12" }
`,
    demo: { kind: 'mono', text: '5 of 12 · 36px rows', meta: 'window(12) — the wheel shows five, holds twelve' },
  },
]
