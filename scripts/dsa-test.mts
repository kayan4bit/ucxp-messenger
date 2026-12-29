import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
const kp = ml_dsa65.keygen()
console.log('pk', kp.publicKey.length, 'sk', kp.secretKey.length)
const msg = new TextEncoder().encode('hi')
const sig = ml_dsa65.sign(msg, kp.secretKey)
console.log('sig', sig.length, 'verify', ml_dsa65.verify(sig, msg, kp.publicKey))
