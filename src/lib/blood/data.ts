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
  {
    id: 'gauge',
    name: 'GAUGE',
    family: 'data',
    blurb: 'Value → 270° arc sweep, band tone and the dial label.',
    blood: `namespace ucxp.ui.gauge

// GAUGE — a dial sweeps 270 degrees and stops.
pub fn sweep(v: i64) -> i64 { std.num.clamp(v, 0, 100) * 270 / 100 }

pub fn band(v: i64) -> str {
  if v < 34 { "low" } else if v < 67 { "mid" } else { "high" }
}

pub fn tone(v: i64) -> str {
  if v < 34 { "#5aa9ff" } else if v < 67 { "#ffb454" } else { "#d71921" }
}

pub fn label(v: i64) -> str { "\${sweep(v)}° · \${band(v)}" }

test "t_sweep" { assert sweep(0) == 0 && sweep(50) == 135 && sweep(300) == 270 }
test "t_band" { assert band(80) == "high" }
test "t_tone" { assert tone(20) == "#5aa9ff" }
test "t_label" { assert label(50) == "135° · mid" }
`,
    demo: { kind: 'bars', items: [['LOW 20', 20], ['MID 50', 50], ['HIGH 80', 80], ['MAX 100', 100]], meta: 'sweep(v) = v × 270° / 100 — the dial stops at 270' },
  },
  {
    id: 'heat',
    name: 'HEAT CELL',
    family: 'data',
    blurb: 'Count → alpha percent, density glyph and the hot flag.',
    blood: `namespace ucxp.ui.heat

// HEAT CELL — five shades of activity.
pub fn alpha(count: i64) -> i64 { std.num.clamp(count, 0, 5) * 20 }

pub fn glyph(count: i64) -> str {
  match std.num.clamp(count, 0, 4) { 0 => "·", 1 => "░", 2 => "▒", 3 => "▓", _ => "█" }
}

pub fn hot(count: i64) -> bool { count >= 4 }

test "t_alpha" { assert alpha(3) == 60 && alpha(9) == 100 }
test "t_glyph" { assert glyph(0) == "·" && glyph(2) == "▒" && glyph(4) == "█" }
test "t_hot" { assert hot(4) && !hot(3) }
`,
    demo: { kind: 'glyphs', glyphs: ['·', '░', '▒', '▓', '█'], meta: 'alpha = count × 20 — five shades of activity' },
  },
  {
    id: 'bars',
    name: 'BAR CHART',
    family: 'data',
    blurb: 'Peak via scan loop, normalized height and a stacked glyph row.',
    blood: `namespace ucxp.ui.bars

// BAR CHART — find the peak, then everything is relative to it.
pub fn peak(xs: [i64]) -> i64 {
  let m: i64 = xs[0]
  let i: u64 = 1
  while i < xs.len() {
    if xs[i] > m { m = xs[i] }
    i = i + 1
  }
  m
}

pub fn norm(xs: [i64], i: u64, h: i64) -> i64 {
  let p = peak(xs)
  if p <= 0 { 0 } else { xs[i] * h / p }
}

pub fn row(xs: [i64], h: i64) -> str {
  let out = "".clone()
  let i: u64 = 0
  while i < xs.len() {
    let blocks = norm(xs, i, h)
    let b: i64 = 0
    while b < blocks {
      out.push("█")
      b = b + 1
    }
    if i < xs.len() - 1u64 {
      out.push(" ")
    }
    i = i + 1
  }
  out
}

test "t_peak" { assert peak([3, 9, 5]) == 9 }
test "t_norm" { assert norm([3, 9, 6], 1, 9) == 9 && norm([3, 9, 6], 0, 9) == 3 }
test "t_row" { assert row([1, 2], 4) == "██ ████" }
`,
    demo: { kind: 'bars', items: [['MON', 30], ['TUE', 60], ['WED', 45], ['THU', 90], ['FRI', 75]], meta: 'row([1, 2], 4) = "██ ████" — peak-relative glyphs' },
  },
  {
    id: 'bignum',
    name: 'BIG NUMBER',
    family: 'data',
    blurb: 'Compact magnitudes: K / M labels, weight and tone thresholds.',
    blood: `namespace ucxp.ui.bignum

// BIG NUMBER — 5,400,000 becomes 5M and keeps its dignity.
pub fn compact(v: i64) -> str {
  if v >= 1000000 { "\${v / 1000000}M" } else if v >= 1000 { "\${v / 1000}K" } else { "\${v}" }
}

pub fn weight(v: i64) -> str {
  if v >= 1000000 { "900" } else if v >= 1000 { "800" } else { "700" }
}

pub fn tone(v: i64) -> str {
  if v >= 1000000 { "#d71921" } else if v >= 1000 { "#ff8a4c" } else { "#8a8f98" }
}

test "t_compact" { assert compact(5400000) == "5M" && compact(1234) == "1K" && compact(7) == "7" }
test "t_weight" { assert weight(2000000) == "900" }
test "t_tone" { assert tone(50) == "#8a8f98" }
`,
    demo: {
      kind: 'rows',
      items: [
        ['7', '700 · #8a8f98'],
        ['1K', '800 · #ff8a4c'],
        ['5M', '900 · #d71921'],
      ],
      meta: 'compact(5400000) = "5M" — magnitude keeps its dignity',
    },
  },
  {
    id: 'donut',
    name: 'DONUT',
    family: 'data',
    blurb: 'Percent → dash arc, complementary gap and band tone.',
    blood: `namespace ucxp.ui.donut

// DONUT — one ring, one arc, one gap.
pub fn dash(pct: i64) -> i64 { std.num.clamp(pct, 0, 100) * 360 / 100 }

pub fn gap_of(pct: i64) -> i64 { 360 - dash(pct) }

pub fn tone(pct: i64) -> str {
  if pct >= 67 { "#2fc98d" } else if pct >= 34 { "#ffb454" } else { "#ff5c68" }
}

pub fn label(pct: i64) -> str { "\${dash(pct)}° of 360°" }

test "t_dash" { assert dash(50) == 180 && dash(150) == 360 && dash(-5) == 0 }
test "t_gap" { assert gap_of(75) == 90 }
test "t_label" { assert label(25) == "90° of 360°" }
`,
    demo: { kind: 'bars', items: [['25% · 90°', 25], ['50% · 180°', 50], ['75% · 270°', 75], ['100% · 360°', 100]], meta: 'dash + gap_of always sum to 360°' },
  },
  {
    id: 'activity',
    name: 'ACTIVITY GRID',
    family: 'data',
    blurb: 'Day × streak alpha, cell glyph and the count-above-floor scan.',
    blood: `namespace ucxp.ui.activity

// ACTIVITY GRID — the contribution heatmap, minus the guilt.
pub fn alpha(day: i64, streak: i64) -> i64 { std.num.clamp((day + streak) * 12, 0, 100) }

pub fn cell(day: i64, streak: i64) -> str {
  if alpha(day, streak) >= 60 { "▓" } else { "░" }
}

pub fn count(xs: [i64], floor: i64) -> i64 {
  let c: i64 = 0
  let i: u64 = 0
  while i < xs.len() {
    if xs[i] >= floor { c = c + 1 }
    i = i + 1
  }
  c
}

test "t_alpha" { assert alpha(3, 2) == 60 && alpha(0, 0) == 0 }
test "t_cell" { assert cell(3, 2) == "▓" && cell(1, 1) == "░" }
test "t_count" { assert count([1, 5, 5, 2], 5) == 2 }
`,
    demo: { kind: 'glyphs', glyphs: ['░', '░', '▓', '▓', '▓', '▓'], meta: 'alpha(day, streak) — the contribution heatmap, minus the guilt' },
  },
  {
    id: 'diff',
    name: 'DIFF',
    family: 'data',
    blurb: 'Two numbers → signed label, tone and percent change.',
    blood: `namespace ucxp.ui.diff

// DIFF — a and b, before and after.
pub fn label(a: i64, b: i64) -> str {
  if b >= a { "+\${b - a}" } else { "-\${a - b}" }
}

pub fn tone(a: i64, b: i64) -> str { if b >= a { "#2fc98d" } else { "#ff5c68" } }

pub fn pct(a: i64, b: i64) -> i64 { if a == 0 { 0 } else { (b - a) * 100 / a } }

test "t_up" { assert label(10, 12) == "+2" && tone(10, 12) == "#2fc98d" }
test "t_down" { assert label(12, 9) == "-3" && tone(12, 9) == "#ff5c68" }
test "t_pct" { assert pct(10, 15) == 50 && pct(0, 5) == 0 }
`,
    demo: {
      kind: 'rows',
      items: [
        ['10 → 12', '+2 · #2fc98d'],
        ['12 → 9', '-3 · #ff5c68'],
      ],
      meta: 'pct(10, 15) = +50% — before and after, signed',
    },
  },
]
