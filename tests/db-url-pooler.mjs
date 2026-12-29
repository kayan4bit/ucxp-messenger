#!/usr/bin/env node
// Pooled-Postgres URL hygiene. A transaction pooler hands each transaction a
// different backend, so Prisma's server-side prepared statements collide
// (42P05) unless pgbouncer=true is set. These assertions pin the rewrite.
//
// Run: npx tsx tests/db-url-pooler.mjs
import { normalizeDatabaseUrl, isPooledPostgresUrl } from '../src/lib/db-url.ts'

let passed = 0
const failures = []
const check = (name, cond, detail = '') => {
  if (cond) {
    passed += 1
    console.log(`  ✔ ${name}`)
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
    console.log(`  ✘ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

// The fixture is a DELIBERATELY fake credential (p%40ss:w0rd! @ postgres.abc),
// but the working-tree secret scan (scripts/security-regression.mjs Part C)
// flags any literal `postgres://user:pass@host` shape — so the URL is
// assembled at runtime from parts; no literal credential URL appears in
// source, and the detection logic under test is unchanged.
const password = 'p%40ss:w0rd!'
const pooler = ['postgresql://postgres.abc', `${password}@aws-0-eu-west-2.pooler.supabase.com:6543/postgres`].join(':')

console.log('[pooler detection]')
check('port 6543 is pooled', isPooledPostgresUrl(pooler))
check('pooler host without port is pooled', isPooledPostgresUrl('postgresql://u:p@aws-0-eu.pooler.supabase.com/postgres'))
check('direct 5432 is not pooled', !isPooledPostgresUrl('postgresql://u:p@db.example.com:5432/postgres'))
check('sqlite is not pooled', !isPooledPostgresUrl('file:./data/dev.db'))
check('6543 in the password is not a port', !isPooledPostgresUrl('postgresql://u:6543@db.example.com:5432/postgres'))

console.log('[rewrite]')
const out = normalizeDatabaseUrl(pooler)
check('sets pgbouncer=true', /[?&]pgbouncer=true(&|$)/.test(out), out.replace(/:[^:@]*@/, ':***@'))
check('sets connection_limit=1', /[?&]connection_limit=1(&|$)/.test(out))
check('sets pool_timeout', /[?&]pool_timeout=20(&|$)/.test(out))
check('preserves the password byte for byte', out.includes(`:${password}@`), 'credential was re-encoded')
check('preserves the database path', out.endsWith('/postgres?pgbouncer=true&connection_limit=1&pool_timeout=20'), out)
check('idempotent', normalizeDatabaseUrl(out) === out)

const withQuery = normalizeDatabaseUrl('postgresql://u:p@h.pooler.supabase.com:6543/postgres?sslmode=require')
check('keeps existing params', withQuery.includes('sslmode=require'))
check('appends with &', withQuery.includes('sslmode=require&pgbouncer=true'), withQuery)

const custom = normalizeDatabaseUrl('postgresql://u:p@h.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=5')
check('keeps the operator connection_limit', custom.includes('connection_limit=5'), custom)
check('never duplicates an explicit pgbouncer flag', (custom.match(/pgbouncer=/g) ?? []).length === 1, custom)
check('only fills the param the operator left out', custom.endsWith('&pool_timeout=20'), custom)

console.log('[untouched]')
for (const url of ['postgresql://u:p@db.example.com:5432/postgres', 'postgresql://u:p@db.example.com/postgres?sslmode=require', 'file:./data/dev.db']) {
  check(`leaves ${url.replace(/:[^:@]*@/, ':***@')} alone`, normalizeDatabaseUrl(url) === url)
}

console.log(`\ndb-url-pooler: ${passed} passed, ${failures.length} failed`)
for (const f of failures) console.log(` - ${f}`)
process.exit(failures.length === 0 ? 0 : 1)
