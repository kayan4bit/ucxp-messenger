import { generateIdentityKeys, generateEphemeralPair, verifyPrekey, x3dhInitiatorRoot, parsePQPub } from '../src/lib/e2ee/core'

const BASE = 'https://ucxpmessenger-67kj.zai-ai.site'
const PEER = 'cmy947kbg001srp0y0vqk28cj'
const CONV = 'cmy9489470031rp0y0hnobktp'
const login = await fetch(BASE + '/api/auth/login', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'visA8k9f6v', password: 'VisA-8k9f6v-pass!', rememberMe: true }),
})
const auth = await login.json()
if (!auth.sessionToken) throw new Error('login failed ' + JSON.stringify(auth).slice(0, 120))
const b = await fetch(`${BASE}/api/prekeys?userId=${PEER}`, { headers: { authorization: `Bearer ${auth.sessionToken}` } })
const bundle = await b.json(); console.log('status', b.status, 'bundleKeys', Object.keys(bundle), 'sample', JSON.stringify(bundle).slice(0,200))
console.log('bundle status', b.status, 'keys', Object.keys(bundle))
const sigOk = await verifyPrekey(bundle.signingKey, PEER, bundle.signedPrekey.keyId, bundle.signedPrekey.pubJwk, bundle.signedPrekey.signature)
console.log('prekey signature valid:', sigOk)
const id = await generateIdentityKeys()
const ek = await generateEphemeralPair()
const pq = parsePQPub(typeof bundle.pqPubKey === 'string' ? bundle.pqPubKey : JSON.stringify(bundle.pqPubKey ?? null))
console.log('pq parsed:', !!pq)
try {
  const root = await x3dhInitiatorRoot(CONV, {
    identityPrivJwk: id.identityPrivJwk,
    ephemeral: ek,
    peerIdentityPubJwk: bundle.identityKey,
    peerSignedPrekeyPubJwk: bundle.signedPrekey.pubJwk,
    peerOneTimePubJwk: bundle.oneTimePrekey?.pubJwk ?? null,
    peerPQPub: pq,
  })
  console.log('X3DH OK root:', root.rootB64.slice(0, 12), 'pq:', !!root.pqCt)
} catch (e) {
  console.log('X3DH ERROR:', (e as Error).message)
}
