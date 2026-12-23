// E2E probe: register a user through the LOCAL dev server, then poll
// Postgres until the new vault rows appear (bridge daemon mirrors data/).
import { randomUUID, webcrypto } from 'node:crypto'
import fs from 'node:fs'
import pg from 'pg'

const BASE = 'http://127.0.0.1:3000'
const USERNAME = 'pgprobe' + Math.floor(Math.random() * 90 + 10)

async function jwk(usage) {
  let kp, alg; if (usage[0] === 'verify') { alg = { name: 'ECDSA', namedCurve: 'P-256' }; kp = await webcrypto.subtle.generateKey(alg, true, ['sign']); } else { kp = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, usage); }
  return webcrypto.subtle.exportKey('jwk', kp.publicKey)
}

async function main() {
  const publicIdentityKey = await jwk(['deriveKey'])
  const signingPublicKey = await jwk(['verify'])
  const body = {
    username: USERNAME,
    password: 'Correct-Horse-9!',
    displayName: 'PG Probe',
    publicIdentityKey,
    signingPublicKey,
    vaultBlob: 'probe-vault-blob',
    vaultSalt: 'probe-salt',
    deviceToken: 'probe-' + randomUUID(),
  }
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  console.log(`register [${USERNAME}] → HTTP ${res.status}`, JSON.stringify(json).slice(0, 120))
  if (!res.ok) process.exit(1)

  const env = fs.readFileSync('.persistence.conf', 'utf8')
  const url = env.match(/UCXP_PG_URL='([^']+)'/)[1]
  const pool = new pg.Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 2 })
  const started = Date.now()
  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    const { rows } = await pool.query('SELECT path FROM vault_objects WHERE path LIKE $1', [`users/${USERNAME}/%`])
    if (rows.length > 0) {
      const { rows: all } = await pool.query('SELECT count(*)::int AS n FROM vault_objects')
      console.log(`PERSISTED TO POSTGRES after ${((Date.now() - started) / 1000).toFixed(1)}s: ${rows.map((r) => r.path).join(', ')}`)
      console.log(`total vault rows in Postgres: ${all[0].n}`)
      await pool.end()
      return
    }
  }
  console.log('FAIL: no Postgres rows after 24s')
  await pool.end()
  process.exit(1)
}
main().catch((e) => { console.error(e.message); process.exit(1) })
