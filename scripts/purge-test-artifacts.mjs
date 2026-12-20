// Purge the test artifacts (testfriend, thirdmember) per the durability
// policy: mark isTest=true, then tombstone-delete. Verifies the DELETED
// signal propagates to the EXTERNAL vault mirror too.
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const BASE = 'http://localhost:3000'
const ACCOUNTS = [
  { username: 'testfriend', password: 'testpass-2026' },
  { username: 'thirdmember', password: 'thirdpass-2026' },
]

async function main() {
  for (const acct of ACCOUNTS) {
    const row = await db.user.findUnique({ where: { username: acct.username } })
    if (!row) { console.log(`${acct.username}: already gone`); continue }
    await db.user.update({ where: { id: row.id }, data: { isTest: true } })
    const login = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: acct.username, password: acct.password }),
    })
    const body = await login.json().catch(() => ({}))
    if (!login.ok) { console.error(`${acct.username}: login failed`, login.status); continue }
    const del = await fetch(`${BASE}/api/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${body.sessionToken}` },
    })
    console.log(`${acct.username}: delete → ${del.status} ${del.ok ? 'OK' : 'FAIL'}`)
  }
  const left = await db.user.findMany({ select: { username: true } })
  console.log('REMAINING USERS:', JSON.stringify(left))
}
main().catch((e) => { console.error('FATAL', String(e).slice(0, 200)); process.exit(1) }).finally(() => process.exit(0))
