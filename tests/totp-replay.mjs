// UCXP MESSENGER — TOTP second-factor behaviour.
// Proves the two things a TOTP implementation gets wrong: a correct code
// signs you in, and the SAME code cannot sign you in a second time inside
// its ±1-step window (RFC 6238 §5.2 replay rule).
//
//   BASE_URL=http://127.0.0.1:3130 node tests/totp-replay.mjs
import { createHmac, randomBytes } from 'node:crypto'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass++
    console.log('ok   ' + name)
  } else {
    fail++
    console.log('FAIL ' + name + (extra ? ' — ' + extra : ''))
  }
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function b32decode(secret) {
  let bits = 0
  let value = 0
  const out = []
  for (const ch of secret.toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    value = (value << 5) | B32.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}
function totp(secret, stepOffset = 0) {
  const step = Math.floor(Date.now() / 30_000) + stepOffset
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(step / 2 ** 32), 0)
  buf.writeUInt32BE(step % 2 ** 32, 4)
  const mac = createHmac('sha1', b32decode(secret)).update(buf).digest()
  const off = mac[mac.length - 1] & 0x0f
  const code =
    ((mac[off] & 0x7f) << 24) | ((mac[off + 1] & 0xff) << 16) | ((mac[off + 2] & 0xff) << 8) | (mac[off + 3] & 0xff)
  return (code % 1_000_000).toString().padStart(6, '0')
}

const rnd = () => randomBytes(4).toString('hex')
async function call(path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      origin: BASE,
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  const setCookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
  return { status: res.status, json, cookie: setCookie }
}

const username = 'totp' + rnd()
const password = 'TotpReplay2026!x'
const keys = { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' }

const reg = await call('/api/auth/register', {
  method: 'POST',
  body: {
    username,
    password,
    displayName: 'Totp ' + username,
    deviceToken: rnd(),
    publicIdentityKey: keys,
    signingPublicKey: keys,
    vaultBlob: 'v',
    vaultSalt: 's',
  },
})
ok('account created', reg.status === 200 || reg.status === 201, 'status=' + reg.status)

const setup = await call('/api/auth/totp', { method: 'POST', body: { action: 'setup' }, cookie: reg.cookie })
ok('setup returns a secret', setup.status === 200 && typeof setup.json?.secret === 'string')

const enable = await call('/api/auth/totp', {
  method: 'POST',
  body: { action: 'enable', code: totp(setup.json.secret) },
  cookie: reg.cookie,
})
ok('enable with a live code', enable.status === 200 && enable.json?.ok === true, 'status=' + enable.status)

const login1 = await call('/api/auth/login', {
  method: 'POST',
  body: { username, password, deviceToken: rnd() },
})
ok('password stage defers to TOTP', login1.json?.totpRequired === true && !!login1.json?.loginToken)

const code = totp(setup.json.secret)
const first = await call('/api/auth/totp', {
  method: 'POST',
  body: { action: 'verify-login', loginToken: login1.json.loginToken, code },
})
ok('correct code signs in', first.status === 200 && !!first.json?.sessionToken, 'status=' + first.status)

const loginToken = async () =>
  (await call('/api/auth/login', { method: 'POST', body: { username, password, deviceToken: rnd() } }))
    .json?.loginToken

const replay = await call('/api/auth/totp', {
  method: 'POST',
  body: { action: 'verify-login', loginToken: await loginToken(), code },
})
ok('the same code cannot be replayed', replay.status === 401, 'status=' + replay.status)

// The next step's code is what an honest client sends 30 s later.
const fresh = await call('/api/auth/totp', {
  method: 'POST',
  body: { action: 'verify-login', loginToken: await loginToken(), code: totp(setup.json.secret, 1) },
})
ok('a later step still works', fresh.status === 200, 'status=' + fresh.status)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
