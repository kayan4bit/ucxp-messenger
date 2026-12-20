// AUDIT VERIFICATION — C1-F1 ratchet cursor fix (roundtrip + out-of-order)
// Run: bun run scripts/audit-ratchet-test.mjs
import { ratchetSeal, ratchetOpen } from '../src/lib/e2ee/core.ts'
import { randomBytes } from 'node:crypto'

const C = { ratchetSeal, ratchetOpen }

async function main() {
  // RatchetState = { seedB64, saltB64, index, chainB64 } — seed is an
  // opaque 32-byte chain-0 key. Generate both from crypto.randomBytes.
  const seed = randomBytes(32).toString('base64')
  const salt = randomBytes(16).toString('base64')
  const mkState = (index, chainB64) => ({ seedB64: seed, saltB64: salt, index, chainB64 })
  const conv = 'conv-test-1'
  const sender = 'user-a'
  const kind = 'TEXT'

  const sealed = []
  let state = mkState(0, seed)
  for (let i = 0; i < 3; i++) {
    const r = await C.ratchetSeal(state, `message-${i}`, conv, sender, kind)
    sealed.push(r)
    state = r.state
  }

  let cursor = null
  for (let i = 0; i < 3; i++) {
    const r = await C.ratchetOpen(seed, sealed[i].iv, sealed[i].ciphertext, conv, sender, kind, cursor)
    if (r.plaintext !== `message-${i}`) throw new Error(`in-order FAIL at ${i}: ${r.plaintext}`)
    cursor = r.cursor
  }
  console.log('in-order 0..2: PASS, cursor.index =', cursor.index)

  const r3 = await C.ratchetSeal(state, 'message-3', conv, sender, kind)
  state = r3.state
  const r4 = await C.ratchetSeal(state, 'message-4', conv, sender, kind)
  state = r4.state
  const r5 = await C.ratchetSeal(state, 'message-5', conv, sender, kind)

  const o4 = await C.ratchetOpen(seed, r4.iv, r4.ciphertext, conv, sender, kind, cursor)
  if (o4.plaintext !== 'message-4') throw new Error('out-of-order FAIL at 4: ' + o4.plaintext)
  console.log('out-of-order open 4 first: PASS, cursor.index =', o4.cursor.index)

  const o3 = await C.ratchetOpen(seed, r3.iv, r3.ciphertext, conv, sender, kind, o4.cursor)
  if (o3.plaintext !== 'message-3') throw new Error('late-3 FAIL: ' + o3.plaintext)
  if (o3.cursor.index !== 4) throw new Error(`CURSOR POISONED: index ${o3.cursor.index} != 4`)
  console.log('late-3 open: PASS, cursor unchanged at', o3.cursor.index)

  const o5 = await C.ratchetOpen(seed, r5.iv, r5.ciphertext, conv, sender, kind, o3.cursor)
  if (o5.plaintext !== 'message-5') throw new Error('post-out-of-order FAIL at 5: ' + o5.plaintext)
  console.log('message-5 after out-of-order sequence: PASS (no key loss)')

  console.log('ALL RATCHET TESTS PASS')
}

main().catch((e) => { console.error('TEST FAILURE:', e.message); process.exit(1) })
