import { randomUUID, webcrypto } from 'node:crypto'
import fs from 'node:fs'
import pg from 'pg'

const SITE = 'https://ucxpmessenger-67kj.zai-ai.site'
const USERNAME = 'liveuser' + Math.floor(Math.random() * 90 + 10)

async function jwk(mode) {
  if (mode === 'sign') {
    const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])
    return webcrypto.subtle.exportKey('jwk', kp.publicKey)
  }
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey'])
  return webcrypto.subtle.exportKey('jwk', kp.publicKey)
}

const res = await fetch(`${SITE}/api/auth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: SITE },
  body: JSON.stringify({
    username: USERNAME,
    password: 'Probe-' + USERNAME.slice(-2) + '-pass-7!',
    displayName: 'Live Persistence Proof',
    publicIdentityKey: await jwk('ecdh'),
    signingPublicKey: await jwk('sign'),
    vaultBlob: 'live-probe-vault',
    vaultSalt: 'live-probe-salt',
    deviceToken: 'live-probe-' + randomUUID(),
  }),
})
const json = await res.json().catch(() => ({}))
console.log(`LIVE register [${USERNAME}] -> HTTP ${res.status}`, JSON.stringify(json).slice(0, 90))
if (!res.ok) process.exit(1)

const url = fs.readFileSync('.persistence.conf', 'utf8').match(/UCXP_PG_URL='([^']+)'/)[1]
const pool = new pg.Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 2 })
const started = Date.now()
for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 2000))
  const { rows } = await pool.query('SELECT path, bytes FROM vault_objects WHERE path LIKE $1', [`users/${USERNAME}/%`])
  if (rows.length > 0) {
    console.log(`PERSISTED: live signup reached Postgres after ${((Date.now() - started) / 1000).toFixed(0)}s`)
    for (const r of rows) console.log('  row:', r.path, r.bytes + 'B')
    const { rows: all } = await pool.query('SELECT count(*)::int AS n FROM vault_objects')
    console.log('  total vault rows in Postgres:', all[0].n)
    await pool.end()
    process.exit(0)
  }
}
console.log('FAIL: live signup never reached Postgres')
await pool.end()
process.exit(1)
