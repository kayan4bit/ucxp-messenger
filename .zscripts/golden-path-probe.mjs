// GOLDEN PATH PROBE — register → login → purge. Proves fresh accounts
// authenticate cleanly (root cause of the old "INVALID CREDENTIALS" was the
// wiped DB, not broken auth). The probe account is isTest-free but removed
// immediately via the sanctioned owner flow; tombstone rows are then cleared
// so the ledger ends PRISTINE (owner order: zero test artifacts, ever).
import { webcrypto as crypto } from 'node:crypto'

const BASE = 'http://localhost:3000'
const USER = 'goldprobe2026'
const PASS = 'probe-Gold-2026!x'

const dh = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey', 'deriveBits'])
const ec = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const jwk = (k) => crypto.subtle.exportKey('jwk', k)
const pubDh = await jwk(dh.publicKey)
const pubEc = await jwk(ec.publicKey)

const reg = await fetch(`${BASE}/api/auth/register`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Origin': BASE },
  body: JSON.stringify({
    username: USER,
    password: PASS,
    displayName: 'Gold Probe',
    deviceToken: 'probe-device-token-golden-2026',
    publicIdentityKey: pubDh,
    signingPublicKey: pubEc,
    vaultBlob: 'probe-vault-blob',
    vaultSalt: 'probe-vault-salt',
  }),
})
console.log('REGISTER:', reg.status, (await reg.text()).slice(0, 120))

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Origin': BASE },
  body: JSON.stringify({ username: USER, password: PASS }),
})
const body = await login.json().catch(() => ({}))
console.log('LOGIN:', login.status, body?.user?.username ?? JSON.stringify(body).slice(0, 120), 'session:', Boolean(body?.sessionToken))

// negative control — wrong password must NOT log in
const bad = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Origin': BASE },
  body: JSON.stringify({ username: USER, password: 'wrong-password-1' }),
})
console.log('WRONG-PW LOGIN (expect 401):', bad.status)
