#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// make-complete-release.mjs — builds the COMPLETE release package
// (same layout as GET /api/download/release) into download/:
//
//   ucxp-messenger-complete-YYYYMMDD.zip
//   ├── ucxp-messenger-source.zip   full git-tracked source (HEAD)
//   ├── database/custom.db (+wal/shm)  live SQLite snapshot
//   ├── vault/**                    the sealed data/ vault
//   ├── AGENTS.md · README-RELEASE.md · .env.example
//
// Run AFTER: git commit (clean tree) && node scripts/make-release-zip.mjs
// Contains credential material by design (scrypt2 hashes, sealed vaults).
// ─────────────────────────────────────────────────────────────
import { buildZip } from '../src/lib/zip-builder.ts'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'download')
mkdirSync(outDir, { recursive: true })

const MAX_DB = 64 * 1024 * 1024
const MAX_VAULT_FILE = 8 * 1024 * 1024
const entries = []

function collectDir(absRoot, prefix, out) {
  let items
  try {
    items = readdirSync(absRoot, { withFileTypes: true })
  } catch {
    return
  }
  for (const item of items) {
    const abs = join(absRoot, item.name)
    const rel = prefix ? `${prefix}/${item.name}` : item.name
    if (item.isDirectory()) collectDir(abs, rel, out)
    else if (item.isFile()) {
      try {
        if (statSync(abs).size > MAX_VAULT_FILE) continue
        out.push({ name: rel, data: readFileSync(abs) })
      } catch {
        /* skip unreadable */
      }
    }
  }
}

// 1. source archive
const srcZip = join(root, 'ucxp-source.zip')
if (!existsSync(srcZip)) {
  console.error('ucxp-source.zip missing — run: node scripts/make-release-zip.mjs (needs a clean committed tree)')
  process.exit(1)
}
entries.push({ name: 'ucxp-messenger-source.zip', data: readFileSync(srcZip) })

// 2. database snapshot (wal checkpointed into the main file)
for (const name of ['custom.db', 'custom.db-wal', 'custom.db-shm']) {
  const p = join(root, 'db', name)
  if (!existsSync(p)) continue
  if (statSync(p).size > MAX_DB) continue
  entries.push({ name: `database/${name}`, data: readFileSync(p) })
}

// 3. sealed vault
const vault = []
collectDir(join(root, 'data'), '', vault)
for (const e of vault) entries.push({ name: `vault/${e.name}`, data: e.data })

// 4. docs — the full operator + security set
const docs = [
  'AGENTS.md', 'README-RELEASE.md', '.env.example', 'SECURITY.md',
  'docs/TEAMS-E2EE.md', 'docs/MULTI-DEVICE-KEYS.md', 'docs/METADATA-PROTECTION.md',
  'docs/REPRODUCIBLE-BUILDS.md', 'docs/GITHUB-VAULT-EXPOSURE.md', 'docs/MOBILE-RELEASE.md',
  'docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26.md',
  // owner-supplied (transient, present only when built from the owner's machine)
  'POSTGRES-CONNECTION.txt',
]
for (const doc of docs) {
  const p = join(root, doc)
  if (existsSync(p)) entries.push({ name: doc, data: readFileSync(p) })
}

const zip = buildZip(entries)
const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
const out = join(outDir, `ucxp-messenger-complete-${stamp}.zip`)
writeFileSync(out, zip)
console.log(`OK ${out} bytes=${zip.length} entries=${entries.length}`)
