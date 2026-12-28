// ─────────────────────────────────────────────────────────────
// REAL RLS TESTS — executed against a live PostgreSQL instance.
//
// These are not mocks and not static checks: every assertion runs as
// the `authenticated` role with a JWT `sub` claim, so PostgreSQL's
// own row-level-security engine decides the outcome. A regression in
// a policy (or a missing ENABLE ROW LEVEL SECURITY) fails here.
//
// Usage:
//   DATABASE_URL=postgresql://... node tests/rls-policies.mjs
// The database must already have the versioned migrations applied
// (and, on plain PostgreSQL, scripts/local-supabase-shim.sql first).
// ─────────────────────────────────────────────────────────────
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'crypto'
import { assertTestDatabase, schemaProvider } from './_guard.mjs'
assertTestDatabase('rls-policies.mjs')

// The RLS policies only exist on PostgreSQL. The runtime store is the local
// file vault (SQLite), so a checkout without a Postgres URL has nothing to
// assert here — skip loudly instead of failing `npm test` with a module error.
if (schemaProvider() !== 'postgresql') {
  console.log(`SKIP rls-policies: prisma provider is ${schemaProvider() ?? 'unknown'}; RLS policies only exist on PostgreSQL`)
  process.exit(0)
}

const { PrismaClient } = await import('@prisma/client')
// The runtime (src/lib/db.ts) uses Prisma's native engine today. Use the pg
// driver adapter when it is installed, otherwise run against native Prisma so
// the RLS suite always executes against a real PostgreSQL database.
const { PrismaPg } = await import('@prisma/adapter-pg').catch(() => ({}))


// Same connection strategy as the production runtime (src/lib/db.ts):
// the pg driver adapter, explicit pool params (a connectionString would
// discard the ssl object), and the bundled public Supabase CA. The native
// query engine behind the Supabase poolers is both ~5x slower and observed
// to answer P1001 intermittently during pooler cold-accepts.
function buildPrisma() {
  const raw = process.env.DATABASE_URL
  if (!raw) throw new Error('DATABASE_URL is required for the RLS suite')
  const url = new URL(raw)
  const host = url.hostname
  const isSupabase =
    host.endsWith('.pooler.supabase.com') ||
    host.endsWith('.supabase.co') ||
    host.endsWith('.supabase.com')
  let ssl
  if (isSupabase) {
    try {
      const ca = readFileSync(
        path.join(process.cwd(), 'certs', 'supabase-ca-2021.pem'),
        'utf8',
      )
      ssl = { ca, rejectUnauthorized: true }
    } catch {
      // no bundled CA in this checkout — fall back to whatever sslmode says
    }
  }
  if (PrismaPg) {
    const adapter = new PrismaPg({
      host,
      port: Number(url.port || 5432),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.replace(/^\//, '') || 'postgres'),
      ssl,
      connectionTimeoutMillis: 15_000,
    })
    return new PrismaClient({ adapter })
  }
  return new PrismaClient({ datasourceUrl: raw })
}

const prisma = buildPrisma()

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
  if (actual === expected) ok(name)
  else bad(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}

/** Run `fn` as a client role with an optional JWT claim set. */
async function as(role, claims, fn) {
  return prisma.$transaction(async (tx) => {
    if (claims) {
      await tx.$executeRawUnsafe(
        `SELECT set_config('request.jwt.claims', $1, true)`,
        JSON.stringify(claims),
      )
    }
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`)
    return fn(tx)
  })
}

async function count(tx, sql) {
  const rows = await tx.$queryRawUnsafe(`${sql}`)
  return Number(rows[0]?.c ?? 0)
}

// Since the anon grants were revoked, `anon` is refused at the privilege layer
// rather than filtered to zero rows. Both outcomes mean "cannot read", and the
// refusal is the stronger one, so accept either and never a positive count.
async function deniedOrZero(run) {
  try {
    return await run()
  } catch (err) {
    if (/permission denied|42501/.test(String(err?.message ?? err))) return 0
    throw err
  }
}

/** Expect the statement to be rejected, optionally with a SQLSTATE or message. */
async function expectError(name, fn, expected) {
  try {
    await fn()
    bad(name, 'statement unexpectedly succeeded')
  } catch (err) {
    const code = String(err?.meta?.code ?? err?.code ?? '')
    const message = String(err?.meta?.message ?? err?.message ?? '')
    if (!expected) return ok(name)
    if (typeof expected === 'string' && code === expected) return ok(name)
    if (expected instanceof RegExp && expected.test(message)) return ok(name)
    if (expected instanceof RegExp && expected.test(code)) return ok(name)
    bad(name, `unexpected rejection (code=${code || 'none'}): ${message.split('\n')[0]}`)
  }
}

const uid = () => randomUUID()

const MGR_A = uid()
const MEM_A = uid()
const INV_A = uid()
const MGR_B = uid()
const STRANGER = uid()
const PROFILE_A = uid()
const PROFILE_B = uid()

let teamA
let teamB
let convA
let convB
let memberMgrA
let memberMemA

async function seed() {
  // Supabase Auth stand-ins (auth.users exists on Supabase; the shim
  // creates it locally).
  for (const id of [MGR_A, MEM_A, INV_A, MGR_B, STRANGER]) {
    await prisma.$executeRawUnsafe(
      `INSERT INTO auth.users (id, email) VALUES ($1::uuid, $2) ON CONFLICT (id) DO NOTHING`,
      id,
      `${id}@example.invalid`,
    )
  }

  teamA = await prisma.team.create({ data: { slug: `rls-a-${Date.now()}`, name: 'RLS Team A' } })
  teamB = await prisma.team.create({ data: { slug: `rls-b-${Date.now()}`, name: 'RLS Team B' } })

  memberMgrA = await prisma.teamMember.create({
    data: {
      teamId: teamA.id,
      username: 'manager',
      passwordHash: 'scrypt2$1$1$1$salt$hash',
      displayName: 'Manager A',
      role: 'MANAGER',
      status: 'ACTIVE',
      authUid: MGR_A,
    },
  })
  memberMemA = await prisma.teamMember.create({
    data: {
      teamId: teamA.id,
      username: 'member',
      passwordHash: 'scrypt2$1$1$1$salt$hash',
      displayName: 'Member A',
      role: 'MEMBER',
      status: 'ACTIVE',
      authUid: MEM_A,
    },
  })
  await prisma.teamMember.create({
    data: {
      teamId: teamA.id,
      username: 'invited',
      passwordHash: 'scrypt2$1$1$1$salt$hash',
      displayName: 'Invited A',
      role: 'MEMBER',
      status: 'INVITED',
      authUid: INV_A,
    },
  })
  await prisma.teamMember.create({
    data: {
      teamId: teamB.id,
      username: 'manager',
      passwordHash: 'scrypt2$1$1$1$salt$hash',
      displayName: 'Manager B',
      role: 'MANAGER',
      status: 'ACTIVE',
      authUid: MGR_B,
    },
  })

  convA = await prisma.teamConversation.create({
    data: { teamId: teamA.id, name: 'general', createdBy: memberMgrA.id },
  })
  convB = await prisma.teamConversation.create({
    data: { teamId: teamB.id, name: 'general', createdBy: 'x' },
  })
  await prisma.teamConversationMember.create({
    data: { conversationId: convA.id, memberId: memberMgrA.id },
  })
  await prisma.teamConversationMember.create({
    data: { conversationId: convA.id, memberId: memberMemA.id },
  })
  await prisma.teamMessage.create({
    data: {
      teamId: teamA.id,
      conversationId: convA.id,
      senderId: memberMgrA.id,
      body: 'sealed',
    },
  })
  await prisma.teamMessage.create({
    data: {
      teamId: teamB.id,
      conversationId: convB.id,
      senderId: (await prisma.teamMember.findFirst({ where: { teamId: teamB.id } })).id,
      body: 'sealed',
    },
  })

  // Consumer accounts + their profile link rows.
  for (const [id, username, authUid] of [
    [`rls-user-${PROFILE_A}`, `rlsa${Date.now() % 100000}`, PROFILE_A],
    [`rls-user-${PROFILE_B}`, `rlsb${Date.now() % 100000}`, PROFILE_B],
  ]) {
    await prisma.user.create({
      data: {
        id,
        username,
        passwordHash: 'scrypt2$1$1$1$salt$hash',
        displayName: username,
        publicIdentityKey: '{"kty":"EC","crv":"P-256","x":"x","y":"y"}',
        signingPublicKey: '{"kty":"EC","crv":"P-256","x":"x","y":"y"}',
      },
    })
    await prisma.profile.create({ data: { id, authUid } })
  }
}

async function cleanup() {
  await prisma.team.deleteMany({ where: { id: { in: [teamA?.id, teamB?.id].filter(Boolean) } } })
  await prisma.user.deleteMany({ where: { id: { startsWith: 'rls-user-' } } })
  for (const id of [MGR_A, MEM_A, INV_A, MGR_B, STRANGER]) {
    await prisma.$executeRawUnsafe(`DELETE FROM auth.users WHERE id = $1::uuid`, id).catch(() => {})
  }
}

async function run() {
  await seed()

  console.log('\n[1] anonymous role')
  eq('anon sees no User rows', await deniedOrZero(() => as('anon', null, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."User"`))), 0)
  eq('anon sees no Team rows', await deniedOrZero(() => as('anon', null, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."Team"`))), 0)
  eq('anon sees no TeamMessage rows', await deniedOrZero(() => as('anon', null, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."TeamMessage"`))), 0)
  await expectError(
    'anon cannot insert a team message',
    () =>
      as('anon', null, (tx) =>
        tx.$executeRawUnsafe(
          `INSERT INTO public."TeamMessage" ("id","teamId","conversationId","senderId","body") VALUES ('x',$1,$2,$3,'y')`,
          teamA.id,
          convA.id,
          memberMemA.id,
        ),
      ),
    '42501',
  )

  console.log('\n[2] authenticated team manager (team A)')
  const mgrClaims = { sub: MGR_A, role: 'authenticated' }
  eq('manager sees exactly their own team', await as('authenticated', mgrClaims, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."Team"`)), 1)
  eq(
    'manager cannot see team B',
    await as('authenticated', mgrClaims, (tx) =>
      count(tx, `SELECT count(*)::int AS c FROM public."Team" WHERE "id" = '${teamB.id}'`),
    ),
    0,
  )
  eq(
    'manager reads the roster of their own team only',
    await as('authenticated', mgrClaims, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."TeamMember"`)),
    3,
  )
  await expectError(
    'password hashes are not selectable by clients',
    () =>
      as('authenticated', mgrClaims, (tx) =>
        tx.$queryRawUnsafe(`SELECT "passwordHash" FROM public."TeamMember" LIMIT 1`),
      ),
    '42501',
  )
  eq(
    'manager reads their conversation messages',
    await as('authenticated', mgrClaims, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."TeamMessage"`)),
    1,
  )
  eq(
    'manager cannot read team B messages',
    await as('authenticated', mgrClaims, (tx) =>
      count(tx, `SELECT count(*)::int AS c FROM public."TeamMessage" WHERE "teamId" = '${teamB.id}'`),
    ),
    0,
  )
  await expectError(
    'manager cannot forge a message from another member',
    () =>
      as('authenticated', mgrClaims, (tx) =>
        tx.$executeRawUnsafe(
          `INSERT INTO public."TeamMessage" ("id","teamId","conversationId","senderId","body") VALUES ('forge1',$1,$2,$3,'y')`,
          teamA.id,
          convA.id,
          memberMemA.id,
        ),
      ),
    '42501',
  )
  await as('authenticated', mgrClaims, (tx) =>
    tx.$executeRawUnsafe(
      `INSERT INTO public."TeamMessage" ("id","teamId","conversationId","senderId","body") VALUES ('self1',$1,$2,$3,'y')`,
      teamA.id,
      convA.id,
      memberMgrA.id,
    ),
  )
    .then(() => ok('manager can post as themselves'))
    .catch((err) => bad('manager can post as themselves', err.message))

  console.log('\n[3] authenticated team member (non-manager)')
  const memClaims = { sub: MEM_A, role: 'authenticated' }
  eq(
    'member reads their own conversation',
    await as('authenticated', memClaims, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."TeamConversation"`)),
    1,
  )
  eq(
    'member cannot update team settings through the table',
    await as('authenticated', memClaims, async (tx) => {
      const affected = await tx.$executeRawUnsafe(
        `UPDATE public."Team" SET "messageRetentionDays" = 999 WHERE "id" = '${teamA.id}'`,
      )
      return Number(affected)
    }),
    0,
  )
  await expectError(
    'member cannot provision members via the manager RPC',
    () =>
      as('authenticated', memClaims, (tx) =>
        tx.$queryRawUnsafe(
          `SELECT public.ucxp_team_admin_create_member($1,'sneaky','hash','Sneaky','MEMBER')`,
          teamA.id,
        ),
      ),
    '42501',
  )
  await expectError(
    'member cannot remove another member via the RPC',
    () =>
      as('authenticated', memClaims, (tx) =>
        tx.$queryRawUnsafe(`SELECT public.ucxp_team_admin_remove_member($1,$2)`, teamA.id, memberMgrA.id),
      ),
    '42501',
  )
  await expectError(
    'member cannot transfer the manager role',
    () =>
      as('authenticated', memClaims, (tx) =>
        tx.$queryRawUnsafe(`SELECT public.ucxp_team_admin_transfer_manager($1,$2)`, teamA.id, memberMemA.id),
      ),
    '42501',
  )

  console.log('\n[4] authenticated stranger (no team membership)')
  const strangerClaims = { sub: STRANGER, role: 'authenticated' }
  eq('stranger sees no teams', await as('authenticated', strangerClaims, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."Team"`)), 0)
  eq(
    'stranger sees no conversations',
    await as('authenticated', strangerClaims, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."TeamConversation"`)),
    0,
  )
  eq(
    'stranger sees no messages',
    await as('authenticated', strangerClaims, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."TeamMessage"`)),
    0,
  )

  console.log('\n[5] team sessions are server-only')
  await expectError(
    'clients cannot read team session rows',
    () =>
      as('authenticated', mgrClaims, (tx) =>
        tx.$queryRawUnsafe(`SELECT "token" FROM public."TeamSession" LIMIT 1`),
      ),
    '42501',
  )

  console.log('\n[6] profiles')
  const profileClaims = { sub: PROFILE_A, role: 'authenticated' }
  eq(
    'profile owner sees exactly one profile',
    await as('authenticated', profileClaims, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."Profile"`)),
    1,
  )
  eq(
    'profile owner cannot see another profile',
    await as('authenticated', profileClaims, (tx) =>
      count(tx, `SELECT count(*)::int AS c FROM public."Profile" WHERE "authUid" = '${PROFILE_B}'`),
    ),
    0,
  )

  console.log('\n[7] personal chat tables stay server-only (no rows AND no grant)')
  for (const table of ['User', 'Session', 'Conversation', 'ConversationMember', 'Message', 'AccountLedger', 'SecurityEvent', 'MediaAsset', 'PrivacySetting']) {
    eq(
      `authenticated sees no ${table} rows`,
      await deniedOrZero(() => as('authenticated', mgrClaims, (tx) => count(tx, `SELECT count(*)::int AS c FROM public."${table}"`))),
      0,
    )
  }

  console.log('\n[8] single-manager invariant')
  await expectError(
    'a second manager row is rejected by the unique index',
    () =>
      prisma.teamMember.create({
        data: {
          teamId: teamA.id,
          username: `second-${Date.now()}`,
          passwordHash: 'x',
          displayName: 'Second',
          role: 'MANAGER',
          status: 'ACTIVE',
        },
      }),
    'P2002',
  )
  await expectError(
    'the last manager cannot be deleted',
    () => prisma.teamMember.delete({ where: { id: memberMgrA.id } }),
    /would lose its only manager|only manager|insufficient_privilege|P2010/i,
  )
  await expectError(
    'the manager cannot be demoted without a transfer',
    () => prisma.teamMember.update({ where: { id: memberMgrA.id }, data: { role: 'MEMBER' } }),
    /cannot be demoted|only manager|insufficient_privilege|P2010/i,
  )

  console.log('\n[9] manager RPC works for the real manager')
  await as('authenticated', mgrClaims, (tx) =>
    tx.$executeRawUnsafe(`SELECT public.ucxp_team_admin_update_settings($1, 30, true, false, 25, 60)`, teamA.id),
  )
    .then(() => ok('manager can change team settings via the RPC'))
    .catch((err) => bad('manager can change team settings via the RPC', err.message))
  const retention = await prisma.team.findUnique({ where: { id: teamA.id }, select: { messageRetentionDays: true, maxMembers: true } })
  eq('RPC persisted the retention window', retention.messageRetentionDays, 30)
  eq('RPC persisted the member cap', retention.maxMembers, 25)

  console.log('\n[10] RLS is enabled on every public table')
  // relname is of type `name`; Prisma's driver adapters cannot deserialize
  // that column type, so cast to text (pure harness concern, same rows).
  const unprotected = await prisma.$queryRawUnsafe(`
    SELECT c.relname::text AS name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND c.relname <> '_prisma_migrations'
      AND c.relrowsecurity = false
  `)
  eq('no public table has RLS disabled', unprotected.length, 0)
  if (unprotected.length > 0) bad('unprotected tables', unprotected.map((r) => r.name).join(', '))
}

try {
  await run()
} catch (err) {
  failed += 1
  failures.push(`fatal: ${err?.message ?? err}`)
  console.error('\nFATAL:', err)
} finally {
  await cleanup().catch(() => {})
  await prisma.$disconnect()
}

console.log(`\nRLS tests: ${passed} passed, ${failed} failed`)
if (failed > 0) {
  console.log(failures.map((f) => ` - ${f}`).join('\n'))
  process.exit(1)
}
