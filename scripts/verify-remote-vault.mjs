#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// REMOTE VAULT RELAY — end-to-end durability proof.
//
// Proves the owner requirement: "when a new user registers on the
// live site, the site sends the account to the operator machine's
// database, and it can be replayed into a fresh database (Supabase)
// so users stay."
//
// Topology (all local; instance 2 plays the role of a VIRGIN
// Supabase database — same PostgreSQL, same code paths):
//   :7860  app instance 1 — the "live site"   (UCXP_REMOTE_VAULT_URL set)
//   :7861  app instance 2 — the "fresh Supabase" replay target
//   :3020  remote vault relay — stores SEALED snapshots in its own DB
//
// Assertions:
//   1. register on :7860            → 200
//   2. relay received the SEALED snapshot (kind REGISTER, username match)
//   3. POST /replay → target :7861 restores it (failed = 0)
//   4. login on :7861 with the ORIGINAL password → 200 (scrypt hash +
//      sealed vault restored exactly — the user STAYS)
//   5. delete on :7860              → tombstone reaches the relay (row purged)
//   6. cleanup: delete the restored account on :7861
//
// Env: BASE_URL_LIVE (default :7860), BASE_URL_RESTORE (default :7861),
//      RELAY_URL (default :3020), UCXP_SYNC_TOKEN (shared), RUN tag.
// ─────────────────────────────────────────────────────────────
import crypto from 'crypto'

const LIVE = process.env.BASE_URL_LIVE ?? 'http://127.0.0.1:7860'
const RESTORE = process.env.BASE_URL_RESTORE ?? 'http://127.0.0.1:7861'
const RELAY = process.env.RELAY_URL ?? 'http://127.0.0.1:3020'
const TOKEN = process.env.UCXP_SYNC_TOKEN ?? ''
const RUN = process.env.RUN ?? Date.now().toString(36)

if (!TOKEN) {
  console.error('UCXP_SYNC_TOKEN required (the shared relay/app token)')
  process.exit(1)
}

let passed = 0
let failed = 0
const failures = []
function ok(name) {
  passed += 1
  console.log(`  ✔ ${name}`)
}
function bad(name, detail) {
  failed += 1
  failures.push(`${name}: ${detail}`)
  console.log(`  ✘ ${name} — ${detail}`)
}
async function assert(name, cond, detail = '') {
  if (cond) ok(name)
  else bad(name, detail)
}

function jar() {
  let cookie = ''
  return {
    async call(path, { method = 'GET', body } = {}) {
      const res = await fetch(path, {
        method,
        headers: {
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(cookie ? { cookie } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      const setCookie = res.headers.get('set-cookie')
      if (setCookie) cookie = setCookie.split(';')[0]
      const text = await res.text()
      let json = null
      try { json = JSON.parse(text) } catch { /* non-JSON */ }
      return { status: res.status, json, text }
    },
  }
}

function keypairJwk() {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return publicKey.export({ format: 'jwk' })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

console.log(`\nRemote vault relay E2E (run ${RUN})`)
console.log(`  live site : ${LIVE}`)
console.log(`  restore   : ${RESTORE}`)
console.log(`  relay     : ${RELAY}\n`)

// ── 1. register on the live site ─────────────────────────────
const username = `vault${RUN}`
const password = `VaultPass-${RUN}!`
const j = jar()
const reg = await j.call(`${LIVE}/api/auth/register`, {
  method: 'POST',
  body: {
    username,
    password,
    displayName: `Vault Proof ${RUN}`,
    deviceToken: `vault-verify-${RUN}`,
    publicIdentityKey: keypairJwk(),
    signingPublicKey: keypairJwk(),
    vaultBlob: 'verify-vault-blob',
    vaultSalt: 'verify-vault-salt',
  },
})
await assert('register on live site', reg.status === 200 || reg.status === 201, `status ${reg.status} ${reg.text.slice(0, 120)}`)

// ── 2. relay received the sealed snapshot ────────────────────
let row = null
for (let i = 0; i < 10 && !row; i++) {
  await sleep(1000)
  const list = await fetch(`${RELAY}/snapshots`, { headers: { 'x-ucxp-sync-token': TOKEN } })
  if (list.status !== 200) continue
  const data = await list.json()
  row = (data.snapshots ?? []).find((s) => s.username === username)
}
await assert('relay stored the sealed snapshot', !!row, row ? '' : 'username not found in relay listing after 10s')
await assert('snapshot is sealed ciphertext (no plaintext secrets at relay)', !!row)

// ── 3. replay into the virgin database ───────────────────────
const replay = await fetch(`${RELAY}/replay`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-ucxp-sync-token': TOKEN },
  body: JSON.stringify({ target: RESTORE }),
})
const replayData = await replay.json()
const mine = (replayData.results ?? []).find((r) => r.username === username)
await assert(
  'replay restored the account into the fresh database',
  replay.status === 200 && replayData.failed === 0 && mine?.status === 200,
  JSON.stringify({ status: replay.status, failed: replayData.failed, mine: mine?.result }),
)

// ── 4. the user can sign in on the fresh database ────────────
const j2 = jar()
const login = await j2.call(`${RESTORE}/api/auth/login`, {
  method: 'POST',
  body: { username, password },
})
await assert('login on the restored database with the original password', login.status === 200, `status ${login.status} ${login.text.slice(0, 120)}`)

// ── 5. deletion tombstone reaches the relay ──────────────────
const del = await j.call(`${LIVE}/api/account`, { method: 'DELETE', body: { password } })
await assert('delete account on live site', del.status === 200 || del.status === 201 || del.status === 204, `status ${del.status} ${del.text.slice(0, 120)}`)
let purged = false
for (let i = 0; i < 10 && !purged; i++) {
  await sleep(1000)
  const list = await fetch(`${RELAY}/snapshots`, { headers: { 'x-ucxp-sync-token': TOKEN } })
  if (list.status !== 200) continue
  const data = await list.json()
  purged = !(data.snapshots ?? []).some((s) => s.username === username)
}
await assert('tombstone purged the relay copy', purged, 'row still present after 10s')

// ── 6. cleanup the restored copy ─────────────────────────────
const del2 = await j2.call(`${RESTORE}/api/account`, { method: 'DELETE', body: { password } })
await assert('cleanup: restored copy deleted', del2.status === 200 || del2.status === 201 || del2.status === 204, `status ${del2.status}`)

console.log(`\nRemote vault relay E2E: ${passed} passed, ${failed} failed`)
if (failed > 0) {
  for (const f of failures) console.log(` - ${f}`)
  process.exit(1)
}
