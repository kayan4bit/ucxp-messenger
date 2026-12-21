// ─────────────────────────────────────────────────────────────
// IP Shield candidate filtering — pure logic, no browser globals, so it can be
// unit-tested directly. calls.ts owns the stateful half (the auto-relax flag
// and the ICE watchdog); this module only answers "may this candidate line
// leave / be accepted while the shield is active?".
//
// Scope: drop `host` candidates that carry a raw private address (RFC1918,
// link-local, loopback, ULA). Everything else passes — mDNS `.local` names,
// srflx/prflx (required for NAT traversal) and relay candidates.
//
// It does NOT hide the public IP: a STUN-reflexive candidate carries it and the
// peer must be able to reach it. Real address hiding needs a TURN relay with
// `iceTransportPolicy: 'relay'`. See docs/SECURITY-PROPERTIES.md.
// ─────────────────────────────────────────────────────────────

const PRIVATE_V4 = /^(?:10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/

export function isPrivateAddress(address: string): boolean {
  if (PRIVATE_V4.test(address)) return true
  const a = address.toLowerCase()
  if (a === '::1' || a === '::') return true
  return a.startsWith('fe80:') || a.startsWith('fc') || a.startsWith('fd')
}

/**
 * Parse `<address>` and `typ <type>` out of an RFC 8224-ish candidate line:
 *   candidate:<foundation> <component> <transport> <priority> <address> <port> typ <type> ...
 */
export function candidateParts(line: string): { address: string; type: string } | null {
  const m = /^candidate:\S+\s+\d+\s+\S+\s+\d+\s+(\S+)\s+\d+\s+typ\s+(\S+)/.exec(line)
  return m ? { address: m[1], type: m[2] } : null
}

export function candidatePassesShield(
  candidateLine: string | null | undefined,
  ipShield: boolean,
  relaxed = false,
): boolean {
  if (!ipShield || relaxed) return true
  if (!candidateLine) return true
  const parts = candidateParts(candidateLine)
  if (!parts || parts.type !== 'host') return true
  if (parts.address.endsWith('.local')) return true
  return !isPrivateAddress(parts.address)
}
