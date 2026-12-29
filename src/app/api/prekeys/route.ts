// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — /api/prekeys — X3DH prekey bundle distribution.
//
// Olm-style asynchronous 1:1 session initiation. Clients publish PUBLIC
// prekey halves here (signed prekey + one-time prekeys); the private
// halves NEVER leave the owner's sealed device storage.
//
//   POST  { prekeys: [{ keyId, pubJwk, signature, isOneTime }] }
//         → store, signature-verified against the uploader's identity
//           signing key (server-enforced — a stolen identity PUBLIC key
//           cannot publish prekeys without the private signing key).
//   GET   ?userId=X → bundle fetch for session initiation:
//           { identityKey, signingKey, signedPrekey{keyId,pubJwk,signature},
//             oneTimePrekey{keyId,pubJwk}|null } — one one-time prekey is
//           consumed ATOMICALLY per fetch (session-root unlinkability).
//   GET   ?self=1   → owner's own bundle status (top-up/prune bookkeeping):
//           { signedPrekeyId|null, oneTimeRemaining, consumedKeyIds }
//
// PRIVACY: only crypto public keys travel — no profile data. Rate
// limited per user. Bounded bodies. Everything is a JWK string.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { db } from '@/lib/db'
import { requireUser, HttpError, errorResponse, assertBoundedBody, checkRate } from '@/lib/auth'

const B64_RE = /^[A-Za-z0-9+/=_-]+={0,2}$/
const MAX_BATCH = 24
const MAX_STORED_ONE_TIME = 40
const PREKEY_SIG_PREFIX = 'UCXP-PREKEY-SIG-v1'

interface PrekeyPubJwk {
  kty: string
  crv: string
  x: string
  y: string
}

function isPublicJwk(v: unknown): v is PrekeyPubJwk {
  return (
    !!v &&
    typeof v === 'object' &&
    (v as PrekeyPubJwk).kty === 'EC' &&
    (v as PrekeyPubJwk).crv === 'P-256' &&
    typeof (v as PrekeyPubJwk).x === 'string' &&
    typeof (v as PrekeyPubJwk).y === 'string'
  )
}

/** ML-KEM-1024 public key shape for a pure-PQ prekey. */
function isPQPrekeyPub(v: unknown): v is { k: 'ml-kem-1024'; pk: string } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as { k?: unknown; pk?: unknown }
  return (
    o.k === 'ml-kem-1024' &&
    typeof o.pk === 'string' &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(o.pk) &&
    o.pk.length === 2092
  )
}

const PQ_PREKEY_SIG_PREFIX = 'UCXP-PQPREKEY-SIG-v1'

/** Verify an ML-DSA-65 signature over a PQ prekey (server-enforced). */
async function verifyPQPrekeySignature(
  signingPubRaw: string | null | undefined,
  userId: string,
  keyId: number,
  pub: { k: string; pk: string },
  signatureB64: string,
): Promise<boolean> {
  try {
    if (!signingPubRaw) return false
    const spk = JSON.parse(signingPubRaw) as { k?: unknown; pk?: unknown }
    if (spk.k !== 'ml-dsa-65' || typeof spk.pk !== 'string') return false
    const canonical = JSON.stringify({ k: pub.k, pk: pub.pk })
    const data = new TextEncoder().encode(
      [PQ_PREKEY_SIG_PREFIX, userId, String(keyId), canonical].join('|'),
    )
    const sig = Uint8Array.from(atob(signatureB64), (c) => c.charCodeAt(0))
    const pk = Uint8Array.from(atob(spk.pk), (c) => c.charCodeAt(0))
    return ml_dsa65.verify(sig, data, pk)
  } catch {
    return false
  }
}

function canonJwk(j: PrekeyPubJwk): string {
  return JSON.stringify({ crv: j.crv, kty: j.kty, x: j.x, y: j.y })
}

async function verifyPrekeySignature(
  signingPubJwkRaw: string,
  userId: string,
  keyId: number,
  pubJwk: PrekeyPubJwk,
  signatureB64: string,
): Promise<boolean> {
  try {
    const signingPub = JSON.parse(signingPubJwkRaw) as PrekeyPubJwk
    const subtle = globalThis.crypto?.subtle
    if (!subtle) throw new HttpError(500, 'WEBCRYPTO UNAVAILABLE')
    const key = await subtle.importKey(
      'jwk',
      { kty: signingPub.kty, crv: signingPub.crv, x: signingPub.x, y: signingPub.y },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    )
    const data = new TextEncoder().encode(
      [PREKEY_SIG_PREFIX, userId, String(keyId), canonJwk(pubJwk)].join('|'),
    )
    const sigBytes = Uint8Array.from(atob(signatureB64), (c) => c.charCodeAt(0))
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sigBytes, data)
  } catch {
    return false
  }
}

// ── POST: publish prekeys (signature enforced server-side) ──
export async function POST(req: NextRequest) {
  try {
    const me = await requireUser(req)
    if (!checkRate(`prekeys-post:${me.id}`, 12, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    assertBoundedBody(req, 131_072) // 128 KB — a JWK batch is tiny

    const body = (await req.json().catch(() => null)) as {
      prekeys?: Array<{
        keyId?: unknown
        pubJwk?: unknown
        signature?: unknown
        isOneTime?: unknown
        pqPubJwk?: unknown
        pqSignature?: unknown
      }>
    } | null
    if (!body || !Array.isArray(body.prekeys) || body.prekeys.length === 0) {
      throw new HttpError(400, 'INVALID BODY')
    }
    if (body.prekeys.length > MAX_BATCH) throw new HttpError(400, 'TOO MANY PREKEYS')

    const validated: Array<{
      keyId: number
      pubJwk: PrekeyPubJwk
      signature: string
      isOneTime: boolean
      pqPubJwk?: { k: 'ml-kem-1024'; pk: string }
      pqSignature?: string
    }> = []
    for (const p of body.prekeys) {
      const keyId = p.keyId
      if (!Number.isInteger(keyId) || (keyId as number) < 0 || (keyId as number) > 2_147_483_647) {
        throw new HttpError(400, 'INVALID keyId')
      }
      if (!isPublicJwk(p.pubJwk)) throw new HttpError(400, 'INVALID PREKEY JWK')
      if (typeof p.signature !== 'string' || p.signature.length === 0 || !B64_RE.test(p.signature)) {
        throw new HttpError(400, 'INVALID PREKEY SIGNATURE')
      }
      const ok = await verifyPrekeySignature(
        me.signingPublicKey,
        me.id,
        keyId as number,
        p.pubJwk,
        p.signature,
      )
      if (!ok) throw new HttpError(400, 'PREKEY SIGNATURE INVALID — unsigned prekeys are refused')
      // PURE POST-QUANTUM: an ML-KEM-1024 prekey half, signed with the
      // account's ML-DSA-65 key. Optional (legacy clients send none).
      let pqPubJwk: { k: 'ml-kem-1024'; pk: string } | undefined
      let pqSignature: string | undefined
      if (p.pqPubJwk !== undefined && p.pqPubJwk !== null) {
        if (!isPQPrekeyPub(p.pqPubJwk)) throw new HttpError(400, 'INVALID PQ PREKEY')
        if (typeof p.pqSignature !== 'string' || p.pqSignature.length === 0) {
          throw new HttpError(400, 'PQ PREKEY SIGNATURE REQUIRED')
        }
        const pqOk = await verifyPQPrekeySignature(
          me.pqSigningPubKey,
          me.id,
          keyId as number,
          p.pqPubJwk,
          p.pqSignature,
        )
        if (!pqOk) throw new HttpError(400, 'PQ PREKEY SIGNATURE INVALID')
        pqPubJwk = { k: 'ml-kem-1024', pk: p.pqPubJwk.pk }
        pqSignature = p.pqSignature
      }
      validated.push({
        keyId: keyId as number,
        pubJwk: p.pubJwk,
        signature: p.signature,
        isOneTime: p.isOneTime === true,
        pqPubJwk,
        pqSignature,
      })
    }

    for (const p of validated) {
      await db.prekey.upsert({
        where: { userId_keyId: { userId: me.id, keyId: p.keyId } },
        update: {
          pubJwk: canonJwk(p.pubJwk),
          signature: p.signature,
          isOneTime: p.isOneTime,
          ...(p.pqPubJwk ? { pqPubJwk: JSON.stringify(p.pqPubJwk), pqSignature: p.pqSignature } : {}),
        },
        create: {
          userId: me.id,
          keyId: p.keyId,
          pubJwk: canonJwk(p.pubJwk),
          signature: p.signature,
          isOneTime: p.isOneTime,
          ...(p.pqPubJwk ? { pqPubJwk: JSON.stringify(p.pqPubJwk), pqSignature: p.pqSignature } : {}),
        },
      })
    }

    // Cap the stored one-time pool: drop the OLDEST consumed rows first.
    const pool = await db.prekey.findMany({
      where: { userId: me.id, isOneTime: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true, consumedAt: true },
    })
    if (pool.length > MAX_STORED_ONE_TIME) {
      const excess = pool.length - MAX_STORED_ONE_TIME
      const consumed = pool.filter((r) => r.consumedAt)
      const victims = [
        ...consumed.slice(0, excess),
        ...pool.filter((r) => !r.consumedAt).slice(0, Math.max(0, excess - consumed.length)),
      ].slice(0, excess)
      for (const v of victims) await db.prekey.delete({ where: { id: v.id } }).catch(() => {})
    }

    return NextResponse.json({ ok: true, stored: body.prekeys.length })
  } catch (err) {
    return errorResponse(err)
  }
}

// ── GET: bundle fetch (consume one OTK) or self status ──────
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    const params = req.nextUrl.searchParams

    // ── self status: key bookkeeping for the owner's device ──
    if (params.get('self') === '1') {
      if (!checkRate(`prekeys-self:${me.id}`, 30, 60_000)) throw new HttpError(429, 'RATE LIMITED')
      const rows = await db.prekey.findMany({
        where: { userId: me.id },
        orderBy: { keyId: 'desc' },
        select: { keyId: true, isOneTime: true, consumedAt: true, pqPubJwk: true },
      })
      const signed = rows.find((r) => !r.isOneTime)
      const signedPq = rows.find((r) => !r.isOneTime && r.pqPubJwk)
      const oneTimeRemaining = rows.filter((r) => r.isOneTime && !r.consumedAt).length
      const pqOneTimeRemaining = rows.filter((r) => r.isOneTime && !r.consumedAt && r.pqPubJwk).length
      const consumedKeyIds = rows.filter((r) => r.isOneTime && r.consumedAt).map((r) => r.keyId)
      return NextResponse.json({
        signedPrekeyId: signed?.keyId ?? null,
        oneTimeRemaining,
        consumedKeyIds,
        pqSignedPrekeyId: signedPq?.keyId ?? null,
        pqOneTimeRemaining,
      })
    }

    // ── bundle fetch for session initiation ──
    const targetId = params.get('userId')
    if (!targetId) throw new HttpError(400, 'userId OR self=1 REQUIRED')
    if (!checkRate(`prekeys-fetch:${me.id}`, 30, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    // ISA-008: per-pair cap — a single requester cannot drain a target's
    // one-time prekey pool even inside a shared conversation.
    if (!checkRate(`prekeys-pair:${me.id}:${targetId}`, 30, 60 * 60_000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }
    if (targetId.length > 128) throw new HttpError(400, 'INVALID userId')

    const target = await db.user.findUnique({
      where: { id: targetId },
      select: {
        id: true,
        status: true,
        publicIdentityKey: true,
        signingPublicKey: true,
        // PQXDH: the peer's ML-KEM-1024 public key rides the bundle so the
        // initiator can encapsulate the hybrid session root.
        pqPubKey: true,
        pqSigningPubKey: true,
      },
    })
    if (!target || target.status === 'BANNED') throw new HttpError(404, 'NO PREKEY BUNDLE')

    const signed = await db.prekey.findFirst({
      where: { userId: targetId, isOneTime: false },
      orderBy: { keyId: 'desc' },
    })
    if (!signed) throw new HttpError(404, 'NO PREKEY BUNDLE — peer must sign in once to publish one')

    // ISA-008: one-time prekeys are only consumed for a requester who
    // shares a conversation with the target (session initiation always
    // happens after the conversation row exists). Anyone else gets the
    // signed-prekey-only bundle — still 3-DH X3DH — without draining OTKs.
    const sharesConversation = await db.conversationMember.findFirst({
      where: { userId: targetId, conversation: { members: { some: { userId: me.id } } } },
      select: { conversationId: true },
    })

    // Atomic one-time consume: only an UNconsumed row transitions, so two
    // racing initiators can never receive the same one-time prekey.
    let oneTime: { keyId: number; pubJwk: string } | null = null
    let oneTimePQ: { keyId: number; pubJwk: { k: string; pk: string }; signature: string | null } | null = null
    for (let attempt = 0; sharesConversation && attempt < 4 && !oneTime; attempt++) {
      const candidate = await db.prekey.findFirst({
        where: { userId: targetId, isOneTime: true, consumedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, keyId: true, pubJwk: true, pqPubJwk: true, pqSignature: true },
      })
      if (!candidate) break
      const claimed = await db.prekey.updateMany({
        where: { id: candidate.id, consumedAt: null },
        data: { consumedAt: new Date() },
      })
      if (claimed.count === 1) {
        oneTime = { keyId: candidate.keyId, pubJwk: candidate.pubJwk }
        if (candidate.pqPubJwk) {
          try {
            oneTimePQ = { keyId: candidate.keyId, pubJwk: JSON.parse(candidate.pqPubJwk), signature: candidate.pqSignature ?? null }
          } catch {
            oneTimePQ = null
          }
        }
      }
    }

    // PQXDH: surface the peer's PQ public key when present and well-formed.
    // Shape-checked here (server-side sanity); the CLIENT re-validates with
    // parsePQPub before any encapsulation (defense in depth).
    let pqPub: { k: string; pk: string } | null = null
    if (target.pqPubKey) {
      try {
        const v = JSON.parse(target.pqPubKey) as unknown
        if (
          v && typeof v === 'object' && !Array.isArray(v) &&
          (v as { k?: unknown }).k === 'ml-kem-1024' &&
          typeof (v as { pk?: unknown }).pk === 'string'
        ) pqPub = v as { k: string; pk: string }
      } catch {
        pqPub = null
      }
    }

    return NextResponse.json({
      identityKey: JSON.parse(target.publicIdentityKey),
      signingKey: JSON.parse(target.signingPublicKey),
      signedPrekey: {
        keyId: signed.keyId,
        // CRITICAL FIX: this was returned as the RAW JSON string while the
        // one-time prekey (and every other JWK in the bundle) was parsed.
        // The client then canonicalized a string, the prekey signature
        // never verified, X3DH refused the handshake and every new DIRECT
        // conversation failed with "NO ENCRYPTION KEY" — messages could
        // not be sent or decrypted.
        pubJwk: JSON.parse(signed.pubJwk) as PrekeyPubJwk,
        signature: signed.signature,
      },
      oneTimePrekey: oneTime
        ? { keyId: oneTime.keyId, pubJwk: JSON.parse(oneTime.pubJwk) }
        : null,
      // PURE POST-QUANTUM — ML-KEM-1024 prekey halves. The initiator uses
      // these to derive a KEM-only session root (no ECDH) when present.
      pqSigningKey: target.pqSigningPubKey ? JSON.parse(target.pqSigningPubKey) : null,
      pqSignedPrekey: signed.pqPubJwk
        ? { keyId: signed.keyId, pubJwk: JSON.parse(signed.pqPubJwk), signature: signed.pqSignature ?? null }
        : null,
      pqOneTimePrekey: oneTimePQ,
      // PQXDH: peer's ML-KEM-1024 public key (null for legacy accounts).
      pqPubKey: pqPub,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
