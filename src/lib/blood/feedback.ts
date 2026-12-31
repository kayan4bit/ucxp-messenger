// Blood components — FEEDBACK family (system speaks back).
import type { BloodComponent } from './types'

export const FEEDBACK_COMPONENTS: BloodComponent[] = [
  {
    id: 'alert',
    name: 'ALERT',
    family: 'feedback',
    blurb: 'Severity enum → icon, tone and one composed border string.',
    blood: `namespace ucxp.ui.alert

// ALERT — the severity decides everything the visitor sees.
enum Sev { Info, Success, Warn, Error }

pub fn icon(s: Sev) -> str {
  match s { Info => "ℹ", Success => "✓", Warn => "⚠", _ => "✕" }
}

pub fn tone(s: Sev) -> str {
  match s { Info => "#5aa9ff", Success => "#2fc98d", Warn => "#ffb454", _ => "#ff5c68" }
}

pub fn border(s: Sev) -> str {
  "1px solid \${tone(s)}"
}

test "t_icons" { assert icon(Sev.Info) == "ℹ" && icon(Sev.Error) == "✕" }
test "t_tone" { assert tone(Sev.Success) == "#2fc98d" }
test "t_border" { assert border(Sev.Warn) == "1px solid #ffb454" }
`,
    demo: {
      kind: 'rows',
      items: [
        ['ℹ INFO', '#5aa9ff'],
        ['✓ SUCCESS', '#2fc98d'],
        ['⚠ WARN', '#ffb454'],
        ['✕ ERROR', '#ff5c68'],
      ],
      meta: 'enum Sev → icon · tone · border — one source of truth',
    },
  },
  {
    id: 'banner',
    name: 'BANNER',
    family: 'feedback',
    blurb: 'Site-wide strip: action row grows it, glyph by kind, dismiss gate.',
    blood: `namespace ucxp.ui.banner

// BANNER — a strip across the top; actions cost 16 pixels.
pub fn height(has_action: bool) -> i64 { if has_action { 56 } else { 40 } }

pub fn glyph(kind: str) -> str {
  if kind == "update" { "▲" } else if kind == "alert" { "!" } else { "i" }
}

pub fn dismissable(kind: str) -> bool { kind != "alert" }

test "t_height" { assert height(true) == 56 && height(false) == 40 }
test "t_glyph" { assert glyph("update") == "▲" }
test "t_pinned" { assert dismissable("alert") == false }
`,
    demo: { kind: 'mono', text: '▲ UPDATE AVAILABLE — 56px', meta: 'height(true) = 56 · alert banners never dismiss' },
  },
  {
    id: 'skeleton',
    name: 'SKELETON',
    family: 'feedback',
    blurb: 'Placeholder rhythm: row percents and the shimmer sweep.',
    blood: `namespace ucxp.ui.skeleton

// SKELETON — the ghost of a list, shimmering on schedule.
pub fn pct(row: i64, total: i64) -> i64 {
  if total <= 0 { 0 } else { std.num.clamp((row + 1) * 100 / total, 10, 100) }
}

pub fn rows(left: i64) -> i64 { std.num.clamp(left, 0, 12) }

pub fn shimmer(tick: i64) -> i64 { 8 + tick % 20 }

test "t_pct" { assert pct(1, 4) == 50 }
test "t_rows" { assert rows(40) == 12 && rows(-2) == 0 }
test "t_shimmer" { assert shimmer(0) == 8 && shimmer(20) == 8 }
`,
    demo: { kind: 'bars', items: [['ROW 0', 25], ['ROW 1', 50], ['ROW 2', 75], ['ROW 3', 100]], meta: 'pct(i, 4) = 25·50·75·100 · shimmer(tick) sweeps 8..27' },
  },
  {
    id: 'empty',
    name: 'EMPTY STATE',
    family: 'feedback',
    blurb: 'Nothing here: glyph, lead line and the one next action.',
    blood: `namespace ucxp.ui.empty

// EMPTY STATE — nothing is still a designed screen.
pub fn glyph(kind: str) -> str {
  if kind == "inbox" { "◌" } else if kind == "search" { "?" } else if kind == "keys" { "◇" } else { "·" }
}

pub fn lead(kind: str) -> str {
  if kind == "inbox" { "NO MESSAGES" } else if kind == "search" { "NO RESULTS" } else { "NOTHING SEALED" }
}

pub fn action(kind: str) -> str {
  if kind == "inbox" { "START ONE" } else if kind == "search" { "CLEAR FILTER" } else { "OPEN VAULT" }
}

test "t_inbox" { assert glyph("inbox") == "◌" && lead("inbox") == "NO MESSAGES" }
test "t_search" { assert action("search") == "CLEAR FILTER" }
test "t_keys" { assert glyph("keys") == "◇" }
`,
    demo: { kind: 'glyphs', glyphs: ['◌', '?', '◇'], meta: 'inbox · search · keys — nothing is still a designed screen' },
  },
  {
    id: 'errtext',
    name: 'ERROR TEXT',
    family: 'feedback',
    blurb: 'Status code → message, tone and the retry permission.',
    blood: `namespace ucxp.ui.errtext

// ERROR TEXT — codes become words; words decide the tone.
pub fn message(code: i64) -> str {
  if code == 401 { "UNAUTHORIZED" } else if code == 403 { "FORBIDDEN" } else if code == 404 { "NOT FOUND" } else if code == 429 { "SLOW DOWN" } else { "UNKNOWN" }
}

pub fn tone(code: i64) -> str { if code >= 500 { "#ff5c68" } else { "#ffb454" } }

pub fn retryable(code: i64) -> bool { code == 429 || code >= 500 }

test "t_404" { assert message(404) == "NOT FOUND" }
test "t_tone" { assert tone(500) == "#ff5c68" }
test "t_retry" { assert retryable(429) && !retryable(404) }
`,
    demo: {
      kind: 'rows',
      items: [
        ['404 NOT FOUND', '#ffb454'],
        ['429 SLOW DOWN', '#ffb454'],
        ['503 UNKNOWN', '#ff5c68'],
      ],
      meta: 'retryable: 429 and 5xx — everything else fails fast',
    },
  },
  {
    id: 'hint',
    name: 'HINT',
    family: 'feedback',
    blurb: 'Helper text: level glyph, dimmed opacity and clamped width.',
    blood: `namespace ucxp.ui.hint

// HINT — small type, precise meaning.
pub fn glyph(level: str) -> str {
  if level == "warn" { "!" } else if level == "tip" { "★" } else { "?" }
}

pub fn opacity(dim: bool) -> i64 { if dim { 60 } else { 100 } }

pub fn maxw(chars: i64) -> i64 { std.num.clamp(chars, 24, 80) }

test "t_glyph" { assert glyph("warn") == "!" && glyph("tip") == "★" }
test "t_dim" { assert opacity(true) == 60 }
test "t_maxw" { assert maxw(4) == 24 && maxw(999) == 80 }
`,
    demo: { kind: 'glyphs', glyphs: ['!', '★', '?'], meta: 'warn · tip · help — opacity(true) = 60%' },
  },
  {
    id: 'validation',
    name: 'VALIDATION',
    family: 'feedback',
    blurb: 'Field verdict: border tone, message prefix and shake offset.',
    blood: `namespace ucxp.ui.validation

// VALIDATION — the border color is the verdict.
pub fn border(ok: bool) -> str { if ok { "#2fc98d" } else { "#ff5c68" } }

pub fn msg(ok: bool, text: str) -> str {
  if ok { "✓ \${text}" } else { "✕ \${text}" }
}

pub fn offset(bad: bool, tick: i64) -> i64 {
  if bad { if tick % 2 == 0 { 3 } else { -3 } } else { 0 }
}

test "t_border" { assert border(true) == "#2fc98d" }
test "t_msg" { assert msg(false, "too short") == "✕ too short" }
test "t_shake" { assert offset(true, 2) == 3 && offset(false, 2) == 0 }
`,
    demo: { kind: 'mono', text: '✕ too short', meta: 'border(false) = #ff5c68 · offset(true, tick) shakes ±3px' },
  },
  {
    id: 'loading',
    name: 'LOADING',
    family: 'feedback',
    blurb: 'Done/total percent, ETA from rate and the animated dots.',
    blood: `namespace ucxp.ui.loading

// LOADING — dots march while the numbers climb.
pub fn pct(done: i64, total: i64) -> i64 { if total <= 0 { 0 } else { std.num.clamp(done * 100 / total, 0, 100) } }

pub fn eta(done: i64, total: i64, rate: i64) -> i64 {
  if rate <= 0 { 0 } else { std.num.clamp((total - done) / rate, 0, 9999) }
}

pub fn dots(tick: i64) -> str {
  match tick % 3 { 0 => "·  ", 1 => " · ", _ => "  ·" }
}

test "t_pct" { assert pct(3, 4) == 75 && pct(9, 4) == 100 }
test "t_eta" { assert eta(2, 12, 2) == 5 }
test "t_dots" { assert dots(0) == "·  " && dots(1) == " · " }
`,
    demo: { kind: 'mono', text: 'LOADING · 75%', meta: 'pct(3, 4) = 75 · eta(2, 12, 2) = 5 · dots march' },
  },
  {
    id: 'offline',
    name: 'OFFLINE BAND',
    family: 'feedback',
    blurb: 'Connection strip: tone flips while reconnecting, retry gates.',
    blood: `namespace ucxp.ui.offline

// OFFLINE BAND — red means down, amber means trying.
pub fn tone(reconnecting: bool) -> str { if reconnecting { "#ffb454" } else { "#ff5c68" } }

pub fn label(reconnecting: bool) -> str { if reconnecting { "RECONNECTING…" } else { "OFFLINE" } }

pub fn show_retry(reconnecting: bool) -> bool { reconnecting == false }

test "t_down" { assert label(false) == "OFFLINE" && tone(false) == "#ff5c68" }
test "t_trying" { assert label(true) == "RECONNECTING…" }
test "t_retry" { assert show_retry(false) && !show_retry(true) }
`,
    demo: {
      kind: 'rows',
      items: [
        ['OFFLINE', '#ff5c68'],
        ['RECONNECTING…', '#ffb454'],
      ],
      meta: 'show_retry only when fully down — auto-heal otherwise',
    },
  },
  {
    id: 'strength',
    name: 'STRENGTH',
    family: 'feedback',
    blurb: 'Score 0..4 → bars, label and tone for secret inputs.',
    blood: `namespace ucxp.ui.strength

// STRENGTH — the vault door rates your secret.
pub fn bars(score: i64) -> i64 { std.num.clamp(score, 0, 4) }

pub fn label(score: i64) -> str {
  if score <= 1 { "WEAK" } else if score == 2 { "FAIR" } else if score == 3 { "STRONG" } else { "VAULT" }
}

pub fn tone(score: i64) -> str {
  if score <= 1 { "#ff5c68" } else if score == 2 { "#ffb454" } else { "#2fc98d" }
}

test "t_bars" { assert bars(9) == 4 && bars(-1) == 0 }
test "t_label" { assert label(4) == "VAULT" && label(0) == "WEAK" }
test "t_tone" { assert tone(3) == "#2fc98d" }
`,
    demo: { kind: 'bars', items: [['WEAK', 25], ['FAIR', 50], ['STRONG', 75], ['VAULT', 100]], meta: 'bars(score) = clamp(0..4) · label and tone follow' },
  },
]
