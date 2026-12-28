// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — Web Push engine (server side).
//
// Delivers REAL lock-screen / closed-tab system notifications:
//   • a new message in any conversation the user belongs to
//   • an incoming call (persistent popup for the whole ring window)
//
// PRIVACY INVARIANT (E2EE): payloads carry METADATA ONLY — sender
// display name + conversation name + ids. NEVER message plaintext,
// NEVER ciphertext. The push service (Mozilla/Google/Apple) sees the
// same metadata the server already stores; content stays sealed.
//
// VAPID keys resolution order (same trust boundary as db itself):
//   1. env UCXP_VAPID_PUBLIC_KEY / UCXP_VAPID_PRIVATE_KEY
//   2. db/sync/vapid.json (ships inside the database snapshot, survives
//      platform restarts that rewrite .env)
// Fail-closed: without keys the push functions no-op (never crash the
// API path that triggered them).
// ─────────────────────────────────────────────────────────────

import { readFileSync } from 'fs'
import path from 'path'
// web-push is CommonJS without a default export — Turbopack rejects
// `import webpush from 'web-push'`; named imports are the safe interop.
import { sendNotification as webpushSend, setVapidDetails } from 'web-push'
import { db } from '@/lib/db'
import { dbDir } from '@/lib/paths'

export interface VapidCredentials {
  publicKey: string
  privateKey: string
  subject: string
}

let cachedVapid: VapidCredentials | null | undefined

/** Resolve VAPID credentials (env → db/sync/vapid.json). Cached; null when unconfigured. */
export function getVapid(): VapidCredentials | null {
  if (cachedVapid !== undefined) return cachedVapid
  try {
    const pub = process.env.UCXP_VAPID_PUBLIC_KEY
    const priv = process.env.UCXP_VAPID_PRIVATE_KEY
    if (pub && priv) {
      cachedVapid = {
        publicKey: pub.trim(),
        privateKey: priv.trim(),
        subject: process.env.UCXP_VAPID_SUBJECT?.trim() || 'mailto:security@erkama.dev',
      }
      setVapidDetails(
        cachedVapid.subject,
        cachedVapid.publicKey,
        cachedVapid.privateKey,
      )
      return cachedVapid
    }
    // BUGFIX (standalone cwd): resolve through the project root — the
    // standalone server chdir's into .next/standalone, so a
    // process.cwd()-relative read never found db/sync/vapid.json and
    // web push silently regenerated keys on every boot.
    const file = path.join(dbDir(), 'sync', 'vapid.json')
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<VapidCredentials>
    if (raw.publicKey && raw.privateKey) {
      cachedVapid = {
        publicKey: raw.publicKey,
        privateKey: raw.privateKey,
        subject: raw.subject?.trim() || 'mailto:security@erkama.dev',
      }
      setVapidDetails(
        cachedVapid.subject,
        cachedVapid.publicKey,
        cachedVapid.privateKey,
      )
      return cachedVapid
    }
  } catch {
    /* unconfigured — push disabled, feature degrades gracefully */
  }
  cachedVapid = null
  return null
}

/** Payload shapes delivered over Web Push (metadata only — see header).
 *  `context: 'team'` marks a TEAM payload: the service worker then
 *  suppresses popups when a focused /team window exists (and NOT when a
 *  personal window is focused), and uses `deepLink` to route the tap
 *  back into the team workspace. */
export type PushPayload =
  | {
      type: 'message'
      conversationId: string
      conversationName: string | null
      senderId: string
      senderName: string
      messageKind: string
      ts: number
      /** 'team' → team-workspace payload (team member targets). */
      context?: 'team'
      /** Client route for the tap (team: '/team/chat?conv=<id>'). */
      deepLink?: string
    }
  | {
      type: 'call'
      conversationId: string
      conversationName: string | null
      callId: string
      callKind: 'audio' | 'video'
      fromUserId: string
      fromName: string
      /** Ring window in seconds — the SW auto-closes the popup after it. */
      ringSeconds: number
      ts: number
      /** 'team' → team-workspace payload (team member targets). */
      context?: 'team'
      /** Client route for the tap (team: '/team/chat?conv=<id>'). */
      deepLink?: string
    }
  | {
      type: 'security'
      /** machine reason: new-device | lockdown | key-change */
      reason: string
      /** human-safe, content-free summary */
      title: string
      body: string
      ts: number
    }

interface SendResult {
  sent: number
  pruned: number
}

/** Deliver one payload to every device of ONE user; prune dead subscriptions. */
async function sendToUser(userId: string, payload: PushPayload, ttlSeconds: number): Promise<SendResult> {
  const result: SendResult = { sent: 0, pruned: 0 }
  if (!getVapid()) return result

  let subs: Array<{ id: string; endpoint: string; p256dh: string; auth: string }> = []
  try {
    subs = await db.pushSubscription.findMany({
      where: { userId },
      select: { id: true, endpoint: true, p256dh: true, auth: true },
    })
  } catch {
    return result
  }
  if (subs.length === 0) return result

  const body = JSON.stringify(payload)
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpushSend(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          body,
          // lowercase `urgency` — the web-push runtime reads options.urgency;
          // the previous uppercase `Urgency` was silently ignored, so call
          // rings went out at normal priority (audit F-11, real bug).
          { TTL: ttlSeconds, urgency: payload.type === 'call' ? 'high' : 'normal' },
        )
        result.sent++
      } catch (err) {
        const status =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? (err as { statusCode?: number }).statusCode
            : undefined
        // 404/410 = the subscription expired or the browser uninstalled it;
        // 403 = the subscription is bound to a DIFFERENT VAPID public key
        // than the one this server now signs with (key rotation) — every
        // future send would fail the same way, so prune as dead too
        // (audit C5-F2 rotation support).
        if (status === 404 || status === 410 || status === 403) {
          await db.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {})
          result.pruned++
        }
      }
    }),
  )
  return result
}

/** All other members of a conversation (the push targets). */
async function otherMembers(conversationId: string, excludeUserId: string): Promise<string[]> {
  try {
    const rows = await db.conversationMember.findMany({
      where: { conversationId, NOT: { userId: excludeUserId } },
      select: { userId: true },
    })
    return rows.map((r) => r.userId)
  } catch {
    return []
  }
}

async function conversationName(conversationId: string): Promise<string | null> {
  try {
    const conv = await db.conversation.findUnique({
      where: { id: conversationId },
      select: { name: true },
    })
    return conv?.name ?? null
  } catch {
    return null
  }
}

/**
 * Fire-and-forget message fanout. Called from the message POST path after
 * the row is committed; NEVER awaited by the request (latency stays flat)
 * and NEVER throws.
 */
export async function pushNewMessage(input: {
  conversationId: string
  senderId: string
  senderName: string
  messageKind: string
}): Promise<void> {
  try {
    const targets = await otherMembers(input.conversationId, input.senderId)
    if (targets.length === 0) return
    const convName = await conversationName(input.conversationId)
    const payload: PushPayload = {
      type: 'message',
      conversationId: input.conversationId,
      conversationName: convName,
      senderId: input.senderId,
      senderName: input.senderName,
      messageKind: input.messageKind,
      ts: Date.now(),
    }
    await Promise.all(targets.map((uid) => sendToUser(uid, payload, 120)))
  } catch {
    /* push is an enhancement — swallow everything */
  }
}

/**
 * Fire-and-forget security alert (new-device sign-in, lockdown, key
 * change). Content-free by construction — no locations, no IPs.
 */
export async function pushSecurityAlert(input: {
  userId: string
  reason: string
  title: string
  body: string
}): Promise<void> {
  try {
    const payload: PushPayload = {
      type: 'security',
      reason: input.reason,
      title: input.title,
      body: input.body,
      ts: Date.now(),
    }
    await sendToUser(input.userId, payload, 600)
  } catch {
    /* push is an enhancement — swallow everything */
  }
}

/**
 * Fire-and-forget incoming-call fanout. The client POSTs /api/push/call-ring
 * (authenticated + membership-checked) right after the socket invite so a
 * LOCKED or CLOSED browser still gets a real system popup for the ring.
 */
export async function pushIncomingCall(input: {
  conversationId: string
  senderId: string
  senderName: string
  callId: string
  callKind: 'audio' | 'video'
  ringSeconds?: number
  /** PRIVACY: when provided, only these members are rung (blocks +
   *  whoCanCall already enforced by the caller of this function). */
  allowedTargets?: string[]
}): Promise<void> {
  try {
    const all = await otherMembers(input.conversationId, input.senderId)
    const targets = input.allowedTargets ? all.filter((id) => input.allowedTargets!.includes(id)) : all
    if (targets.length === 0) return
    const convName = await conversationName(input.conversationId)
    const payload: PushPayload = {
      type: 'call',
      conversationId: input.conversationId,
      conversationName: convName,
      callId: input.callId,
      callKind: input.callKind,
      fromUserId: input.senderId,
      fromName: input.senderName,
      ringSeconds: Math.min(Math.max(input.ringSeconds ?? 45, 10), 120),
      ts: Date.now(),
    }
    await Promise.all(targets.map((uid) => sendToUser(uid, payload, payload.ringSeconds + 30)))
  } catch {
    /* push is an enhancement — swallow everything */
  }
}

// ─────────────────────────────────────────────────────────────
// TEAM WEB PUSH — the `username@team` workspace universe. Team members
// have no consumer User row and authenticate via the team cookie, so
// their devices live in TeamPushSubscription (keyed to TeamMember).
// Identical privacy invariant: METADATA ONLY — never message plaintext
// (team bodies are at-rest-sealed or E2EE ciphertext; neither is ever
// put in a push payload). Same pruning and fail-closed rules as the
// personal pipeline above.
// ─────────────────────────────────────────────────────────────

/**
 * Deliver one payload to every device of ONE team member; prune dead
 * subscriptions on 404/410/403 (expired / rotated to another VAPID
 * key) — the exact semantics of sendToUser, on the team table.
 */
export async function sendToTeamMember(
  memberId: string,
  payload: PushPayload,
  ttlSeconds: number,
): Promise<SendResult> {
  const result: SendResult = { sent: 0, pruned: 0 }
  if (!getVapid()) return result

  let subs: Array<{ id: string; endpoint: string; p256dh: string; auth: string }> = []
  try {
    subs = await db.teamPushSubscription.findMany({
      where: { teamMemberId: memberId },
      select: { id: true, endpoint: true, p256dh: true, auth: true },
    })
  } catch {
    return result
  }
  if (subs.length === 0) return result

  const body = JSON.stringify(payload)
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpushSend(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          body,
          { TTL: ttlSeconds, urgency: payload.type === 'call' ? 'high' : 'normal' },
        )
        result.sent++
      } catch (err) {
        const status =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? (err as { statusCode?: number }).statusCode
            : undefined
        if (status === 404 || status === 410 || status === 403) {
          await db.teamPushSubscription.delete({ where: { id: sub.id } }).catch(() => {})
          result.pruned++
        }
      }
    }),
  )
  return result
}

/** All other TEAM members of a team conversation (the push targets). */
async function otherTeamMembers(conversationId: string, excludeMemberId: string): Promise<string[]> {
  try {
    const rows = await db.teamConversationMember.findMany({
      where: { conversationId, NOT: { memberId: excludeMemberId } },
      select: { memberId: true },
    })
    return rows.map((r) => r.memberId)
  } catch {
    return []
  }
}

async function teamConversationName(conversationId: string): Promise<string | null> {
  try {
    const conv = await db.teamConversation.findUnique({
      where: { id: conversationId },
      select: { name: true },
    })
    return conv?.name ?? null
  } catch {
    return null
  }
}

/**
 * Fire-and-forget TEAM message fanout. Called from the team message POST
 * path after the row is committed; never awaited by the request and never
 * throws. Payload is metadata-only with a deep link back to the channel.
 */
export async function pushTeamNewMessage(input: {
  conversationId: string
  teamId: string
  senderMemberId: string
  senderName: string
  messageKind: string
}): Promise<void> {
  try {
    const targets = await otherTeamMembers(input.conversationId, input.senderMemberId)
    if (targets.length === 0) return
    const convName = await teamConversationName(input.conversationId)
    const payload: PushPayload = {
      type: 'message',
      conversationId: input.conversationId,
      conversationName: convName,
      senderId: input.senderMemberId,
      senderName: input.senderName,
      messageKind: input.messageKind,
      ts: Date.now(),
      context: 'team',
      deepLink: `/team/chat?conv=${encodeURIComponent(input.conversationId)}`,
    }
    await Promise.all(targets.map((mid) => sendToTeamMember(mid, payload, 120)))
  } catch {
    /* push is an enhancement — swallow everything */
  }
}

/**
 * Fire-and-forget TEAM incoming-call fanout. The team caller's client
 * POSTs /api/team/push/call-ring (authenticated + membership-checked)
 * right after the realtime invite so LOCKED or CLOSED team-member
 * browsers still get a real system popup for the whole ring window.
 * Returns the number of device deliveries attempted successfully
 * (0 on any failure — never throws).
 */
export async function pushTeamIncomingCall(input: {
  conversationId: string
  senderMemberId: string
  senderName: string
  callId: string
  callKind: 'audio' | 'video'
  ringSeconds?: number
}): Promise<number> {
  try {
    const targets = await otherTeamMembers(input.conversationId, input.senderMemberId)
    if (targets.length === 0) return 0
    const convName = await teamConversationName(input.conversationId)
    // Clamp the ring window 10..120s — a malicious client cannot ask for
    // an eternal popup nor a sub-perceptual blink.
    const ringSeconds = Math.min(Math.max(input.ringSeconds ?? 45, 10), 120)
    const payload: PushPayload = {
      type: 'call',
      conversationId: input.conversationId,
      conversationName: convName,
      callId: input.callId,
      callKind: input.callKind,
      fromUserId: input.senderMemberId,
      fromName: input.senderName,
      ringSeconds,
      ts: Date.now(),
      context: 'team',
      deepLink: `/team/chat?conv=${encodeURIComponent(input.conversationId)}`,
    }
    const results = await Promise.all(
      targets.map((mid) => sendToTeamMember(mid, payload, payload.ringSeconds + 30)),
    )
    return results.reduce((n, r) => n + r.sent, 0)
  } catch {
    /* push is an enhancement — swallow everything */
    return 0
  }
}
