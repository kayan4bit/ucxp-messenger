#!/usr/bin/env node
// Rebuild data/index.jsonc from the actual vault folders with a VALID
// digest (same canonical-JSON SHA-256 as entity-store.ts). Idempotent.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = '/home/z/my-project/data'

function canonicalJson(value) {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function parseJsoncText(raw) {
  // strip // comments (string-aware enough for our own files) then JSON.parse
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'\\\w])\/\/[^\n]*/g, (m, p1) => p1)
  return JSON.parse(stripped)
}

const users = {}
const usersDir = join(ROOT, 'users')
if (existsSync(usersDir)) {
  for (const entry of readdirSync(usersDir)) {
    const idPath = join(usersDir, entry, 'identity.jsonc')
    if (!existsSync(idPath)) continue
    try {
      const rec = parseJsoncText(readFileSync(idPath, 'utf8'))
      if (rec && rec.username && rec.id) users[rec.username] = rec.id
    } catch (err) {
      console.warn('skip user', entry, err.message)
    }
  }
}

const teams = {}
const teamsDir = join(ROOT, 'teams')
if (existsSync(teamsDir)) {
  for (const entry of readdirSync(teamsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const tPath = join(teamsDir, entry.name, 'team.jsonc')
    if (!existsSync(tPath)) continue
    try {
      const rec = parseJsoncText(readFileSync(tPath, 'utf8'))
      if (rec && rec.slug && rec.teamId) teams[rec.slug] = rec.teamId
    } catch (err) {
      console.warn('skip team', entry.name, err.message)
    }
  }
}

const body = { kind: 'index', version: 1, teams, users }
const digest = createHash('sha256').update(canonicalJson(body)).digest('hex')
const header = `// ── UCXP MESSENGER VAULT ───────────────────────────────────────
// index.jsonc · format v1 · written by rebuild-vault-index.mjs
// MESSAGE CONTENT IS NEVER PLAINTEXT HERE: bodies are client-side
// E2EE ciphertext (or sealed blobs). Safe to mirror to git.
// The digest detects tampering; hydration is create-only.
// ───────────────────────────────────────────────────────────────
`
writeFileSync(join(ROOT, 'index.jsonc'), header + JSON.stringify({ ...body, digest }, null, 2) + '\n')
console.log(`index rebuilt: ${Object.keys(users).length} user(s), ${Object.keys(teams).length} team(s), digest ${digest.slice(0, 12)}…`)
