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
]
