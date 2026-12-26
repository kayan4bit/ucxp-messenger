// ─────────────────────────────────────────────────────────────
// PQXDH VERIFICATION — proves the post-quantum session-root works.
//
//   bunx tsx scripts/verify-pqxdh.mjs
//
// Proofs (mirrors the in-app E2EE self-test, runnable headless):
//   1. PQXDH roots match initiator↔responder (quad-DH + ML-KEM-1024)
//   2. The root differs from the classical-only X3DH root (KEM binding)
//   3. Tampered KEM ciphertext → roots diverge (implicit rejection)
//   4. Downgrade strip: v2 transcript (binds pqCt) fails v1 verification
//   5. Hybrid wrap roundtrip: wrapKeyFor with PQ pub → unwrap with PQ priv
//   6. Hybrid wrap WITHOUT pqPriv → fails (must-break-both property)
// ─────────────────────────────────────────────────────────────
import {
  generateIdentityKeys,
  generateEphemeralPair,
  x3dhInitiatorRoot,
  x3dhResponderRoot,
  wrapKeyFor,
  unwrapWrappedKey,
  signTranscript,
  verifyTranscript,
  toB64,
  fromB64,
} from '../src/lib/e2ee/core.ts'
import { generatePQKeyPair } from '../src/lib/e2ee/pq.ts'

let pass = 0
let fail = 0
async function step(name, fn) {
  try {
    const ok = await fn()
    if (ok) {
      pass++
      console.log(`  PASS  ${name}`)
    } else {
      fail++
      console.log(`  FAIL  ${name}`)
    }
  } catch {
    fail++
    console.log(`  FAIL  ${name} (threw)`)
  }
}

const CONV = 'conv-pqxdh-test'

const aId = await generateIdentityKeys()
const bId = await generateIdentityKeys()
const spk = await generateEphemeralPair() // acts as B's signed prekey
const opk = await generateEphemeralPair() // acts as B's one-time prekey
const ekA = await generateEphemeralPair()

// ── 1. PQXDH root agreement ──
const pqB = generatePQKeyPair()
const pqx = await x3dhInitiatorRoot(CONV, {
  identityPrivJwk: aId.identityPrivJwk,
  ephemeral: ekA,
  peerIdentityPubJwk: bId.identityPubJwk,
  peerSignedPrekeyPubJwk: spk.pubJwk,
  peerOneTimePubJwk: opk.pubJwk,
  peerPQPub: pqB.pub,
})
const rootB = await x3dhResponderRoot(CONV, {
  identityPrivJwk: bId.identityPrivJwk,
  signedPrekeyPrivJwk: spk.privJwk,
  oneTimePrivJwk: opk.privJwk,
  initiatorIdentityPubJwk: aId.identityPubJwk,
  initiatorEphemeralPubJwk: ekA.pubJwk,
  pqCt: pqx.pqCt,
  pqPriv: pqB.priv,
})
await step('PQXDH ROOTS MATCH (A↔B, quad-DH + ML-KEM-1024)', async () => pqx.rootB64 === rootB && pqx.pqCt !== null)

// ── 2. KEM binding changes the root ──
const classical = await x3dhInitiatorRoot(CONV, {
  identityPrivJwk: aId.identityPrivJwk,
  ephemeral: ekA,
  peerIdentityPubJwk: bId.identityPubJwk,
  peerSignedPrekeyPubJwk: spk.pubJwk,
  peerOneTimePubJwk: opk.pubJwk,
  peerPQPub: null,
})
await step('ML-KEM SECRET BINDS THE ROOT (≠ classical root)', async () => pqx.rootB64 !== classical.rootB64 && classical.pqCt === null)

// ── 3. Tampered KEM ciphertext diverges ──
await step('KEM CT TAMPER → ROOT MISMATCH (implicit rejection)', async () => {
  const ct = fromB64(pqx.pqCt)
  ct[5] = (ct[5] + 1) & 0xff
  const rootTampered = await x3dhResponderRoot(CONV, {
    identityPrivJwk: bId.identityPrivJwk,
    signedPrekeyPrivJwk: spk.privJwk,
    oneTimePrivJwk: opk.privJwk,
    initiatorIdentityPubJwk: aId.identityPubJwk,
    initiatorEphemeralPubJwk: ekA.pubJwk,
    pqCt: toB64(ct),
    pqPriv: pqB.priv,
  })
  return rootTampered !== rootB
})

// ── 4. Downgrade strip breaks the v2 transcript ──
await step('DOWNGRADE REJECTED (pqCt stripped breaks v2 signature)', async () => {
  const sig2 = await signTranscript(aId.signingPrivJwk, 'UCXP-X3DH-INIT-v2', [
    CONV, JSON.stringify(ekA.pubJwk), '1', '2', pqx.pqCt,
  ])
  const stripped = await verifyTranscript(
    aId.signingPubJwk, 'UCXP-X3DH-INIT-v1',
    [CONV, JSON.stringify(ekA.pubJwk), '1', '2'], sig2,
  )
  const full = await verifyTranscript(
    aId.signingPubJwk, 'UCXP-X3DH-INIT-v2',
    [CONV, JSON.stringify(ekA.pubJwk), '1', '2', pqx.pqCt], sig2,
  )
  return !stripped && full
})

// ── 5. Hybrid wrap roundtrip ──
const roomKey = toB64(new Uint8Array(32).fill(7))
const wrapped = await wrapKeyFor(roomKey, aId.identityPrivJwk, bId.identityPubJwk, CONV, pqB.pub)
await step('HYBRID WRAP ROUNDTRIP (wrap→unwrap with PQ priv)', async () =>
  (await unwrapWrappedKey(wrapped.wrappedKey, wrapped.iv, bId.identityPrivJwk, aId.identityPubJwk, CONV, pqB.priv, wrapped.pqCt)) === roomKey)

// ── 6. Unwrap without the PQ private key must FAIL ──
await step('HYBRID WRAP WITHOUT PQ PRIV REJECTED (must-break-both)', async () => {
  try {
    await unwrapWrappedKey(wrapped.wrappedKey, wrapped.iv, bId.identityPrivJwk, aId.identityPubJwk, CONV, null, wrapped.pqCt)
    return false
  } catch {
    return true
  }
})

console.log(`\n${pass} pass, ${fail} fail — PQXDH ${fail === 0 ? 'ALL GREEN' : 'BROKEN'}`)
process.exit(fail === 0 ? 0 : 1)
