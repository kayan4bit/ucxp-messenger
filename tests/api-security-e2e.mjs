// ─────────────────────────────────────────────────────────────
// API-level security checks against a RUNNING instance.
//
//   BASE_URL=http://127.0.0.1:7860 node tests/api-security-e2e.mjs
//
// Proves, against real PostgreSQL rows (no mocks):
//   1. registration creates User + Profile + Session
//   2. a non-member cannot read another user's conversation or messages
//   3. a member can post as themselves; the sender id comes from the session
//   4. account deletion removes the linked rows and kills the session
//   5. team workspaces are isolated from consumer accounts, and a plain
//      team member cannot use manager-only endpoints
//   6. the publishable (anon) key cannot read any table through PostgREST
//
// Creates throwaway accounts tagged with a run id; safe to re-run.
// ─────────────────────────────────────────────────────────────
import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { assertTestDatabase } from './_guard.mjs'
assertTestDatabase('api-security-e2e.mjs')


const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:7860'
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const PUBLISHABLE = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
const RUN = Math.random().toString(36).slice(2, 8)

let pass = 0
let fail = 0
let skipped = 0
function skip(name, why) {
  skipped++
  console.log(`  skip ${name} — ${why}`)
}

function check(name, ok, detail = '') {
  if (ok) {
    pass++
    console.log(`  ok   ${name}`)
  } else {
    fail++
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

async function db() {
  const raw = process.env.DIRECT_URL ?? process.env.DATABASE_URL
  if (!raw || !/^postgres(ql)?:\/\//.test(raw)) return null // file store: rows are asserted over HTTP instead
  let pg
  try {
    ;({ default: pg } = await import('pg'))
  } catch {
    return null
  }
  const url = new URL(raw)
  const host = url.hostname
  const isSupabase =
    host.endsWith('.pooler.supabase.com') ||
    host.endsWith('.supabase.co') ||
    host.endsWith('.supabase.com')
  // pg-connection-string discards an explicit ssl object when a
  // connectionString is present, and treats sslmode=require as verify-full —
  // so pass explicit pool params with the bundled public Supabase CA.
  // A local Postgres has no TLS listener at all, so "no sslmode given" must
  // not mean "force TLS" — that failed the suite against a throwaway database.
  const isLocal = /(^|@|\/\/)(localhost|127\.0\.0\.1|::1)[:/]/.test(raw)
  let ssl = /sslmode=disable/.test(raw) || isLocal ? false : { rejectUnauthorized: false }
  if (isSupabase) {
    try {
      const ca = readFileSync(path.join(process.cwd(), 'certs', 'supabase-ca-2021.pem'), 'utf8')
      ssl = { ca, rejectUnauthorized: true }
    } catch {
      /* keep the non-verifying fallback */
    }
  }
  const client = new pg.Client({
    host,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, '') || 'postgres'),
    ssl,
    connectionTimeoutMillis: 15_000,
  })
  await client.connect()
  return client
}

function jar() {
  return { cookie: '' }
}
function absorb(j, res) {
  const raw = res.headers.getSetCookie?.() ?? []
  if (raw.length) {
    j.cookie = raw.map((c) => c.split(';')[0]).join('; ')
  }
}
async function call(j, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'content-type': 'application/json',
      origin: BASE,
      ...(j.cookie ? { cookie: j.cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  })
  absorb(j, res)
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json, text }
}

function keypair() {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return publicKey.export({ format: 'jwk' })
}

async function register(tag) {
  const j = jar()
  const username = `${tag}${RUN}`
  const res = await call(j, 'POST', '/api/auth/register', {
    username,
    password: 'AuditPass2026!',
    displayName: `Audit ${tag}`,
    deviceToken: `audit-${tag}-${RUN}`,
    publicIdentityKey: keypair(),
    signingPublicKey: keypair(),
    vaultBlob: 'audit-vault-blob',
    vaultSalt: 'audit-vault-salt',
  })
  return { j, username, res }
}

console.log(`\nAPI security checks against ${BASE} (run ${RUN})\n`)

// ── 1. registration ──────────────────────────────────────────
const A = await register('aa')
const B = await register('bb')
const C = await register('cc')
check('register A', A.res.status === 200 || A.res.status === 201, `status ${A.res.status} ${A.res.text.slice(0, 80)}`)
check('register B', B.res.status === 200 || B.res.status === 201, `status ${B.res.status}`)
check('register C', C.res.status === 200 || C.res.status === 201, `status ${C.res.status}`)

const meA = await call(A.j, 'GET', '/api/auth/me')
check('A session resolves', meA.status === 200 && !!meA.json?.user?.id, `status ${meA.status}`)
const conn = await db()
const rowCount = async (sql, params) => (conn ? (await conn.query(sql, params)).rowCount : null)
const aIdRow = meA.json?.user?.id
const profileRows = await rowCount('select id from "Profile" where id = $1', [aIdRow])
if (profileRows === null) skip('registration created the linked Profile row', 'no SQL access on this provider')
else check('registration created the linked Profile row', profileRows === 1, `rows ${profileRows}`)

// ── 2. direct conversation + member-only access ──────────────
const bId = (await call(B.j, 'GET', '/api/auth/me')).json?.user?.id
const conv = await call(A.j, 'POST', '/api/conversations', { type: 'DIRECT', userIds: [bId] })
const convId = conv.json?.conversation?.id
check('A creates direct chat with B', conv.status === 200 && !!convId, `status ${conv.status}`)

const cRead = await call(C.j, 'GET', `/api/conversations/${convId}`)
check('outsider cannot read the conversation', cRead.status === 403 || cRead.status === 404, `status ${cRead.status}`)
const cMsgs = await call(C.j, 'GET', `/api/conversations/${convId}/messages`)
check('outsider cannot list its messages', cMsgs.status === 403 || cMsgs.status === 404, `status ${cMsgs.status}`)
const cPost = await call(C.j, 'POST', `/api/conversations/${convId}/messages`, {
  kind: 'TEXT',
  ciphertext: 'AAAA',
  iv: 'BBBB',
})
check('outsider cannot post into it', cPost.status === 403 || cPost.status === 404, `status ${cPost.status}`)
const cAdd = await call(C.j, 'POST', `/api/conversations/${convId}/members`, { userId: bId })
check('outsider cannot add participants', cAdd.status === 403 || cAdd.status === 404 || cAdd.status === 405, `status ${cAdd.status}`)

// ── 3. sender identity comes from the session ───────────────
const sent = await call(A.j, 'POST', `/api/conversations/${convId}/messages`, {
  kind: 'TEXT',
  ciphertext: 'YXVkaXQtY2lwaGVydGV4dA==',
  iv: 'YXVkaXQtaXY=',
  signature: 'YXVkaXQtc2ln',
})
check('member can post', sent.status === 200 || sent.status === 201, `status ${sent.status} ${sent.text.slice(0, 90)}`)
const aId = meA.json?.user?.id
check('server records A as the sender', sent.json?.message?.senderId === aId, `senderId ${sent.json?.message?.senderId}`)
const spoof = await call(A.j, 'POST', `/api/conversations/${convId}/messages`, {
  kind: 'TEXT',
  ciphertext: 'YXVkaXQ=',
  iv: 'YXVkaXQ=',
  senderId: bId,
})
check('a client cannot claim another sender', spoof.json?.message?.senderId !== bId, 'senderId was taken from the body')

const bMsgs = await call(B.j, 'GET', `/api/conversations/${convId}/messages`)
const seenByB = (bMsgs.json?.messages ?? []).some((m) => m.id === sent.json?.message?.id)
check('B (member) can read the message', seenByB, `status ${bMsgs.status}`)

// ── 4. account deletion ─────────────────────────────────────
const cId = (await call(C.j, 'GET', '/api/auth/me')).json?.user?.id
const del = await call(C.j, 'DELETE', '/api/account', { password: 'AuditPass2026!' })
check('C deletes their account', del.status === 200 || del.status === 204, `status ${del.status} ${del.text.slice(0, 90)}`)
for (const [label, sql, params] of [
  ['User', 'select id from "User" where id = $1', [cId]],
  ['Profile', 'select id from "Profile" where id = $1', [cId]],
  ['sessions', 'select id from "Session" where "userId" = $1', [cId]],
]) {
  const n = await rowCount(sql, params)
  if (n === null) skip(`deletion removed the ${label}`, 'no SQL access on this provider')
  else check(`deletion removed the ${label}`, n === 0, `rows ${n}`)
}
const afterDel = await call(C.j, 'GET', '/api/auth/me')
check('C session is dead after deletion', afterDel.status === 401, `status ${afterDel.status}`)
const relogin = await call(jar(), 'POST', '/api/auth/login', {
  username: C.username,
  password: 'AuditPass2026!',
  deviceToken: `audit-cc-${RUN}`,
})
check('deleted handle cannot sign in again', relogin.status === 401 || relogin.status === 403 || relogin.status === 404, `status ${relogin.status}`)

// ── 5. team workspace isolation ─────────────────────────────
const M = jar()
const slug = `audit${RUN}`
const teamSignup = await call(M, 'POST', '/api/team/auth/signup', {
  teamName: `Audit Team ${RUN}`,
  slug,
  username: 'manager',
  displayName: 'Audit Manager',
  password: 'ManagerPass2026!',
})
check('team signup creates the workspace', teamSignup.status === 200 || teamSignup.status === 201, `status ${teamSignup.status} ${teamSignup.text.slice(0, 90)}`)

const teamMe = await call(M, 'GET', '/api/team/me')
check('manager session resolves', teamMe.status === 200, `status ${teamMe.status}`)
const consumerOnTeam = await call(A.j, 'GET', '/api/team/me')
check('consumer session is not a team session', consumerOnTeam.status === 401 || consumerOnTeam.status === 403, `status ${consumerOnTeam.status}`)

const provision = await call(M, 'POST', '/api/team/members', {
  username: 'worker',
  displayName: 'Audit Worker',
  password: 'WorkerPass2026!',
  activate: true,
})
check('manager provisions a member', provision.status === 200 || provision.status === 201, `status ${provision.status} ${provision.text.slice(0, 90)}`)

const W = jar()
const workerLogin = await call(W, 'POST', '/api/team/auth/signin', {
  handle: `worker@${slug}`,
  password: 'WorkerPass2026!',
})
check('member signs in as worker@' + slug, workerLogin.status === 200, `status ${workerLogin.status} ${workerLogin.text.slice(0, 90)}`)

const workerProvisions = await call(W, 'POST', '/api/team/members', {
  username: 'sneaky',
  password: 'SneakyPass2026!',
  activate: true,
})
check('member CANNOT provision accounts', workerProvisions.status === 403, `status ${workerProvisions.status}`)
const workerSettings = await call(W, 'PATCH', '/api/team/settings', { requireMemberApproval: false })
check('member CANNOT change team settings', workerSettings.status === 403, `status ${workerSettings.status}`)
const workerTransfer = await call(W, 'POST', '/api/team/transfer', { memberId: 'x' })
check('member CANNOT transfer ownership', workerTransfer.status === 403, `status ${workerTransfer.status}`)

const teamConvs = await call(W, 'GET', '/api/team/conversations')
check('member can list team channels', teamConvs.status === 200, `status ${teamConvs.status}`)

const otherTeam = await call(A.j, 'GET', `/api/team/conversations`)
check('consumer cannot list team channels', otherTeam.status === 401 || otherTeam.status === 403, `status ${otherTeam.status}`)

// a second team must not see the first team's channels
const M2 = jar()
const slug2 = `audit2${RUN}`
await call(M2, 'POST', '/api/team/auth/signup', {
  teamName: `Audit Team Two ${RUN}`,
  slug: slug2,
  username: 'manager',
  displayName: 'Other Manager',
  password: 'ManagerPass2026!',
})
const m2Convs = await call(M2, 'GET', '/api/team/conversations')
const leaked = (m2Convs.json?.conversations ?? []).some((c) =>
  (teamConvs.json?.conversations ?? []).some((t) => t.id === c.id),
)
check('teams cannot see each other\'s channels', !leaked, 'a channel id appeared in both teams')

// ── 6. RLS through PostgREST with the public key ─────────────
if (SUPABASE_URL && PUBLISHABLE) {
  for (const table of ['User', 'Profile', 'Message', 'Conversation', 'Team', 'TeamMessage']) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=id&limit=1`, {
      headers: { apikey: PUBLISHABLE, authorization: `Bearer ${PUBLISHABLE}` },
    })
    let rows = null
    try {
      rows = await res.json()
    } catch {
      /* ignore */
    }
    const denied = res.status >= 400 || (Array.isArray(rows) && rows.length === 0)
    check(`anon REST cannot read ${table}`, denied, `status ${res.status}`)
  }
} else {
  console.log('  skip anon REST checks (NEXT_PUBLIC_SUPABASE_URL / _PUBLISHABLE_KEY unset)')
}

if (conn) await conn.end()
console.log(`\n${pass} passed, ${fail} failed, ${skipped} skipped\n`)
process.exit(fail === 0 ? 0 : 1)
