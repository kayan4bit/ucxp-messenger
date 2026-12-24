// E2E live persistence proof: register on the LIVE site, poll Postgres
// for the mirrored vault rows, then (after a redeploy) re-login and
// verify the account survived. Used for the investor-demo acceptance.
import { randomUUID, webcrypto } from 'node:crypto'
import fs from 'node:fs'
import pg from 'pg'

const BASE = process.env.LIVE_BASE || 'https://ucxpmessenger-67kj.zai-ai.site'
const MODE = process.argv[2] || 'register' // register | relogin | check
const USERNAME = process.env.DEMO_USER || 'investordemo'
const PASSWORD = process.env.DEMO_PASS || 'Investor!Demo2026'

async function jwk(usage) {
  // The 'verify' branch must GENERATE with ['sign'] (private usages can't be
  // empty) — same pattern as scripts/e2e-pg-probe.mjs.
  const gen = usage[0] === 'verify' ? ['sign'] : usage
  const alg = usage[0] === 'verify'
    ? { name: 'ECDSA', namedCurve: 'P-256' }
    : { name: 'ECDH', namedCurve: 'P-256' }
  const kp = await webcrypto.subtle.generateKey(alg, true, gen)
  return webcrypto.subtle.exportKey('jwk', kp.publicKey)
}

async function main() {
  if (MODE === 'register') {
    const publicIdentityKey = await jwk(['deriveKey'])
    const signingPublicKey = await jwk(['verify'])
    const res = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({
        username: USERNAME,
        password: PASSWORD,
        displayName: 'Investor Demo',
        publicIdentityKey,
        signingPublicKey,
        vaultBlob: 'investor-demo-vault-blob',
        vaultSalt: 'investor-demo-salt',
        deviceToken: 'investor-' + randomUUID(),
      }),
    })
    const json = await res.json().catch(() => ({}))
    console.log(`register [${USERNAME}] @ live → HTTP ${res.status}`)
    if (!res.ok) { console.log(JSON.stringify(json).slice(0, 300)); process.exit(1) }
    fs.writeFileSync('/tmp/live-demo-session.json', JSON.stringify({ username: USERNAME, token: json.sessionToken }))
    console.log('session saved; login OK immediately after register')
  }

  if (MODE === 'relogin') {
    const res = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
    })
    const json = await res.json().catch(() => ({}))
    console.log(`RELOGIN [${USERNAME}] @ live after redeploy → HTTP ${res.status} user=${json?.user?.username ?? '?'} display=${json?.user?.displayName ?? '?'}`)
    process.exit(res.ok ? 0 : 1)
  }

  if (MODE === 'check') {
    const url = fs.readFileSync('.persistence.conf', 'utf8').match(/UCXP_PG_URL='([^']+)'/)[1]
    const pool = new pg.Pool({ connectionString: url, ssl: { rejectUnauthorized: false }, max: 2 })
    const started = Date.now()
    for (let i = 0; i < 24; i++) {
      await new Promise((r) => setTimeout(r, 1000))
      const { rows } = await pool.query('SELECT path, sha256 FROM vault_objects WHERE path LIKE $1 AND tombstoned = false', [`users/${USERNAME}/%`])
      if (rows.length >= 2) {
        console.log(`PERSISTED TO POSTGRES after ${((Date.now() - started) / 1000).toFixed(1)}s: ${rows.map((r) => r.path).join(', ')}`)
        await pool.end()
        return
      }
    }
    console.log('NOT FOUND in Postgres after 24s')
    await pool.end()
    process.exit(1)
  }
}

main().catch((e) => { console.error('ERROR:', e.message); process.exit(1) })
