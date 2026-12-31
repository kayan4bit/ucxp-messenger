// Blood components — UCXP family (messenger domain).
import type { BloodComponent } from './types'

export const UCXP_COMPONENTS: BloodComponent[] = [
  {
    id: 'trust',
    name: 'TRUST LEVEL',
    family: 'ucxp',
    blurb: 'Verification steps → trust level, label and dot gauge.',
    blood: `namespace ucxp.ui.trust

// TRUST — safety-number steps become a trust level.
enum Level { Unverified, Half, Full }

pub fn level(steps: i64) -> Level {
  if steps <= 0 { Level.Unverified } else if steps < 3 { Level.Half } else { Level.Full }
}

pub fn label(steps: i64) -> str {
  match level(steps) { Unverified => "UNVERIFIED", Half => "HALF TRUST", Full => "FULL TRUST" }
}

pub fn checks(steps: i64) -> str {
  if steps >= 3 { "●●●" } else if steps == 2 { "●●○" } else if steps == 1 { "●○○" } else { "○○○" }
}

test "t_full" { assert label(3) == "FULL TRUST" }
test "t_half" { assert label(1) == "HALF TRUST" }
test "t_dots" { assert checks(2) == "●●○" }
test "t_none" { assert checks(0) == "○○○" }
`,
    demo: {
      kind: 'trust',
      items: [
        [0, 'UNVERIFIED', '○○○'],
        [2, 'HALF TRUST', '●●○'],
        [3, 'FULL TRUST', '●●●'],
      ],
    },
  },
  {
    id: 'session',
    name: 'SESSION CLOCK',
    family: 'ucxp',
    blurb: 'Session TTL countdown → percent, urgency and label.',
    blood: `namespace ucxp.ui.session

// SESSION CLOCK — an hour of session, counted down in Blood.
pub const TTL: i64 = 3600

pub fn left(elapsed: i64) -> i64 { std.num.clamp(TTL - elapsed, 0, TTL) }

pub fn pct(elapsed: i64) -> i64 { left(elapsed) * 100 / TTL }

pub fn urgency(elapsed: i64) -> str {
  if pct(elapsed) > 50 { "calm" } else if pct(elapsed) > 20 { "warn" } else { "expire" }
}

pub fn label(elapsed: i64) -> str {
  "\${left(elapsed) / 60}m left · \${urgency(elapsed)}"
}

test "t_fresh" { assert pct(0) == 100 }
test "t_half" { assert pct(1800) == 50 }
test "t_gone" { assert label(4000) == "0m left · expire" }
`,
    demo: {
      kind: 'session',
      items: [
        [0, 100, 'calm', '60m left · calm'],
        [1800, 50, 'warn', '30m left · warn'],
        [3300, 8, 'expire', '5m left · expire'],
      ],
    },
  },
  {
    id: 'cipher',
    name: 'CIPHER WHEEL',
    family: 'ucxp',
    blurb: 'PQ suite → ring position, name and security bits.',
    blood: `namespace ucxp.ui.cipher

// CIPHER WHEEL — the post-quantum suites as wheel positions.
enum Suite { Kem1024, Dsa65, Hybrid }

pub fn name(s: Suite) -> str {
  match s { Kem1024 => "ML-KEM-1024", Dsa65 => "ML-DSA-65", _ => "PQ-HYBRID" }
}

pub fn ring(s: Suite) -> i64 {
  match s { Kem1024 => 0, Dsa65 => 120, _ => 240 }
}

pub fn bits(s: Suite) -> i64 {
  match s { Kem1024 => 256, Dsa65 => 192, _ => 128 }
}

test "t_kem_name" { assert name(Suite.Kem1024) == "ML-KEM-1024" }
test "t_dsa_ring" { assert ring(Suite.Dsa65) == 120 }
test "t_hybrid_bits" { assert bits(Suite.Hybrid) == 128 }
`,
    demo: {
      kind: 'cipher',
      items: [
        ['ML-KEM-1024', 0, 256],
        ['ML-DSA-65', 120, 192],
        ['PQ-HYBRID', 240, 128],
      ],
    },
  },
  {
    id: 'receipt',
    name: 'RECEIPT',
    family: 'ucxp',
    blurb: 'Message receipts: Queued → Sent → Delivered → Read machine.',
    blood: `namespace ucxp.ui.receipt

// RECEIPT — a message climbs one rung at a time and stops at Read.
enum State { Queued, Sent, Delivered, Read }

pub fn next(s: State) -> State {
  match s { Queued => State.Sent, Sent => State.Delivered, _ => State.Read }
}

pub fn glyph(s: State) -> str {
  match s { Queued => "◔", Sent => "○", Delivered => "◑", _ => "●" }
}

pub fn can_advance(s: State) -> bool {
  match s { Read => false, _ => true }
}

test "t_read_stops" { assert can_advance(State.Read) == false }
test "t_glyph" { assert glyph(State.Delivered) == "◑" }
test "t_progress" { assert glyph(next(State.Sent)) == "◑" }
test "t_queued_moves" { assert can_advance(State.Queued) }
`,
    demo: {
      kind: 'receipt',
      items: [
        ['opening handshake', 'Queued', '◔'],
        ['hello packets', 'Sent', '○'],
        ['session root', 'Delivered', '◑'],
        ['your turn', 'Read', '●'],
      ],
    },
  },
  {
    id: 'keycard',
    name: 'KEYCARD',
    family: 'ucxp',
    blurb: 'Fingerprint comparison card: match / mismatch verdicts.',
    blood: `namespace ucxp.ui.keycard

// KEYCARD — compare two fingerprints, render the verdict.
pub fn same(a: str, b: str) -> bool { a == b }

pub fn bytes(fingerprint: str) -> str {
  "\${fingerprint.len()} bytes"
}

pub fn verdict(a: str, b: str) -> str {
  if same(a, b) { "MATCH" } else { "MISMATCH" }
}

pub fn tone(a: str, b: str) -> str {
  if same(a, b) { "#2fc98d" } else { "#ff5c68" }
}

test "t_match" { assert verdict("aa11", "aa11") == "MATCH" }
test "t_mismatch" { assert verdict("aa11", "bb22") == "MISMATCH" }
test "t_bytes" { assert bytes("abcd") == "4 bytes" }
`,
    demo: {
      kind: 'keycard',
      items: [
        ['AA11 BB22 CC33', 'AA11 BB22 CC33', 'MATCH', '#2fc98d'],
        ['AA11 BB22 CC33', 'DD44 EE55 FF66', 'MISMATCH', '#ff5c68'],
      ],
    },
  },
  {
    id: 'peerstate',
    name: 'PEER STATE',
    family: 'ucxp',
    blurb: 'Idle / Typing / Recording / Blocked → glyph, tone, can-message.',
    blood: `namespace ucxp.ui.peerstate

// PEER STATE — what the other side is doing right now.
enum Peer { Idle, Typing, Recording, Blocked }

pub fn glyph(p: Peer) -> str {
  match p { Idle => "·", Typing => "⋯", Recording => "◉", _ => "⊘" }
}

pub fn tone(p: Peer) -> str {
  match p { Blocked => "#ff5c68", Recording => "#d71921", Typing => "#ffb454", _ => "#8a8f98" }
}

pub fn can_message(p: Peer) -> bool {
  match p { Blocked => false, _ => true }
}

test "t_glyph" { assert glyph(Peer.Typing) == "⋯" && glyph(Peer.Blocked) == "⊘" }
test "t_tone" { assert tone(Peer.Recording) == "#d71921" }
test "t_gate" { assert can_message(Peer.Idle) && !can_message(Peer.Blocked) }
`,
    demo: {
      kind: 'rows',
      items: [
        ['· IDLE', '#8a8f98'],
        ['⋯ TYPING', '#ffb454'],
        ['◉ RECORDING', '#d71921'],
        ['⊘ BLOCKED', '#ff5c68'],
      ],
      meta: 'can_message(Blocked) = false — the only state with no way through',
    },
  },
  {
    id: 'device',
    name: 'DEVICE ROW',
    family: 'ucxp',
    blurb: 'Platform enum → icon, staleness gate and the age line.',
    blood: `namespace ucxp.ui.device

// DEVICE ROW — every key lives somewhere; some of them sleep.
enum Plat { Desktop, Mobile, Web }

pub fn icon(p: Plat) -> str {
  match p { Desktop => "▣", Mobile => "▬", _ => "◍" }
}

pub fn stale(mins: i64) -> bool { mins > 60 }

pub fn age(mins: i64) -> str {
  let shown: str = if mins < 60 { "\${mins}m" } else { "\${mins / 60}h" }
  "\${shown} ago"
}

pub fn order(p: Plat) -> i64 { match p { Desktop => 0, Mobile => 1, _ => 2 } }

test "t_icons" { assert icon(Plat.Desktop) == "▣" && icon(Plat.Mobile) == "▬" && icon(Plat.Web) == "◍" }
test "t_stale" { assert stale(90) && !stale(30) }
test "t_age" { assert age(45) == "45m ago" && age(120) == "2h ago" }
`,
    demo: {
      kind: 'rows',
      items: [
        ['▣ LAPTOP-1', '12m ago · fresh'],
        ['▬ PHONE-2', '45m ago · fresh'],
        ['◍ TABLET-3', '120m ago · stale'],
      ],
      meta: 'stale(> 60 min) — sleeping keys sort last',
    },
  },
  {
    id: 'callstate',
    name: 'CALL STATE',
    family: 'ucxp',
    blurb: 'Idle → Ringing → Active → Held → Ended: a one-way machine.',
    blood: `namespace ucxp.ui.callstate

// CALL STATE — calls only move forward; Ended is the wall.
enum Call { Idle, Ringing, Active, Held, Ended }

pub fn next(c: Call) -> Call {
  match c { Idle => Call.Ringing, Ringing => Call.Active, Active => Call.Held, Held => Call.Ended, _ => Call.Ended }
}

pub fn glyph(c: Call) -> str {
  match c { Idle => "·", Ringing => "◉", Active => "▣", Held => "❚", _ => "✕" }
}

pub fn can_answer(c: Call) -> bool { match c { Ringing => true, _ => false } }

test "t_ladder" { assert glyph(next(Call.Idle)) == "◉" && glyph(next(Call.Held)) == "✕" }
test "t_wall" { assert glyph(next(Call.Ended)) == "✕" }
test "t_glyph" { assert glyph(Call.Active) == "▣" && glyph(Call.Ended) == "✕" }
test "t_answer" { assert can_answer(Call.Ringing) && !can_answer(Call.Active) }
`,
    demo: { kind: 'seg', items: ['IDLE ·', 'RINGING ◉', 'ACTIVE ▣', 'HELD ❚', 'ENDED ✕'], active: 2, meta: 'can_answer(Ringing) only — Ended is a wall' },
  },
  {
    id: 'seal',
    name: 'SEAL',
    family: 'ucxp',
    blurb: 'Sealed payload size estimate, tone and glyph from one flag.',
    blood: `namespace ucxp.ui.seal

// SEAL — a sealed box is bytes and a promise.
pub fn size(items: i64) -> i64 { items * 4 + 16 }

pub fn tone(sealed: bool) -> str { if sealed { "#2fc98d" } else { "#565b64" } }

pub fn glyph(sealed: bool) -> str { if sealed { "◈" } else { "○" } }

pub fn label(items: i64) -> str { "\${glyph(true)} \${size(items)}B sealed" }

test "t_size" { assert size(6) == 40 && size(0) == 16 }
test "t_tone" { assert tone(true) == "#2fc98d" }
test "t_label" { assert label(6) == "◈ 40B sealed" }
`,
    demo: { kind: 'mono', text: '◈ 40B sealed', meta: 'size(6) = 6 × 4 + 16 — bytes and a promise' },
  },
  {
    id: 'route',
    name: 'RELAY ROUTE',
    family: 'ucxp',
    blurb: 'Latency → hop count, pluralized label and congestion tone.',
    blood: `namespace ucxp.ui.route

// RELAY ROUTE — distance is latency divided by thirty.
pub fn hops(lat: i64) -> i64 { std.num.clamp(lat / 30 + 1, 1, 9) }

pub fn label(h: i64) -> str {
  let n = std.num.clamp(h, 0, 9)
  if n == 1 { "1 HOP" } else { "\${n} HOPS" }
}

pub fn tone(h: i64) -> str { if h <= 2 { "#2fc98d" } else if h <= 4 { "#ffb454" } else { "#ff5c68" } }

test "t_hops" { assert hops(35) == 2 && hops(0) == 1 && hops(999) == 9 }
test "t_label" { assert label(1) == "1 HOP" && label(3) == "3 HOPS" }
test "t_tone" { assert tone(5) == "#ff5c68" }
`,
    demo: {
      kind: 'rows',
      items: [
        ['22ms', '1 HOP · #2fc98d'],
        ['65ms', '3 HOPS · #ffb454'],
        ['180ms', '7 HOPS · #ff5c68'],
      ],
      meta: 'hops(lat) = lat / 30 + 1 — distance is latency divided by thirty',
    },
  },
  {
    id: 'safetynum',
    name: 'SAFETY NUMBER',
    family: 'ucxp',
    blurb: 'Digits grouped with spaces, chunk count and array equality scan.',
    blood: `namespace ucxp.ui.safetynum

// SAFETY NUMBER — read it aloud, five digits at a time.
pub fn grouped(digits: [i64], per: i64) -> str {
  let out = "".clone()
  let i: u64 = 0
  while i < digits.len() {
    if i > 0u64 && i.to_i64() % per == 0 { out.push(" ") }
    out.push("\${digits[i]}")
    i = i + 1
  }
  out
}

pub fn chunks(n: i64, per: i64) -> i64 { if per <= 0 { 0 } else { (n + per - 1) / per } }

pub fn matches(a: [i64], b: [i64]) -> bool {
  let same = true
  if a.len() == b.len() {
    let i: u64 = 0
    while i < a.len() {
      if a[i] != b[i] { same = false }
      i = i + 1
    }
  }
  same
}

test "t_grouped" { assert grouped([1, 2, 3, 4, 5, 6], 5) == "12345 6" }
test "t_chunks" { assert chunks(12, 5) == 3 && chunks(10, 5) == 2 }
test "t_matches" { assert matches([1, 2], [1, 2]) && !matches([1, 2], [1, 3]) }
`,
    demo: { kind: 'mono', text: '12345 67890 13579', meta: 'grouped(digits, 5) — read it aloud, five digits at a time' },
  },
  {
    id: 'pqbadge',
    name: 'PQ BADGE',
    family: 'ucxp',
    blurb: 'KEM + sig strengths → combined label, purity gate and glyph.',
    blood: `namespace ucxp.ui.pqbadge

// PQ BADGE — post-quantum, stated plainly.
pub fn label(kem: i64, sig: i64) -> str { "\${kem}/\${sig}" }

pub fn pure(kem: i64, sig: i64) -> bool { kem > 0 && sig > 0 }

pub fn glyph(strength: i64) -> str { if std.num.clamp(strength, 0, 5) >= 5 { "◈" } else { "◇" } }

pub fn full(kem: str, sig: str) -> str { "\${kem}+\${sig}" }

test "t_label" { assert label(256, 192) == "256/192" }
test "t_pure" { assert pure(256, 192) && !pure(256, 0) }
test "t_glyph" { assert glyph(5) == "◈" && glyph(4) == "◇" }
test "t_full" { assert full("ML-KEM-1024", "ML-DSA-65") == "ML-KEM-1024+ML-DSA-65" }
`,
    demo: {
      kind: 'badge-row',
      items: [
        ['◈ 256/192 PURE PQ', 'ok'],
        ['◇ 128/0 HYBRID', 'warn'],
      ],
      meta: 'pure(kem, sig) — both present, no classical fallback',
    },
  },
]
