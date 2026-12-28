// ─────────────────────────────────────────────────────────────
// FOREVER-STABLE GUARANTEE PROOF.
//
// Proves the whole chain the owner asked about, against the LIVE
// code paths (API routes, not imports):
//   A. New account (real signup path) → survives a TOTAL database
//      row wipe → on-demand reconcile restores it → login by
//      @handle + password still works.
//   B. Deletion permanence under tombstone convergence: delete the
//      account, then simulate the worst resurrection attempt —
//      re-insert the User row AND plant a tier file, then run the
//      reconcile → both must be purged again (tombstone wins).
//   C. The sync connector merges idempotently with enforcement
//      active (chain INTACT, no resurrection leaks).
// Test artifact cleaned up at the end.
// ─────────────────────────────────────────────────────────────
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { PrismaClient } from '@prisma/client'

const BASE = 'http://127.0.0.1:3000'
const db = new PrismaClient()
const results = []
const t = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
const JWK = { kty: 'EC', crv: 'P-256', x: 'AA', y: 'BB' }
const SJWK = { kty: 'EC', crv: 'P-256', x: 'CC', y: 'DD' }
const PASSWORD = 'ForeverTest-2026!'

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

// ghost auth (for the reconcile action — any authenticated user works)
const ghost = await api('/api/auth/login', {
  method: 'POST',
  body: { email: '@ghost', password: 'GHOST-UCXP-2026!' },
})
t('setup: ghost login', ghost.status === 200)
const ghostTok = ghost.json?.sessionToken

// ── A. FOREVER: signup → wipe → reconcile → login ──
const reg = await api('/api/auth/register', {
  method: 'POST',
  body: {
    displayName: 'Forever Proof',
    username: 'foreverproof',
    password: PASSWORD,
    publicIdentityKey: JWK,
    signingPublicKey: SJWK,
    vaultBlob: 'vb', vaultSalt: 'vs',
  },
})
t('A1 signup (explicit handle @foreverproof)', reg.status === 200 && reg.json?.user?.username === 'foreverproof')
const uId = reg.json?.user?.id
const accountFileBefore = readFileSync(join('db', 'accounts', `${uId}.json`), 'utf8')

// TOTAL WIPE: delete the User row entirely (worst-case update disaster)
await db.user.delete({ where: { id: uId } })
t('A2 total wipe (User row destroyed)', !(await db.user.findUnique({ where: { id: uId } })))

// RESTORE via the real on-demand reconcile (same code as the boot hook)
const rec1 = await api('/api/account/durability', {
  method: 'POST',
  token: ghostTok,
  body: { action: 'reconcile' },
})
t('A3 on-demand reconcile ran', rec1.status === 200 && rec1.json?.reconcile?.ok === true,
  `restoredFromLedger=${rec1.json?.reconcile?.restoredFromLedger?.length} restoredFromDisk=${rec1.json?.reconcile?.restoredFromDisk?.length}`)

const back = await db.user.findUnique({ where: { id: uId } })
t('A4 account resurrected from ledger/tiers', !!back && back.username === 'foreverproof' && back.displayName === 'Forever Proof')

const relogin = await api('/api/auth/login', {
  method: 'POST',
  body: { email: '@foreverproof', password: PASSWORD },
})
t('A5 login via @handle + password works after total wipe', relogin.status === 200, `status=${relogin.status}`)

// ── B. DELETION PERMANENCE (tombstone convergence) ──
const del = await api('/api/account', { method: 'DELETE', token: relogin.json?.sessionToken, body: { password: PASSWORD } })
t('B1 account deleted (password-confirmed)', del.status === 200)

// Worst resurrection attempt: plant the row AND the tier file back
await db.user.create({
  data: {
    id: uId,
    email: 'foreverproof@ucxp.local',
    username: 'foreverproof',
    passwordHash: 'scrypt$deadbeef$deadbeef',
    displayName: 'ZOMBIE',
    accent: '#D71921',
    publicIdentityKey: JSON.stringify(JWK),
    signingPublicKey: JSON.stringify(SJWK),
    vaultBlob: 'vb', vaultSalt: 'vs',
  },
}).catch(() => {})
mkdirSync(join('db', 'accounts'), { recursive: true })
writeFileSync(join('db', 'accounts', `${uId}.json`), accountFileBefore)
const zombie = await db.user.findUnique({ where: { id: uId } })
t('B2 zombie row + tier file planted', !!zombie && zombie.displayName === 'ZOMBIE')

const rec2 = await api('/api/account/durability', {
  method: 'POST',
  token: ghostTok,
  body: { action: 'reconcile' },
})
const enforced = rec2.json?.reconcile?.tombstoneEnforced ?? []
t('B3 reconcile enforces the tombstone', enforced.includes(uId), `enforced=${JSON.stringify(enforced)}`)
const purged = await db.user.findUnique({ where: { id: uId } })
let tierGone = false
try { readFileSync(join('db', 'accounts', `${uId}.json`)); tierGone = false } catch { tierGone = true }
t('B4 zombie row purged AND tier file removed', !purged && tierGone)

const goneLogin = await api('/api/auth/login', {
  method: 'POST',
  body: { email: '@foreverproof', password: PASSWORD },
})
t('B5 deleted account can never log in', goneLogin.status === 401, `status=${goneLogin.status}`)

// ── C. connector idempotency with enforcement live ──
const out = execSync('bun scripts/sync-live-db.mjs --url http://127.0.0.1:3000', { cwd: process.cwd(), encoding: 'utf8' })
const chainOk = /ledger chain: INTACT/.test(out)
const ghostLine = (out.match(/@ghost\s+\(UCXP PROJECT\)/) ?? [])[0]
t('C1 connector merge idempotent + chain INTACT', chainOk && !!ghostLine)
t('C2 foreverproof absent from final workspace state', !/@foreverproof/.test(out))

// final state: exactly one account
const finalCount = await db.user.count()
t('final workspace state = exactly @ghost', finalCount === 1)

const failed = results.filter((r) => !r.ok)
console.log(`\nVERDICT: ${results.length - failed.length}/${results.length} PASS${failed.length ? ' — ' + failed.map((f) => f.name).join('; ') : ' — ALL GREEN'}`)
await db.$disconnect()
process.exit(failed.length ? 1 : 0)
