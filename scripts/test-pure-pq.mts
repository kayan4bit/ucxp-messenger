import { generateDSAKeyPair, dsaSign, dsaVerify } from '../src/lib/e2ee/pq-sig'
import { generatePQKeyPair, pqEncapsulate, pqDecapsulate } from '../src/lib/e2ee/pq'
import { pqKemRoot, wrapBytesForPQ, unwrapBytesForPQ, signEnvelopePq, verifyEnvelopePq } from '../src/lib/e2ee/core'
import { utf8ToBytes } from '../src/lib/e2ee/core'

const dsa = generateDSAKeyPair()
const msg = utf8ToBytes('UCXP pure post-quantum test')
const sig = dsaSign(dsa.priv, msg)
console.log('DSA sign/verify:', dsaVerify(dsa.pub, sig, msg))

const spk = generatePQKeyPair()
const otk = generatePQKeyPair()
const e1 = pqEncapsulate(spk.pub)
const e2 = pqEncapsulate(otk.pub)
const toB64 = (b: Uint8Array) => Buffer.from(b).toString('base64')
const rootA = await pqKemRoot([toB64(e1.ss), toB64(e2.ss)], 'conv-1')
const d1 = pqDecapsulate(spk.priv, e1.ct)
const d2 = pqDecapsulate(otk.priv, e2.ct)
const rootB = await pqKemRoot([toB64(d1), toB64(d2)], 'conv-1')
console.log('KEM-only session root match:', rootA === rootB)

const payload = utf8ToBytes('hello pure pq')
const w = await wrapBytesForPQ(payload, spk.pub)
const back = await unwrapBytesForPQ(w.wrappedKey, w.iv, spk.priv, w.pqCt)
console.log('KEM-only wrap round-trip:', Buffer.from(back).toString() === 'hello pure pq')

const es = await signEnvelopePq(dsa.priv, 'conv-1', 'aXY=', 'Y3Q=')
console.log('PQ envelope signature:', await verifyEnvelopePq(dsa.pub, es, 'conv-1', 'aXY=', 'Y3Q='))
