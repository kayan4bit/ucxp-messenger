// Purge e2e/relay test-team artifacts (random-suffix throwaway teams)
// from DB + vault. Keeps qa-verify (the real QA workspace).
import { PrismaClient } from '@prisma/client'
import { readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = '/home/z/my-project'
const SLUGS = ['acmemy76wh8d0', 'callteamoapxz2', 'globexmy76wjty1']
const p = new PrismaClient()
for (const slug of SLUGS) {
  const team = await p.team.findUnique({ where: { slug } })
  if (team) {
    await p.team.delete({ where: { id: team.id } })
    console.log(`DB: ${slug} (${team.name}) deleted`)
  } else {
    console.log(`DB: ${slug} not present`)
  }
}
await p.$disconnect()

for (const slug of SLUGS) {
  const dir = join(ROOT, 'data', 'teams', slug)
  if (existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true })
    console.log(`VAULT: data/teams/${slug} removed`)
  }
}

// Clean the vault index of purged slugs
const idxPath = join(ROOT, 'data', 'index.jsonc')
const obj = JSON.parse(readFileSync(idxPath, 'utf8').slice(readFileSync(idxPath, 'utf8').indexOf('{')).replace(/\/\/[^\n]*/g, ''))
let idxChanged = false
for (const slug of SLUGS) if (obj.teams && slug in obj.teams) { delete obj.teams[slug]; idxChanged = true }
if (idxChanged) {
  obj.digest = 'purged-test-teams-' + Date.now()
  writeFileSync(idxPath, JSON.stringify(obj, null, 2) + '\n')
  console.log('INDEX: purged slugs removed')
}
console.log('REMAINING TEAM DIRS:', readdirSync(join(ROOT, 'data', 'teams')).join(', '))
