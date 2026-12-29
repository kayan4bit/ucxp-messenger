// ─────────────────────────────────────────────────────────────
// UCXP TEAMS — E2EE client orchestration (browser only).
//
// One function does everything a signed-in member needs after
// authentication: register a key pair (first device), open the
// password-sealed private key, open every channel-key wrap, and — for
// the manager — bootstrap the first epoch, fill late-joiner wraps and
// rotate after a removal. Returns the unlock state for the UI.
// ─────────────────────────────────────────────────────────────
import { teamApi } from '@/lib/team-api'
import type { TeamKeysPayload } from '@/lib/team-contracts'
import {
  channelKeyFromB64,
  channelKeyToB64,
  decryptTeamMessage,
  encryptTeamMessage,
  generateChannelKey,
  generateTeamKeyPair,
  openChannelKeyWrap,
  teamCryptoSession,
  unwrapTeamPrivateKey,
  wrapChannelKeyFor,
  wrapTeamPrivateKey,
} from '@/lib/team-e2ee'

export interface TeamUnlockState {
  /** true when the channel key for the current epoch is in memory. */
  ready: boolean
  currentEpoch: number
  /** Manager still has work to do (members without a key / wrap). */
  pendingMembers: number
  /** Rotation is required because a removed member holds the epoch. */
  rotationNeeded: boolean
}

const PW_KEY = 'ucxp.team.unlock'

/** SECURITY (2026-12-30 audit H-3): the sign-in/signup pages hand the
 *  password over so the workspace can be unlocked without asking again.
 *  It used to be stored as PLAINTEXT in sessionStorage — any same-origin
 *  script could read it and derive the member's private key offline. It
 *  is now sealed under the device's NON-EXTRACTABLE AES key (IndexedDB,
 *  same seal as the personal vault) before it touches sessionStorage;
 *  a stolen envelope cannot be decrypted by script on another device,
 *  and in-context exfiltration is limited to the WebCrypto surface.
 *  Tab-scoped (sessionStorage), sealed at rest. */
export async function rememberTeamPassword(password: string) {
  try {
    if (!password) {
      sessionStorage.removeItem(PW_KEY)
      return
    }
    const { sealDeviceJson } = await import('@/lib/e2ee/vault')
    const sealed = await sealDeviceJson(JSON.stringify({ pw: password }))
    // sealing unavailable (private mode) → store NOTHING rather than
    // the plaintext; the unlock prompt will ask instead.
    if (sealed) sessionStorage.setItem(PW_KEY, sealed)
  } catch {
    /* storage unavailable — the unlock prompt will ask instead */
  }
}
export function forgetTeamPassword() {
  try {
    sessionStorage.removeItem(PW_KEY)
  } catch {
    /* ignore */
  }
}
export async function recalledTeamPassword(): Promise<string> {
  try {
    const raw = sessionStorage.getItem(PW_KEY)
    if (!raw) return ''
    // legacy plaintext (pre-seal handoff) — accept once, then upgrade
    if (!raw.startsWith('{"v"')) return raw
    const { unsealDeviceJson } = await import('@/lib/e2ee/vault')
    const opened = await unsealDeviceJson<{ pw?: string }>(raw)
    return typeof opened?.pw === 'string' ? opened.pw : ''
  } catch {
    return ''
  }
}

/**
 * Unlock the workspace with the member's password. Idempotent: safe to call
 * on every load and after every manager action.
 *
 * Concurrency-guarded: two tabs / a React double-effect both reaching the
 * "first device has no key" branch would register DIFFERENT key pairs and
 * the loser's private key no longer matches what the server stored. One
 * in-flight promise at a time — callers share the first run's result.
 */
let inflightUnlock: Promise<TeamUnlockState> | null = null

export function unlockTeamWorkspace(password: string): Promise<TeamUnlockState> {
  if (!inflightUnlock) {
    inflightUnlock = unlockTeamWorkspaceOnce(password).finally(() => {
      inflightUnlock = null
    })
  }
  return inflightUnlock
}

async function unlockTeamWorkspaceOnce(password: string): Promise<TeamUnlockState> {
  let keys = await teamApi.keys()

  // 1. First device without a key pair → generate + register (private key
  //    sealed under the password before it ever leaves the device).
  if (!keys.hasPublicKey) {
    const pair = await generateTeamKeyPair()
    const sealed = await wrapTeamPrivateKey(pair.privKey, password)
    await teamApi.registerKey({
      pubKey: JSON.stringify(pair.pubJwk),
      privWrapped: sealed.privWrapped,
      privSalt: sealed.privSalt,
    })
    teamCryptoSession.setPrivateKey(pair.privKey)
    keys = await teamApi.keys()
  } else if (!teamCryptoSession.getPrivateKey()) {
    if (!keys.myWrappedPrivateKey || !keys.myPrivateKeySalt) {
      throw new Error('YOUR ENCRYPTED KEY IS MISSING — ASK THE MANAGER TO RESET YOUR CREDENTIAL')
    }
    // Throws on a wrong password — surfaced by the caller as UNLOCK FAILED.
    teamCryptoSession.setPrivateKey(
      await unwrapTeamPrivateKey(keys.myWrappedPrivateKey, keys.myPrivateKeySalt, password),
    )
  }

  // 2. Manager maintenance: first epoch, late joiners, rotation.
  //    Needs the roster's public keys, which only the manager may read.
  if (keys.role === 'MANAGER') {
    keys = await managerMaintain(keys, password)
  }

  // 3. Open every wrap we hold → channel keys in memory.
  const priv = teamCryptoSession.getPrivateKey()
  if (priv) {
    for (const w of keys.wraps) {
      if (!teamCryptoSession.hasKey(w.epoch)) {
        try {
          teamCryptoSession.setKey(w.epoch, await openChannelKeyWrap(priv, w))
        } catch {
          /* a wrap sealed to an older key pair — skip */
        }
      }
    }
  }

  return {
    ready: keys.currentEpoch === 0 || teamCryptoSession.hasKey(keys.currentEpoch),
    currentEpoch: keys.currentEpoch,
    pendingMembers: keys.unwrappedMembers.length,
    rotationNeeded: keys.rotationNeeded,
  }
}

async function memberPub(memberId: string): Promise<JsonWebKey | null> {
  const raw = await teamApi.memberPublicKey(memberId)
  if (!raw) return null
  try {
    return JSON.parse(raw) as JsonWebKey
  } catch {
    return null
  }
}

async function managerMaintain(first: TeamKeysPayload, _password: string): Promise<TeamKeysPayload> {
  let keys = first
  const priv = teamCryptoSession.getPrivateKey()
  if (!priv) return keys

  const needBootstrap = keys.currentEpoch === 0
  const needRotation = keys.rotationNeeded

  if (needBootstrap || needRotation) {
    // New epoch: fresh random key, sealed to every active keyed member.
    const channelKey = generateChannelKey()
    const wraps: Array<{ memberId: string; ephPub: string; iv: string; ct: string }> = []
    for (const m of keys.members) {
      if (m.status !== 'ACTIVE' || !m.hasPublicKey) continue
      const pub = await memberPub(m.id)
      if (!pub) continue
      const w = await wrapChannelKeyFor(channelKey, pub)
      wraps.push({ memberId: m.id, ephPub: w.ephPub, iv: w.iv, ct: w.ct })
    }
    if (wraps.length === 0) return keys
    const res = await teamApi.bootstrapKeys(wraps)
    teamCryptoSession.setKey(res.epoch, channelKey)
    keys = await teamApi.keys()
    // Any member that still has no public key is a "pending" member: they
    // get the key on their next unlock via the wrap step below.
  }

  // Late joiners for the current epoch (they registered a key after the
  // epoch was created). The manager seals the current key to them here.
  if (keys.currentEpoch > 0) {
    // FRESH-PAGE FIX: on a reload (no same-session bootstrap) the channel
    // key is not in memory yet — open the manager's OWN wrap for the
    // current epoch first, otherwise late-joiner sealing silently never
    // runs and new members stay locked out of the workspace.
    let current = teamCryptoSession.getKey(keys.currentEpoch)
    if (!current) {
      const myWrap = keys.wraps.find((w) => w.epoch === keys.currentEpoch)
      if (myWrap) {
        try {
          current = await openChannelKeyWrap(priv, myWrap)
          teamCryptoSession.setKey(keys.currentEpoch, current)
        } catch {
          /* a wrap sealed to an older key pair — cannot maintain */
        }
      }
    }
    if (current) {
      for (const m of keys.unwrappedMembers) {
        if (!m.hasPublicKey) continue
        const pub = await memberPub(m.id)
        if (!pub) continue
        const w = await wrapChannelKeyFor(current, pub)
        await teamApi.wrapKeyForMember(m.id, { ephPub: w.ephPub, iv: w.iv, ct: w.ct })
      }
      if (keys.unwrappedMembers.some((m) => m.hasPublicKey)) keys = await teamApi.keys()
    }
  }
  return keys
}

/** Issue a brand-new member's key pair under the TEMPORARY password and
 *  seal the current channel key to it — used by the manager at provision time. */
export async function issueMemberKeys(temporaryPassword: string) {
  const pair = await generateTeamKeyPair()
  const sealed = await wrapTeamPrivateKey(pair.privKey, temporaryPassword)
  const epochKey = currentChannelKey()
  let channelWrap: { ephPub: string; iv: string; ct: string } | undefined
  if (epochKey) channelWrap = await wrapChannelKeyFor(epochKey, pair.pubJwk)
  return {
    e2eePubKey: JSON.stringify(pair.pubJwk),
    e2eePrivWrapped: sealed.privWrapped,
    e2eePrivSalt: sealed.privSalt,
    channelWrap,
  }
}

export function currentChannelKey(): Uint8Array | null {
  return teamCryptoSession.currentKey()
}

/** Re-seal the private key under a NEW password (password change flow). */
export async function resealPrivateKey(newPassword: string) {
  const priv = teamCryptoSession.getPrivateKey()
  if (!priv) throw new Error('UNLOCK THE WORKSPACE FIRST')
  const sealed = await wrapTeamPrivateKey(priv, newPassword)
  return { e2eePrivWrapped: sealed.privWrapped, e2eePrivSalt: sealed.privSalt }
}

export async function sealForChannel(
  teamId: string,
  conversationId: string,
  epoch: number,
  plaintext: string,
): Promise<{ body: string; bodyFormat: 'e2ee-v1'; keyEpoch: number }> {
  const key = teamCryptoSession.getKey(epoch)
  if (!key) throw new Error('WORKSPACE KEY NOT UNLOCKED')
  const sealed = await encryptTeamMessage(key, teamId, conversationId, epoch, plaintext)
  return { body: sealed.body, bodyFormat: 'e2ee-v1', keyEpoch: sealed.keyEpoch }
}

export async function openFromChannel(
  teamId: string,
  conversationId: string,
  epoch: number,
  body: string,
): Promise<string> {
  const key = teamCryptoSession.getKey(epoch)
  if (!key) throw new Error(`NO KEY FOR EPOCH ${epoch}`)
  return decryptTeamMessage(key, teamId, conversationId, epoch, body)
}

export function clearTeamCrypto() {
  teamCryptoSession.clear()
}

export { channelKeyToB64, channelKeyFromB64 }
