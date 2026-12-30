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
]
