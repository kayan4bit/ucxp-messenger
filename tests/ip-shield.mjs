#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// IP Shield unit test — proves the filter actually filters.
//
// The reviewed bug: candidatePassesShield() returned true unconditionally while
// the docs claimed host candidates were dropped. This exercises the real rules.
//
//   npx tsx tests/ip-shield.mjs
// ─────────────────────────────────────────────────────────────

import { candidatePassesShield, isPrivateAddress } from '../src/lib/ip-shield.ts'

let passed = 0
let failed = 0
const check = (name, ok) => {
  if (ok) {
    passed++
    console.log(`  ✔ ${name}`)
  } else {
    failed++
    console.log(`  ✘ ${name}`)
  }
}

const line = (address, type = 'host') =>
  `candidate:842163049 1 udp 1677729535 ${address} 54321 typ ${type} generation 0 ufrag abcd network-cost 999`

console.log('\nIP Shield')

check('shield off passes everything', candidatePassesShield(line('192.168.1.5'), false))
check('private IPv4 host candidate is dropped', !candidatePassesShield(line('192.168.1.5'), true))
check('10/8 host candidate is dropped', !candidatePassesShield(line('10.0.0.7'), true))
check('172.16/12 host candidate is dropped', !candidatePassesShield(line('172.20.1.1'), true))
check('172.32/12 is public and passes', candidatePassesShield(line('172.32.1.1'), true))
check('loopback is dropped', !candidatePassesShield(line('127.0.0.1'), true))
check('link-local IPv4 is dropped', !candidatePassesShield(line('169.254.10.2'), true))
check('IPv6 ULA is dropped', !candidatePassesShield(line('fd12:3456::1'), true))
check('IPv6 link-local is dropped', !candidatePassesShield(line('fe80::1'), true))
check('mDNS .local host candidate passes', candidatePassesShield(line('a1b2c3d4-0000.local'), true))
check('public host candidate passes', candidatePassesShield(line('203.0.113.9'), true))
check('srflx candidate passes (needed for NAT traversal)', candidatePassesShield(line('203.0.113.9', 'srflx'), true))
check('relay candidate passes', candidatePassesShield(line('198.51.100.4', 'relay'), true))
check('malformed line passes (never wedge a call)', candidatePassesShield('garbage', true))
check('relaxed shield passes private hosts', candidatePassesShield(line('192.168.1.5'), true, true))

check('isPrivateAddress(192.168.0.1)', isPrivateAddress('192.168.0.1'))
check('isPrivateAddress(8.8.8.8) is false', !isPrivateAddress('8.8.8.8'))

console.log(`\nIP Shield: ${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
