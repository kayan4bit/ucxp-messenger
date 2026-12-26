// Adversarial TEAM probe — identity confusion, session lifecycle, lockout.
//   BASE_URL=http://127.0.0.1:3191 node tests/probe-team.mjs
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000'

class C {
  constructor() { this.jar = new Map() }
  async call(path, { method = 'GET', body, headers = {} } = {}) {
    const h = { ...headers }
    if (body !== undefined) h['content-type'] = 'application/json'
    if (this.jar.size) h.cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const res = await fetch(`${BASE}${path}`, {
      method, headers: h,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    })
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';'); const i = pair.indexOf('=')
      const v = pair.slice(i + 1)
      if (v) this.jar.set(pair.slice(0, i), v); else this.jar.delete(pair.slice(0, i))
    }
    const text = await res.text()
    let data = null; try { data = text ? JSON.parse(text) : null } catch { data = text.slice(0, 120) }
    return { status: res.status, data }
  }
}

const s = Date.now().toString(36).slice(-5)
const slugA = `acme${s}`, slugB = `globex${s}`
const show = (l, r) => console.log(`${l}: ${r.status} ${JSON.stringify(r.data).slice(0, 130)}`)

const mgrA = new C()
const mgrB = new C()
show('signup team A', await mgrA.call('/api/team/auth/signup', {
  method: 'POST', body: { teamName: 'Acme', slug: slugA, username: 'alex', password: 'manager-pass-A1', displayName: 'Alex' },
}))
show('signup team B', await mgrB.call('/api/team/auth/signup', {
  method: 'POST', body: { teamName: 'Globex', slug: slugB, username: 'alex', password: 'manager-pass-B1', displayName: 'Alex B' },
}))

// 1. IDENTITY CONFUSION: the SAME local part in two teams.
const probe = new C()
show('signin alex@A with B password', await probe.call('/api/team/auth/signin', {
  method: 'POST', body: { team: slugA, username: 'alex', password: 'manager-pass-B1' },
}))
const probe2 = new C()
show('signin alex@B with own password', await probe2.call('/api/team/auth/signin', {
  method: 'POST', body: { team: slugB, username: 'alex', password: 'manager-pass-B1' },
}))
show('  -> whose team is this session?', await probe2.call('/api/team/me'))

// 2. Does a team session reach PERSONAL endpoints?
show('team cookie -> /api/auth/me', await mgrA.call('/api/auth/me'))
show('team cookie -> /api/conversations', await mgrA.call('/api/conversations'))

// 3. Case sensitivity / handle variants
show('signin ALEX@ACME (upper)', await new C().call('/api/team/auth/signin', {
  method: 'POST', body: { team: slugA.toUpperCase(), username: 'ALEX', password: 'manager-pass-A1' },
}))

// 4. Manager provisions a member, then member is suspended mid-session.
const mk = await mgrA.call('/api/team/members', {
  method: 'POST', body: { username: 'sam', displayName: 'Sam', password: 'member-pass-S1', role: 'MEMBER', status: 'ACTIVE' },
})
show('provision sam', mk)
const samId = mk.data?.member?.id
const sam = new C()
show('sam signin', await sam.call('/api/team/auth/signin', {
  method: 'POST', body: { team: slugA, username: 'sam', password: 'member-pass-S1' },
}))
show('  sam /me before suspend', await sam.call('/api/team/me'))
if (samId) {
  show('manager suspends sam', await mgrA.call(`/api/team/members/${samId}`, { method: 'PATCH', body: { status: 'SUSPENDED' } }))
  show('  sam /me AFTER suspend (must be 401)', await sam.call('/api/team/me'))
}

// 5. Lockout: repeated bad passwords
const brute = new C()
for (let i = 0; i < 6; i++) {
  await brute.call('/api/team/auth/signin', { method: 'POST', body: { team: slugA, username: 'sam', password: `wrong-${i}` } })
}
show('correct password after 6 fails', await brute.call('/api/team/auth/signin', {
  method: 'POST', body: { team: slugA, username: 'sam', password: 'member-pass-S1' },
}))

// 6. Cross-team member management with a valid manager of the other team
if (samId) {
  show('B manager patches A member', await mgrB.call(`/api/team/members/${samId}`, { method: 'PATCH', body: { status: 'ACTIVE' } }))
}

// 7. Personal user (fresh) hitting team endpoints
const personal = new C()
const reg = await personal.call('/api/auth/register', {
  method: 'POST',
  body: {
    username: `pt${s}`, password: 'probe-Passw0rd!23', displayName: 'Personal Probe',
    publicIdentityKey: { kty: 'EC', crv: 'P-256', x: Buffer.from('x1').toString('base64'), y: Buffer.from('y1').toString('base64') },
    signingPublicKey: { kty: 'EC', crv: 'P-256', x: Buffer.from('x2').toString('base64'), y: Buffer.from('y2').toString('base64') },
    vaultBlob: Buffer.from('vb').toString('base64'), vaultSalt: Buffer.from('vs').toString('base64'),
    deviceToken: `pt-${s}`,
  },
})
console.log('personal register:', reg.status)
show('personal cookie -> /api/team/me', await personal.call('/api/team/me'))
show('personal cookie -> /api/team/members', await personal.call('/api/team/members'))
show('personal cookie -> /api/team/conversations', await personal.call('/api/team/conversations'))

// 8. Team signout kills the session
show('signout', await mgrB.call('/api/team/auth/signout', { method: 'POST' }))
show('  /me after signout', await mgrB.call('/api/team/me'))
