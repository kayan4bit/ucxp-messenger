// 40 independent checks: routes, JSON contracts, assets, schema and RLS.
// Each one is a real request or a real query — nothing is asserted from memory.
import { Client } from 'pg'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:7860'
const DB = process.env.DATABASE_URL
let pass = 0
const fails = []

const check = (n, name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ✔ ${n}. ${name}`) }
  else { fails.push(`${n}. ${name} ${detail}`); console.log(`  ✘ ${n}. ${name} ${detail}`) }
}

const get = async (path, init) => {
  const res = await fetch(BASE + path, { redirect: 'manual', ...init })
  return { res, text: await res.text() }
}

// ── 1-14: public pages ──
const PAGES = ['/', '/about', '/privacy', '/terms', '/why', '/security', '/status', '/investors', '/changelog', '/press', '/signin', '/signup', '/team/signin', '/team/signup']
let n = 0
for (const p of PAGES) {
  const { res, text } = await get(p)
  check(++n, `page ${p}`, res.status === 200 && text.length > 500, `status=${res.status} bytes=${text.length}`)
}

// ── 15-16: authenticated surfaces must not render app shell to strangers ──
for (const p of ['/chat', '/app']) {
  const { res, text } = await get(p)
  const gated = res.status === 307 || res.status === 302 || res.status === 308 || /signin|redirect/i.test(text.slice(0, 4000))
  check(++n, `${p} gated for anonymous`, gated, `status=${res.status}`)
}

// ── 17-18: robots + sitemap ──
{
  const { res, text } = await get('/robots.txt')
  check(++n, 'robots.txt fences team routes', res.status === 200 && /Disallow: \/team\//.test(text))
}
{
  const { res, text } = await get('/sitemap.xml')
  check(++n, 'sitemap lists /investors', res.status === 200 && text.includes('/investors'))
}

// ── 19-20: health contract ──
{
  const { res, text } = await get('/api/health')
  let body = null
  try { body = JSON.parse(text) } catch {}
  check(++n, 'health returns ok + no-store', res.status === 200 && body?.checks?.schema === 'ok' && res.headers.get('cache-control') === 'no-store',
    `status=${res.status} schema=${body?.checks?.schema} cc=${res.headers.get('cache-control')}`)
}
{
  const { res, text } = await get('/api/health')
  const body = JSON.parse(text)
  check(++n, 'health reports seal key source', ['configured', 'ephemeral-disk'].includes(body?.config?.atRestKey), `atRestKey=${body?.config?.atRestKey}`)
}

// ── 21-22: unknown API answers JSON, not HTML ──
{
  const { res, text } = await get('/api/definitely-not-a-route')
  let ok = false
  try { ok = res.status === 404 && JSON.parse(text).error === 'NOT FOUND' } catch {}
  check(++n, 'unknown /api/* → JSON 404', ok, `status=${res.status}`)
}
{
  const { res, text } = await get('/api/health', { method: 'DELETE' })
  let json = false
  try { JSON.parse(text); json = true } catch {}
  check(++n, 'unsupported method stays JSON', json || res.status === 405, `status=${res.status}`)
}

// ── 23-26: brand assets and social card ──
for (const [path, type] of [['/brand/mark.svg', 'svg'], ['/brand/wordmark.svg', 'svg'], ['/brand/lockup-team.svg', 'svg'], ['/opengraph-image', 'image/png']]) {
  const res = await fetch(BASE + path)
  const ct = res.headers.get('content-type') || ''
  check(++n, `asset ${path}`, res.status === 200 && ct.includes(type), `status=${res.status} ct=${ct}`)
}

// ── 27-28: security headers on the document ──
{
  const res = await fetch(BASE + '/')
  const xcto = res.headers.get('x-content-type-options')
  const ref = res.headers.get('referrer-policy')
  check(++n, 'nosniff header present', xcto === 'nosniff', `xcto=${xcto}`)
  check(++n, 'referrer policy present', Boolean(ref), `referrer-policy=${ref}`)
}

// ── 29-40: schema and RLS, straight from PostgreSQL ──
const db = new Client({ connectionString: DB })
await db.connect()
const q = async (sql) => (await db.query(sql)).rows

{
  const rows = await q(`SELECT count(*)::int AS c FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)
  check(++n, 'all migrations applied', rows[0].c >= 5, `applied=${rows[0].c}`)
}
{
  const rows = await q(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations' AND NOT rowsecurity`)
  check(++n, 'every public table has RLS', rows.length === 0, `missing=${rows.map(r => r.tablename).join(',')}`)
}
{
  // A table a client role can read must have a policy. A table with no grants
  // at all (sessions) is deny-all by construction and needs none.
  const rows = await q(`SELECT c.relname FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
    WHERE ns.nspname='public' AND c.relkind='r' AND c.relname <> '_prisma_migrations'
      AND (has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('authenticated', c.oid, 'SELECT'))
      AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname)`)
  const serverOnly = await q(`SELECT count(*)::int AS c FROM pg_policies WHERE schemaname='public' AND tablename='TeamSession'`)
  check(++n, 'client-readable tables all have policies', rows.length === 0 && serverOnly[0].c === 0,
    `unpoliced=${rows.map(r => r.relname).join(',')} teamsession_policies=${serverOnly[0].c}`)
}
{
  const rows = await q(`SELECT count(*)::int AS c FROM pg_policies WHERE schemaname='public'`)
  check(++n, 'policy count is substantial', rows[0].c >= 20, `policies=${rows[0].c}`)
}
{
  const rows = await q(`SELECT has_table_privilege('anon','public."TeamMember"','SELECT') AS anon_can`)
  check(++n, 'anon cannot select TeamMember', rows[0].anon_can === false, `anon_can=${rows[0].anon_can}`)
}
{
  const rows = await q(`SELECT has_column_privilege('authenticated','public."TeamMember"','passwordHash','SELECT') AS can`)
  check(++n, 'authenticated cannot read passwordHash', rows[0].can === false, `can=${rows[0].can}`)
}
{
  // Whatever the hash column is called, no client role may read it.
  const cols = await q(`SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name IN ('TeamMember','TeamSession')
      AND (column_name ILIKE '%hash%' OR column_name ILIKE '%token%')`)
  const leaked = []
  for (const { table_name, column_name } of cols) {
    const rows = await q(`SELECT has_column_privilege('authenticated', 'public."${table_name}"', '${column_name}', 'SELECT') AS can`)
    if (rows[0].can) leaked.push(`${table_name}.${column_name}`)
  }
  check(++n, 'no client role can read team secrets', cols.length > 0 && leaked.length === 0,
    `checked=${cols.length} leaked=${leaked.join(',')}`)
}
{
  const rows = await q(`SELECT count(*)::int AS c FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('Team','TeamMember','TeamConversation','TeamMessage')`)
  check(++n, 'team tables exist', rows[0].c === 4, `found=${rows[0].c}`)
}
{
  const rows = await q(`SELECT count(*)::int AS c FROM pg_indexes WHERE schemaname='public' AND indexdef ILIKE '%UNIQUE%'`)
  check(++n, 'unique indexes present', rows[0].c >= 3, `unique=${rows[0].c}`)
}
{
  const rows = await q(`SELECT count(*)::int AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='Message' AND column_name IN ('expiresAt','ttlSeconds','replyToId')`)
  check(++n, 'message TTL + reply columns exist', rows[0].c === 3, `found=${rows[0].c}`)
}
{
  // Identity enters through ucxo_* helpers that read the verified JWT claim;
  // the literal auth.uid() never appears in a policy, so assert the helpers.
  const fns = await q(`SELECT count(*)::int AS c FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
    WHERE ns.nspname='public' AND p.proname IN ('ucxp_auth_uid','ucxp_is_team_manager','ucxp_is_team_member','ucxp_is_conversation_member','ucxp_team_member_id')`)
  const pol = await q(`SELECT count(*)::int AS c FROM pg_policies WHERE schemaname='public' AND (qual ILIKE '%ucxp_%' OR with_check ILIKE '%ucxp_%')`)
  check(++n, 'policies keyed on verified identity helpers', fns[0].c === 5 && pol[0].c >= 8, `helpers=${fns[0].c} policies=${pol[0].c}`)
}
{
  // Execution, not metadata: as anon the messages table must be unreadable.
  let denied = false
  try {
    await db.query('BEGIN')
    await db.query('SET LOCAL ROLE anon')
    await db.query('SELECT count(*) FROM "Message"')
    await db.query('ROLLBACK')
  } catch {
    denied = true
    await db.query('ROLLBACK').catch(() => {})
  }
  check(++n, 'anon cannot read Message at execution time', denied)
}
{
  // As authenticated with no verified claim, the profile policy must match nothing.
  await db.query('BEGIN')
  await db.query(`SET LOCAL ROLE authenticated`)
  const rows = await q('SELECT count(*)::int AS c FROM "Profile"')
  await db.query('ROLLBACK')
  check(++n, 'authenticated without a claim sees no profiles', rows[0].c === 0, `rows=${rows[0].c}`)
}

await db.end()

console.log(`\nDEBUG ROUNDS: ${pass} passed, ${fails.length} failed`)
if (fails.length) { console.log(fails.join('\n')); process.exit(1) }
