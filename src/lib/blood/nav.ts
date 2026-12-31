// Blood components — NAV family (wayfinding).
import type { BloodComponent } from './types'

export const NAV_COMPONENTS: BloodComponent[] = [
  {
    id: 'breadcrumb',
    name: 'BREADCRUMB',
    family: 'nav',
    blurb: 'Trail depth, clamp and separator — the path is arithmetic.',
    blood: `namespace ucxp.ui.breadcrumb

// BREADCRUMB — the trail: clamp depth, count separators.
pub fn shown(depth: i64, cap: i64) -> i64 { std.num.clamp(depth, 1, cap) }

pub fn seps(depth: i64) -> i64 { if depth <= 1 { 0 } else { depth - 1 } }

pub fn width(labels: i64, glyph_w: i64) -> i64 {
  if labels <= 0 { 0 } else { labels * glyph_w + seps(labels) * 3 }
}

pub fn trail(root: str, leaf: str) -> str {
  "\${root} / \${leaf}"
}

test "t_clamps" { assert shown(9, 4) == 4 }
test "t_floor" { assert shown(0, 4) == 1 }
test "t_seps" { assert seps(3) == 2 }
test "t_width" { assert width(3, 72) == 222 }
test "t_trail" { assert trail("VAULT", "KEYS") == "VAULT / KEYS" }
`,
    demo: { kind: 'mono', text: 'VAULT / KEYS / ML-KEM-1024', meta: 'shown(9, 4) = 4 · seps(3) = 2 · width(3, 72) = 222' },
  },
  {
    id: 'backstack',
    name: 'BACK STACK',
    family: 'nav',
    blurb: 'Back button semantics: CLOSE at the root, BACK one level up.',
    blood: `namespace ucxp.ui.backstack

// BACK STACK — depth 1 is the root; there is nothing behind it.
pub fn label(depth: i64) -> str { if depth <= 1 { "CLOSE" } else { "BACK" } }

pub fn can_go(depth: i64) -> bool { depth > 1 }

pub fn pop(depth: i64) -> i64 { if depth <= 1 { 1 } else { depth - 1 } }

test "t_root_closes" { assert label(1) == "CLOSE" }
test "t_deep_back" { assert label(3) == "BACK" }
test "t_pop_floors" { assert pop(0) == 1 && pop(4) == 3 }
test "t_stuck" { assert can_go(1) == false }
`,
    demo: { kind: 'mono', text: 'BACK · pop(4) = 3 · pop(0) = 1', meta: 'can_go(1) = false — the root only CLOSEs' },
  },
  {
    id: 'rail',
    name: 'NAV RAIL',
    family: 'nav',
    blurb: 'Collapsed rail math: width, item size and label visibility.',
    blood: `namespace ucxp.ui.rail

// NAV RAIL — one flag drives every dimension of the rail.
pub fn width(collapsed: bool) -> i64 { if collapsed { 56 } else { 232 } }

pub fn item(collapsed: bool) -> i64 { if collapsed { 48 } else { 40 } }

pub fn labels(collapsed: bool) -> str { if collapsed { "hidden" } else { "shown" } }

pub fn slots(w: i64, pad: i64) -> i64 { if w <= pad { 0 } else { (w - pad) / 44 } }

test "t_width" { assert width(true) == 56 && width(false) == 232 }
test "t_item" { assert item(true) == 48 }
test "t_labels" { assert labels(true) == "hidden" }
test "t_slots" { assert slots(232, 12) == 5 }
`,
    demo: {
      kind: 'rows',
      items: [
        ['COLLAPSED', '56px · item 48 · labels hidden'],
        ['EXPANDED', '232px · item 40 · labels shown'],
      ],
      meta: 'slots(232, 12) = 5 — one flag drives every dimension',
    },
  },
  {
    id: 'wizardnav',
    name: 'WIZARD NAV',
    family: 'nav',
    blurb: 'Step clamps: prev / next can never leave the 1..total corridor.',
    blood: `namespace ucxp.ui.wizardnav

// WIZARD NAV — steps move inside a corridor with hard walls.
pub fn prev(cur: i64) -> i64 { if cur <= 1 { 1 } else { cur - 1 } }

pub fn next(cur: i64, total: i64) -> i64 { if cur >= total { total } else { cur + 1 } }

pub fn can_finish(cur: i64, total: i64) -> bool { cur == total }

pub fn marker(cur: i64, total: i64) -> str { "\${cur} of \${total}" }

test "t_prev_wall" { assert prev(1) == 1 }
test "t_next_wall" { assert next(4, 4) == 4 }
test "t_finish" { assert can_finish(4, 4) && !can_finish(2, 4) }
test "t_marker" { assert marker(2, 4) == "2 of 4" }
`,
    demo: { kind: 'seg', items: ['1 KEY', '2 VAULT', '3 SEAL', '4 DONE'], active: 2, meta: 'next(2, 4) = 3 · prev(1) = 1 · can_finish(4, 4)' },
  },
  {
    id: 'pageindicator',
    name: 'PAGE DOTS',
    family: 'nav',
    blurb: 'Indicator strip: clamped count, per-index glyph, string row.',
    blood: `namespace ucxp.ui.pageindicator

// PAGE DOTS — the row is built one glyph at a time, no array push.
pub fn count(total: i64) -> i64 { std.num.clamp(total, 1, 9) }

pub fn glyph(idx: i64, cur: i64) -> str { if idx == cur { "◉" } else { "○" } }

pub fn row(total: i64, cur: i64) -> str {
  let out = "".clone()
  let i: i64 = 0
  let n = count(total)
  while i < n {
    out.push(glyph(i, cur))
    i = i + 1
  }
  out
}

test "t_clamps" { assert count(40) == 9 && count(0) == 1 }
test "t_glyph" { assert glyph(2, 2) == "◉" && glyph(0, 2) == "○" }
test "t_row" { assert row(4, 1) == "○◉○○" }
`,
    demo: { kind: 'glyphs', glyphs: ['○', '◉', '○', '○'], meta: 'row(4, 1) = "○◉○○" — current page carries the filled dot' },
  },
  {
    id: 'anchor',
    name: 'ANCHOR',
    family: 'nav',
    blurb: 'Scroll offset per section index plus the hash string.',
    blood: `namespace ucxp.ui.anchor

// ANCHOR — every section sits at a multiple of its height.
pub fn offset(idx: i64, section_h: i64) -> i64 { std.num.clamp(idx, 0, 40) * section_h }

pub fn active(idx: i64, cur: i64) -> bool { idx == cur }

pub fn hash(name: str) -> str { "#\${name}" }

pub fn jump(idx: i64, section_h: i64, cur: i64) -> str {
  let state: str = if active(idx, cur) { " · LIVE" } else { "" }
  "\${hash("sec")}\${idx}@\${offset(idx, section_h)}\${state}"
}

test "t_offset" { assert offset(2, 72) == 144 }
test "t_hash" { assert hash("keys") == "#keys" }
test "t_jump" { assert jump(1, 72, 1) == "#sec1@72 · LIVE" }
`,
    demo: { kind: 'mono', text: '#sec3@216', meta: 'offset(3, 72) = 216 · hash("sec") + index' },
  },
  {
    id: 'topbar',
    name: 'TOP BAR',
    family: 'nav',
    blurb: 'Condensed height, badge lift and clamped title width.',
    blood: `namespace ucxp.ui.topbar

// TOP BAR — the bar compresses, the badge lifts, the title clamps.
pub fn height(condensed: bool) -> i64 { if condensed { 44 } else { 60 } }

pub fn badge_lift(unread: i64) -> i64 { if unread > 0 { -6 } else { 0 } }

pub fn title_max(width: i64) -> i64 { std.num.clamp(width - 96, 40, 320) }

test "t_height" { assert height(true) == 44 && height(false) == 60 }
test "t_lift" { assert badge_lift(7) == -6 && badge_lift(0) == 0 }
test "t_title" { assert title_max(400) == 304 && title_max(80) == 40 }
`,
    demo: {
      kind: 'rows',
      items: [
        ['CONDENSED', '44px'],
        ['BADGE', 'lift -6px when unread > 0'],
        ['TITLE', 'title_max(400) = 304px'],
      ],
      meta: 'height(condensed) · badge_lift(unread) · title_max(width)',
    },
  },
  {
    id: 'link',
    name: 'LINK',
    family: 'nav',
    blurb: 'Scheme decides the icon; length decides the overflow flag.',
    blood: `namespace ucxp.ui.link

// LINK — https locks, http warns, everything else is internal.
pub fn icon(url: str) -> str {
  if url.starts_with("https://") { "⊙" } else if url.starts_with("http://") { "⚠" } else { "◇" }
}

pub fn external(url: str) -> bool { url.starts_with("http") }

pub fn overflow(url: str, cap: i64) -> bool { url.len().to_i64() > cap }

pub fn describe(url: str) -> str {
  let kind: str = if external(url) { "EXTERNAL" } else { "INTERNAL" }
  "\${icon(url)} \${url.len()}B \${kind}"
}

test "t_locks" { assert icon("https://ucxp.dev") == "⊙" }
test "t_warns" { assert icon("http://old") == "⚠" }
test "t_internal" { assert external("/blood") == false }
test "t_overflows" { assert overflow("abcdefgh", 4) }
`,
    demo: { kind: 'mono', text: '⊙ 13B EXTERNAL', meta: 'describe("https://ucxp.dev") — scheme decides icon + target' },
  },
  {
    id: 'hamburger',
    name: 'HAMBURGER',
    family: 'nav',
    blurb: 'Menu glyph morph: ☰ ↔ ✕, rotation and aria state in one flag.',
    blood: `namespace ucxp.ui.hamburger

// HAMBURGER — the button becomes its own close action.
pub fn glyph(open: bool) -> str { if open { "✕" } else { "☰" } }

pub fn rotate(open: bool) -> i64 { if open { 90 } else { 0 } }

pub fn aria(open: bool) -> str { if open { "expanded" } else { "collapsed" } }

pub fn target(open: bool) -> str { if open { "CLOSE MENU" } else { "OPEN MENU" } }

test "t_glyph" { assert glyph(true) == "✕" && glyph(false) == "☰" }
test "t_rotate" { assert rotate(true) == 90 }
test "t_aria" { assert aria(false) == "collapsed" }
`,
    demo: { kind: 'glyphs', glyphs: ['☰', '✕'], meta: 'glyph(open) morphs · rotate(true) = 90° · aria follows the flag' },
  },
  {
    id: 'skipnav',
    name: 'SKIP NAV',
    family: 'nav',
    blurb: 'Accessibility jump: focus makes it visible, order picks the target.',
    blood: `namespace ucxp.ui.skipnav

// SKIP NAV — invisible until focused, then it is the first thing.
pub fn visible(focused: bool) -> bool { focused }

pub fn order(first: bool) -> i64 { if first { 1 } else { 2 } }

pub fn target(first: bool) -> str { if first { "MAIN" } else { "SEARCH" } }

pub fn hint(show: bool, first: bool) -> str {
  if !show { "hidden" } else { "jump to \${target(first)}" }
}

test "t_order" { assert order(true) == 1 }
test "t_target" { assert target(false) == "SEARCH" }
test "t_hidden" { assert hint(false, true) == "hidden" }
test "t_shown" { assert hint(true, false) == "jump to SEARCH" }
`,
    demo: { kind: 'mono', text: 'jump to MAIN', meta: 'hint(true, true) — hidden until focus' },
  },
]
