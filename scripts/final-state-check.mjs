// Final state check: only @ghost (UCXP PROJECT) remains; her identity,
// avatar, ledger and tier files are all intact.
import { readFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'

const BASE = 'http://127.0.0.1:3000'
const db = new PrismaClient()
const results = []
const t = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

const users = await db.user.findMany({ select: { username: true, displayName: true, avatar: true, id: true } })
t('exactly ONE account remains (@ghost)', users.length === 1 && users[0].username === 'ghost', `users=${JSON.stringify(users.map((u) => u.username))}`)
t('display name is UCXP PROJECT', users[0].displayName === 'UCXP PROJECT')
t('avatar present (UCXP PROJECT pfp)', (users[0].avatar ?? '').length > 1000, `${(users[0].avatar ?? '').length} chars`)
t('nova tombstoned in ledger', !!(await db.accountLedger.findFirst({ where: { userId: { not: users[0].id }, kind: 'DELETED' } })))

const loginRes = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ email: '@ghost', password: 'GHOST-UCXP-2026!' }),
})
t('ghost login via @username still works', loginRes.status === 200)
const { sessionToken } = await loginRes.json()

const me = await fetch(`${BASE}/api/auth/me`, { headers: { authorization: `Bearer ${sessionToken}`, origin: BASE } })
const meJson = await me.json()
t('/api/auth/me healthy', me.status === 200 && meJson?.user?.displayName === 'UCXP PROJECT')

const stats = await fetch(`${BASE}/api/stats`, { headers: { origin: BASE } })
const statsJson = await stats.json()
t('/api/stats counter shows 1 registered account', stats.status === 200 && statsJson?.registered === 1, JSON.stringify(statsJson))

const { readEntityFile } = await import('./lib/entity-file.mjs')
const accountFile = readEntityFile(`db/accounts/${users[0].id}.json`)
t('tier file synced (avatar + name)', accountFile.displayName === 'UCXP PROJECT' && (accountFile.avatar ?? '').length > 1000)

const messagesFiles = (await import('node:fs')).readdirSync('db/messages').filter((f) => f.endsWith('.json'))
t('nova mailbox file purged', !messagesFiles.includes('cmwqixewc000api9zgq5hjj1p.json'), `mailboxes=${messagesFiles.length}`)

const failed = results.filter((r) => !r.ok)
console.log(`\nVERDICT: ${results.length - failed.length}/${results.length} PASS${failed.length ? ' — ' + failed.map((f) => f.name).join('; ') : ' — ALL GREEN'}`)
await db.$disconnect()
process.exit(failed.length ? 1 : 0)
