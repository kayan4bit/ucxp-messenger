// One-shot: purge the 'ucxp' team from the live sandbox DB + vault,
// replicating team-purge.ts exactly (DB cascade + vault folder + index).
import { PrismaClient } from '@prisma/client'
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = '/home/z/my-project'
const p = new PrismaClient()
const team = await p.team.findUnique({ where: { slug: 'ucxp' } })
if (!team) {
  console.log('DB: no ucxp team row (nothing to cascade)')
} else {
  const counts = {
    members: await p.teamMember.count({ where: { teamId: team.id } }),
    conversations: await p.teamConversation.count({ where: { teamId: team.id } }),
    messages: await p.teamMessage.count({ where: { teamId: team.id } }),
    sessions: await p.teamSession.count({ where: { teamId: team.id } }),
    audit: await p.teamAudit.count({ where: { teamId: team.id } }),
  }
  await p.team.delete({ where: { id: team.id } })
  console.log(`DB: deleted team ${team.id} —`, JSON.stringify(counts))
}
await p.$disconnect()

// Vault folder + index (same as purgeTeamFiles in entity-store.ts)
const dir = join(ROOT, 'data', 'teams', 'ucxp')
if (existsSync(dir)) {
  rmSync(dir, { recursive: true, force: true })
  console.log('VAULT: data/teams/ucxp removed')
} else {
  console.log('VAULT: data/teams/ucxp already gone')
}

// index.jsonc: drop the slug entry (rewrite without comments is fine —
// the app regenerates it; keep it minimal but valid JSONC)
const idxPath = join(ROOT, 'data', 'index.jsonc')
const raw = readFileSync(idxPath, 'utf8')
const body = raw.slice(raw.indexOf('{'))
const obj = JSON.parse(body.replace(/\/\/[^\n]*/g, ''))
if (obj.teams && 'ucxp' in obj.teams) {
  delete obj.teams.ucxp
  obj.digest = 'purged-ucxp-' + Date.now()
  writeFileSync(idxPath, JSON.stringify(obj, null, 2) + '\n')
  console.log('INDEX: ucxp entry removed')
} else {
  console.log('INDEX: no ucxp entry')
}
console.log('DONE')
