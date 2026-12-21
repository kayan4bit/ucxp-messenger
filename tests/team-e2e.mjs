import { assertTestDatabase } from './_guard.mjs'
assertTestDatabase('team-e2e.mjs')
// ─────────────────────────────────────────────────────────────
// HTTP END-TO-END TESTS
//
// Exercises the running Next.js server over real HTTP: registration,
// team signup/sign-in, single-manager enforcement, tenant isolation,
// member-only message access, sender identity, disappearing messages,
// account deletion and team session revocation.
//
// Usage:
//   BASE_URL=http://127.0.0.1:3100 node tests/team-e2e.mjs
// The server must point at a migrated PostgreSQL database.
// ─────────────────────────────────────────────────────────────
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3100'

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
function eq(name, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) ok(name)
  else bad(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}
function truthy(name, value, detail = '') {
  if (value) ok(name)
  else bad(name, detail || 'expected a truthy value')
}

/** Minimal cookie jar per simulated client. */
function client() {
  const jar = new Map()
  return {
    jar,
    async call(path, { method = 'GET', body, headers = {} } = {}) {
      const h = { ...headers }
      if (body !== undefined) h['content-type'] = 'application/json'
      if (jar.size > 0) h.cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers: h,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
      })
      const setCookies = res.headers.getSetCookie?.() ?? []
      for (const cookie of setCookies) {
        const [pair] = cookie.split(';')
        const index = pair.indexOf('=')
        const name = pair.slice(0, index)
        const value = pair.slice(index + 1)
        if (value === '') jar.delete(name)
        else jar.set(name, value)
      }
      const text = await res.text()
      let data = null
      try {
        data = text ? JSON.parse(text) : null
      } catch {
        data = text
      }
      return { status: res.status, data, headers: res.headers }
    },
  }
}

const b64 = (seed) => Buffer.from(seed).toString('base64')
const jwk = (seed) => ({ kty: 'EC', crv: 'P-256', x: b64(`${seed}-x`), y: b64(`${seed}-y`) })

let sequence = 0
const unique = (prefix) => `${prefix}${Date.now().toString(36)}${sequence++}`.slice(0, 24)

async function registerConsumer(username) {
  const c = client()
  const res = await c.call('/api/auth/register', {
    method: 'POST',
    body: {
      username,
      password: 'correct horse battery staple',
      displayName: username,
      publicIdentityKey: jwk(username),
      signingPublicKey: jwk(`${username}-sig`),
      vaultBlob: b64(`${username}-vault`),
      vaultSalt: b64(`${username}-salt`),
      deviceToken: `dev-${username}`,
    },
  })
  return { client: c, res, id: res.data?.user?.id }
}

async function run() {
  console.log(`\nTarget: ${BASE}\n`)

  console.log('[0] health')
  {
    const c = client()
    const res = await c.call('/api/health')
    eq('health returns 200', res.status, 200)
    eq('health reports ok', res.data?.status, 'ok')
    truthy('health reports database ok', res.data?.checks?.database === 'ok')
  }

  console.log('\n[1] team signup creates the single manager')
  const slugA = unique('acme').replace(/[^a-z0-9-]/g, '')
  const managerHandleA = 'alex'
  const manager = client()
  const signupA = await manager.call('/api/team/auth/signup', {
    method: 'POST',
    body: {
      teamName: 'Acme Workspace',
      slug: slugA,
      username: managerHandleA,
      displayName: 'Alex Manager',
      password: 'manager-password-123',
    },
  })
  eq('signup returns 200', signupA.status, 200)
  eq('creator is MANAGER', signupA.data?.member?.role, 'MANAGER')
  eq('team slug echoed', signupA.data?.team?.slug, slugA)
  truthy('team session cookie set', manager.jar.has('ucxp_team_session'))

  const meA = await manager.call('/api/team/me')
  eq('manager /me works', meA.status, 200)
  eq('manager /me handle', meA.data?.member?.handle, `${managerHandleA}@${slugA}`)

  console.log('\n[2] provisioning + approval flow')
  const provision = await manager.call('/api/team/members', {
    method: 'POST',
    body: { username: 'sam', displayName: 'Sam Member' },
  })
  eq('provision returns 200', provision.status, 200)
  eq('new member is INVITED', provision.data?.member?.status, 'INVITED')
  truthy('temporary password returned once', typeof provision.data?.temporaryPassword === 'string')
  const tempPassword = provision.data?.temporaryPassword
  const samId = provision.data?.member?.id

  const sam = client()
  const earlySignin = await sam.call('/api/team/auth/signin', {
    method: 'POST',
    body: { handle: `sam@${slugA}`, password: tempPassword },
  })
  eq('invited member cannot sign in yet', earlySignin.status, 403)

  const approve = await manager.call(`/api/team/members/${samId}`, {
    method: 'PATCH',
    body: { status: 'ACTIVE' },
  })
  eq('approval returns 200', approve.status, 200)
  eq('member is ACTIVE', approve.data?.member?.status, 'ACTIVE')

  const samSignin = await sam.call('/api/team/auth/signin', {
    method: 'POST',
    body: { handle: `sam@${slugA}`, password: tempPassword },
  })
  eq('approved member signs in', samSignin.status, 200)
  eq('member role is MEMBER', samSignin.data?.member?.role, 'MEMBER')
  eq('member must rotate credential', samSignin.data?.mustChangePassword, true)

  const wrongPassword = await client().call('/api/team/auth/signin', {
    method: 'POST',
    body: { handle: `sam@${slugA}`, password: 'definitely-wrong' },
  })
  eq('wrong team password is 401', wrongPassword.status, 401)

  console.log('\n[3] single-manager enforcement at the API layer')
  const memberRoster = await sam.call('/api/team/members')
  eq('member cannot list the roster', memberRoster.status, 403)
  const memberProvision = await sam.call('/api/team/members', {
    method: 'POST',
    body: { username: 'sneaky' },
  })
  eq('member cannot provision members', memberProvision.status, 403)
  const memberSettings = await sam.call('/api/team/settings', {
    method: 'PATCH',
    body: { messageRetentionDays: 1 },
  })
  eq('member cannot change settings', memberSettings.status, 403)
  const memberTransfer = await sam.call('/api/team/transfer', {
    method: 'POST',
    body: { memberId: samId },
  })
  eq('member cannot take ownership', memberTransfer.status, 403)
  const managerSelfDemote = await manager.call(`/api/team/members/${signupA.data.member.id}`, {
    method: 'PATCH',
    body: { status: 'SUSPENDED' },
  })
  eq('manager cannot suspend themselves', managerSelfDemote.status, 403)
  const managerDelete = await manager.call(`/api/team/members/${signupA.data.member.id}`, {
    method: 'DELETE',
  })
  eq('manager cannot delete themselves', managerDelete.status, 403)

  console.log('\n[4] channels and member-only messages')
  const channel = await manager.call('/api/team/conversations', {
    method: 'POST',
    body: { name: 'general', topic: 'Team-wide' },
  })
  eq('manager creates a channel', channel.status, 200)
  const channelId = channel.data?.conversation?.id

  const samChannel = await sam.call('/api/team/conversations')
  eq('member sees only channels they belong to', samChannel.data?.conversations?.length, 0)

  const deniedRead = await sam.call(`/api/team/conversations/${channelId}/messages`)
  eq('non-member cannot read channel messages', deniedRead.status, 403)

  const addSam = await manager.call(`/api/team/conversations/${channelId}/members`, {
    method: 'POST',
    body: { memberId: samId },
  })
  eq('manager adds the member to the channel', addSam.status, 200)

  const memberAdd = await sam.call(`/api/team/conversations/${channelId}/members`, {
    method: 'POST',
    body: { memberId: signupA.data.member.id },
  })
  eq('member cannot add participants', memberAdd.status, 403)

  const samSend = await sam.call(`/api/team/conversations/${channelId}/messages`, {
    method: 'POST',
    body: { body: 'hello team', senderId: signupA.data.member.id },
  })
  eq('member can post in their channel', samSend.status, 200)
  eq('sender identity comes from the session, not the body', samSend.data?.message?.senderId, samId)
  eq('body is stored and returned', samSend.data?.message?.body, 'hello team')

  const managerRead = await manager.call(`/api/team/conversations/${channelId}/messages`)
  eq('manager reads the channel', managerRead.status, 200)
  eq('manager sees exactly one message', managerRead.data?.messages?.length, 1)
  eq('message author is the member', managerRead.data?.messages?.[0]?.senderId, samId)

  const samDeleteManagers = await sam.call(`/api/team/conversations/${channelId}/messages/nonexistent`, {
    method: 'DELETE',
  })
  eq('deleting an unknown message is 404', samDeleteManagers.status, 404)

  console.log('\n[5] disappearing messages')
  const ttlSend = await manager.call(`/api/team/conversations/${channelId}/messages`, {
    method: 'POST',
    body: { body: 'this burns', ttlSeconds: 5 },
  })
  eq('TTL message accepted', ttlSend.status, 200)
  eq('TTL echoed', ttlSend.data?.message?.ttlSeconds, 5)
  truthy('expiry timestamp set', !!ttlSend.data?.message?.expiresAt)
  const tooShort = await manager.call(`/api/team/conversations/${channelId}/messages`, {
    method: 'POST',
    body: { body: 'nope', ttlSeconds: 1 },
  })
  eq('TTL below the 5s floor is rejected', tooShort.status, 400)

  console.log('\n[6] tenant isolation between teams')
  const slugB = unique('globex').replace(/[^a-z0-9-]/g, '')
  const other = client()
  const signupB = await other.call('/api/team/auth/signup', {
    method: 'POST',
    body: {
      teamName: 'Globex',
      slug: slugB,
      username: 'manager',
      displayName: 'Globex Manager',
      password: 'globex-password-123',
    },
  })
  eq('second team created', signupB.status, 200)
  const crossRead = await other.call(`/api/team/conversations/${channelId}/messages`)
  eq('other team cannot read this channel', crossRead.status, 404)
  const crossWrite = await other.call(`/api/team/conversations/${channelId}/messages`, {
    method: 'POST',
    body: { body: 'intrusion' },
  })
  eq('other team cannot post to this channel', crossWrite.status, 404)
  const crossRoster = await other.call(`/api/team/members/${samId}`, {
    method: 'PATCH',
    body: { status: 'SUSPENDED' },
  })
  eq('other team cannot manage this team member', crossRoster.status, 404)

  console.log('\n[7] consumer accounts, isolation and deletion')
  const userA = await registerConsumer(unique('usera'))
  const userB = await registerConsumer(unique('userb'))
  const userC = await registerConsumer(unique('userc'))
  eq('consumer A registered', userA.res.status, 200)
  eq('consumer B registered', userB.res.status, 200)
  eq('consumer C registered', userC.res.status, 200)

  const conv = await userA.client.call('/api/conversations', {
    method: 'POST',
    body: { type: 'DIRECT', userIds: [userB.id] },
  })
  eq('A creates a direct conversation with B', conv.status, 200)
  const convId = conv.data?.conversation?.id

  const sent = await userA.client.call(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: { kind: 'TEXT', ciphertext: b64('cipher-a'), iv: b64('iv-a') },
  })
  eq('A sends a message', sent.status, 200)
  eq('A is the sender', sent.data?.message?.senderId, userA.id)

  const outsiderRead = await userC.client.call(`/api/conversations/${convId}/messages`)
  eq('C cannot read A/B messages', outsiderRead.status, 404)

  const outsiderWrite = await userC.client.call(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: { kind: 'TEXT', ciphertext: b64('cipher-c'), iv: b64('iv-c') },
  })
  eq('C cannot write into A/B conversation', outsiderWrite.status, 404)

  const bReads = await userB.client.call(`/api/conversations/${convId}/messages`)
  eq('B reads the conversation', bReads.status, 200)
  eq('B sees one message', bReads.data?.messages?.length, 1)

  const bSends = await userB.client.call(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: { kind: 'TEXT', ciphertext: b64('cipher-b'), iv: b64('iv-b'), senderId: userA.id },
  })
  eq('B can reply', bSends.status, 200)
  eq('B cannot post as A', bSends.data?.message?.senderId, userB.id)

  const sessions = await userA.client.call('/api/sessions')
  eq('A can list own sessions', sessions.status, 200)
  truthy('A has at least one session', Array.isArray(sessions.data) && sessions.data.length >= 1)

  const deleteA = await userA.client.call('/api/account', {
    method: 'DELETE',
    body: { password: 'correct horse battery staple' },
  })
  eq('A deletes their account', deleteA.status, 200)
  const afterDelete = await userA.client.call('/api/auth/me')
  eq('deleted account session is dead', afterDelete.status, 401)
  const loginA = await client().call('/api/auth/login', {
    method: 'POST',
    body: { username: userA.res.data.user.username, password: 'correct horse battery staple' },
  })
  eq('deleted account cannot log in', loginA.status, 401)

  console.log('\n[8] team session revocation')
  const signout = await sam.call('/api/team/auth/signout', { method: 'POST' })
  eq('member signs out', signout.status, 200)
  const afterSignout = await sam.call('/api/team/me')
  eq('revoked team session is rejected', afterSignout.status, 401)
  const suspended = await manager.call(`/api/team/members/${samId}`, {
    method: 'PATCH',
    body: { status: 'SUSPENDED' },
  })
  eq('manager suspends the member', suspended.status, 200)
  const samSigninSuspended = await client().call('/api/team/auth/signin', {
    method: 'POST',
    body: { handle: `sam@${slugA}`, password: tempPassword },
  })
  eq('suspended member cannot sign in', samSigninSuspended.status, 403)

  console.log('\n[9] public pages')
  for (const [path, marker] of [
    ['/', 'Isolated teams'],
    ['/about', 'About UCXP Messenger'],
    ['/privacy', 'Privacy Policy'],
    ['/terms', 'Terms of Service'],
    ['/team/signin', 'Sign in for Teams'],
    ['/team/signup', 'Create a team workspace'],
    ['/team/console', 'Loading manager console'],
    ['/team/chat', 'Loading team workspace'],
  ]) {
    const res = await client().call(path)
    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data)
    if (res.status === 200 && body.includes(marker)) ok(`GET ${path} renders`)
    else bad(`GET ${path} renders`, `status ${res.status}, marker "${marker}" ${body.includes(marker) ? 'found' : 'missing'}`)
  }
  {
    const res = await client().call('/app')
    eq('/app redirects to /chat', res.status, 307)
  }
}

try {
  await run()
} catch (err) {
  failed += 1
  failures.push(`fatal: ${err?.message ?? err}`)
  console.error('\nFATAL:', err)
}

console.log(`\nHTTP e2e: ${passed} passed, ${failed} failed`)
if (failed > 0) {
  console.log(failures.map((f) => ` - ${f}`).join('\n'))
  process.exit(1)
}
