// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — 80-round debug pass against a RUNNING instance.
//
//   BASE_URL=http://127.0.0.1:7860 DATABASE_URL=... node tests/debug-80.mjs
//
// Eleven groups, every check hits the real server and the real database:
//   [1]  public pages                 [2]  gated surfaces
//   [3]  static, SEO, PWA             [4]  health and API contracts
//   [5]  brand assets                 [6]  response headers
//   [7]  personal auth lifecycle      [8]  conversations and messages
//   [9]  team surface guards          [10] account deletion
//   [11] schema and database integrity
//
// Team deep flows (manager provisioning, approval, transfer) live in
// tests/team-e2e.mjs; this pass proves the surfaces refuse anonymous callers and
// that a personal session cannot reach team endpoints at all.
// ─────────────────────────────────────────────────────────────
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { assertTestDatabase } from './_guard.mjs'
assertTestDatabase('debug-80.mjs')


const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:7860'
const ROOT = path.resolve(import.meta.dirname, '..')
const RUN = Math.random().toString(36).slice(2, 8)

let pass = 0
const failures = []
function eq(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) {
    pass++
    console.log(`  ok   ${name}`)
  } else {
    failures.push(name)
    console.log(`  FAIL ${name} — got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`)
  }
}
function ok(name, condition, detail = '') {
  if (condition) {
    pass++
    console.log(`  ok   ${name}`)
  } else {
    failures.push(name)
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function client() {
  let cookie = ''
  return {
    get cookie() {
      return cookie
    },
    async call(pathname, init = {}) {
      const headers = { ...(init.headers ?? {}) }
      if (init.body) headers['content-type'] = 'application/json'
      if (cookie) headers.cookie = cookie
      const res = await fetch(BASE + pathname, {
        ...init,
        headers,
        body: init.body ? JSON.stringify(init.body) : undefined,
        redirect: 'manual',
      })
      const setCookie = res.headers.getSetCookie?.() ?? []
      for (const raw of setCookie) {
        const pair = raw.split(';')[0]
        const [name] = pair.split('=')
        if (/erkama_session/.test(name)) cookie = pair
      }
      const text = await res.text()
      let data = null
      try {
        data = text ? JSON.parse(text) : null
      } catch {
        data = text
      }
      return { status: res.status, data, headers: res.headers, text }
    },
  }
}

const b64 = (seed) => Buffer.from(seed).toString('base64')
const jwk = (seed) => ({ kty: 'EC', crv: 'P-256', x: b64(`${seed}-x`), y: b64(`${seed}-y`) })
let seq = 0
const unique = (prefix) => `${prefix}${Date.now().toString(36)}${seq++}`.slice(0, 24)

async function register(username) {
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
  return { c, res, id: res.data?.user?.id }
}

const db = new pg.Client({
  connectionString: process.env.DIRECT_URL || process.env.DATABASE_URL,
})

const created = []

async function run() {
  await db.connect()
  console.log(`\nTarget: ${BASE}\n`)

  // ── [1] public pages ──────────────────────────────────────
  console.log('[1] public pages')
  const publicPages = [
    '/',
    '/signin',
    '/signup',
    '/team/signin',
    '/team/signup',
    '/about',
    '/privacy',
    '/terms',
    '/security',
    '/status',
    '/investors',
    '/press',
    '/changelog',
    '/why',
  ]
  for (const page of publicPages) {
    const res = await fetch(BASE + page, { redirect: 'manual' })
    eq(`GET ${page}`, res.status, 200)
  }

  // ── [2] gated surfaces ────────────────────────────────────
  console.log('\n[2] gated surfaces')
  for (const page of ['/chat', '/app']) {
    const res = await fetch(BASE + page, { redirect: 'manual' })
    const location = res.headers.get('location') ?? ''
    ok(`GET ${page} redirects anonymous`, res.status === 307 || res.status === 302, `status ${res.status}`)
    ok(`GET ${page} points at sign-in`, /signin/.test(location), location)
  }

  // ── [3] static, SEO, PWA ──────────────────────────────────
  console.log('\n[3] static, SEO, PWA')
  const robots = await fetch(BASE + '/robots.txt')
  eq('robots.txt', robots.status, 200)
  ok('robots.txt names the sitemap', /sitemap/i.test(await robots.text()))

  const sitemap = await fetch(BASE + '/sitemap.xml')
  const sitemapXml = await sitemap.text()
  eq('sitemap.xml', sitemap.status, 200)
  ok('sitemap lists the legal pages', /\/privacy/.test(sitemapXml) && /\/terms/.test(sitemapXml))

  const manifest = await fetch(BASE + '/manifest.webmanifest')
  eq('manifest', manifest.status, 200)
  ok('manifest has a name', /"name"/.test(await manifest.text()))

  const notFound = await fetch(BASE + '/no-such-page-' + RUN, { redirect: 'manual' })
  eq('unknown page answers 404', notFound.status, 404)

  // ── [4] health and API contracts ──────────────────────────
  console.log('\n[4] health and API contracts')
  const started = Date.now()
  const health = await fetch(BASE + '/api/health')
  const healthMs = Date.now() - started
  const healthJson = await health.json()
  eq('health status 200', health.status, 200)
  eq('health reports ok', healthJson.status, 'ok')
  eq('health reports database ok', healthJson.checks?.database, 'ok')
  eq('health is not cacheable', health.headers.get('cache-control'), 'no-store')
  ok('health answers inside 2s', healthMs < 2000, `${healthMs}ms`)
  ok('health never echoes a secret', !/postgres(ql)?:\/\/[^"]*:[^"]*@|sb_secret|service_role/i.test(JSON.stringify(healthJson)))

  const unknownApi = await fetch(BASE + '/api/definitely-not-a-route-' + RUN)
  eq('unknown API answers 404', unknownApi.status, 404)
  ok('unknown API answers JSON', /json/.test(unknownApi.headers.get('content-type') ?? ''))

  const wrongMethod = await fetch(BASE + '/api/health', { method: 'DELETE' })
  ok('health rejects DELETE', wrongMethod.status >= 400 && wrongMethod.status < 500, `status ${wrongMethod.status}`)

  // ── [5] brand assets ──────────────────────────────────────
  console.log('\n[5] brand assets')
  for (const asset of ['/brand/mark.svg', '/brand/wordmark.svg', '/brand/lockup-team.svg']) {
    const res = await fetch(BASE + asset)
    eq(`asset ${asset}`, res.status, 200)
  }
  const og = await fetch(BASE + '/opengraph-image')
  eq('generated social card', og.status, 200)
  const icon = await fetch(BASE + '/icon.svg')
  eq('icon.svg served', icon.status, 200)

  // ── [6] response headers ──────────────────────────────────
  console.log('\n[6] response headers')
  const home = await fetch(BASE + '/')
  const headers = home.headers
  eq('x-content-type-options', headers.get('x-content-type-options'), 'nosniff')
  ok('referrer-policy present', !!headers.get('referrer-policy'))
  ok('frame protection present', !!(headers.get('x-frame-options') || /frame-ancestors/.test(headers.get('content-security-policy') ?? '')))
  ok('permissions-policy present', !!headers.get('permissions-policy'))
  ok('x-powered-by hidden', !headers.get('x-powered-by'))

  // ── [7] personal auth lifecycle ───────────────────────────
  console.log('\n[7] personal auth lifecycle')
  const aliceName = unique('alice')
  const alice = await register(aliceName)
  created.push(alice.id)
  eq('register returns 200', alice.res.status, 200)
  ok('register returns a user id', typeof alice.id === 'string' && alice.id.length > 5)

  const duplicate = await register(aliceName)
  ok('duplicate username refused', duplicate.res.status >= 400 && duplicate.res.status < 500, `status ${duplicate.res.status}`)

  const setCookieHeader = alice.res.headers.getSetCookie?.() ?? []
  const sessionCookie = setCookieHeader.find((c) => /erkama_session=/.test(c)) ?? ''
  ok('session cookie is HttpOnly', /httponly/i.test(sessionCookie))
  ok('session cookie is SameSite', /samesite/i.test(sessionCookie))

  const me = await alice.c.call('/api/auth/me')
  eq('me returns 200 with the session', me.status, 200)
  eq('me returns the same id', me.data?.user?.id, alice.id)

  const anonymousMe = await client().call('/api/auth/me')
  eq('me without a session is 401', anonymousMe.status, 401)

  const wrongPassword = await client().call('/api/auth/login', {
    method: 'POST',
    body: { username: aliceName, password: 'not-the-password' },
  })
  eq('wrong password is refused', wrongPassword.status, 401)

  const weak = await client().call('/api/auth/register', {
    method: 'POST',
    body: { username: unique('weak'), password: 'short' },
  })
  ok('weak password refused', weak.status >= 400 && weak.status < 500, `status ${weak.status}`)

  const relogin = client()
  const login = await relogin.call('/api/auth/login', {
    method: 'POST',
    body: { username: aliceName, password: 'correct horse battery staple' },
  })
  eq('login succeeds with the right password', login.status, 200)

  const afterLogin = await relogin.call('/api/auth/me')
  eq('login session works', afterLogin.status, 200)

  // ── [8] conversations and messages ────────────────────────
  console.log('\n[8] conversations and messages')
  const bob = await register(unique('bob'))
  const carol = await register(unique('carol'))
  created.push(bob.id, carol.id)

  const conv = await alice.c.call('/api/conversations', {
    method: 'POST',
    body: { type: 'DIRECT', userIds: [bob.id] },
  })
  eq('create conversation', conv.status, 200)
  const convId = conv.data?.conversation?.id
  ok('conversation has an id', typeof convId === 'string')

  const cipher = (seed) => Buffer.from(seed.repeat(4)).toString('base64')
  const send = await alice.c.call(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: { kind: 'TEXT', ciphertext: cipher(`hello-bob-${RUN}`), iv: cipher(`iv${RUN}`), clientMessageId: `m-${RUN}-1` },
  })
  eq('send message', send.status, 200)
  eq('sender is the caller', send.data?.message?.senderId ?? send.data?.senderId, alice.id)

  const bobReads = await bob.c.call(`/api/conversations/${convId}/messages`)
  eq('member reads messages', bobReads.status, 200)
  const bodies = JSON.stringify(bobReads.data)
  ok('member sees the ciphertext the sender wrote', bodies.includes(cipher(`hello-bob-${RUN}`)))
  ok('the server stores no plaintext', !/hello bob/.test(bodies))

  const carolReads = await carol.c.call(`/api/conversations/${convId}`)
  ok('non-member cannot read the conversation', carolReads.status === 404 || carolReads.status === 403, `status ${carolReads.status}`)

  const carolMessages = await carol.c.call(`/api/conversations/${convId}/messages`)
  ok('non-member cannot read messages', carolMessages.status === 404 || carolMessages.status === 403, `status ${carolMessages.status}`)

  const carolPost = await carol.c.call(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: { kind: 'TEXT', ciphertext: cipher('intruder'), iv: cipher('intruder-iv') },
  })
  ok('non-member cannot post', carolPost.status === 404 || carolPost.status === 403, `status ${carolPost.status}`)

  const carolAdd = await carol.c.call(`/api/conversations/${convId}/members`, {
    method: 'POST',
    body: { userId: carol.id },
  })
  ok('non-member cannot add participants', carolAdd.status === 404 || carolAdd.status === 403, `status ${carolAdd.status}`)

  const spoof = await alice.c.call(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: { kind: 'TEXT', ciphertext: cipher('spoofed'), iv: cipher('spoof-iv'), senderId: bob.id },
  })
  const spoofSender = spoof.data?.message?.senderId ?? spoof.data?.senderId
  ok('sender identity cannot be spoofed', spoof.status !== 200 || spoofSender === alice.id, `status ${spoof.status} sender ${spoofSender}`)

  const aliceList = await alice.c.call('/api/conversations')
  ok('alice lists her conversation', aliceList.status === 200 && JSON.stringify(aliceList.data).includes(convId))
  const carolList = await carol.c.call('/api/conversations')
  ok('carol does not see it', carolList.status === 200 && !JSON.stringify(carolList.data).includes(convId))

  const ttlSend = await alice.c.call(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: { kind: 'TEXT', ciphertext: cipher('burn'), iv: cipher('burn-iv'), ttlSeconds: 60, clientMessageId: `m-${RUN}-2` },
  })
  const ttlMessage = ttlSend.data?.message
  ok('disappearing message records an expiry', ttlSend.status === 200 && !!(ttlMessage?.expiresAt || ttlMessage?.ttlSeconds), JSON.stringify(ttlMessage ?? {}).slice(0, 80))

  // ── [9] team surface guards ───────────────────────────────
  console.log('\n[9] team surface guards')
  const anon = client()
  for (const pathname of ['/api/team/me', '/api/team/members', '/api/team/conversations']) {
    const res = await anon.call(pathname)
    ok(`${pathname} refuses anonymous callers`, res.status === 401 || res.status === 403, `status ${res.status}`)
  }
  const anonSettings = await anon.call('/api/team/settings', { method: 'PATCH', body: { retentionDays: 1 } })
  ok('/api/team/settings refuses anonymous writes', anonSettings.status === 401 || anonSettings.status === 403, `status ${anonSettings.status}`)
  const personalOnTeam = await alice.c.call('/api/team/me')
  ok('a personal session cannot use team endpoints', personalOnTeam.status === 401 || personalOnTeam.status === 403, `status ${personalOnTeam.status}`)

  const teamSignin = await fetch(BASE + '/team/signin')
  const teamSigninHtml = await teamSignin.text()
  ok('team sign-in explains the handle format', /@/.test(teamSigninHtml) && /team/i.test(teamSigninHtml))

  // ── [10] account deletion ─────────────────────────────────
  console.log('\n[10] account deletion')
  const doomed = await register(unique('doomed'))
  created.push(doomed.id)
  const noPassword = await doomed.c.call('/api/account', { method: 'DELETE' })
  ok('deletion requires re-authentication', noPassword.status >= 400 && noPassword.status < 500, `status ${noPassword.status}`)
  const del = await doomed.c.call('/api/account', {
    method: 'DELETE',
    body: { password: 'correct horse battery staple' },
  })
  eq('delete account', del.status, 200)
  const afterDelete = await doomed.c.call('/api/auth/me')
  eq('session dies with the account', afterDelete.status, 401)
  const row = await db.query('SELECT count(*)::int AS c FROM public."User" WHERE id = $1', [doomed.id])
  eq('user row is gone', row.rows[0].c, 0)

  // ── [11] schema and database integrity ────────────────────
  console.log('\n[11] schema and database integrity')
  const migrationDirs = readdirSync(path.join(ROOT, 'prisma', 'migrations'), { withFileTypes: true })
    .filter((d) => d.isDirectory()).length
  const applied = await db.query(
    `SELECT count(*)::int AS c FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
  )
  eq('every migration directory is applied', applied.rows[0].c, migrationDirs)

  ok('no stray schema SQL outside prisma/migrations', !existsSync(path.join(ROOT, 'supabase', 'migrations')))
  ok('no ad-hoc schema dump in .zscripts', !existsSync(path.join(ROOT, '.zscripts', '_full-schema.sql')))

  const rlsOff = await db.query(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`,
  )
  eq('RLS is on for every public table', rlsOff.rows.map((r) => r.relname), [])

  // A table is safe if it has a policy, or if no client role holds a grant at
  // all (RLS on with no grants is a deny, not an opening).
  const noPolicy = await db.query(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'
       AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)
       AND EXISTS (
         SELECT 1 FROM information_schema.role_table_grants g
         WHERE g.table_schema = 'public' AND g.table_name = c.relname
           AND g.grantee IN ('anon', 'authenticated'))
     ORDER BY 1`,
  )
  eq('every client-reachable table has a policy', noPolicy.rows.map((r) => r.relname), [])

  const anonGrants = await db.query(
    `SELECT count(*)::int AS c FROM information_schema.role_table_grants
     WHERE table_schema = 'public' AND grantee = 'anon'`,
  )
  eq('anon holds no table grants', anonGrants.rows[0].c, 0)

  const hashGrants = await db.query(
    `SELECT count(*)::int AS c FROM information_schema.column_privileges
     WHERE table_schema = 'public' AND table_name = 'User' AND column_name = 'passwordHash'
       AND grantee IN ('anon', 'authenticated')`,
  )
  eq('passwordHash is not client-readable', hashGrants.rows[0].c, 0)

  const uniq = await db.query(
    `SELECT count(*)::int AS c FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'User' AND indexdef ILIKE '%unique%' AND indexdef ILIKE '%username%'`,
  )
  ok('username is uniquely indexed', uniq.rows[0].c >= 1)

  const msgIdx = await db.query(
    `SELECT count(*)::int AS c FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'Message' AND indexdef ILIKE '%conversationId%createdAt%'`,
  )
  ok('messages are indexed for conversation reads', msgIdx.rows[0].c >= 1)

  const fk = await db.query(
    `SELECT count(*)::int AS c FROM pg_constraint
     WHERE contype = 'f' AND conrelid = 'public."Message"'::regclass AND confrelid = 'public."Conversation"'::regclass`,
  )
  ok('messages are tied to conversations by a foreign key', fk.rows[0].c >= 1)

  const orphans = await db.query(
    `SELECT count(*)::int AS c FROM public."Message" m
     LEFT JOIN public."Conversation" c ON c.id = m."conversationId" WHERE c.id IS NULL`,
  )
  eq('no orphan messages', orphans.rows[0].c, 0)

  const nullHash = await db.query(`SELECT count(*)::int AS c FROM public."User" WHERE "passwordHash" IS NULL`)
  eq('every account has a password hash', nullHash.rows[0].c, 0)

  const teamSlug = await db.query(
    `SELECT count(*)::int AS c FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'Team' AND indexdef ILIKE '%unique%' AND indexdef ILIKE '%slug%'`,
  )
  ok('team slugs are unique', teamSlug.rows[0].c >= 1)

  const schemaOk = execFileSync('npx', ['prisma', 'validate'], { cwd: ROOT, encoding: 'utf8' })
  ok('prisma schema validates', /valid/i.test(schemaOk), schemaOk.slice(0, 120))

  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  ok('build generates the Prisma client', /prisma generate/.test(pkg.scripts.build))
  ok('postinstall generates the Prisma client', /prisma generate/.test(pkg.scripts.postinstall ?? ''))
}

try {
  await run()
} catch (err) {
  console.log(`\nFATAL: ${err.message}`)
  failures.push(`fatal: ${err.message}`)
} finally {
  for (const id of created.filter(Boolean)) {
    await db.query('DELETE FROM public."User" WHERE id = $1', [id]).catch(() => {})
  }
  await db.end().catch(() => {})
  const total = pass + failures.length
  console.log(`\nDEBUG ROUNDS: ${pass} passed, ${failures.length} failed (of ${total})`)
  if (failures.length) {
    for (const f of failures) console.log(`  - ${f}`)
    process.exit(1)
  }
}
