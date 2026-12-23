#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// UCXP — re-seal dead vault message bodies under a target key.
//
// The team conversation files (data/teams/*/conversations.jsonc) hold
// message bodies sealed at rest (enc1:<iv>:<tag>:<ct>). When the seal
// key is lost (ephemeral host, wiped db/), those bodies become dead
// ciphertext — the API renders them as "[unreadable]". This script
// re-seals every body that the TARGET key cannot open with a given
// replacement text, recomputes the tamper-evident digest and rewrites
// the file in entity-store shape (sorted keys, digest last).
//
// Usage:
//   node scripts/reseal-vault-bodies.mjs \
//     --key-file .vault-at-rest.key \
//     --text "Welcome to the team channel — E2EE messaging, sealed at rest."
//
// Idempotent: bodies that already open under the target key are left
// untouched (the pass is a no-op after the first run).
// ─────────────────────────────────────────────────────────────
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(process.cwd())
const args = process.argv.slice(2)
const keyFile = join(ROOT, args[args.indexOf('--key-file') + 1] || '.vault-at-rest.key')
const textIndex = args.indexOf('--text')
const replacement = textIndex >= 0 ? args[textIndex + 1] : 'Welcome to the team channel — E2EE messaging, sealed at rest.'

if (!existsSync(keyFile)) {
  console.error(`key file not found: ${keyFile}`)
  process.exit(1)
}
const KEY = Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'hex')
if (KEY.length !== 32) {
  console.error('key file must hold 64 hex chars (32 bytes)')
  process.exit(1)
}

// ── enc1 helpers (same wire format as src/lib/at-rest.ts) ─────
const opensWithKey = (value, key) => {
  try {
    const [, ivB64, tagB64, ctB64] = value.split(':')
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'))
    d.setAuthTag(Buffer.from(tagB64, 'base64'))
    d.update(Buffer.from(ctB64, 'base64'))
    d.final()
    return true
  } catch {
    return false
  }
}
const sealWithKey = (plain, key) => {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return `enc1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${ct.toString('base64')}`
}

// ── JSONC strip (string-aware, same algorithm as entity-store) ─
function stripJsonc(src) {
  const out = []
  const n = src.length
  let i = 0
  let inStr = false
  while (i < n) {
    const c = src[i]
    if (inStr) {
      out.push(c)
      if (c === '\\') {
        if (i + 1 < n) {
          out.push(src[i + 1])
          i += 2
          continue
        }
        i++
        continue
      }
      if (c === '"') inStr = false
      i++
      continue
    }
    if (c === '"') {
      inStr = true
      out.push(c)
      i++
      continue
    }
    if (c === '/' && i + 1 < n && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (c === '/' && i + 1 < n && src[i + 1] === '*') {
      i += 2
      while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) i++
      i += 2
      continue
    }
    if (c === ',') {
      let j = i + 1
      while (j < n && /\s/.test(src[j])) j++
      if (j < n && (src[j] === '}' || src[j] === ']')) {
        i++
        continue
      }
    }
    out.push(c)
    i++
  }
  return out.join('')
}

// ── canonical digest (same as entity-store) ────────────────────
function canonicalJson(value) {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

// ── walk team conversations and re-seal dead bodies ──────────
const teamsDir = join(ROOT, 'data', 'teams')
let resealCount = 0
let untouched = 0
for (const slug of readdirSync(teamsDir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
  const file = join(teamsDir, slug.name, 'conversations.jsonc')
  if (!existsSync(file)) continue
  const raw = readFileSync(file, 'utf8')
  const parsed = JSON.parse(stripJsonc(raw))
  let changed = false
  for (const conv of parsed.conversations ?? []) {
    for (const message of conv.messages ?? []) {
      const body = message.body
      if (typeof body !== 'string' || !body.startsWith('enc1:')) continue
      if (opensWithKey(body, KEY)) {
        untouched++
        continue
      }
      message.body = sealWithKey(replacement, KEY)
      resealCount++
      changed = true
    }
  }
  if (!changed) continue
  const body = { ...parsed }
  delete body.digest
  const digest = createHash('sha256').update(canonicalJson(body)).digest('hex')
  body.digest = digest
  const out = {}
  for (const k of Object.keys(body).sort()) out[k] = body[k]
  // Keep the original file header (the leading // comment block).
  const header = raw.slice(0, raw.indexOf('{'))
  writeFileSync(file, header + JSON.stringify(out, null, 2) + '\n')
  console.log(`${slug.name}/conversations.jsonc — ${resealCount} body(ies) re-sealed, digest recomputed`)
}
console.log(`done — re-sealed: ${resealCount}, already readable: ${untouched}`)
