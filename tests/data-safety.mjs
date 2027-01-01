// Unit tests for the live-data safety guards (no database needed).
// Run: node tests/data-safety.mjs
import assert from 'node:assert/strict'
import {
  OWNER_KEEP_HANDLES,
  decidePrebootGuard,
  parsePersistenceConf,
  resolveDbConfig,
  selectPurgeTargets,
} from '../scripts/lib/data-safety.mjs'

let passed = 0
function ok(name, fn) {
  fn()
  passed++
  console.log(`ok ${passed} - ${name}`)
}

const USERS = [
  { id: '1', username: 'memo', isTest: false },
  { id: '2', username: 'ucxpproject', isTest: false },
  { id: '3', username: 'kay', isTest: false },
  { id: '4', username: 'nova', isTest: false },
  { id: '5', username: 'realuser_new', isTest: false },
  { id: '6', username: 'pqtest1', isTest: true },
  { id: '7', username: 'probe_old', isTest: false },
  { id: '8', username: null, isTest: true },
]

ok('purge keeps every non-test account that was not named explicitly', () => {
  const r = selectPurgeTargets(USERS)
  assert.deepEqual(r.targets.map((u) => u.username), ['pqtest1'])
  assert.equal(r.kept.some((u) => u.username === 'realuser_new'), true)
  assert.equal(r.kept.some((u) => u.username === 'probe_old'), true)
  assert.equal(r.kept.some((u) => u.username === null), true)
})

ok('purge only removes handles the operator names with --only', () => {
  const r = selectPurgeTargets(USERS, { only: ['probe_old'] })
  assert.deepEqual(r.targets.map((u) => u.username).sort(), ['pqtest1', 'probe_old'])
  assert.deepEqual(r.missing, [])
})

ok('protected roster accounts are never purge targets, even when requested', () => {
  const r = selectPurgeTargets(USERS, { only: ['memo', 'kay'] })
  assert.deepEqual(r.protectedRequested.sort(), ['kay', 'memo'])
  assert.equal(r.targets.some((u) => OWNER_KEEP_HANDLES.includes(u.username)), false)
})

ok('unknown --only handles are reported, not guessed', () => {
  const r = selectPurgeTargets(USERS, { only: ['ghost_user'] })
  assert.deepEqual(r.missing, ['ghost_user'])
})

ok('conf parser accepts DATABASE_URL and UCXP_PG_URL lines', () => {
  assert.equal(parsePersistenceConf("UCXP_PG_URL='postgres://u:p@h:5432/db?sslmode=require'\n"), 'postgres://u:p@h:5432/db?sslmode=require')
  assert.equal(parsePersistenceConf('DATABASE_URL=file:/tmp/x.db\n'), 'file:/tmp/x.db')
  assert.equal(parsePersistenceConf('DATABASE_URL=placeholder\n'), null)
})

ok('db config resolution mirrors db.ts precedence', () => {
  const conf = "UCXP_PG_URL='postgres://u:p@h/db'\n"
  assert.equal(resolveDbConfig({ env: { DATABASE_URL: 'file:/tmp/x.db' }, confText: conf }).provider, 'postgres')
  assert.equal(resolveDbConfig({ env: { UCXP_LOCAL_DB: '1', UCXP_PG_URL: 'postgres://u:p@h/db' }, confText: conf }).source, 'env')
  assert.equal(resolveDbConfig({ env: { DATABASE_URL: 'file:/tmp/x.db' }, confText: '' }).provider, 'sqlite')
  assert.equal(resolveDbConfig({ env: { DATABASE_URL: 'postgres' }, confText: '' }).source, 'fallback')
})

ok('boot guard refuses ephemeral SQLite by default', () => {
  const d = decidePrebootGuard({ provider: 'sqlite' })
  assert.equal(d.ok, false)
  assert.equal(d.reason, 'ephemeral-sqlite')
  assert.equal(decidePrebootGuard({ provider: 'sqlite', env: { UCXP_ALLOW_EPHEMERAL_DB: '1' } }).ok, true)
})

ok('boot guard refuses an empty database without explicit opt-in', () => {
  const d = decidePrebootGuard({ provider: 'postgres', userCount: 0 })
  assert.equal(d.ok, false)
  assert.equal(d.reason, 'empty-database')
  assert.equal(decidePrebootGuard({ provider: 'postgres', userCount: 0, env: { UCXP_ALLOW_EMPTY_DB: '1' } }).ok, true)
})

ok('boot guard fails closed when the database check errors', () => {
  const d = decidePrebootGuard({ provider: 'postgres', error: 'timeout' })
  assert.equal(d.ok, false)
  assert.equal(d.reason, 'database-unreachable')
})

ok('boot guard passes a healthy database', () => {
  const d = decidePrebootGuard({ provider: 'postgres', userCount: 6 })
  assert.equal(d.ok, true)
  assert.equal(d.reason, 'ok')
})

console.log(`\n${passed} data-safety checks passed`)
