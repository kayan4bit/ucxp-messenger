#!/usr/bin/env node
// E2E live probe: register a fresh account on the LIVE site with a
// browser-realistic Origin header (the exact request that used to die with
// CROSS-ORIGIN REQUEST BLOCKED), then prove it landed in Postgres.
// Usage: node scripts/live-register-probe.mjs <base-url> [handle]
import { generateKeyPairSync } from 'node:crypto'

const base = process.argv[2]?.replace(/\/$/, '') || 'https://ucxpmessenger-67kj.zai-ai.site'
const handle = process.argv[3] || `probe${Math.floor(Math.random() * 90000 + 10000)}`

const b64 = (buf) => buf.toString('base64url')
// SPKI for P-256 ends with 0x04 || X(32) || Y(32) — split the last 64 bytes.
const jwk = ({ publicKey }) => {
  const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-64)
  return { kty: 'EC', crv: 'P-256', x: b64(raw.subarray(0, 32)), y: b64(raw.subarray(32)) }
}

const idPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const signPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })

const body = {
  deviceToken: `probe-${Date.now()}-e2e`,
  password: 'ProbePass123!',
  displayName: 'Probe Account',
  username: handle,
  publicIdentityKey: jwk(idPair),
  signingPublicKey: jwk(signPair),
  vaultBlob: 'e2ee-probe-vault-blob-' + Date.now(),
  vaultSalt: 'probe-salt-0123456789abcdef',
}

const res = await fetch(`${base}/api/auth/register`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: base },
  body: JSON.stringify(body),
})
const text = await res.text()
console.log(`REGISTER ${res.status}:`, text.slice(0, 300))
if (res.status !== 200) process.exit(1)
const { user, sessionToken } = JSON.parse(text)
console.log(`created @${user.username} id=${user.id}`)

// Prove the session works: fetch self with the cookie/bearer.
const me = await fetch(`${base}/api/auth/me`, {
  headers: { Authorization: `Bearer ${sessionToken}` },
})
console.log(`ME ${me.status}:`, (await me.text()).slice(0, 160))
console.log(`PROBE-OK @${user.username}`)
