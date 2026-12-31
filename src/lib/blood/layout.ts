// Blood components — LAYOUT family.
import type { BloodComponent } from './types'

export const LAYOUT_COMPONENTS: BloodComponent[] = [
  {
    id: 'stack',
    name: 'STACK',
    family: 'layout',
    blurb: 'Vertical rhythm: named gap scale → pixel gaps and totals.',
    blood: `namespace ucxp.ui.stack

// STACK — one gap word decides the vertical rhythm.
pub fn gap(size: str) -> i64 {
  if size == "xs" { 4 } else if size == "sm" { 8 } else if size == "md" { 16 } else if size == "lg" { 24 } else { 32 }
}

pub fn height(items: i64, size: str) -> i64 {
  if items <= 1 { 0 } else { (items - 1) * gap(size) }
}

test "t_gap_md" { assert gap("md") == 16 }
test "t_three_items" { assert height(3, "sm") == 16 }
test "t_empty" { assert height(0, "lg") == 0 }
`,
    demo: { kind: 'stack', size: 'sm', items: ['A', 'B', 'C'], gap: 8, height: 16 },
  },
  {
    id: 'grid',
    name: 'GRID',
    family: 'layout',
    blurb: 'Responsive columns from one viewport width, then card math.',
    blood: `namespace ucxp.ui.grid

// GRID — breakpoints are pure math, no media query can disagree.
pub fn cols(width: i64) -> i64 {
  if width < 480 { 1 } else if width < 768 { 2 } else if width < 1100 { 3 } else { 4 }
}

pub fn card(width: i64, gaps: i64) -> i64 {
  if width <= gaps { 0 } else { (width - gaps) / cols(width) }
}

test "t_phone" { assert cols(390) == 1 }
test "t_tablet" { assert cols(820) == 3 }
test "t_desktop_card" { assert card(1280, 72) == 302 }
`,
    demo: { kind: 'grid', width: 820, cols: 3, card: 249 },
  },
  {
    id: 'spacer',
    name: 'SPACER',
    family: 'layout',
    blurb: 'Space scale → px, block padding and line rhythm strings.',
    blood: `namespace ucxp.ui.spacer

// SPACER — the scale is data: 2xs..xl plus a fallback.
pub fn px(name: str) -> i64 {
  if name == "2xs" { 2 } else if name == "xs" { 4 } else if name == "sm" { 8 } else if name == "md" { 12 } else if name == "lg" { 20 } else if name == "xl" { 32 } else { 48 }
}

pub fn css(name: str) -> str { "\${px(name)}px" }

pub fn block(name: str) -> str { "0 \${px(name)}px" }

pub fn rhythm(lines: i64) -> i64 { px("md") * lines }

test "t_xl" { assert px("xl") == 32 }
test "t_css" { assert css("sm") == "8px" }
test "t_rhythm" { assert rhythm(3) == 36 }
`,
    demo: { kind: 'spacer', scale: [2, 4, 8, 12, 20, 32, 48] },
  },
  {
    id: 'divider',
    name: 'DIVIDER',
    family: 'layout',
    blurb: 'Hairline / solid / heavy rules as one style string.',
    blood: `namespace ucxp.ui.divider

// DIVIDER — the rule weight is a function of its name.
pub fn thickness(kind: str) -> i64 {
  if kind == "hair" { 1 } else if kind == "solid" { 2 } else { 4 }
}

pub fn alpha(kind: str) -> i64 {
  if kind == "hair" { 12 } else if kind == "solid" { 22 } else { 45 }
}

pub fn style(kind: str) -> str {
  "border-\${thickness(kind)}px rgba(255,90,90,\${alpha(kind)}%)"
}

test "t_hair" { assert thickness("hair") == 1 }
test "t_heavy" { assert thickness("heavy") == 4 }
test "t_style" { assert style("solid") == "border-2px rgba(255,90,90,22%)" }
`,
    demo: { kind: 'divider', kinds: ['hair', 'solid', 'heavy'] },
  },
  {
    id: 'token',
    name: 'TOKEN',
    family: 'layout',
    blurb: 'Theme tokens as functions: ink, canvas, accent per mode.',
    blood: `namespace ucxp.ui.token

// TOKEN — theme colors as pure functions of the mode.
pub fn ink(mode: str) -> str {
  if mode == "dark" { "#f2e9ea" } else { "#16181d" }
}

pub fn canvas(mode: str) -> str {
  if mode == "dark" { "#05070a" } else { "#f5f2ee" }
}

pub fn accent(mode: str) -> str { "#d71921" }

pub fn pair(mode: str) -> str {
  "ink \${ink(mode)} on \${canvas(mode)}"
}

test "t_dark_ink" { assert ink("dark") == "#f2e9ea" }
test "t_pair" { assert pair("light") == "ink #16181d on #f5f2ee" }
test "t_accent" { assert accent("dark") == "#d71921" }
`,
    demo: {
      kind: 'token',
      modes: ['dark', 'light'],
      pairs: [
        ['#f2e9ea', '#05070a'],
        ['#16181d', '#f5f2ee'],
      ],
      accent: '#d71921',
    },
  },
  {
    id: 'cluster',
    name: 'CLUSTER',
    family: 'layout',
    blurb: 'Wrapping math: rows needed, gap count and spill beyond the cap.',
    blood: `namespace ucxp.ui.cluster

// CLUSTER — chips wrap because arithmetic says they must.
pub fn rows(n: i64, per_row: i64) -> i64 { if per_row <= 0 { 0 } else { (n + per_row - 1) / per_row } }

pub fn gaps(n: i64) -> i64 { if n <= 1 { 0 } else { n - 1 } }

pub fn spill(n: i64, cap: i64) -> i64 { if n > cap { n - cap } else { 0 } }

pub fn fit(n: i64, per_row: i64) -> str {
  let r = rows(n, per_row)
  let plural: str = if r == 1 { "" } else { "s" }
  "\${n} items → \${r} row\${plural}"
}

test "t_rows" { assert rows(9, 4) == 3 && rows(4, 4) == 1 && rows(0, 4) == 0 }
test "t_gaps" { assert gaps(3) == 2 && gaps(0) == 0 }
test "t_spill" { assert spill(9, 6) == 3 && spill(3, 6) == 0 }
test "t_fit" { assert fit(9, 4) == "9 items → 3 rows" }
`,
    demo: { kind: 'mono', text: '9 items → 3 rows', meta: 'rows(9, 4) = 3 · gaps(3) = 2 · spill(9, 6) = 3' },
  },
  {
    id: 'aspect',
    name: 'ASPECT',
    family: 'layout',
    blurb: 'Ratio kind → height from width, glyph and the letterbox band.',
    blood: `namespace ucxp.ui.aspect

// ASPECT — the shape of the frame, as arithmetic.
pub fn h(w: i64, kind: str) -> i64 {
  if kind == "wide" { w * 9 / 16 } else if kind == "tv" { w * 3 / 4 } else { w }
}

pub fn glyph(kind: str) -> str {
  if kind == "wide" { "▭" } else if kind == "tv" { "▢" } else { "□" }
}

pub fn letterbox(w: i64, kind: str) -> i64 {
  let ih = h(w, kind)
  if ih >= w { 0 } else { (w - ih) / 2 }
}

test "t_wide" { assert h(320, "wide") == 180 }
test "t_tv" { assert h(320, "tv") == 240 }
test "t_square" { assert h(320, "square") == 320 }
test "t_letterbox" { assert letterbox(320, "square") == 0 }
`,
    demo: {
      kind: 'rows',
      items: [
        ['WIDE 320×180', '▭'],
        ['TV 320×240', '▢'],
        ['SQUARE 320×320', '□'],
      ],
      meta: 'h(w, kind) — the shape of the frame, as arithmetic',
    },
  },
  {
    id: 'shell',
    name: 'APP SHELL',
    family: 'layout',
    blurb: 'Rail width, content width and the rhythm gap in one mode flag.',
    blood: `namespace ucxp.ui.shell

// APP SHELL — the frame the whole messenger hangs on.
pub fn rail(collapsed: bool) -> i64 { if collapsed { 56 } else { 232 } }

pub fn content(rail_w: i64, vw: i64) -> i64 { if vw <= rail_w { 0 } else { vw - rail_w } }

pub fn gap(mode: str) -> i64 { if mode == "compact" { 8 } else { 16 } }

test "t_rail" { assert rail(true) == 56 && rail(false) == 232 }
test "t_content" { assert content(232, 1024) == 792 && content(232, 100) == 0 }
test "t_gap" { assert gap("compact") == 8 }
`,
    demo: {
      kind: 'rows',
      items: [
        ['RAIL', '56 collapsed · 232 expanded'],
        ['CONTENT', '1024 − 232 = 792'],
        ['GAP', 'compact 8 · default 16'],
      ],
      meta: 'shell dims from one collapsed flag — the frame everything hangs on',
    },
  },
  {
    id: 'panel',
    name: 'PANEL',
    family: 'layout',
    blurb: 'Padding scale, header line and corner radius per kind.',
    blood: `namespace ucxp.ui.panel

// PANEL — a bounded surface with honest padding.
pub fn pad(kind: str) -> i64 {
  if kind == "flush" { 0 } else if kind == "snug" { 8 } else { 16 }
}

pub fn head(title: str) -> str { "▌\${title}" }

pub fn radius(kind: str) -> i64 { if kind == "flat" { 0 } else { 14 } }

test "t_pad" { assert pad("flush") == 0 && pad("snug") == 8 && pad("card") == 16 }
test "t_head" { assert head("SESSIONS") == "▌SESSIONS" }
test "t_radius" { assert radius("flat") == 0 && radius("card") == 14 }
`,
    demo: { kind: 'mono', text: '▌SESSIONS · pad 16 · radius 14', meta: 'pad: flush 0 · snug 8 · card 16 — honest padding' },
  },
  {
    id: 'center',
    name: 'CENTER BOX',
    family: 'layout',
    blurb: 'Perfect centering by subtraction, both axes, clamped to fit.',
    blood: `namespace ucxp.ui.center

// CENTER BOX — centering is subtraction, not magic.
pub fn x(box: i64, vw: i64) -> i64 { if box >= vw { 0 } else { (vw - box) / 2 } }

pub fn y(box: i64, vh: i64) -> i64 { if box >= vh { 0 } else { (vh - box) / 2 } }

pub fn clamped(box: i64, v: i64) -> i64 { std.num.clamp(box, 0, v) }

pub fn place(box: i64, vw: i64, vh: i64) -> str { "@(\${x(box, vw)}, \${y(box, vh)})" }

test "t_center" { assert x(200, 800) == 300 && y(100, 500) == 200 }
test "t_oversize" { assert x(900, 800) == 0 }
test "t_clamped" { assert clamped(1200, 800) == 800 }
test "t_place" { assert place(200, 800, 600) == "@(300, 200)" }
`,
    demo: { kind: 'mono', text: '@(300, 200)', meta: 'place(200, 800, 600) — centering is subtraction, not magic' },
  },
  {
    id: 'inset',
    name: 'INSET',
    family: 'layout',
    blurb: 'Ring inset sign, halo width when active — negative space as data.',
    blood: `namespace ucxp.ui.inset

// INSET — the space a component keeps around itself.
pub fn ring(mode: str) -> i64 { if mode == "inner" { -2 } else { 2 } }

pub fn halo(active: bool) -> i64 { if active { 6 } else { 0 } }

pub fn compound(mode: str, active: bool) -> i64 { ring(mode) + halo(active) }

test "t_inner" { assert ring("inner") == -2 && ring("outer") == 2 }
test "t_halo" { assert halo(true) == 6 }
test "t_compound" { assert compound("inner", true) == 4 }
`,
    demo: { kind: 'mono', text: 'ring −2 · halo +6 · = +4', meta: 'compound("inner", true) — negative space as data' },
  },
  {
    id: 'zorder',
    name: 'Z ORDER',
    family: 'layout',
    blurb: 'Layer ladder: base → card → bar → toast, plus the modal ceiling.',
    blood: `namespace ucxp.ui.zorder

// Z ORDER — the stack discipline; nothing above the modal.
pub fn layer(kind: str) -> i64 {
  if kind == "base" { 0 } else if kind == "card" { 10 } else if kind == "bar" { 20 } else { 30 }
}

pub fn above(a: i64, b: i64) -> bool { a > b }

pub fn modal() -> i64 { 90 }

test "t_ladder" { assert layer("base") == 0 && layer("card") == 10 && layer("bar") == 20 }
test "t_above" { assert above(20, 10) && !above(10, 20) }
test "t_modal" { assert above(modal(), layer("toast")) }
`,
    demo: {
      kind: 'rows',
      items: [
        ['BASE', '0'],
        ['CARD', '10'],
        ['BAR', '20'],
        ['MODAL', '90 — ceiling'],
      ],
      meta: 'above(modal(), anything) — nothing sits above the modal',
    },
  },
]
