// Fresh-container simulation: hydrate a scratch SQLite from the real
// vault (data/), then verify teams restore with members, channels,
// messages, read markers and lastLoginAt — the parity team's messages
// live in a channel the parity suite deletes at the end, so message
// restore is asserted on the real qa-verify workspace instead.
import { PrismaClient } from '@prisma/client'

process.env.DATABASE_URL = 'file:/tmp/hydrate-test.db'
const { hydrateFromDisk } = await import('../src/lib/entity-store.ts')

const counts = await hydrateFromDisk()
console.log('hydration counts:', JSON.stringify(counts))

const p = new PrismaClient()
const teams = await p.team.findMany({ include: { members: true, conversations: true, messages: true } })
let failed = 0
const ok = (n: string) => console.log('  ok   ' + n)
const bad = (n: string) => { failed++; console.log('  BAD  ' + n) }

if (teams.length === 0) bad('no teams restored at all')
for (const t of teams) {
  console.log(`team ${t.slug}: members=${t.members.length} convs=${t.conversations.length} msgs=${t.messages.length}`)
  if (t.members.length === 0) bad(`${t.slug}: no members restored`)
  const alice = t.members.find((m) => m.username === 'alice')
  if (alice && alice.lastLoginAt) ok('alice lastLoginAt survived hydration')
  if (alice && !alice.lastLoginAt) bad('alice lastLoginAt lost')
  if (t.slug === 'qa-verify') {
    t.messages.length > 0 ? ok('qa-verify messages restored') : bad('qa-verify: no messages restored')
  }
}
const convMembers = await p.teamConversationMember.findMany({ select: { lastReadAt: true } })
const reads = convMembers.filter((c) => c.lastReadAt !== null).length
console.log(`conversation members restored: ${convMembers.length}, with read markers: ${reads}`)
convMembers.length > 0 ? ok('conversation membership restored') : bad('no conversation membership restored')
reads > 0 ? ok('read markers restored') : bad('no read markers restored')
await p.$disconnect()
console.log(failed === 0 ? '\nHYDRATION VERIFICATION: ALL PASS' : `\nHYDRATION VERIFICATION: ${failed} FAILURES`)
process.exit(failed ? 1 : 0)
