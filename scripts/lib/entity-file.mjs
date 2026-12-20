// ─────────────────────────────────────────────────────────────
// UCXP — shared entity-tier file helper for maintenance scripts.
//
// The three-tier JSON files (db/accounts, db/messages, db/groups) are
// SEALED AT REST with AES-256-GCM under the machine-local key
// (db/.machine-key) — the same wire format as src/lib/at-rest.ts
// (`enc1:<iv>:<tag>:<ct>`). Legacy plaintext files pass through
// unchanged on read, mirroring the server behaviour exactly.
// ─────────────────────────────────────────────────────────────
import { readFileSync, writeFileSync } from 'node:fs'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const PREFIX = 'enc1'

function machineKey() {
  const hex = readFileSync('db/.machine-key', 'utf8').trim()
  const key = Buffer.from(hex, 'hex')
  if (key.length !== 32) throw new Error('db/.machine-key is corrupt')
  return key
}

/** Open a sealed file body (legacy plaintext passes through). */
export function openEntity(raw) {
  if (typeof raw !== 'string' || !raw.startsWith(`${PREFIX}:`)) return raw
  const [, ivB64, tagB64, ctB64] = raw.split(':')
  const d = createDecipheriv('aes-256-gcm', machineKey(), Buffer.from(ivB64, 'base64'))
  d.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([d.update(Buffer.from(ctB64, 'base64')), d.final()]).toString('utf8')
}

/** Seal a JSON body for writing at rest. */
export function sealEntity(json) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', machineKey(), iv)
  const ct = Buffer.concat([c.update(json, 'utf8'), c.final()])
  return `${PREFIX}:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${ct.toString('base64')}`
}

/** Read + open + parse one tier file. */
export function readEntityFile(p) {
  return JSON.parse(openEntity(readFileSync(p, 'utf8')))
}

/** Seal + write one tier file. */
export function writeEntityFile(p, obj) {
  writeFileSync(p, sealEntity(JSON.stringify(obj, null, 2)))
}
