// Blood components — CORE family (primitives).
import type { BloodComponent } from './types'

export const CORE_COMPONENTS: BloodComponent[] = [
  {
    id: 'badge',
    name: 'BADGE',
    family: 'core',
    blurb: 'Status chip tone machine — one enum decides label + color.',
    blood: `namespace ucxp.ui.badge

// BADGE — status tone as data: label and color follow the enum.
enum Tone { Info, Ok, Warn, Danger }

pub fn label(t: Tone) -> str {
  match t { Info => "INFO", Ok => "OK", Warn => "WARN", Danger => "DANGER" }
}

pub fn dot(t: Tone) -> str {
  match t { Info => "#5aa9ff", Ok => "#2fc98d", Warn => "#ffb454", Danger => "#ff5c68" }
}

pub fn full(t: Tone, text: str) -> str {
  "◉ \${text} · \${label(t)}"
}

test "t_ok" { assert label(Tone.Ok) == "OK" }
test "t_dot" { assert dot(Tone.Danger) == "#ff5c68" }
test "t_full_line" { assert full(Tone.Info, "pq handshake") == "◉ pq handshake · INFO" }
`,
    demo: {
      kind: 'badge-row',
      items: [
        ['PQ HANDSHAKE', 'ok'],
        ['SESSION LOCK', 'danger'],
        ['RELAY', 'warn'],
        ['VAULT', 'info'],
      ],
    },
  },
  {
    id: 'chip',
    name: 'CHIP',
    family: 'core',
    blurb: 'Removable tag with pinned state and monospace width estimate.',
    blood: `namespace ucxp.ui.chip

// CHIP — a small tag; width is estimated for layout (8px per glyph).
pub fn width(text: str, pad: i64) -> i64 { text.len().to_i64() * 8 + pad * 2 }

pub fn dismissable(show: bool, locked: bool) -> bool { show && !locked }

pub fn hint(show: bool, locked: bool) -> str {
  if !show { "hidden" } else if locked { "pinned" } else { "removable" }
}

test "t_width" { assert width("pq", 12) == 40 }
test "t_pinned" { assert hint(true, true) == "pinned" }
test "t_hidden" { assert dismissable(false, false) == false }
`,
    demo: {
      kind: 'chip-row',
      items: [
        ['ML-KEM-1024', 'removable'],
        ['SESSION', 'pinned'],
        ['DEVICE-3', 'removable'],
      ],
    },
  },
  {
    id: 'avatar',
    name: 'AVATAR',
    family: 'core',
    blurb: 'Deterministic ring + hue from a fingerprint, no randomness.',
    blood: `namespace ucxp.ui.avatar

// AVATAR — deterministic hue: same fingerprint, same ring, always.
pub fn hue(fingerprint: str) -> i64 { fingerprint.len().to_i64() % 6 }

pub fn ring(fingerprint: str) -> i64 { 2 + hue(fingerprint) % 3 }

pub fn tag(fingerprint: str, name: str) -> str {
  "\${name}#\${fingerprint.len()}"
}

test "t_hue" { assert hue("ab") == 2 }
test "t_ring" { assert ring("abcdef") == 2 }
test "t_tag" { assert tag("abcd", "ALPHA") == "ALPHA#4" }
`,
    demo: {
      kind: 'avatar-row',
      items: [
        ['ALPHA', 4],
        ['BETA', 9],
        ['GAMMA', 2],
      ],
    },
  },
  {
    id: 'counter',
    name: 'COUNTER',
    family: 'core',
    blurb: 'Bounded counter state machine with clamp + percent readout.',
    blood: `namespace ucxp.ui.counter

// COUNTER — a bounded state machine; inc and dec clamp at the rails.
struct Ctr { n: i64, min: i64, max: i64 }

pub fn make(lo: i64, hi: i64) -> Ctr { Ctr { n: lo, min: lo, max: hi } }

pub fn inc(c: Ctr) -> Ctr {
  Ctr { n: std.num.min(c.n + 1, c.max), min: c.min, max: c.max }
}

pub fn dec(c: Ctr) -> Ctr {
  if c.n - 1 < c.min { Ctr { n: c.min, min: c.min, max: c.max } } else { Ctr { n: c.n - 1, min: c.min, max: c.max } }
}

pub fn pct(c: Ctr) -> i64 {
  if c.max <= c.min { 0 } else { ((c.n - c.min) * 100) / (c.max - c.min) }
}

test "t_inc_clamps" { assert inc(inc(make(0, 1))).n == 1 }
test "t_dec_floors" { assert dec(make(0, 9)).n == 0 }
test "t_pct_half" { assert pct(Ctr { n: 5, min: 0, max: 10 }) == 50 }
`,
    demo: { kind: 'counter', value: 5, min: 0, max: 9, pct: 50 },
  },
  {
    id: 'stepper',
    name: 'STEPPER',
    family: 'core',
    blurb: 'Snaps any value onto a step grid, then nudges and clamps it.',
    blood: `namespace ucxp.ui.stepper

// STEPPER — every value lands on the grid: snap, nudge, clamp.
pub fn snap(value: i64, step: i64) -> i64 { (value / step) * step }

pub fn nudge(value: i64, step: i64, dir: i64) -> i64 { snap(value, step) + dir * step }

pub fn clamped(value: i64, step: i64, lo: i64, hi: i64) -> i64 {
  std.num.clamp(snap(value, step), lo, hi)
}

test "t_snap" { assert snap(47, 10) == 40 }
test "t_nudge_down" { assert nudge(47, 10, -1) == 30 }
test "t_clamp_high" { assert clamped(999, 25, 0, 200) == 200 }
`,
    demo: { kind: 'stepper', value: 40, step: 10, lo: 0, hi: 100 },
  },
  {
    id: 'spinner',
    name: 'SPINNER',
    family: 'core',
    blurb: 'Tick → angle + glyph phase for the waiting ring.',
    blood: `namespace ucxp.ui.spinner

// SPINNER — a tick becomes an angle and a quadrant glyph.
pub fn phase(tick: i64) -> i64 { tick % 4 }

pub fn angle(tick: i64) -> i64 { phase(tick) * 45 }

pub fn glyph(tick: i64) -> str {
  match phase(tick) { 0 => "◜", 1 => "◝", 2 => "◞", _ => "◟" }
}

test "t_angle" { assert angle(9) == 45 }
test "t_wraps" { assert angle(8) == 0 }
test "t_glyph" { assert glyph(1) == "◝" }
`,
    demo: { kind: 'spinner', tick: 1 },
  },
  {
    id: 'toggle',
    name: 'TOGGLE',
    family: 'core',
    blurb: 'Switch geometry + a locked state that refuses to flip.',
    blood: `namespace ucxp.ui.toggle

// TOGGLE — knob travel and track color, with a locked rail.
pub fn knob(on: bool) -> i64 { if on { 18 } else { 2 } }

pub fn track(on: bool) -> str { if on { "#d71921" } else { "#3a3f46" } }

pub fn flip(on: bool, locked: bool) -> bool { if locked { on } else { !on } }

test "t_knob_on" { assert knob(true) == 18 }
test "t_knob_off" { assert knob(false) == 2 }
test "t_flip" { assert flip(true, false) == false && flip(true, true) == true }
`,
    demo: {
      kind: 'toggle-row',
      items: [
        ['E2EE', true, false],
        ['READ RECEIPTS', true, true],
        ['SOUNDS', false, false],
      ],
    },
  },
  {
    id: 'bell',
    name: 'BELL',
    family: 'core',
    blurb: 'Notification mode cycle: silent → mentions → all.',
    blood: `namespace ucxp.ui.bell

// BELL — one notification mode, cycled with a single tap.
enum Mode { Silent, Mentions, All }

pub fn toggle(m: Mode) -> Mode {
  match m { Silent => Mode.Mentions, Mentions => Mode.All, _ => Mode.Silent }
}

pub fn dots(m: Mode) -> str {
  match m { Silent => "muted", Mentions => "@", _ => "all" }
}

pub fn badge(m: Mode, unread: i64) -> i64 {
  match m { Silent => 0, _ => unread }
}

test "t_cycle" { assert dots(toggle(Mode.Silent)) == "@" }
test "t_silence" { assert badge(Mode.Silent, 42) == 0 }
test "t_all" { assert badge(Mode.All, 42) == 42 }
`,
    demo: { kind: 'bell-row', modes: ['SILENT', 'MENTIONS', 'ALL'], active: 1, unread: 42 },
  },
  {
    id: 'toast',
    name: 'TOAST',
    family: 'core',
    blurb: 'Auto-dismiss countdown with a hard visibility cutoff.',
    blood: `namespace ucxp.ui.toast

// TOAST — it lingers, then it is gone. No zombies.
pub const LINGER: i64 = 4

pub fn remaining(tick: i64) -> i64 { std.num.clamp(LINGER - tick, 0, LINGER) }

pub fn visible(tick: i64) -> bool { tick < LINGER }

pub fn opacity(tick: i64) -> i64 {
  if remaining(tick) >= 1 { 100 } else { 0 }
}

test "t_fades" { assert visible(3) && !visible(4) }
test "t_clamp" { assert remaining(9) == 0 }
test "t_opaque" { assert opacity(1) == 100 }
`,
    demo: { kind: 'toast', title: 'KEY ROTATED', body: 'ML-KEM-1024 session root refreshed', tick: 1, linger: 4 },
  },
  {
    id: 'steps',
    name: 'STEPS',
    family: 'core',
    blurb: 'Wizard progress: done / current / future marks + bar width.',
    blood: `namespace ucxp.ui.steps

// STEPS — wizard progress as marks and a fill width.
pub fn done(idx: i64, current: i64) -> bool { idx < current }

pub fn mark(idx: i64, current: i64) -> str {
  if idx < current { "✓" } else if idx == current { "◉" } else { "○" }
}

pub fn width(total: i64, current: i64) -> i64 {
  if total <= 0 { 0 } else { current * 100 / total }
}

test "t_marks" { assert mark(1, 2) == "✓" && mark(2, 2) == "◉" }
test "t_width" { assert width(4, 3) == 75 }
test "t_future" { assert done(3, 2) == false }
`,
    demo: { kind: 'steps', total: 4, current: 2, marks: ['✓', '✓', '◉', '○'], width: 50 },
  },
  {
    id: 'dot',
    name: 'PRESENCE DOT',
    family: 'core',
    blurb: 'Presence enum → color, rank and the live-ness bit.',
    blood: `namespace ucxp.ui.dot

// PRESENCE DOT — four states, one colored pixel.
enum Presence { Online, Away, Busy, Offline }

pub fn color(p: Presence) -> str {
  match p { Online => "#2fc98d", Away => "#ffb454", Busy => "#ff5c68", _ => "#565b64" }
}

pub fn rank(p: Presence) -> i64 {
  match p { Online => 0, Away => 1, Busy => 2, _ => 3 }
}

pub fn live(p: Presence) -> bool {
  match p { Offline => false, _ => true }
}

test "t_colors" { assert color(Presence.Online) == "#2fc98d" && color(Presence.Busy) == "#ff5c68" }
test "t_rank" { assert rank(Presence.Offline) == 3 }
test "t_live" { assert live(Presence.Away) && !live(Presence.Offline) }
`,
    demo: {
      kind: 'rows',
      items: [
        ['ONLINE', '#2fc98d'],
        ['AWAY', '#ffb454'],
        ['BUSY', '#ff5c68'],
        ['OFFLINE', '#565b64'],
      ],
      meta: 'live(Offline) = false — the other three are reachable',
    },
  },
  {
    id: 'glyph',
    name: 'ICON GLYPH',
    family: 'core',
    blurb: 'Icon kind → glyph, weight and slot in the sprite grid.',
    blood: `namespace ucxp.ui.glyph

// ICON GLYPH — one drawing per meaning, zero icon fonts.
pub fn glyph(kind: str) -> str {
  if kind == "edit" { "✎" } else if kind == "cloud" { "☁" } else if kind == "shield" { "◈" } else { "☰" }
}

pub fn weight(kind: str) -> str {
  if kind == "edit" || kind == "shield" { "bold" } else { "regular" }
}

pub fn slot(kind: str) -> i64 {
  if kind == "edit" { 0 } else if kind == "cloud" { 1 } else if kind == "shield" { 2 } else { 3 }
}

test "t_glyph" { assert glyph("edit") == "✎" && glyph("menu") == "☰" }
test "t_weight" { assert weight("shield") == "bold" && weight("cloud") == "regular" }
test "t_slot" { assert slot("cloud") == 1 }
`,
    demo: { kind: 'glyphs', glyphs: ['✎', '☁', '◈', '☰'], meta: 'edit · cloud · shield · menu — slot = sprite position' },
  },
  {
    id: 'kbd',
    name: 'KEYCAP',
    family: 'core',
    blurb: 'Modifier chords, mono width estimate and label composition.',
    blood: `namespace ucxp.ui.kbd

// KEYCAP — the chord is a string; the cap is sized around it.
pub fn text(key: str, mods: i64) -> str {
  if mods == 0 { key.clone() } else { "⌘\${key}" }
}

pub fn width(key: str, pad: i64) -> i64 { key.len().to_i64() * 9 + pad * 2 }

pub fn chord(a: str, b: str) -> str { "\${a}+\${b}" }

test "t_text" { assert text("K", 0) == "K" && text("K", 1) == "⌘K" }
test "t_width" { assert width("ESC", 4) == 35 }
test "t_chord" { assert chord("CTRL", "SHIFT") == "CTRL+SHIFT" }
`,
    demo: { kind: 'mono', text: '⌘K · CTRL+SHIFT · ESC', meta: 'width("ESC", 4) = 35px — 9px per glyph + padding' },
  },
  {
    id: 'avatarstack',
    name: 'AVATAR STACK',
    family: 'core',
    blurb: 'Overlap percent, clamped visibility and spread offsets.',
    blood: `namespace ucxp.ui.avatarstack

// AVATAR STACK — each new face hides part of the last.
pub fn overlap(n: i64) -> i64 { std.num.clamp(100 - n * 10, 30, 100) }

pub fn visible(n: i64, cap: i64) -> i64 { std.num.clamp(n, 1, cap) }

pub fn spread(n: i64) -> i64 { std.num.clamp(n, 1, 9) * 12 }

pub fn hint(n: i64, cap: i64) -> str {
  let extra: i64 = if n > cap { n - cap } else { 0 }
  "\${visible(n, cap)} shown · +\${extra}"
}

test "t_overlap" { assert overlap(3) == 70 && overlap(9) == 30 }
test "t_visible" { assert visible(40, 6) == 6 && visible(0, 6) == 1 }
test "t_hint" { assert hint(9, 6) == "6 shown · +3" }
`,
    demo: { kind: 'mono', text: '6 shown · +3', meta: 'overlap(3) = 70% — each face hides part of the last' },
  },
  {
    id: 'dotdot',
    name: 'TYPING DOTS',
    family: 'core',
    blurb: 'Tick → phase, growing glyph and the animated label.',
    blood: `namespace ucxp.ui.dotdot

// TYPING DOTS — three frames of someone writing.
pub fn phase(tick: i64) -> i64 { tick % 3 }

pub fn glyph(tick: i64) -> str {
  match phase(tick) { 0 => "·", 1 => "•", _ => "●" }
}

pub fn label(who: str, tick: i64) -> str { "\${who}\${glyph(tick)}" }

test "t_phase" { assert phase(7) == 1 }
test "t_glyph" { assert glyph(0) == "·" && glyph(2) == "●" }
test "t_label" { assert label("BETA", 0) == "BETA·" }
`,
    demo: { kind: 'glyphs', glyphs: ['·', '•', '●'], meta: 'phase(tick) = tick % 3 — three frames of someone writing' },
  },
  {
    id: 'pulse',
    name: 'PULSE',
    family: 'core',
    blurb: 'Opacity stairway, fractional scale and the beat gate.',
    blood: `namespace ucxp.ui.pulse

// PULSE — the heartbeat of an active session.
pub fn opacity(tick: i64) -> i64 { 40 + (tick % 6) * 10 }

pub fn scale(tick: i64) -> f64 { 1.0 + (tick % 4).to_f64() / 10.0 }

pub fn beat(tick: i64) -> bool { tick % 6 == 0 }

test "t_opaque" { assert opacity(0) == 40 && opacity(3) == 70 }
test "t_scale" { assert scale(2) == 1.2 && scale(4) == 1.0 }
test "t_beat" { assert beat(6) && !beat(1) }
`,
    demo: { kind: 'bars', items: [['t0 · 40%', 40], ['t3 · 70%', 70], ['t5 · 90%', 90], ['BEAT', 100]], meta: 'scale(tick) = 1.0..1.3 · beat every 6th tick' },
  },
  {
    id: 'shape',
    name: 'SHAPE',
    family: 'core',
    blurb: 'Kind → corner radius, rotation and polygon side count.',
    blood: `namespace ucxp.ui.shape

// SHAPE — a rectangle that decided to be otherwise.
pub fn radius(kind: str) -> i64 {
  if kind == "pill" { 999 } else if kind == "round" { 12 } else { 2 }
}

pub fn rotate(kind: str) -> i64 {
  if kind == "diamond" { 45 } else if kind == "tag" { -4 } else { 0 }
}

pub fn sides(kind: str) -> i64 {
  if kind == "diamond" { 4 } else if kind == "hex" { 6 } else { 4 }
}

test "t_pill" { assert radius("pill") == 999 }
test "t_diamond" { assert rotate("diamond") == 45 && sides("diamond") == 4 }
test "t_plain" { assert radius("sharp") == 2 && rotate("sharp") == 0 }
`,
    demo: { kind: 'mono', text: 'pill 999 · diamond 45° · hex 6', meta: 'radius · rotate · sides — one string decides the geometry' },
  },
  {
    id: 'focus',
    name: 'FOCUS RING',
    family: 'core',
    blurb: 'Ring width, inner/outer offset and the visibility gate.',
    blood: `namespace ucxp.ui.focus

// FOCUS RING — keyboard users see it; mouse users do not.
pub fn width(strong: bool) -> i64 { if strong { 3 } else { 2 } }

pub fn offset(mode: str) -> i64 { if mode == "outer" { 2 } else { 0 } }

pub fn visible(focused: bool) -> bool { focused }

pub fn css(mode: str, strong: bool) -> str { "\${width(strong)}px @ \${offset(mode)}px" }

test "t_width" { assert width(true) == 3 && width(false) == 2 }
test "t_offset" { assert offset("inner") == 0 }
test "t_css" { assert css("outer", true) == "3px @ 2px" }
`,
    demo: { kind: 'mono', text: '3px @ 2px', meta: 'css("outer", true) — visible(focused) gates the ring' },
  },
]
