// Round-trip verification of the scrypt2 hash format (audit S-1) —
// logic mirror of src/lib/auth.ts, run against crypto directly.
// No DB access, no accounts — pure algorithm test.
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto'

const SCRYPT_N = 2 ** 15
function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64, { N: SCRYPT_N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex')
  return `scrypt2$${SCRYPT_N}$8$1$${salt}$${hash}`
}
function verifyPassword(password, stored) {
  try {
    const parts = stored.split('$')
    if (parts[0] === 'scrypt2') {
      const N = Number(parts[1])
      const r = Number(parts[2])
      const p = Number(parts[3])
      const salt = parts[4]
      const hash = parts[5]
      if (!Number.isInteger(N) || N < 2 ** 14 || N > 2 ** 21) return false
      if (!Number.isInteger(r) || r < 1 || r > 64) return false
      if (!Number.isInteger(p) || p < 1 || p > 8) return false
      if (!salt || !hash) return false
      const candidate = scryptSync(password, salt, 64, {
        N,
        r,
        p,
        maxmem: Math.max(64 * 1024 * 1024, (128 * N * r) | 0),
      })
      const expected = Buffer.from(hash, 'hex')
      return candidate.length === expected.length && timingSafeEqual(candidate, expected)
    }
    if (parts[0] === 'scrypt') {
      const salt = parts[1]
      const hash = parts[2]
      if (!salt || !hash) return false
      const candidate = scryptSync(password, salt, 64)
      const expected = Buffer.from(hash, 'hex')
      return candidate.length === expected.length && timingSafeEqual(candidate, expected)
    }
    return false
  } catch {
    return false
  }
}

const pw = 'GHOST-UCXP-2026!'
const h = hashPassword(pw)
const checks = [
  ['scrypt2 roundtrip', verifyPassword(pw, h) === true],
  ['scrypt2 wrong pw rejected', verifyPassword('nope', h) === false],
  ['legacy scrypt still verifies', verifyPassword(pw, `scrypt$abc123$${scryptSync(pw, 'abc123', 64).toString('hex')}`) === true],
  ['legacy wrong rejected', verifyPassword('x', `scrypt$abc123$${scryptSync(pw, 'abc123', 64).toString('hex')}`) === false],
  ['tampered N rejected', verifyPassword(pw, h.replace('scrypt2$32768', 'scrypt2$2097152')) === false],
  ['garbage rejected', verifyPassword(pw, 'garbage') === false],
]
let fail = 0
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) fail++
}
console.log(fail === 0 ? 'ALL GREEN' : `${fail} FAILURES`)
process.exit(fail ? 1 : 0)
