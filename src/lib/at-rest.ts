import 'server-only'
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { dbDir, projectRoot } from '@/lib/paths'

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

const KEY_PATH = join(dbDir(), '.machine-key')
// ── EXTERNAL KEY MIRROR (redeploy durability) ────────────────
// The durability snapshots sealed with this key are mirrored OUTSIDE the
// workspace (ucxp-vault/) so accounts survive a total workspace wipe. But a
// seal is only as durable as its key: if the workspace (and db/.machine-key)
// is replaced by a redeploy, the mirror would be unreadable ciphertext.
// The key is therefore mirrored next to the vault and AUTO-RESTORED if the
// local copy ever disappears. Same 0600 treatment; best-effort everywhere.
const EXTERNAL_DIR =
  process.env.UCXP_EXTERNAL_VAULT || join(projectRoot(), '..', 'ucxp-vault')
const EXTERNAL_KEY_PATH = join(EXTERNAL_DIR, '.machine-key')
const PREFIX = 'enc1'

function mirrorKeyExternally(hex: string): void {
  try {
    mkdirSync(EXTERNAL_DIR, { recursive: true })
    writeFileSync(EXTERNAL_KEY_PATH, hex + '\n', { mode: 0o600 })
  } catch {
    /* best-effort — mirror write must never break the server */
  }
}

/** Restore db/.machine-key from the external mirror (returns success). */
function restoreKeyFromExternal(): boolean {
  try {
    if (!existsSync(EXTERNAL_KEY_PATH)) return false
    const hex = readFileSync(EXTERNAL_KEY_PATH, 'utf8').trim()
    if (Buffer.from(hex, 'hex').length !== 32) return false
    mkdirSync(dbDir(), { recursive: true })
    writeFileSync(KEY_PATH, hex + '\n', { mode: 0o600 })
    try {
      chmodSync(KEY_PATH, 0o600)
    } catch {
      /* best-effort */
    }
    return true
  } catch {
    return false
  }
}

let cachedKey: Buffer | null = null

/**
 * MULTI-HOST KEY: a host with no persistent disk (Vercel, Render, Railway,
 * Fly without a volume) loses db/.machine-key on every redeploy, which would
 * silently orphan every sealed value (TOTP secrets, durability snapshots).
 * When UCXP_AT_REST_KEY is set it is the single source of the seal key:
 * 64 hex chars or 32 raw base64 bytes (256 bits of entropy). ISA-020: a
 * low-entropy passphrase is REFUSED (a single SHA-256 over a weak string
 * is brute-forceable offline against every sealed snapshot). Existing
 * deployments that used a passphrase can opt in explicitly with
 * UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE=1 while rotating to a real key.
 */
let warnedLegacyPassphrase = false
function envKey(): Buffer | null {
  const raw = process.env.UCXP_AT_REST_KEY?.trim()
  if (!raw) return null
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex')
  const b64 = Buffer.from(raw, 'base64')
  if (b64.length === 32 && /^[A-Za-z0-9+/=]+$/.test(raw)) return b64
  if (process.env.UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE === '1') {
    if (!warnedLegacyPassphrase) {
      warnedLegacyPassphrase = true
      console.warn('[AT-REST] UCXP_AT_REST_KEY is a passphrase (legacy mode) — rotate to 64 hex chars or 32-byte base64')
    }
    return createHash('sha256').update(raw, 'utf8').digest()
  }
  throw new Error(
    'UCXP_AT_REST_KEY must be 64 hex chars or 32-byte base64 (generate with: openssl rand -hex 32)',
  )
}

/**
 * Where the seal key comes from. 'disk' means the key is generated into
 * db/.machine-key, which an ephemeral host loses on every redeploy — every
 * value sealed with it (remote vault snapshots, TOTP secrets, durability
 * snapshots) becomes unreadable. Surfaced by /api/health so the failure is
 * visible before it happens instead of after. An invalid env key is reported
 * as 'disk' here (requests fail closed in machineKey).
 */
export function atRestKeySource(): 'env' | 'disk' {
  try {
    return envKey() ? 'env' : 'disk'
  } catch {
    return 'disk'
  }
}

function machineKey(): Buffer {
  if (cachedKey) return cachedKey
  const fromEnv = envKey()
  if (fromEnv) {
    cachedKey = fromEnv
    return fromEnv
  }
  mkdirSync(dbDir(), { recursive: true })
  if (!existsSync(KEY_PATH)) {
    // REDEPLOY RESILIENCE: the workspace key is gone (fresh deploy after a
    // wipe) but the external vault mirror holds the original — restore it so
    // every sealed durability snapshot stays readable. Only generate a NEW
    // key when no external copy exists either (first boot ever).
    if (!restoreKeyFromExternal()) {
      const hex = randomBytes(32).toString('hex') + '\n'
      writeFileSync(KEY_PATH, hex, { mode: 0o600 })
      mirrorKeyExternally(hex.trim())
    }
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

// ── MACHINE-KEY HMAC (short-lived relay tokens) ─────────────
// The realtime relay authenticates sockets by fetching an API route with a
// Bearer token. Consumer sessions already carry such tokens, but team
// sessions live ONLY in an httpOnly cookie the browser JS can never read.
// Team clients therefore fetch a short-lived HMAC "relay token" (signed
// with the machine key) that the relay can present on their behalf. It
// grants NOTHING but membership resolution for socket rooms — message
// bodies are E2EE and every send still passes the live membership check.
export const b64url = (buf: Buffer): string =>
  buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export function hmacSignAtRest(payload: string): string {
  return b64url(createHmac('sha256', machineKey()).update(payload, 'utf8').digest())
}

export function hmacVerifyAtRest(payload: string, mac: string): boolean {
  const expected = hmacSignAtRest(payload)
  const a = Buffer.from(expected)
  const b = Buffer.from(mac)
  return a.length === b.length && timingSafeEqual(a, b)
}
