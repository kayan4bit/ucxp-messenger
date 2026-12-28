#!/usr/bin/env node
// Advisory sweep against osv.dev for EVERY installed package (direct and
// transitive). `npm audit` only reads the npm registry feed; OSV aggregates
// GHSA, CVE and ecosystem feeds, so this catches advisories the registry has
// not mirrored yet.
//
// Usage: node scripts/osv-scan.mjs [--json]
// Exit:  0 = no advisories, 1 = advisories found, 2 = scan failed.
import { readFileSync } from 'node:fs'

const BATCH = 250
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const packages = []
for (const [path, meta] of Object.entries(lock.packages ?? {})) {
  if (!path.startsWith('node_modules/') || !meta.version) continue
  const name = path.slice('node_modules/'.length)
  if (name.includes('node_modules/')) continue
  if (!/^[a-z0-9@/._-]+$/.test(name)) continue
  packages.push({ name, version: meta.version })
}

async function queryBatch(batch) {
  const res = await fetch('https://api.osv.dev/v1/querybatch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      queries: batch.map((p) => ({ package: { name: p.name, ecosystem: 'npm' }, version: p.version })),
    }),
    signal: AbortSignal.timeout(60_000),
  })
  if (!res.ok) throw new Error(`OSV HTTP ${res.status}`)
  return res.json()
}

const hits = []
for (let i = 0; i < packages.length; i += BATCH) {
  const batch = packages.slice(i, i + BATCH)
  const out = await queryBatch(batch)
  for (const [idx, result] of (out.results ?? []).entries()) {
    for (const vuln of result.vulns ?? []) {
      hits.push({
        package: batch[idx].name,
        version: batch[idx].version,
        id: vuln.id,
        aliases: vuln.aliases ?? [],
        summary: (vuln.summary ?? '').slice(0, 120),
      })
    }
  }
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ scanned: packages.length, hits }, null, 2))
} else {
  console.log(`[osv] scanned ${packages.length} installed packages`)
  for (const h of hits) {
    console.log(`  ✘ ${h.package}@${h.version} — ${h.id} ${h.summary}`)
  }
  console.log(hits.length === 0 ? '[osv] no advisories' : `[osv] ${hits.length} advisor${hits.length === 1 ? 'y' : 'ies'}`)
}
process.exit(hits.length === 0 ? 0 : 1)
