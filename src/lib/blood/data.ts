// Blood components — DATA family.
import type { BloodComponent } from './types'

export const DATA_COMPONENTS: BloodComponent[] = [
  {
    id: 'meter',
    name: 'METER',
    family: 'data',
    blurb: 'Progress ratio, color band and label — clamped at both rails.',
    blood: `namespace ucxp.ui.meter

// METER — fill ratio, band and label, clamped at both rails.
pub fn ratio(v: i64, lo: i64, hi: i64) -> f64 {
  if hi <= lo { 0.0 } else if v <= lo { 0.0 } else if v >= hi { 1.0 } else { (v - lo).to_f64() / (hi - lo).to_f64() }
}

pub fn band(v: i64) -> str {
  if v < 34 { "low" } else if v < 67 { "mid" } else { "high" }
}

pub fn label(v: i64) -> str {
  "\${v}% · \${band(v)}"
}

test "t_half" { assert ratio(50, 0, 100) == 0.5 }
test "t_over" { assert ratio(120, 0, 100) == 1.0 }
test "t_label" { assert label(82) == "82% · high" }
`,
    demo: { kind: 'meter', items: [[12, 'low'], [50, 'mid'], [82, 'high']] },
  },
  {
    id: 'sparkline',
    name: 'SPARKLINE',
    family: 'data',
    blurb: 'Normalizes points into a 100×24 polyline string, in Blood.',
    blood: `namespace ucxp.ui.sparkline

// SPARKLINE — points in, one polyline string out ("x,y " pairs).
pub fn min(xs: [i64]) -> i64 {
  let m: i64 = xs[0]
  let i: u64 = 1
  while i < xs.len() {
    if xs[i] < m { m = xs[i] }
    i = i + 1
  }
  m
}

pub fn max(xs: [i64]) -> i64 {
  let m: i64 = xs[0]
  let i: u64 = 1
  while i < xs.len() {
    if xs[i] > m { m = xs[i] }
    i = i + 1
  }
  m
}

pub fn span(xs: [i64]) -> i64 {
  let d = max(xs) - min(xs)
  if d <= 0 { 1 } else { d }
}

pub fn y(xs: [i64], x: u64, h: i64) -> i64 {
  let top = max(xs) - xs[x]
  top * h / span(xs)
}

pub fn path(xs: [i64], w: i64, h: i64) -> str {
  let out = "".clone()
  let i: u64 = 0
  let n = xs.len().to_i64()
  while i < xs.len() {
    let dx = if n <= 1 { w } else { i.to_i64() * w / (n - 1) }
    out.push("\${dx},\${y(xs, i, h)} ")
    i = i + 1
  }
  out
}

test "t_minmax" { assert min([3, 1, 4]) == 1 && max([3, 1, 4]) == 4 }
test "t_y_top" { assert y([1, 2, 3], 2, 24) == 0 }
test "t_path" { assert path([1, 2], 100, 24) == "0,24 100,0 " }
`,
    demo: { kind: 'sparkline', points: [3, 8, 5, 12, 9, 16, 11, 18], w: 100, h: 24 },
  },
  {
    id: 'timeline',
    name: 'TIMELINE',
    family: 'data',
    blurb: 'Minute marks + event clustering around a moment.',
    blood: `namespace ucxp.ui.timeline

// TIMELINE — seconds become minute marks; events cluster ±30s.
pub fn marks(seconds: i64) -> i64 { seconds / 60 }

pub fn cluster(around: i64, at: [i64]) -> i64 {
  let c: i64 = 0
  let i: u64 = 0
  while i < at.len() {
    if at[i] >= around - 30 && at[i] <= around + 30 { c = c + 1 }
    i = i + 1
  }
  c
}

test "t_marks" { assert marks(125) == 2 }
test "t_cluster" { assert cluster(100, [70, 100, 130, 400]) == 3 }
test "t_lonely" { assert cluster(500, [70, 100, 130]) == 0 }
`,
    demo: { kind: 'timeline', events: [[70, 'SENT'], [100, 'DELIVERED'], [130, 'READ'], [400, 'SENT']], around: 100, clustered: 3 },
  },
  {
    id: 'kv',
    name: 'KV LIST',
    family: 'data',
    blurb: 'Key-value rows and their column widths, straight from strings.',
    blood: `namespace ucxp.ui.kv

// KV LIST — spec rows for the security panel.
struct Pair { k: str, v: str }

pub fn row(p: Pair) -> str {
  "\${p.k}: \${p.v}"
}

pub fn width(p: Pair) -> i64 {
  p.k.len().to_i64() * 7 + p.v.len().to_i64() * 8 + 24
}

test "t_row" { assert row(Pair { k: "cipher", v: "ML-KEM-1024" }) == "cipher: ML-KEM-1024" }
test "t_width" { assert width(Pair { k: "k", v: "vv" }) == 47 }
test "t_kemsig" { assert row(Pair { k: "sig", v: "ML-DSA-65" }) == "sig: ML-DSA-65" }
`,
    demo: {
      kind: 'kv',
      rows: [
        ['cipher', 'ML-KEM-1024'],
        ['sig', 'ML-DSA-65'],
        ['wrap', 'PQ'],
        ['relay', 'wss://ucxp'],
      ],
    },
  },
  {
    id: 'stat',
    name: 'STAT TILE',
    family: 'data',
    blurb: 'Delta → trend word, arrow label and accent color.',
    blood: `namespace ucxp.ui.stat

// STAT TILE — a delta becomes a trend, an arrow and a color.
pub fn trend(delta: i64) -> str {
  if delta > 0 { "up" } else if delta < 0 { "down" } else { "flat" }
}

pub fn label(delta: i64) -> str {
  if delta > 0 { "▲ \${delta}%" } else if delta < 0 { "▼ \${0 - delta}%" } else { "— 0%" }
}

pub fn accent(delta: i64) -> str {
  if delta > 0 { "#2fc98d" } else if delta < 0 { "#ff5c68" } else { "#8a8f98" }
}

test "t_up" { assert label(12) == "▲ 12%" }
test "t_down" { assert label(-3) == "▼ 3%" }
test "t_flat" { assert trend(0) == "flat" }
`,
    demo: {
      kind: 'stat',
      items: [
        ['SESSIONS', 12, '▲ 12%', '#2fc98d'],
        ['LATENCY', -3, '▼ 3%', '#ff5c68'],
        ['UPTIME', 0, '— 0%', '#8a8f98'],
      ],
    },
  },
  {
    id: 'table',
    name: 'TABLE SORT',
    family: 'data',
    blurb: 'Column sort state as a three-state enum cycle.',
    blood: `namespace ucxp.ui.table

// TABLE SORT — tap cycles the column: none → asc → desc → none.
enum Dir { None, Asc, Desc }

pub fn next(d: Dir) -> Dir {
  match d { None => Dir.Asc, Asc => Dir.Desc, _ => Dir.None }
}

pub fn arrow(d: Dir) -> str {
  match d { None => "·", Asc => "▲", _ => "▼" }
}

pub fn order(d: Dir) -> i64 {
  match d { None => 0, Asc => 1, _ => -1 }
}

test "t_cycle" { assert arrow(next(Dir.Desc)) == "·" }
test "t_asc_arrow" { assert arrow(Dir.Asc) == "▲" }
test "t_order" { assert order(Dir.Desc) == -1 }
`,
    demo: {
      kind: 'table',
      cols: ['DEVICE', 'ADDED', 'TRUST'],
      arrows: ['▲', '·', '▼'],
      rows: [
        ['LAPTOP-1', 'MON', 'FULL'],
        ['PHONE-2', 'TUE', 'HALF'],
        ['TABLET-3', 'WED', 'UNVERIFIED'],
      ],
    },
  },
  {
    id: 'pagination',
    name: 'PAGINATION',
    family: 'data',
    blurb: 'Clamped page + a ±1 window string with ellipsis marks.',
    blood: `namespace ucxp.ui.pagination

// PAGINATION — the current page is clamped; the window shows ±1.
pub fn page(want: i64, total: i64) -> i64 {
  if total <= 0 { 1 } else { std.num.clamp(want, 1, total) }
}

pub fn has_prev(cur: i64) -> bool { cur > 1 }

pub fn has_next(cur: i64, total: i64) -> bool { cur < total }

pub fn window(cur: i64, total: i64) -> str {
  let out = "".clone()
  let lo = if cur - 1 < 1 { 1 } else { cur - 1 }
  let hi = if cur + 1 > total { total } else { cur + 1 }
  let i = lo
  while i <= hi {
    out.push("\${i} ")
    i = i + 1
  }
  out
}

pub fn gapmark(cur: i64, total: i64) -> str {
  if cur + 2 < total { "… " } else { "" }
}

test "t_clamp_high" { assert page(99, 8) == 8 }
test "t_clamp_low" { assert page(0, 8) == 1 }
test "t_window" { assert window(5, 9) == "4 5 6 " }
test "t_gap" { assert gapmark(5, 9) == "… " }
`,
    demo: { kind: 'pagination', cur: 5, total: 9, window: '4 5 6 ', gap: '… ' },
  },
  {
    id: 'qrgrid',
    name: 'QR GRID',
    family: 'data',
    blurb: 'Parity checkerboard — a fake QR from pure arithmetic.',
    blood: `namespace ucxp.ui.qrgrid

// QR GRID — parity checkerboard from (x*7 + y*13) % 2.
pub fn dark(x: i64, y: i64) -> bool { (x * 7 + y * 13) % 2 == 0 }

pub fn cell(x: i64, y: i64) -> str {
  if dark(x, y) { "▣" } else { "·" }
}

pub fn row(y: i64, n: i64) -> str {
  let out = "".clone()
  let x: i64 = 0
  while x < n {
    out.push(cell(x, y))
    x = x + 1
  }
  out
}

test "t_parity" { assert dark(0, 0) && !dark(1, 0) }
test "t_row" { assert row(0, 4) == "▣·▣·" }
test "t_shifted" { assert row(1, 2) == "·▣" }
`,
    demo: { kind: 'qrgrid', n: 9 },
  },
  {
    id: 'voice',
    name: 'VOICE BARS',
    family: 'data',
    blurb: 'Mic level → bar height, block glyph and speaking gate.',
    blood: `namespace ucxp.ui.voice

// VOICE BARS — one mic level becomes a bar and a glyph.
pub fn bar(level: i64) -> i64 { std.num.clamp(level, 0, 9) + 1 }

pub fn glyph(level: i64) -> str {
  match bar(level) { 1 => "▁", 2 => "▂", 3 => "▃", 4 => "▄", 5 => "▅", 6 => "▆", 7 => "▇", _ => "█" }
}

pub fn speaking(level: i64, floor: i64) -> bool { level >= floor }

test "t_clamp" { assert bar(99) == 10 }
test "t_glyph_mid" { assert glyph(3) == "▄" }
test "t_loud" { assert speaking(7, 5) }
test "t_hush" { assert speaking(1, 5) == false }
`,
    demo: { kind: 'voice', levels: [2, 5, 8, 4, 9, 6, 3, 7], floor: 5 },
  },
]
