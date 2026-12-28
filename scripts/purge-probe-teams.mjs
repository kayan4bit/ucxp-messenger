// Remove any team whose slug starts with a probe/test prefix.
import { PrismaClient } from '@prisma/client'
import { readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
const ROOT = '/home/z/my-project'
const PREFIXES = ['parity', 'archprobe', 'probe', 'dbg', 'callteam', 'audit', 'acme', 'globex', 'bugfix', 'verifyworks', 'vaultworks']
const p = new PrismaClient()
const teams = await p.team.findMany({ select: { id: true, slug: true } })
for (const t of teams) {
  if (PREFIXES.some((px) => t.slug.startsWith(px))) {
    await p.team.delete({ where: { id: t.id } })
    console.log('DB deleted team:', t.slug)
  }
}
await p.$disconnect()
const teamsDir = join(ROOT, 'data', 'teams')
for (const d of readdirSync(teamsDir)) {
  if (PREFIXES.some((px) => d.startsWith(px))) {
    rmSync(join(teamsDir, d), { recursive: true, force: true })
    console.log('VAULT removed:', d)
  }
}
const idxPath = join(ROOT, 'data', 'index.jsonc')
const raw = readFileSync(idxPath, 'utf8')
const obj = JSON.parse(raw.slice(raw.indexOf('{')).replace(/\/\/[^\n]*/g, ''))
for (const s of Object.keys(obj.teams ?? {})) {
  if (PREFIXES.some((px) => s.startsWith(px))) { delete obj.teams[s]; console.log('INDEX removed:', s) }
}
writeFileSync(idxPath, JSON.stringify(obj, null, 2) + '\n')
console.log('remaining teams:', readdirSync(teamsDir).join(', '))
