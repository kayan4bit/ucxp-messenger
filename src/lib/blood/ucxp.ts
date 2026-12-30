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
]
