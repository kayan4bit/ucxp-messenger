import 'server-only'
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

// ─────────────────────────────────────────────────────────────
// AT-REST ENCRYPTION — machine-local AES-256-GCM seal.
//
// Everything the server must keep secret at rest (TOTP secrets,
// durability disk snapshots) is sealed with a key that never
// leaves this machine: db/.machine-key (auto-generated 32 bytes,
// chmod 600, inside the gitignored db/ directory).
//
// Wire format:  enc1:<iv.b64>:<tag.b64>:<ct.b64>
// Legacy values (no enc1: prefix) pass through unchanged on read,
// so existing plaintext data keeps working and is re-sealed the
// next time it is written.
// ─────────────────────────────────────────────────────────────

const KEY_PATH = join(process.cwd(), 'db', '.machine-key')
const PREFIX = 'enc1'

let cachedKey: Buffer | null = null

function machineKey(): Buffer {
  if (cachedKey) return cachedKey
  mkdirSync(join(process.cwd(), 'db'), { recursive: true })
  if (!existsSync(KEY_PATH)) {
    writeFileSync(KEY_PATH, randomBytes(32).toString('hex') + '\n', { mode: 0o600 })
    try {
      chmodSync(KEY_PATH, 0o600)
    } catch {
      /* best-effort */
    }
  }
  const hex = readFileSync(KEY_PATH, 'utf8').trim()
  const key = Buffer.from(hex, 'hex')
  if (key.length !== 32) {
    throw new Error('AT-REST: db/.machine-key is corrupt — regenerate or restore it')
  }
  cachedKey = key
  return key
}

/** Seal plaintext for storage at rest. Empty input stays empty. */
export function sealAtRest(plain: string | null | undefined): string {
  if (plain === null || plain === undefined || plain === '') return ''
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', machineKey(), iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${PREFIX}:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`
}

/**
 * Open a sealed value. Legacy plaintext (no prefix) passes through so
 * pre-encryption data stays readable; it is re-sealed on its next write.
 * Returns null when a sealed value cannot be decrypted (wrong/rotated
 * machine key) — callers treat that as "no secret configured".
 */
export function openAtRest(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return value ?? null
  if (!value.startsWith(`${PREFIX}:`)) return value // legacy plaintext
  try {
    const [, ivB64, tagB64, ctB64] = value.split(':')
    const decipher = createDecipheriv(
      'aes-256-gcm',
      machineKey(),
      Buffer.from(ivB64, 'base64'),
    )
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
    const pt = Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()])
    return pt.toString('utf8')
  } catch {
    return null
  }
}

/** True when the stored value is already sealed with the machine key. */
export function isSealed(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(`${PREFIX}:`)
}
