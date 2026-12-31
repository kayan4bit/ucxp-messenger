// Blood components — OVERLAY family (above the page).
import type { BloodComponent } from './types'

export const OVERLAY_COMPONENTS: BloodComponent[] = [
  {
    id: 'tooltip',
    name: 'TOOLTIP',
    family: 'overlay',
    blurb: 'Arrow offset per side, width from text length, clamped delay.',
    blood: `namespace ucxp.ui.tooltip

// TOOLTIP — a word of help, positioned by arithmetic.
pub fn arrow(side: str) -> i64 {
  if side == "left" { -6 } else if side == "right" { 6 } else { 0 }
}

pub fn maxw(text: str) -> i64 { std.num.clamp(text.len().to_i64() * 8 + 16, 80, 280) }

pub fn delay(ms: i64) -> i64 { std.num.clamp(ms, 0, 1000) }

pub fn side_flip(side: str, space: i64) -> str {
  if space <= 0 { if side == "left" { "right" } else { "left" } } else { side.clone() }
}

test "t_arrow" { assert arrow("left") == -6 && arrow("top") == 0 }
test "t_maxw" { assert maxw("hi") == 80 && maxw("a very long explanation of keys") == 264 }
test "t_delay" { assert delay(250) == 250 }
test "t_flip" { assert side_flip("left", 0) == "right" }
`,
    demo: { kind: 'mono', text: '◀ 6px', meta: 'arrow("left") = -6 · maxw clamps 80..280 · delay ≤ 1000ms' },
  },
  {
    id: 'popover',
    name: 'POPOVER',
    family: 'overlay',
    blurb: 'Anchor flip inside the viewport, overlap gap, corner radius.',
    blood: `namespace ucxp.ui.popover

// POPOVER — if it would spill off the right edge, it flips left.
pub fn flip(anchor_x: i64, w: i64, vw: i64) -> i64 {
  if anchor_x + w > vw { std.num.clamp(anchor_x - w, 0, vw) } else { anchor_x }
}

pub fn gap(overlaps: bool) -> i64 { if overlaps { 8 } else { 0 } }

pub fn radius(open: bool) -> i64 { if open { 12 } else { 8 } }

test "t_flip" { assert flip(700, 300, 800) == 400 }
test "t_stays" { assert flip(100, 300, 800) == 100 }
test "t_gap" { assert gap(true) == 8 }
test "t_radius" { assert radius(true) == 12 }
`,
    demo: { kind: 'mono', text: 'flip(700, 300, 800) = 400', meta: 'would spill → flips left and re-clamps inside the viewport' },
  },
  {
    id: 'modal',
    name: 'MODAL',
    family: 'overlay',
    blurb: 'Open state → scale, opacity and z-order for the dialog layer.',
    blood: `namespace ucxp.ui.modal

// MODAL — closed is a whisper; open is the only thing on screen.
pub fn scale(open: bool) -> f64 { if open { 1.0 } else { 0.96 } }

pub fn opacity(open: bool) -> i64 { if open { 100 } else { 0 } }

pub fn z(focused: bool) -> i64 { if focused { 90 } else { 40 } }

test "t_scale" { assert scale(true) == 1.0 && scale(false) == 0.96 }
test "t_opaque" { assert opacity(true) == 100 }
test "t_z" { assert z(true) == 90 && z(false) == 40 }
`,
    demo: { kind: 'mono', text: 'scale 1.0 · opacity 100 · z 90', meta: 'open = the only thing on screen; closed is a whisper' },
  },
  {
    id: 'sheet',
    name: 'BOTTOM SHEET',
    family: 'overlay',
    blurb: 'Snap enum Peek/Half/Full → pixel height, handle glyph, expand gate.',
    blood: `namespace ucxp.ui.sheet

// BOTTOM SHEET — three snap points, one handle.
enum Snap { Peek, Half, Full }

pub fn height_px(s: Snap) -> i64 {
  match s { Peek => 96, Half => 320, _ => 640 }
}

pub fn handle(s: Snap) -> str {
  match s { Peek => "⌄", Half => "–", _ => "⌃" }
}

pub fn can_expand(s: Snap) -> bool {
  match s { Full => false, _ => true }
}

test "t_heights" { assert height_px(Snap.Peek) == 96 && height_px(Snap.Full) == 640 }
test "t_handle" { assert handle(Snap.Half) == "–" }
test "t_expand" { assert can_expand(Snap.Peek) && !can_expand(Snap.Full) }
`,
    demo: { kind: 'seg', items: ['PEEK 96', 'HALF 320', 'FULL 640'], active: 1, meta: 'handle: ⌄ · – · ⌃ — Full cannot expand' },
  },
  {
    id: 'drawer',
    name: 'DRAWER',
    family: 'overlay',
    blurb: 'Side width, slide offset and scrim alpha — closed is off-screen.',
    blood: `namespace ucxp.ui.drawer

// DRAWER — slides from a side; the scrim follows.
pub fn width(side: str) -> i64 { if side == "right" { 320 } else { 280 } }

pub fn x(open: bool) -> i64 { if open { 0 } else { -320 } }

pub fn scrim(open: bool) -> i64 { if open { 40 } else { 0 } }

pub fn edge(side: str) -> str { if side == "right" { "right" } else { "left" } }

test "t_width" { assert width("right") == 320 && width("left") == 280 }
test "t_hidden" { assert x(false) == -320 }
test "t_scrim" { assert scrim(true) == 40 }
test "t_edge" { assert edge("left") == "left" }
`,
    demo: { kind: 'mono', text: 'x(open) = 0 · x(closed) = -320', meta: 'scrim(open) = 40% · width: left 280 / right 320' },
  },
  {
    id: 'popmenu',
    name: 'POP MENU',
    family: 'overlay',
    blurb: 'Row math: height and radius from item count, check per row.',
    blood: `namespace ucxp.ui.popmenu

// POP MENU — a stack of choices with one check.
pub fn height(items: i64) -> i64 { std.num.clamp(items, 0, 16) * 36 + 8 }

pub fn radius(items: i64) -> i64 { if items > 8 { 12 } else { 8 } }

pub fn check(idx: i64, sel: i64) -> str { if idx == sel { "✓" } else { " " } }

test "t_height" { assert height(4) == 152 && height(0) == 8 }
test "t_radius" { assert radius(9) == 12 && radius(4) == 8 }
test "t_check" { assert check(1, 1) == "✓" && check(0, 1) == " " }
`,
    demo: {
      kind: 'rows',
      items: [
        ['✓ NEW SESSION', 'sel'],
        ['  ROTATE KEYS', '—'],
        ['  VERIFY', '—'],
      ],
      meta: 'height(3) = 116 · radius(3) = 8 · one check',
    },
  },
  {
    id: 'scrim',
    name: 'SCRIM',
    family: 'overlay',
    blurb: 'Dim layer: clamped alpha, clamped blur, modal interactivity.',
    blood: `namespace ucxp.ui.scrim

// SCRIM — dimming the world behind a decision.
pub fn alpha(level: i64) -> i64 { std.num.clamp(level, 0, 80) }

pub fn blur(px: i64) -> i64 { std.num.clamp(px, 0, 24) }

pub fn interactive(modal: bool) -> bool { modal }

pub fn pair(level: i64, px: i64) -> str {
  "alpha \${alpha(level)} · blur \${blur(px)}px"
}

test "t_alpha" { assert alpha(99) == 80 && alpha(-1) == 0 }
test "t_blur" { assert blur(40) == 24 }
test "t_pair" { assert pair(50, 10) == "alpha 50 · blur 10px" }
`,
    demo: { kind: 'mono', text: 'alpha 50 · blur 10px', meta: 'both clamped — alpha 0..80, blur 0..24' },
  },
  {
    id: 'floatbadge',
    name: 'FLOAT BADGE',
    family: 'overlay',
    blurb: 'Count → 99+ label, size step and the zero-hide rule.',
    blood: `namespace ucxp.ui.floatbadge

// FLOAT BADGE — over 99 it gives up counting.
pub fn label(n: i64) -> str { if n > 99 { "99+" } else { "\${n}" } }

pub fn size(n: i64) -> i64 { if n > 99 { 18 } else if n > 9 { 16 } else { 12 } }

pub fn hide(n: i64) -> bool { n == 0 }

pub fn anchor(n: i64) -> str { "(\${n})" }

test "t_99" { assert label(127) == "99+" && size(127) == 18 }
test "t_small" { assert label(3) == "3" && size(3) == 12 }
test "t_hide" { assert hide(0) && !hide(1) }
test "t_anchor" { assert anchor(3) == "(3)" }
`,
    demo: {
      kind: 'rows',
      items: [
        ['3', '12px'],
        ['42', '16px'],
        ['127', '"99+" · 18px'],
      ],
      meta: 'hide(0) — zero never shows a badge',
    },
  },
  {
    id: 'lightbox',
    name: 'LIGHTBOX',
    family: 'overlay',
    blurb: 'Zoom step, caption height and the gallery glyph.',
    blood: `namespace ucxp.ui.lightbox

// LIGHTBOX — the image owns the screen.
pub fn zoom(open: bool) -> i64 { if open { 100 } else { 60 } }

pub fn cap_h(has_caption: bool) -> i64 { if has_caption { 32 } else { 0 } }

pub fn glyph(count: i64) -> str { if count <= 1 { "□" } else { "▣" } }

pub fn meta(idx: i64, count: i64) -> str { "\${idx + 1}/\${count}" }

test "t_zoom" { assert zoom(true) == 100 }
test "t_caption" { assert cap_h(true) == 32 }
test "t_gallery" { assert glyph(3) == "▣" && glyph(1) == "□" }
test "t_meta" { assert meta(0, 4) == "1/4" }
`,
    demo: { kind: 'mono', text: '▣ 1/4 · zoom 100%', meta: 'glyph(count) — □ single · ▣ gallery · caption 32px' },
  },
  {
    id: 'spotlight',
    name: 'SPOTLIGHT',
    family: 'overlay',
    blurb: 'Focus halo: doubled ring, pulsing glow width and on/off gate.',
    blood: `namespace ucxp.ui.spotlight

// SPOTLIGHT — focus becomes light.
pub fn halo(px: i64) -> i64 { std.num.clamp(px * 2, 4, 24) }

pub fn pulse(tick: i64) -> i64 { 50 + (tick % 5) * 10 }

pub fn on(active: bool) -> bool { active }

pub fn glow(px: i64, tick: i64) -> str { "\${halo(px)}px @ \${pulse(tick)}%" }

test "t_halo" { assert halo(3) == 6 && halo(99) == 24 }
test "t_pulse" { assert pulse(0) == 50 && pulse(4) == 90 }
test "t_glow" { assert glow(3, 4) == "6px @ 90%" }
`,
    demo: { kind: 'bars', items: [['HALO 6px', 25], ['PULSE 90%', 90], ['MAX 24px', 100]], meta: 'glow(3, 4) = "6px @ 90%" — focus becomes light' },
  },
]
