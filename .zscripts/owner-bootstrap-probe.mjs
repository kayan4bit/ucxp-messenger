// FIRST-RUN OWNER BOOTSTRAP PROBE — proves: (1) the reserved @ucxp handle is
// claimable on a pristine zero-user database, (2) owner powers activate,
// (3) login works, (4) wrong password still 401s. The probe account is
// PURGED immediately afterwards by the caller (owner order: zero residue).
import { webcrypto as crypto } from 'node:crypto'
const BASE = 'http://localhost:3000'
const PASS = 'owner-Bootstrap-2026!x'
const key = async (alg, usage) => (await crypto.subtle.generateKey(alg, true, usage))
const jwk = (k) => crypto.subtle.exportKey('jwk', k)
const dh = await key({ name: 'ECDH', namedCurve: 'P-256' }, ['deriveKey', 'deriveBits'])
const ec = await key({ name: 'ECDSA', namedCurve: 'P-256' }, ['sign', 'verify'])

const reg = await fetch(`${BASE}/api/auth/register`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Origin': BASE },
  body: JSON.stringify({
    username: 'ucxp', password: PASS, displayName: 'Owner',
    deviceToken: 'probe-owner-bootstrap-device',
    publicIdentityKey: await jwk(dh.publicKey), signingPublicKey: await jwk(ec.publicKey),
    vaultBlob: 'probe-owner-vault', vaultSalt: 'probe-owner-salt',
  }),
})
const regBody = await reg.json().catch(() => ({}))
console.log('REGISTER @ucxp:', reg.status, reg.status === 200 ? 'BOOTSTRAP WINDOW OPEN' : JSON.stringify(regBody).slice(0, 120))

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Origin': BASE },
  body: JSON.stringify({ username: 'ucxp', password: PASS }),
})
const loginBody = await login.json().catch(() => ({}))
console.log('LOGIN @ucxp:', login.status, login.status === 200 ? 'session issued' : JSON.stringify(loginBody).slice(0, 120))

const bad = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Origin': BASE },
  body: JSON.stringify({ username: 'ucxp', password: 'totally-wrong-pw' }),
})
console.log('WRONG-PW (expect 401):', bad.status)

const cookie = (login.headers.get('set-cookie') || '').split(';')[0]
const owner = await fetch(`${BASE}/api/owner/audit`, { headers: { 'Origin': BASE, 'Cookie': cookie } })
console.log('OWNER CONSOLE ACCESS:', owner.status, owner.status === 200 ? 'POWERS ACTIVE' : (await owner.text()).slice(0, 120))
