'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Key-Shield console.
// THE E2EE key management panel:
//   A) passphrase-sealed key backup — create / download / restore
//   B) full identity rotation (fresh ECDH + ECDSA pairs, vault
//      re-seal, every GROUP room key re-wrapped for all members)
//   C) irreversible account deletion
// All crypto runs client-side on the WebCrypto e2ee core; the
// server only ever sees ciphertext blobs and public JWKs.
// ─────────────────────────────────────────────────────────────

import { useEffect, useRef, useState } from 'react'
import { format } from 'date-fns'
import {
  AlertTriangle,
  Download,
  FileUp,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useErkama } from '@/lib/store'
import * as e2ee from '@/lib/e2ee/core'
import { bytesToUtf8, canonicalJWK, fromB64, toB64, utf8ToBytes } from '@/lib/e2ee/core'
import { clearVault, packVault, saveVault, type Vault } from '@/lib/e2ee/vault'
import type {
  ConversationDTO,
  DurabilityStatus,
  ErJWK,
  KeyBackupStatus,
  PublicUser,
  RotateKeysBody,
  WrappedKeyDTO,
} from '@/lib/contracts'
import {
  DotRule,
  DotSpinner,
  DotSwitch,
  ErkBadge,
  ErkButton,
  ErkInput,
  ErkSectionTitle,
  NDotText,
} from '@/components/ucxp/primitives'
import { cn } from '@/lib/utils'

// ── constants / types ────────────────────────────────────────

const LS_KEYBACKUP = 'erkama.keybackup' // device-local copy of the sealed backup (ciphertext only)
const BACKUP_ITERATIONS = 210_000 // PBKDF2-SHA256 for the passphrase-sealed backup

type RoomKeyEntry = { keyB64: string; version: number }
type RoomKeysMap = Record<string, RoomKeyEntry>

interface KeyExport {
  format: 'UCXP-KEY-EXPORT'
  version: 1
  userId: string
  createdAt: string
  publicIdentityKey: ErJWK
  signingPublicKey: ErJWK
  privateIdentityKey: ErJWK
  signingPrivateKey: ErJWK
  roomKeys: RoomKeysMap
}

interface BackupEnvelope {
  v: number
  iters: number
  iv: string
  ct: string
}

interface SealedBackup {
  backupBlob: string
  backupSalt: string
  createdAt: string
  hint: string | null
}

const TABS = [
  { id: 'backup', label: 'BACKUP' },
  { id: 'rotation', label: 'ROTATION' },
  { id: 'danger', label: 'DANGER' },
] as const
type TabId = (typeof TABS)[number]['id']

// ── device-local storage helpers (private-mode safe) ─────────

function lsGetRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}
function lsSet(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage blocked — sealed copy just stays server-side */
  }
}

/** Room keys now come from the zustand store (the single source of truth,
 *  persisted SEALED under the device key per user — audit 6-b #2). The old
 *  implementation read the dead legacy global 'erkama.roomkeys' blob, so
 *  passphrase backups silently shipped an empty/stale roomKeys map and
 *  restores lost every group session. */
function readRoomKeys(): RoomKeysMap {
  const state = useErkama.getState().roomKeys ?? {}
  const out: RoomKeysMap = {}
  for (const [id, e] of Object.entries(state)) {
    if (typeof e?.keyB64 === 'string' && typeof e?.version === 'number') {
      out[id] = { keyB64: e.keyB64, version: e.version }
    }
  }
  return out
}

function readLocalBackup(): SealedBackup | null {
  const raw = lsGetRaw(LS_KEYBACKUP)
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const o = parsed as Record<string, unknown>
    if (typeof o.backupBlob !== 'string' || typeof o.backupSalt !== 'string') return null
    return {
      backupBlob: o.backupBlob,
      backupSalt: o.backupSalt,
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
      hint: typeof o.hint === 'string' ? o.hint : null,
    }
  } catch {
    return null
  }
}

// ── client-side crypto (PBKDF2-SHA256 210k → AES-256-GCM) ─────

function subtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (!c || !c.subtle) {
    throw new Error('WEB CRYPTO UNAVAILABLE — SECURE CONTEXT REQUIRED')
  }
  return c.subtle
}

/** TS ≥5.7 lib.dom BufferSource bridge (same safe cast as e2ee/core.ts). */
function bs(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return b as unknown as Uint8Array<ArrayBuffer>
}

function randomB64(n: number): string {
  const out = new Uint8Array(n)
  globalThis.crypto.getRandomValues(out)
  return toB64(out)
}

async function deriveBackupKey(passphrase: string, saltB64: string, iterations: number): Promise<CryptoKey> {
  const s = subtle()
  const base = await s.importKey('raw', bs(utf8ToBytes(passphrase)), 'PBKDF2', false, ['deriveBits'])
  const bits = await s.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bs(fromB64(saltB64)), iterations },
    base,
    256,
  )
  return s.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** Seal the JSON key export under the passphrase → { backupBlob, backupSalt }. */
async function sealBackup(exportJson: string, passphrase: string): Promise<{ backupBlob: string; backupSalt: string }> {
  const s = subtle()
  const backupSalt = randomB64(16)
  const key = await deriveBackupKey(passphrase, backupSalt, BACKUP_ITERATIONS)
  const iv = randomB64(12)
  const ct = await s.encrypt({ name: 'AES-GCM', iv: bs(fromB64(iv)) }, key, bs(utf8ToBytes(exportJson)))
  const env: BackupEnvelope = { v: 1, iters: BACKUP_ITERATIONS, iv, ct: toB64(new Uint8Array(ct)) }
  return { backupBlob: toB64(utf8ToBytes(JSON.stringify(env))), backupSalt }
}

function isJwk(v: unknown): v is ErJWK {
  return !!v && typeof v === 'object' && typeof (v as ErJWK).kty === 'string' && typeof (v as ErJWK).crv === 'string'
}

function parseKeyExport(v: unknown): KeyExport {
  if (!v || typeof v !== 'object') throw new Error('BACKUP PAYLOAD MALFORMED')
  const o = v as Record<string, unknown>
  if (
    !isJwk(o.publicIdentityKey) ||
    !isJwk(o.signingPublicKey) ||
    !isJwk(o.privateIdentityKey) ||
    !isJwk(o.signingPrivateKey)
  ) {
    throw new Error('BACKUP MISSING IDENTITY KEYS')
  }
  const roomKeys: RoomKeysMap = {}
  if (o.roomKeys && typeof o.roomKeys === 'object') {
    for (const [id, e] of Object.entries(o.roomKeys as Record<string, unknown>)) {
      const entry = e as { keyB64?: unknown; version?: unknown }
      if (typeof entry?.keyB64 === 'string' && typeof entry?.version === 'number') {
        roomKeys[id] = { keyB64: entry.keyB64, version: entry.version }
      }
    }
  }
  return {
    format: 'UCXP-KEY-EXPORT',
    version: 1,
    userId: typeof o.userId === 'string' ? o.userId : '',
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
    publicIdentityKey: o.publicIdentityKey,
    signingPublicKey: o.signingPublicKey,
    privateIdentityKey: o.privateIdentityKey,
    signingPrivateKey: o.signingPrivateKey,
    roomKeys,
  }
}

/**
 * Open a sealed backup. Throws on a wrong passphrase (AES-GCM auth
 * failure) — that is exactly the "keys unrecoverable by design" case.
 */
async function openBackup(backupBlob: string, backupSalt: string, passphrase: string): Promise<KeyExport> {
  const s = subtle()
  let env: Partial<BackupEnvelope>
  try {
    env = JSON.parse(bytesToUtf8(fromB64(backupBlob))) as Partial<BackupEnvelope>
  } catch {
    throw new Error('BACKUP FILE CORRUPT')
  }
  if (typeof env.iv !== 'string' || typeof env.ct !== 'string') throw new Error('BACKUP FILE CORRUPT')
  const iters = typeof env.iters === 'number' && env.iters > 0 ? env.iters : BACKUP_ITERATIONS
  const key = await deriveBackupKey(passphrase, backupSalt, iters)
  const pt = await s.decrypt({ name: 'AES-GCM', iv: bs(fromB64(env.iv)) }, key, bs(fromB64(env.ct)))
  return parseKeyExport(JSON.parse(bytesToUtf8(new Uint8Array(pt))))
}

function buildKeyExport(me: PublicUser, vault: Vault, roomKeys: RoomKeysMap): KeyExport {
  return {
    format: 'UCXP-KEY-EXPORT',
    version: 1,
    userId: me.id,
    createdAt: new Date().toISOString(),
    publicIdentityKey: me.publicIdentityKey,
    signingPublicKey: me.signingPublicKey,
    privateIdentityKey: vault.identityPrivJwk,
    signingPrivateKey: vault.signingPrivJwk,
    roomKeys,
  }
}

/** <username>-<date>.ucxpbak download via Blob + a.click(). */
function downloadBackupFile(me: PublicUser, sealed: SealedBackup): void {
  const handle =
    (me.username ?? me.displayName ?? 'user')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'user'
  const name = `${handle}-${format(new Date(), 'yyyy-MM-dd')}.ucxpbak`
  const file = JSON.stringify(
    {
      format: 'UCXPBAK',
      version: 1,
      userId: me.id,
      createdAt: sealed.createdAt,
      hint: sealed.hint,
      backupBlob: sealed.backupBlob,
      backupSalt: sealed.backupSalt,
    },
    null,
    2,
  )
  const url = URL.createObjectURL(new Blob([file], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

function scorePassphrase(p: string): number {
  let s = 0
  if (p.length >= 10) s++
  if (p.length >= 16) s++
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++
  if (/\d/.test(p) && /[^A-Za-z0-9]/.test(p)) s++
  return Math.min(4, s)
}

const STRENGTH_LABELS = ['EMPTY', 'WEAK', 'WEAK', 'FAIR', 'HARDENED'] as const

function PassStrength({ pass }: { pass: string }) {
  const score = scorePassphrase(pass)
  return (
    <div className="mt-2 flex items-center gap-2" role="meter" aria-valuemin={0} aria-valuemax={4} aria-valuenow={score} aria-label="Passphrase strength">
      <div className="flex flex-1 gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={cn('h-[3px] flex-1', i < score ? 'bg-erk-bright' : 'bg-erk/15')} />
        ))}
      </div>
      <NDotText className="text-[9px] tracking-[0.16em] text-erk-dim">
        [{STRENGTH_LABELS[score]}]
      </NDotText>
    </div>
  )
}

/** Two-step armed helper: arm() arms for 4s, then auto-resets. */
function useArmedTimer(): [boolean, () => void, (v: boolean) => void] {
  const [armed, setArmed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const arm = () => {
    if (armed) return
    setArmed(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setArmed(false), 4000)
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  return [armed, arm, setArmed]
}

function roomLabel(conv: ConversationDTO, meId: string): string {
  if (conv.name) return conv.name
  const peer = conv.members.find((m) => m.id !== meId) ?? conv.members[0]
  return peer?.displayName ?? 'DIRECT CHANNEL'
}

/** Pre-rotation key healing: unwrap the latest stored group key with the CURRENT identity. */
async function healGroupKey(
  conv: ConversationDTO,
  vault: Vault,
  users: Record<string, PublicUser>,
): Promise<RoomKeyEntry | null> {
  try {
    const { keys } = await api.keys(conv.id)
    if (!keys.length) return null
    keys.sort((a, b) => b.keyVersion - a.keyVersion)
    const top: WrappedKeyDTO = keys[0]
    let from = users[top.fromUserId]
    if (!from?.publicIdentityKey) {
      try {
        from = await api.getUser(top.fromUserId)
      } catch {
        return null
      }
    }
    const keyB64 = await e2ee.unwrapWrappedKey(
      top.wrappedKey,
      top.iv,
      vault.identityPrivJwk,
      from.publicIdentityKey,
      conv.id,
    )
    return { keyB64, version: top.keyVersion }
  } catch {
    return null
  }
}

// ── modal shell ─────────────────────────────────────────────

export function KeyShield({
  open,
  onClose,
  onDeleted,
}: {
  open: boolean
  onClose: () => void
  /** Called after successful account annihilation — integrator resets app state. */
  onDeleted?: () => void
}) {
  const [tab, setTab] = useState<TabId>('backup')

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-[96] flex items-center justify-center bg-erk-bg/80 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Key shield console"
      onMouseDown={onClose}
    >
      <div
        className="erk-modal-in relative flex max-h-[88vh] w-full max-w-lg flex-col border border-erk-line bg-erk-surface shadow-[0_0_60px_rgba(0,0,0,0.5)]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="hairline-b shrink-0">
          <div className="flex items-center justify-between gap-3 px-5 py-3.5">
            <NDotText className="flex items-center gap-2 text-[12px] tracking-[0.22em]" weight={900}>
              <ShieldCheck size={15} className="text-erk-red" aria-hidden="true" /> [KEY-SHIELD]
            </NDotText>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close key shield"
              className="flex h-11 w-11 items-center justify-center border border-erk-line text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="flex gap-1 px-5 pb-3" role="tablist" aria-label="Key shield sections">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  'font-ndot flex h-11 flex-1 items-center justify-center gap-1.5 border px-3 text-[10px] tracking-[0.16em] transition-colors',
                  tab === t.id
                    ? t.id === 'danger'
                      ? 'border-erk-red bg-erk-red text-white'
                      : 'border-erk-invert bg-erk-invert text-erk-invert-fg'
                    : 'border-erk-line text-erk-dim hover:border-erk-dim hover:text-erk',
                )}
              >
                {t.id === 'backup' ? <KeyRound size={12} aria-hidden="true" /> : null}
                {t.id === 'rotation' ? <RefreshCw size={12} aria-hidden="true" /> : null}
                {t.id === 'danger' ? <Trash2 size={12} aria-hidden="true" /> : null}
                {t.label}
              </button>
            ))}
          </div>
        </header>
        <div className="erk-scroll flex-1 overflow-y-auto p-5">
          {tab === 'backup' ? <BackupTab /> : null}
          {tab === 'rotation' ? <RotationTab /> : null}
          {tab === 'danger' ? <DangerTab onDeleted={onDeleted} /> : null}
        </div>
      </div>
    </div>
  )
}

// ── SECTION A — passphrase backup ───────────────────────────

function BackupTab() {
  const pushToast = useErkama((s) => s.pushToast)

  const [status, setStatus] = useState<KeyBackupStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(true)
  const [mode, setMode] = useState<'view' | 'create'>('view')

  // create / replace form
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [hint, setHint] = useState('')
  const [busy, setBusy] = useState(false)

  // device-local sealed copy (for offline download)
  const [localSealed, setLocalSealed] = useState<SealedBackup | null>(null)

  // restore flow
  const [file, setFile] = useState<{ name: string; blob: string; salt: string; hint: string | null } | null>(null)
  const [restorePass, setRestorePass] = useState('')
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [restoreErr, setRestoreErr] = useState<string | null>(null)
  const [restoreSummary, setRestoreSummary] = useState<{ rooms: number; identityMatch: boolean; at: string } | null>(null)
  const fileInput = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    let alive = true
    setLocalSealed(readLocalBackup())
    void (async () => {
      try {
        const st = await api.keyBackupStatus()
        if (alive) setStatus(st)
      } catch (e) {
        if (alive) pushToast('error', e instanceof ApiError ? e.message : 'BACKUP STATUS FAILED')
      } finally {
        if (alive) setStatusLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [pushToast])

  const vault = useErkama((s) => s.vault)
  const me = useErkama((s) => s.me)

  const createBackup = async () => {
    if (pass.length < 10) {
      pushToast('error', 'PASSPHRASE TOO SHORT — MIN 10 CHARS')
      return
    }
    if (pass !== confirm) {
      pushToast('error', 'PASSPHRASE MISMATCH')
      return
    }
    if (hint.length > 64) {
      pushToast('error', 'HINT TOO LONG — MAX 64')
      return
    }
    const s = useErkama.getState()
    if (!s.me || !s.vault) {
      pushToast('error', 'VAULT NOT UNLOCKED — KEYS UNAVAILABLE')
      return
    }
    setBusy(true)
    try {
      const roomKeys: RoomKeysMap = { ...readRoomKeys(), ...s.roomKeys }
      const exportJson = JSON.stringify(buildKeyExport(s.me, s.vault, roomKeys))
      const sealed = await sealBackup(exportJson, pass)
      await api.createKeyBackup({ backupBlob: sealed.backupBlob, backupSalt: sealed.backupSalt, hint: hint || null })
      const sealedMeta: SealedBackup = {
        backupBlob: sealed.backupBlob,
        backupSalt: sealed.backupSalt,
        createdAt: new Date().toISOString(),
        hint: hint || null,
      }
      lsSet(LS_KEYBACKUP, sealedMeta)
      setLocalSealed(sealedMeta)
      downloadBackupFile(s.me, sealedMeta)
      setStatus({ hasBackup: true, hint: hint || null, createdAt: sealedMeta.createdAt })
      setMode('view')
      setPass('')
      setConfirm('')
      setHint('')
      pushToast('ok', 'KEY BACKUP SEALED — .UCXPBAK FILE DOWNLOADED')
    } catch (e) {
      pushToast('error', e instanceof ApiError ? e.message : 'KEY BACKUP FAILED — WEB CRYPTO ERROR')
    } finally {
      setBusy(false)
    }
  }

  const pickFile = async (f: File | null) => {
    setRestoreErr(null)
    setRestoreSummary(null)
    if (!f) return
    try {
      const text = await f.text()
      const parsed: unknown = JSON.parse(text)
      if (!parsed || typeof parsed !== 'object') throw new Error('NOT A UCXP BACKUP FILE')
      const o = parsed as Record<string, unknown>
      if (typeof o.backupBlob !== 'string' || typeof o.backupSalt !== 'string') {
        throw new Error('NOT A UCXP BACKUP FILE')
      }
      setFile({
        name: f.name,
        blob: o.backupBlob,
        salt: o.backupSalt,
        hint: typeof o.hint === 'string' ? o.hint : null,
      })
    } catch (e) {
      setRestoreErr(e instanceof Error ? e.message.toUpperCase() : 'INVALID BACKUP FILE')
    }
  }

  const runRestore = async () => {
    if (!file || !restorePass) {
      setRestoreErr('BACKUP FILE + PASSPHRASE REQUIRED')
      return
    }
    setRestoreBusy(true)
    setRestoreErr(null)
    try {
      const exportData = await openBackup(file.blob, file.salt, restorePass)

      // reinstate room keys — per room, the higher keyVersion wins
      const s = useErkama.getState()
      const merged: RoomKeysMap = { ...readRoomKeys(), ...s.roomKeys }
      let rooms = 0
      for (const [id, entry] of Object.entries(exportData.roomKeys)) {
        const cur = merged[id]
        if (!cur || entry.version >= cur.version) {
          merged[id] = entry
          rooms++
        }
      }
      // SECURITY (audit 6-b #1): persist through the store's sanctioned
      // action — updates live state AND seals the map under the device key.
      // Never write room keys to localStorage directly.
      s.updateRoomKeys(merged)

      // identity sanity check against the CURRENT server identity
      const meNow = s.me
      let identityMatch = false
      if (meNow) {
        try {
          identityMatch = canonicalJWK(exportData.publicIdentityKey) === canonicalJWK(meNow.publicIdentityKey)
        } catch {
          identityMatch = false
        }
      }

      // If the backup identity IS the current one (lost-device case),
      // reinstate the vault locally so DIRECT channels work again too.
      if (identityMatch && exportData.userId === meNow?.id) {
        const vault: Vault = {
          identityPrivJwk: exportData.privateIdentityKey,
          signingPrivJwk: exportData.signingPrivateKey,
          userId: exportData.userId,
          savedAt: Date.now(),
        }
        saveVault(vault, s.rememberMe)
        try {
          useErkama.setState({ vault, roomKeys: merged, keyCache: {} })
        } catch {
          /* best effort — next boot re-reads the persisted stores */
        }
      } else {
        try {
          useErkama.setState({ roomKeys: merged, keyCache: {} })
        } catch {
          /* best effort */
        }
      }

      setRestoreSummary({ rooms, identityMatch, at: exportData.createdAt })
      pushToast('ok', 'RESTORE DONE — ROOM KEYS REINSTATED')
      setFile(null)
      setRestorePass('')
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      setRestoreErr(
        /CORRUPT|MALFORMED|MISSING/.test(msg)
          ? msg.toUpperCase()
          : 'WRONG PASSPHRASE — KEYS UNRECOVERABLE BY DESIGN',
      )
    } finally {
      setRestoreBusy(false)
    }
  }

  const hasBackup = status?.hasBackup ?? false

  return (
    <div className="space-y-4">
      {statusLoading ? (
        <div className="hairline flex items-center gap-2 p-4 text-erk-dim">
          <DotSpinner className="text-erk-dim" />
          <NDotText className="text-[10px] tracking-[0.2em]">[BACKUP::STATUS SYNC]</NDotText>
        </div>
      ) : null}

      {/* sealed status */}
      {status && !statusLoading ? (
        <section className="hairline p-4" aria-label="Backup state">
          <div className="flex items-center justify-between gap-2">
            <NDotText className="flex items-center gap-2 text-[11px]" weight={700}>
              <KeyRound size={14} aria-hidden="true" /> KEY BACKUP
            </NDotText>
            {hasBackup ? (
              <ErkBadge tone="white">[BACKUP::SEALED]</ErkBadge>
            ) : (
              <ErkBadge tone="red">[KEY-SHIELD::UNARMED]</ErkBadge>
            )}
          </div>
          {hasBackup ? (
            <>
              <p className="font-ndot mt-2 text-[10px] tracking-[0.14em] text-erk">
                SEALED {status.createdAt ? format(new Date(status.createdAt), 'yyyy-MM-dd HH:mm') : 'UNKNOWN'}
              </p>
              <p className="mt-1 text-[12px] leading-snug text-erk-dim">
                {status.hint ? `HINT :: ${status.hint}` : 'NO HINT STORED'}
              </p>
              <p className="mt-1 text-[11px] leading-snug text-erk-dim">
                PBKDF2-SHA256 (210K ITERATIONS) → AES-256-GCM. THE PASSPHRASE NEVER LEAVES THIS DEVICE AND IS
                NEVER STORED.
              </p>
              <div className="mt-3 flex flex-col gap-2">
                <ErkButton
                  variant="primary"
                  size="lg"
                  disabled={!localSealed || !me}
                  onClick={() => me && localSealed && downloadBackupFile(me, localSealed)}
                >
                  <Download size={13} aria-hidden="true" /> DOWNLOAD .UCXPBAK FILE
                </ErkButton>
                {!localSealed ? (
                  <p className="font-ndot text-[9px] leading-relaxed tracking-[0.12em] text-erk-red">
                    [SEALED COPY NOT ON THIS DEVICE — REPLACE BACKUP TO REISSUE THE FILE]
                  </p>
                ) : null}
                <ErkButton variant="ghost" size="lg" onClick={() => setMode(mode === 'view' ? 'create' : 'view')}>
                  <RefreshCw size={13} aria-hidden="true" /> REPLACE BACKUP
                </ErkButton>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {/* create / replace form (also shown when the status fetch failed —
          creating a backup still works, the server accepts the POST) */}
      {mode === 'create' || (!statusLoading && !hasBackup) ? (
        <section className="hairline p-4" aria-label="Create backup">
          <ErkSectionTitle right={hasBackup ? <ErkBadge tone="outline">[REPLACES THE SEALED COPY]</ErkBadge> : undefined}>
            PASSPHRASE BACKUP
          </ErkSectionTitle>
          <p className="mb-3 text-[12px] leading-snug text-erk-dim">
            SEALS YOUR PRIVATE IDENTITY KEYS + EVERY ROOM KEY UNDER A PASSPHRASE. THE SERVER ONLY EVER
            HOLDS THE SEALED BLOB — FORGET THE PASSPHRASE AND THE KEYS ARE GONE FOREVER. NO ESCROW.
          </p>
          <div className="space-y-3">
            <ErkInput
              label="[PASSPHRASE — MIN 10 CHARS]"
              type="password"
              autoComplete="new-password"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              placeholder="MIN 10 CHARACTERS"
              aria-label="Backup passphrase"
              disabled={busy}
            />
            <PassStrength pass={pass} />
            <ErkInput
              label="[CONFIRM PASSPHRASE]"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="REPEAT"
              aria-label="Confirm backup passphrase"
              disabled={busy}
              {...(confirm && confirm !== pass ? { 'aria-invalid': true } : {})}
            />
            <ErkInput
              label="[OPTIONAL HINT — MAX 64]"
              type="text"
              maxLength={64}
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              placeholder="NEVER THE PASSPHRASE ITSELF"
              aria-label="Backup hint"
              disabled={busy}
            />
            {confirm && confirm !== pass ? (
              <p className="font-ndot text-[9px] tracking-[0.14em] text-erk-red">[PASSPHRASE MISMATCH]</p>
            ) : null}
            {!vault ? (
              <p className="font-ndot text-[9px] tracking-[0.14em] text-erk-red">
                [VAULT::LOCKED — UNLOCK BEFORE SEALING A BACKUP]
              </p>
            ) : null}
            <div className="flex gap-2">
              <ErkButton
                variant="primary"
                size="lg"
                className="flex-1"
                loading={busy}
                disabled={!vault || pass.length < 10 || !confirm || pass !== confirm}
                onClick={() => void createBackup()}
              >
                <KeyRound size={13} aria-hidden="true" /> CREATE BACKUP
              </ErkButton>
              {hasBackup && mode === 'create' ? (
                <ErkButton variant="ghost" size="lg" onClick={() => setMode('view')} disabled={busy}>
                  CANCEL
                </ErkButton>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      <DotRule />

      {/* restore flow */}
      <section aria-label="Restore backup">
        <ErkSectionTitle right={<ErkBadge tone="dim">[CLIENT-SIDE DECRYPT]</ErkBadge>}>
          RESTORE FROM FILE
        </ErkSectionTitle>
        <p className="mb-3 text-[12px] leading-snug text-erk-dim">
          LOAD A .UCXPBAK FILE (E.G. ON A NEW DEVICE AFTER ROTATION OR LOSS), UNSEAL IT WITH ITS
          PASSPHRASE AND REINSTATE THE ROOM KEYS LOCALLY.
        </p>
        <input
          ref={fileInput}
          type="file"
          accept=".ucxpbak,.json,application/json"
          className="hidden"
          aria-label="Backup file picker"
          onChange={(e) => {
            void pickFile(e.target.files?.[0] ?? null)
            e.target.value = ''
          }}
        />
        <ErkButton
          variant="ghost"
          size="lg"
          className="w-full"
          onClick={() => fileInput.current?.click()}
        >
          <FileUp size={13} aria-hidden="true" /> RESTORE FROM FILE
        </ErkButton>

        {file ? (
          <div className="mt-3 space-y-3">
            <div className="hairline flex items-center justify-between gap-2 p-3">
              <div className="min-w-0">
                <NDotText className="block truncate text-[10px] text-erk">{file.name}</NDotText>
                <span className="font-ndot mt-0.5 block text-[9px] tracking-[0.12em] text-erk-dim">
                  {file.hint ? `HINT :: ${file.hint}` : 'NO HINT IN FILE'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFile(null)}
                className="font-ndot shrink-0 text-[9px] tracking-[0.14em] text-erk-dim hover:text-erk"
              >
                CLEAR
              </button>
            </div>
            <ErkInput
              label="[BACKUP PASSPHRASE]"
              type="password"
              autoComplete="current-password"
              value={restorePass}
              onChange={(e) => setRestorePass(e.target.value)}
              placeholder="UNSEAL"
              aria-label="Restore passphrase"
              disabled={restoreBusy}
            />
            <ErkButton
              variant="primary"
              size="lg"
              className="w-full"
              loading={restoreBusy}
              disabled={!restorePass}
              onClick={() => void runRestore()}
            >
              UNSEAL + RESTORE KEYS
            </ErkButton>
          </div>
        ) : null}

        {restoreErr ? (
          <div className="hairline mt-3 flex items-start gap-2 border-erk-red/60 p-3">
            <AlertTriangle size={13} className="mt-0.5 shrink-0 text-erk-red" aria-hidden="true" />
            <NDotText className="text-[10px] leading-relaxed tracking-[0.12em] text-erk-red">
              {restoreErr}
            </NDotText>
          </div>
        ) : null}

        {restoreSummary ? (
          <div className="hairline mt-3 space-y-2 p-4">
            <div className="flex items-center gap-2">
              <ErkBadge tone="white">[KEY-SHIELD::RESTORED]</ErkBadge>
              {restoreSummary.identityMatch ? (
                <ErkBadge tone="outline">[IDENTITY::CURRENT]</ErkBadge>
              ) : (
                <ErkBadge tone="dim">[IDENTITY::STALE — OLD KEYS ARCHIVED]</ErkBadge>
              )}
            </div>
            <p className="font-ndot text-[10px] tracking-[0.14em] text-erk">
              RESTORE DONE — ROOM KEYS REINSTATED
            </p>
            <p className="text-[12px] leading-snug text-erk-dim">
              {restoreSummary.rooms} ROOM KEY{restoreSummary.rooms === 1 ? '' : 'S'} WRITTEN INTO
              &apos;ERKAMA.ROOMKEYS&apos; {restoreSummary.identityMatch ? '+ VAULT REINSTATED (IDENTITY MATCHES THE SERVER)' : '(ROOM KEYS ONLY — THE BACKUP IDENTITY IS OLDER THAN THE SERVER ONE)'}.
            </p>
            <p className="font-ndot text-[9px] leading-relaxed tracking-[0.12em] text-erk-dim">
              [KEY_BACKUP_RESTORE] — LOGGED CLIENT-SIDE; THE SERVER WRITES THE SAME EVENT WHEN A
              ROTATION INCLUDES A BACKUP.
            </p>
          </div>
        ) : null}
      </section>
    </div>
  )
}

// ── SECTION B — key rotation ─────────────────────────────────

type RotationRoomStatus = 'ECDH' | 'REWRAPPED' | 'HEAL_PENDING' | 'SKIP'

interface RotationRoom {
  id: string
  label: string
  status: RotationRoomStatus
  members?: number
  keyVersion?: number
}

const ROOM_STATUS_META: Record<RotationRoomStatus, { label: string; tone: 'white' | 'red' | 'dim' | 'outline' }> = {
  ECDH: { label: '[ECDH::RE-DERIVED]', tone: 'white' },
  REWRAPPED: { label: '[RE-WRAPPED]', tone: 'outline' },
  HEAL_PENDING: { label: '[HEAL PENDING]', tone: 'red' },
  SKIP: { label: '[SKIPPED]', tone: 'dim' },
}

function RotationTab() {
  const pushToast = useErkama((s) => s.pushToast)
  const [password, setPassword] = useState('')
  const [totp, setTotp] = useState('')
  const [withBackup, setWithBackup] = useState(false)
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [hint, setHint] = useState('')
  const [busy, setBusy] = useState(false)
  const [armed, arm, setArmed] = useArmedTimer()
  const [report, setReport] = useState<{
    rooms: RotationRoom[]
    roomsRekeyed: number
    rotatedAt: string
    withBackup: boolean
  } | null>(null)

  const rotate = async () => {
    if (!armed) {
      arm()
      return
    }
    if (!password) {
      pushToast('error', 'CURRENT PASSWORD REQUIRED — IT RE-SEALS THE VAULT')
      return
    }
    if (withBackup && pass.length < 10) {
      pushToast('error', 'BACKUP PASSPHRASE TOO SHORT — MIN 10 CHARS')
      return
    }
    if (withBackup && pass !== confirm) {
      pushToast('error', 'BACKUP PASSPHRASE MISMATCH')
      return
    }
    if (withBackup && hint.length > 64) {
      pushToast('error', 'HINT TOO LONG — MAX 64')
      return
    }

    setBusy(true)
    setArmed(false)
    try {
      const s = useErkama.getState()
      if (!s.me) throw new Error('NOT SIGNED IN')

      const me = s.me
      // 1. FRESH identity: new ECDH P-256 + ECDSA P-256 pairs.
      const fresh = await e2ee.generateIdentityKeys()
      // Preserve the ML-KEM-1024 pair (or generate one for legacy accounts)
      // so rotation never drops post-quantum hybrid wraps.
      const pq = s.vault?.pqPub && s.vault?.pqPriv
        ? { pub: s.vault.pqPub, priv: s.vault.pqPriv }
        : e2ee.generatePQKeyPair()
      // 2. New SSSS-style vault sealed with the current password (vault.ts packVault).
      const packed = await packVault(fresh.identityPrivJwk, fresh.signingPrivJwk, password, pq)

      const wrappedKeys: RotateKeysBody['wrappedKeys'] = []
      const rooms: RotationRoom[] = []
      const nextRoomKeys: RoomKeysMap = { ...readRoomKeys(), ...s.roomKeys }

      for (const conv of s.conversations) {
        if (conv.type === 'DIRECT') {
          const peer = conv.members.find((m) => m.id !== me.id) ?? conv.members[0]
          if (!peer?.publicIdentityKey?.kty) {
            rooms.push({ id: conv.id, label: roomLabel(conv, me.id), status: 'SKIP' })
            continue
          }
          // The new DIRECT room key = ECDH(fresh priv, peer pub) → HKDF(salt=conversationId).
          // Derive it once to prove the fresh identity genuinely re-keys the room —
          // both peers re-derive this automatically once the server publishes the new
          // public key; nothing is stored server-side for DIRECT rooms.
          await e2ee.deriveConversationKey(fresh.identityPrivJwk, peer.publicIdentityKey, conv.id)
          rooms.push({ id: conv.id, label: roomLabel(conv, me.id), status: 'ECDH' })
          continue
        }

        // GROUP — re-wrap the room key under the FRESH identity. Only a room
        // governor may publish a NEW session version (ISA-008); everyone
        // else replaces only their OWN row at the current version.
        let entry: RoomKeyEntry | undefined = nextRoomKeys[conv.id]
        if (!entry && s.vault) {
          entry = (await healGroupKey(conv, s.vault, s.users)) ?? undefined
          if (entry) nextRoomKeys[conv.id] = entry
        }
        if (!entry) {
          rooms.push({ id: conv.id, label: roomLabel(conv, me.id), status: 'HEAL_PENDING' })
          continue
        }
        // Fresh max version from the server (a stale list snapshot must not
        // produce a version the server would skip).
        let maxVersion = conv.keyVersion
        try {
          const { keys: roomKeyRows } = await api.keys(conv.id)
          maxVersion = roomKeyRows.reduce((m, k) => Math.max(m, k.keyVersion), maxVersion)
        } catch {
          /* fall back to the list snapshot */
        }
        const roles = conv.memberRoles ?? {}
        const hasGovernor = Object.values(roles).some((r) => r === 'OWNER' || r === 'ADMIN')
        const isGovernor = hasGovernor
          ? roles[me.id] === 'OWNER' || roles[me.id] === 'ADMIN'
          : conv.members[0]?.id === me.id
        if (!isGovernor) {
          if (entry.version !== maxVersion) {
            rooms.push({ id: conv.id, label: roomLabel(conv, me.id), status: 'HEAL_PENDING' })
            continue
          }
          // Self-heal row only — own new identity, no room-wide rotation.
          const sealed = await e2ee.wrapKeyFor(entry.keyB64, fresh.identityPrivJwk, fresh.identityPubJwk, conv.id, pq.pub)
          wrappedKeys.push({
            conversationId: conv.id,
            forUserId: me.id,
            wrappedKey: sealed.wrappedKey,
            iv: sealed.iv,
            keyVersion: entry.version,
            pqCt: sealed.pqCt,
          })
          nextRoomKeys[conv.id] = { keyB64: entry.keyB64, version: entry.version }
          rooms.push({
            id: conv.id,
            label: roomLabel(conv, me.id),
            status: 'REWRAPPED',
            members: 1,
            keyVersion: entry.version,
          })
          continue
        }
        const keyVersion = Math.max(maxVersion, conv.keyVersion, 1) + 1
        for (const member of conv.members) {
          const pub =
            member.id === me.id
              ? fresh.identityPubJwk
              : member.publicIdentityKey && member.publicIdentityKey.kty
                ? member.publicIdentityKey
                : (await api.getUser(member.id)).publicIdentityKey
          const pqPub = member.id === me.id ? pq.pub : (member.pqPublicKey ?? null)
          const sealed = await e2ee.wrapKeyFor(entry.keyB64, fresh.identityPrivJwk, pub, conv.id, pqPub)
          wrappedKeys.push({
            conversationId: conv.id,
            forUserId: member.id,
            wrappedKey: sealed.wrappedKey,
            iv: sealed.iv,
            keyVersion,
            pqCt: sealed.pqCt,
          })
        }
        nextRoomKeys[conv.id] = { keyB64: entry.keyB64, version: keyVersion }
        rooms.push({
          id: conv.id,
          label: roomLabel(conv, me.id),
          status: 'REWRAPPED',
          members: conv.members.length,
          keyVersion,
        })
      }

      // 3. Optional passphrase backup in the same atomic action.
      let backupBlob: string | undefined
      let backupSalt: string | undefined
      let backupHint: string | null | undefined
      if (withBackup) {
        const exportJson = JSON.stringify({
          format: 'UCXP-KEY-EXPORT' as const,
          version: 1 as const,
          userId: me.id,
          createdAt: new Date().toISOString(),
          publicIdentityKey: fresh.identityPubJwk,
          signingPublicKey: fresh.signingPubJwk,
          privateIdentityKey: fresh.identityPrivJwk,
          signingPrivateKey: fresh.signingPrivJwk,
          roomKeys: nextRoomKeys,
        } satisfies KeyExport)
        const sealed = await sealBackup(exportJson, pass)
        backupBlob = sealed.backupBlob
        backupSalt = sealed.backupSalt
        backupHint = hint || null
      }

      // 4. One atomic server update: vault + public keys + every wrapped room key.
      const res = await api.rotateKeys({
        vaultBlob: packed.blob,
        vaultSalt: packed.salt,
        publicIdentityKey: fresh.identityPubJwk,
        signingPublicKey: fresh.signingPubJwk,
        wrappedKeys,
        password,
        totp: totp.trim() || undefined,
        pqPublicKey: pq.pub,
        backupBlob,
        backupSalt,
        backupHint,
      })

      // 5. Best-effort local adoption of the fresh identity.
      try {
        const st = useErkama.getState()
        const newVault: Vault = {
          identityPrivJwk: fresh.identityPrivJwk,
          signingPrivJwk: fresh.signingPrivJwk,
          pqPub: pq.pub,
          pqPriv: pq.priv,
          userId: me.id,
          savedAt: Date.now(),
        }
        saveVault(newVault, st.rememberMe)
        st.updateRoomKeys(nextRoomKeys)
        useErkama.setState({
          vault: newVault,
          roomKeys: nextRoomKeys,
          keyCache: {},
          ...(st.me
            ? {
                me: {
                  ...st.me,
                  publicIdentityKey: fresh.identityPubJwk,
                  signingPublicKey: fresh.signingPubJwk,
                  pqPublicKey: pq.pub,
                },
              }
            : {}),
        })
      } catch {
        /* best effort — next boot re-unlocks with the new vault */
      }
      if (withBackup) {
        lsSet(LS_KEYBACKUP, {
          backupBlob,
          backupSalt,
          createdAt: res.rotatedAt,
          hint: backupHint ?? null,
        })
      }

      setReport({ rooms, roomsRekeyed: res.roomsRekeyed, rotatedAt: res.rotatedAt, withBackup: !!backupBlob })
      pushToast('ok', `E2EE IDENTITY ROTATED — ${res.roomsRekeyed} ROOMS RE-KEYED`)
      useErkama.getState().triggerGlyph('confirm')
      setPassword('')
      setTotp('')
      setPass('')
      setConfirm('')
      setHint('')
    } catch (e) {
      pushToast('error', e instanceof ApiError ? e.message : 'KEY ROTATION FAILED')
    } finally {
      setBusy(false)
    }
  }

  const canRotate = password.length > 0 && (!withBackup || (pass.length >= 10 && pass === confirm))

  return (
    <div className="space-y-4">
      <section className="hairline p-4" aria-label="Key rotation">
        <div className="flex items-center justify-between gap-2">
          <NDotText className="flex items-center gap-2 text-[11px]" weight={700}>
            <RefreshCw size={14} aria-hidden="true" /> [KEY ROTATION]
          </NDotText>
          <ErkBadge tone="outline">[ECDH P-256 + ECDSA P-256]</ErkBadge>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-erk-dim">
          GENERATES A FRESH E2EE IDENTITY — NEW ECDH + SIGNING KEY PAIRS, A NEW PASSWORD-SEALED VAULT
          AND EVERY GROUP ROOM KEY RE-WRAPPED FOR ALL MEMBERS — IN ONE ATOMIC SERVER UPDATE. OLD KEYS
          KEEP WORKING FOR OLD MESSAGES VIA YOUR BACKUP FILE.
        </p>
        <p className="font-ndot mt-2 text-[9px] leading-relaxed tracking-[0.12em] text-erk-dim">
          [DIRECT ROOMS RE-KEY BY ECDH RE-DERIVATION · GROUP ROOMS RE-WRAP UNDER THE NEW IDENTITY]
        </p>
      </section>

      <section className="hairline space-y-3 p-4" aria-label="Rotation form">
        <ErkInput
          label="[CURRENT PASSWORD — RE-SEALS THE VAULT]"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="LOGIN PASSWORD"
          aria-label="Current password"
          disabled={busy}
        />

        <ErkInput
          label="[TOTP CODE — ONLY IF 2FA IS ON]"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={totp}
          onChange={(e) => setTotp(e.target.value)}
          placeholder="6-DIGIT CODE"
          aria-label="TOTP code"
          disabled={busy}
        />

        <div className="hairline-b flex items-center justify-between gap-3 pb-3">
          <div className="min-w-0">
            <NDotText className="block text-[11px] text-erk-bright" weight={700}>
              ALSO SEAL A PASSPHRASE BACKUP
            </NDotText>
            <p className="mt-1 text-[11px] leading-snug text-erk-dim">
              CREATES A FRESH DOWNLOADABLE BACKUP IN THE SAME ACTION.
            </p>
          </div>
          <DotSwitch checked={withBackup} onChange={setWithBackup} disabled={busy} label="Seal a backup during rotation" />
        </div>

        {withBackup ? (
          <div className="space-y-3">
            <ErkInput
              label="[BACKUP PASSPHRASE — MIN 10 CHARS]"
              type="password"
              autoComplete="new-password"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              placeholder="MIN 10 CHARACTERS"
              aria-label="Backup passphrase"
              disabled={busy}
            />
            <PassStrength pass={pass} />
            <ErkInput
              label="[CONFIRM PASSPHRASE]"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="REPEAT"
              aria-label="Confirm backup passphrase"
              disabled={busy}
            />
            <ErkInput
              label="[OPTIONAL HINT — MAX 64]"
              type="text"
              maxLength={64}
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              placeholder="NEVER THE PASSPHRASE ITSELF"
              aria-label="Backup hint"
              disabled={busy}
            />
          </div>
        ) : null}

        <ErkButton
          variant={armed ? 'danger' : 'primary'}
          size="lg"
          className="w-full"
          loading={busy}
          disabled={!canRotate}
          onClick={() => void rotate()}
        >
          {armed ? 'ARMED — CLICK AGAIN TO ROTATE' : 'ROTATE NOW'}
        </ErkButton>
        {!canRotate ? (
          <p className="font-ndot text-center text-[9px] tracking-[0.12em] text-erk-dim">
            [ENTER YOUR CURRENT PASSWORD TO ARM]
          </p>
        ) : null}
      </section>

      {report ? (
        <section className="hairline p-4" aria-label="Rotation report">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <NDotText className="text-[11px] text-erk-bright" weight={700}>
              [ROTATION::COMPLETE]
            </NDotText>
            <div className="flex items-center gap-1.5">
              <ErkBadge tone="white">ROTATED {format(new Date(report.rotatedAt), 'HH:mm:ss')}</ErkBadge>
              {report.withBackup ? <ErkBadge tone="outline">BACKUP RESEALED</ErkBadge> : null}
            </div>
          </div>

          <div className="mt-3 max-h-64 space-y-1 overflow-y-auto erk-scroll">
            {report.rooms.length > 0 ? (
              report.rooms.map((r) => {
                const meta = ROOM_STATUS_META[r.status]
                return (
                  <div key={r.id} className="hairline flex items-center justify-between gap-2 p-2.5">
                    <NDotText className="min-w-0 truncate text-[10px] text-erk-fg">{r.label}</NDotText>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {r.status === 'REWRAPPED' && r.members ? (
                        <span className="font-ndot text-[9px] tracking-[0.12em] text-erk-dim">
                          {r.members} MEMBERS · V{r.keyVersion}
                        </span>
                      ) : null}
                      <ErkBadge tone={meta.tone}>{meta.label}</ErkBadge>
                    </div>
                  </div>
                )
              })
            ) : (
              <p className="font-ndot text-[10px] tracking-[0.14em] text-erk-dim">[NO ROOMS TO RE-KEY]</p>
            )}
          </div>

          <p className="font-ndot mt-3 text-[9px] leading-relaxed tracking-[0.12em] text-erk-red">
            [OLD DEVICE SESSIONS MUST RE-UNLOCK — THEIR CACHED VAULT IS THE PREVIOUS IDENTITY]
          </p>
        </section>
      ) : null}
    </div>
  )
}

// ── SECTION C — account deletion ────────────────────────────

function DangerTab({ onDeleted }: { onDeleted?: () => void }) {
  const pushToast = useErkama((s) => s.pushToast)
  const [durability, setDurability] = useState<DurabilityStatus | null>(null)
  const [typed, setTyped] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [armed, arm, setArmed] = useArmedTimer()

  // Account-permanence policy: fetch the live durability status. Real
  // accounts are PERMANENT — the server refuses deletion with 403, so the
  // form is replaced by the policy panel. Only test artifacts get the form.
  useEffect(() => {
    let alive = true
    api
      .durabilityStatus()
      .then((s) => {
        if (alive) setDurability(s)
      })
      .catch(() => {
        /* status unavailable — assume permanence (safe default) */
        if (alive) setDurability(null)
      })
    return () => {
      alive = false
    }
  }, [])

  const permanent = durability?.permanent !== false

  const ready = typed.trim() === 'DELETE' && password.length > 0

  const annihilate = async () => {
    if (!armed) {
      arm()
      return
    }
    if (!ready) {
      pushToast('error', 'TYPE DELETE + ENTER YOUR PASSWORD')
      return
    }
    setBusy(true)
    setArmed(false)
    try {
      await api.deleteAccount({ password })
      clearVault() // wipe every device-local secret: vault, room keys, verified flags
      try {
        window.localStorage.removeItem(LS_KEYBACKUP)
      } catch {
        /* ignore */
      }
      pushToast('ok', 'IDENTITY ANNIHILATED')
      onDeleted?.()
    } catch (e) {
      pushToast('error', e instanceof ApiError ? e.message : 'DELETION FAILED')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <section className="border-t-2 border-erk-red pt-4" aria-label="Account permanence policy">
        <div className="flex items-center justify-between gap-2">
          <NDotText className="flex items-center gap-2 text-[11px] text-erk-red" weight={700}>
            <AlertTriangle size={14} aria-hidden="true" /> [ACCOUNT PERMANENCE]
          </NDotText>
          <ErkBadge tone="white">PERMANENT BY DESIGN</ErkBadge>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-erk-dim">
          ACCOUNTS ON THIS DEPLOYMENT ARE PERMANENT AND CAN NEVER BE DELETED.
          WHOLE SCHOOLS RUN ON UCXP — EVERY REGISTRATION SENT A DATABASE SIGNAL
          THAT PRESERVES THE IDENTITY, SO EVEN AN UPDATE, MIGRATION OR REMOVAL
          CANNOT ERASE IT.
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <ErkBadge tone="outline">DURABILITY LEDGER</ErkBadge>
          <ErkBadge tone="outline">DISK SNAPSHOTS</ErkBadge>
          <ErkBadge tone="outline">BOOT RECONCILE</ErkBadge>
          <ErkBadge tone="outline">RECOVERY FILE</ErkBadge>
        </div>
        <p className="mt-2 text-[11px] leading-snug text-erk-dim">
          SETTINGS → SECURITY → ACCOUNT DURABILITY holds the live ledger state and
          your downloadable recovery file. PASSWORDS remain unrecoverable by
          design — there is no reset, so keep yours safe.
        </p>
      </section>

      {permanent ? (
        <section className="hairline space-y-3 border border-emerald-500/40 p-4" aria-label="Deletion disabled">
          <div className="flex items-center gap-2">
            <ShieldCheck size={14} className="text-erk-ok" aria-hidden="true" />
            <NDotText className="text-[11px] text-erk-ok" weight={700}>
              DELETION DISABLED
            </NDotText>
          </div>
          <p className="text-[12px] leading-relaxed text-erk-dim">
            The server rejects every deletion attempt for this account (403 —
            ACCOUNT PERMANENT). Your username, password, E2EE keys and settings
            are preserved by the append-only durability ledger.
          </p>
          <p className="font-ndot text-[9px] tracking-[0.12em] text-erk-dim">
            [ONLY TEST ARTIFACTS MAY BE DELETED — AND ONLY IMMEDIATELY AFTER USE]
          </p>
        </section>
      ) : (
        <section className="hairline space-y-3 p-4" aria-label="Delete test account form">
        <ErkInput
          label="[TYPE DELETE TO CONFIRM]"
          type="text"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="DELETE"
          aria-label="Type DELETE to confirm"
          disabled={busy}
          {...(typed && typed.trim() !== 'DELETE' ? { 'aria-invalid': true } : {})}
        />
        <ErkInput
          label="[ACCOUNT PASSWORD]"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="LOGIN PASSWORD"
          aria-label="Account password"
          disabled={busy}
        />
        <ErkButton
          variant="danger"
          size="lg"
          className="w-full"
          loading={busy}
          disabled={!ready}
          onClick={() => void annihilate()}
        >
          <Trash2 size={13} aria-hidden="true" /> {armed ? 'DELETE' : 'ARM'}
        </ErkButton>
        {armed ? (
          <p className="font-ndot text-center text-[9px] tracking-[0.12em] text-erk-red">
            [ARMED — CLICK AGAIN TO ANNIHILATE · RESETS IN 4S]
          </p>
        ) : (
          <p className="font-ndot text-center text-[9px] tracking-[0.12em] text-erk-dim">
            [TWO-STEP ARMED · 4S RESET]
          </p>
        )}
        </section>
      )}
    </div>
  )
}
