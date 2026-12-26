// PASSWORD ROTATION — the whole point is that the login hash AND the sealed
// vault move together, and that other devices lose access.
//   BASE_URL=http://127.0.0.1:3191 node tests/password-rotation.mjs
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000'

class C {
  constructor() { this.jar = new Map() }
  async call(path, { method = 'GET', body, bearer } = {}) {
    const headers = {}
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (bearer) headers.authorization = `Bearer ${bearer}`
    if (this.jar.size) headers.cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const res = await fetch(`${BASE}${path}`, {
      method, headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    })
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';'); const i = pair.indexOf('=')
      const v = pair.slice(i + 1)
      if (v) this.jar.set(pair.slice(0, i), v); else this.jar.delete(pair.slice(0, i))
    }
    const text = await res.text()
    let data = null; try { data = text ? JSON.parse(text) : null } catch { data = text.slice(0, 120) }
    return { status: res.status, data, bearer: data?.sessionToken }
  }
}

let passes = 0, fails = 0
const ok = (name, cond, detail = '') => {
  if (cond) { passes++; console.log('  ok   ' + name) }
  else { fails++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')) }
}

const s = Date.now().toString(36).slice(-6)
const handle = `pw${s}`
const OLD = 'old-passw0rd-A!'
const NEW = 'new-passw0rd-B!'

const jwk = (n) => ({ kty: 'EC', crv: 'P-256', x: Buffer.from(`${n}${s}`).toString('base64'), y: Buffer.from(`${n}y${s}`).toString('base64') })

// ── device A registers ──
const A = new C()
const reg = await A.call('/api/auth/register', {
  method: 'POST',
  body: {
    username: handle,
    password: OLD,
    displayName: 'Rotation Probe',
    publicIdentityKey: jwk('x'),
    signingPublicKey: jwk('y'),
    vaultBlob: Buffer.from(`vault-old-${s}`).toString('base64'),
    vaultSalt: Buffer.from(`salt-old-${s}`).toString('base64'),
    deviceToken: `dt-${s}`,
  },
})
ok('register succeeds', reg.status === 200, `${reg.status} ${JSON.stringify(reg.data).slice(0, 100)}`)
const tokA = reg.data?.sessionToken ?? null

// ── device B logs in with the same credentials ──
const B = new C()
const login = await B.call('/api/auth/login', {
  method: 'POST',
  body: { username: handle, password: OLD, deviceToken: `dt2-${s}` },
})
ok('second device logs in', login.status === 200, String(login.status))
ok('second device session works', (await B.call('/api/auth/me')).status === 200)

// ── guards ──
const anon = new C()
ok('unauthenticated rotation is refused', (await anon.call('/api/account/password', { method: 'POST', body: { currentPassword: OLD, newPassword: NEW, vaultBlob: 'a', vaultSalt: 'b' } })).status === 401)

const noVault = await A.call('/api/account/password', { method: 'POST', body: { currentPassword: OLD, newPassword: NEW }, bearer: tokA })
ok('missing re-sealed vault is refused', noVault.status === 400, String(noVault.status))

const short = await A.call('/api/account/password', { method: 'POST', body: { currentPassword: OLD, newPassword: 'short', vaultBlob: 'a', vaultSalt: 'b' }, bearer: tokA })
ok('short new password is refused', short.status === 400, String(short.status))

const same = await A.call('/api/account/password', { method: 'POST', body: { currentPassword: OLD, newPassword: OLD, vaultBlob: 'a', vaultSalt: 'b' }, bearer: tokA })
ok('reusing the current password is refused', same.status === 400, String(same.status))

const wrongCurrent = await A.call('/api/account/password', { method: 'POST', body: { currentPassword: 'not-the-password', newPassword: NEW, vaultBlob: 'a', vaultSalt: 'b' }, bearer: tokA })
ok('wrong current password is 401', wrongCurrent.status === 401, String(wrongCurrent.status))
ok('failed attempt left the OLD password usable', (await new C().call('/api/auth/login', { method: 'POST', body: { username: handle, password: OLD } })).status === 200)

// ── the real rotation ──
const NEW_BLOB = Buffer.from(`vault-new-${s}`).toString('base64')
const NEW_SALT = Buffer.from(`salt-new-${s}`).toString('base64')
const rot = await A.call('/api/account/password', {
  method: 'POST',
  body: { currentPassword: OLD, newPassword: NEW, vaultBlob: NEW_BLOB, vaultSalt: NEW_SALT },
  bearer: tokA,
})
ok('rotation succeeds', rot.status === 200, `${rot.status} ${JSON.stringify(rot.data).slice(0, 120)}`)
ok('rotation reports the other device was revoked', (rot.data?.revokedSessions ?? 0) >= 1, JSON.stringify(rot.data))

ok('the rotating device keeps its session', (await A.call('/api/auth/me', { bearer: tokA })).status === 200)
ok('the other device is signed out', (await B.call('/api/auth/me')).status === 401)

const oldLogin = await new C().call('/api/auth/login', { method: 'POST', body: { username: handle, password: OLD } })
ok('the old password no longer works', oldLogin.status === 401, String(oldLogin.status))

const C2 = new C()
const newLogin = await C2.call('/api/auth/login', { method: 'POST', body: { username: handle, password: NEW } })
ok('the new password works', newLogin.status === 200, `${newLogin.status} ${JSON.stringify(newLogin.data).slice(0, 100)}`)

const me = await C2.call('/api/auth/me')
ok('the server stored the re-sealed vault blob', me.data?.vault?.blob === NEW_BLOB, `blob=${String(me.data?.vault?.blob).slice(0, 24)}…`)
ok('the server stored the matching vault salt', me.data?.vault?.salt === NEW_SALT)

const cap = await C2.call('/api/account/password')
ok('capability probe reports 2FA is off for this account', cap.status === 200 && cap.data?.totpRequired === false, JSON.stringify(cap.data))

// ── brute-force budget on the re-auth step ──
let limited = false
for (let i = 0; i < 8; i++) {
  const r = await C2.call('/api/account/password', { method: 'POST', body: { currentPassword: `nope-${i}`, newPassword: 'another-passw0rd-C!', vaultBlob: 'a', vaultSalt: 'b' }, bearer: newLogin.data?.sessionToken })
  if (r.status === 429) { limited = true; break }
}
ok('repeated wrong current passwords hit the rate limit', limited)

console.log(`\npassword-rotation: ${passes} passed, ${fails} failed`)
if (fails) process.exitCode = 1
