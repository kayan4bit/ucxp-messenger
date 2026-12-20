// Verify the auto-slug fix end-to-end: display name "the ucxp project"
// must yield the FULL handle (theucxpproject — 14 chars, not the old
// 12-char truncation), explicit handles are honored, clashes auto-resolve,
// and every test account is deleted afterwards (tombstoned, never ships).
const BASE = 'http://127.0.0.1:3000'
const results = []
const t = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
const JWK = { kty: 'EC', crv: 'P-256', x: 'AA', y: 'BB' }
const SJWK = { kty: 'EC', crv: 'P-256', x: 'CC', y: 'DD' }

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      origin: BASE,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let json = null
  try { json = await res.json() } catch { /* */ }
  return { status: res.status, json }
}

async function registerAndDelete(label, body) {
  const reg = await api('/api/auth/register', { method: 'POST', body })
  const username = reg.json?.user?.username
  const tok = reg.json?.sessionToken
  const password = body.password
  t(`[${label}] registered`, reg.status === 200 && !!username, `@${username}`)
  const del = await api('/api/account', { method: 'DELETE', token: tok, body: { password } })
  t(`[${label}] deleted (tombstoned)`, del.status === 200, `status=${del.status}`)
  return username
}

// 1) THE EXACT USER CASE: "the ucxp project" → theucxpproject (no truncation)
const u1 = await registerAndDelete('auto-slug', {
  displayName: 'the ucxp project',
  password: 'SlugTest-2026!',
  publicIdentityKey: JWK,
  signingPublicKey: SJWK,
  vaultBlob: 'x',
  vaultSalt: 'y',
})
t('auto-slug yields the FULL 14-char handle theucxpproject', u1 === 'theucxpproject', `got @${u1}`)

// 2) Explicit handle honored exactly
const u2 = await registerAndDelete('explicit', {
  displayName: 'Whatever Name',
  username: 'handletest9',
  password: 'SlugTest-2026!',
  publicIdentityKey: JWK,
  signingPublicKey: SJWK,
  vaultBlob: 'x',
  vaultSalt: 'y',
})
t('explicit @handle honored exactly', u2 === 'handletest9', `got @${u2}`)

// 3) Auto-slug clash with @ghost auto-resolves (no hard 409)
const u3 = await registerAndDelete('clash', {
  displayName: 'GHOST',
  password: 'SlugTest-2026!',
  publicIdentityKey: JWK,
  signingPublicKey: SJWK,
  vaultBlob: 'x',
  vaultSalt: 'y',
})
t('auto-slug clash auto-resolves (ghostN, not USERNAME TAKEN)', /^ghost\d+$/.test(u3 ?? ''), `got @${u3}`)

// 4) Explicit clash still 409s (user picks another)
const clash = await api('/api/auth/register', {
  method: 'POST',
  body: {
    displayName: 'Direct Clash',
    username: 'ghost',
    password: 'SlugTest-2026!',
    publicIdentityKey: JWK,
    signingPublicKey: SJWK,
    vaultBlob: 'x',
    vaultSalt: 'y',
  },
})
t('explicit clash with @ghost rejected 409 (USERNAME TAKEN)', clash.status === 409, `status=${clash.status}`)

const failed = results.filter((r) => !r.ok)
console.log(`\nVERDICT: ${results.length - failed.length}/${results.length} PASS${failed.length ? ' — ' + failed.map((f) => f.name).join('; ') : ' — ALL GREEN'}`)
process.exit(failed.length ? 1 : 0)
