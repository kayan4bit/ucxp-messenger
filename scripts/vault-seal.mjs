#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — SEALED VAULT SNAPSHOT
//
// Packs the whole JSONC vault (data/) into ONE AES-256-GCM blob so the copy
// that travels to GitHub reveals nothing at all: no handles, no team names,
// no timestamps, no message counts. The JSONC files themselves already keep
// message bodies ciphertext-only, but their filenames and headers are readable.
//
//   node scripts/vault-seal.mjs seal      → data/.sealed/latest.ucxp
//   node scripts/vault-seal.mjs restore   → data/ (from latest.ucxp, skip existing)
//   node scripts/vault-seal.mjs restore --force
//
// Key: UCXP_AT_REST_KEY (any strong passphrase; SHA-256 derives the AES key).
// With no env key the app's own db/.machine-key is used, which is only
// meaningful on a host that keeps its disk — pin the env var for real use.
// ─────────────────────────────────────────────────────────────
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(import.meta.url), '..', '..')
const VAULT_DIR = join(root, 'data')
const OUT_DIR = join(VAULT_DIR, '.sealed')
const OUT_FILE = join(OUT_DIR, 'latest.ucxp')
const MAGIC = Buffer.from('UCXPVLT1', 'ascii')

function key() {
  const fromEnv = process.env.UCXP_AT_REST_KEY?.trim()
  if (fromEnv) return createHash('sha256').update(fromEnv, 'utf8').digest()
  const machineKeyPath = join(root, 'db', '.machine-key')
  if (existsSync(machineKeyPath)) {
    const raw = readFileSync(machineKeyPath, 'utf8').trim()
    if (raw) return createHash('sha256').update(raw, 'utf8').digest()
  }
  throw new Error('no seal key: set UCXP_AT_REST_KEY (or boot once so db/.machine-key exists)')
}

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === '.sealed') continue
    const abs = join(dir, entry)
    if (statSync(abs).isDirectory()) walk(abs, acc)
    else acc.push(abs)
  }
  return acc
}

function seal() {
  const files = {}
  for (const abs of walk(VAULT_DIR)) {
    files[relative(VAULT_DIR, abs).split('\\').join('/')] = readFileSync(abs, 'utf8')
  }
  const payload = Buffer.from(
    JSON.stringify({ v: 1, at: new Date().toISOString(), files }),
    'utf8',
  )
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([cipher.update(payload), cipher.final()])
  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(OUT_FILE, Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]), { mode: 0o600 })
  console.log(`[vault-seal] sealed ${Object.keys(files).length} file(s) → ${relative(root, OUT_FILE)}`)
}

function restore(force) {
  if (!existsSync(OUT_FILE)) throw new Error(`no snapshot at ${relative(root, OUT_FILE)}`)
  const raw = readFileSync(OUT_FILE)
  if (!raw.subarray(0, 8).equals(MAGIC)) throw new Error('not a UCXP vault snapshot')
  const iv = raw.subarray(8, 20)
  const tag = raw.subarray(20, 36)
  const decipher = createDecipheriv('aes-256-gcm', key(), iv)
  decipher.setAuthTag(tag)
  const plain = Buffer.concat([decipher.update(raw.subarray(36)), decipher.final()]).toString('utf8')
  const snap = JSON.parse(plain)
  let written = 0
  let skipped = 0
  for (const [rel, content] of Object.entries(snap.files ?? {})) {
    if (rel.includes('..')) continue
    const abs = join(VAULT_DIR, rel)
    if (existsSync(abs) && !force) {
      skipped++
      continue
    }
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content, 'utf8')
    written++
  }
  console.log(
    `[vault-seal] restored ${written} file(s), skipped ${skipped} existing ` +
      `(snapshot taken ${snap.at ?? 'unknown'})`,
  )
}

const cmd = process.argv[2] ?? 'seal'
try {
  if (cmd === 'seal') seal()
  else if (cmd === 'restore') restore(process.argv.includes('--force'))
  else {
    console.error('usage: vault-seal.mjs seal | restore [--force]')
    process.exit(2)
  }
} catch (err) {
  console.error(`[vault-seal] ${err.message}`)
  process.exit(1)
}
