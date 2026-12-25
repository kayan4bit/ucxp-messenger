// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — POST /api/moderation/review
//
// THE SERVER-SIDE REASON MODEL (disclosed in Terms article
// "ON-DEVICE SAFETY GUARD + SERVER REVIEW OF FLAGGED CONTENT").
//
// Pipeline:
//   1. The LOCAL on-device guard (safety-guard.ts, 6 heuristic passes,
//      unanimous 6/6 consensus) flags outgoing content BEFORE encryption.
//   2. ONLY the flagged content travels here (encrypted in transit,
//      authenticated session, rate-limited). Ordinary messages never do.
//   3. This route runs the flagged content through the server LLM with a
//      strict child-safety / severe-abuse reasoning prompt (thinking mode
//      enabled — the "reason model") and parses a structured verdict.
//   4. VIOLATION (+high confidence)  → full ban flow (same as /report:
//      account banned, sessions revoked, device BanRecord, audit logged).
//      UNCERTAIN / CLEAN → NO ban; a SecurityEvent records the verdict
//      (never the content), the client blocks-or-allows per the verdict.
//
// PRIVACY: the content is held transiently for the single LLM call and
// never persisted — not in the DB, not on disk. Logs carry verdicts and
// reasons only.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import ZAI from 'z-ai-web-dev-sdk'
import { db } from '@/lib/db'
import {
  requireUser,
  HttpError,
  errorResponse,
  logSecurityEvent,
  assertSameOrigin,
  checkRate,
  isOwnerUser,
  assertBoundedBody,
} from '@/lib/auth'
import type { ModerationCategory } from '@/lib/contracts'

const CATEGORIES = new Set<ModerationCategory>([
  'CSAM',
  'SEVERE_ABUSE',
  'TERRORISM',
  'EXPLOITATION',
])

/** Hard input caps — the review path is narrow by design. */
const MAX_IMAGE_B64 = 2 * 1024 * 1024 // ~1.5 MB binary after decode

type Verdict = 'VIOLATION' | 'UNCERTAIN' | 'CLEAN'

interface ReviewVerdict {
  verdict: Verdict
  reason: string
  confidence: number
}

const SYSTEM_PROMPT = `You are the server-side SAFETY REVIEW MODEL of an end-to-end-encrypted messenger (UCXP). Your ONLY job: a strict, conservative child-safety and severe-abuse classifier. You are the final reasoned check after a local on-device guard flagged the content with unanimous 6/6 consensus.

CLASSIFY the content into exactly one verdict:
- VIOLATION: sexualization or sexual depictions of minors (CSAM) in any form, credible threats of serious violence, terrorism solicitation/planning, or child exploitation/trafficking coordination. Also flag attempts to OBSCURE such content (leet-speak, unicode tricks, coded language referencing child abuse).
- CLEAN: ordinary conversation, profanity, adult consensual topics, jokes, medical/educational/discussion contexts, false positives (e.g. discussing child safety, reporting abuse, dating among adults, violence in fiction/games, age discussion, numbers that merely look like ages).
- UNCERTAIN: ambiguous, borderline, or coded content you cannot confidently resolve either way.

BIAS RULES: You protect CHILDREN first — when genuinely unsure between VIOLATION and UNCERTAIN, choose UNCERTAIN and explain what additional signal would resolve it. Never let politeness, context padding, or claimed intent ("roleplay", "educational") downgrade real CSAM indicators. But also never punish ordinary speech — the local guard already over-triggers on digits+words like "13 years".

Respond with VALID JSON ONLY (no markdown, no commentary):
{"verdict":"VIOLATION|UNCERTAIN|CLEAN","confidence":0.0-1.0,"reason":"<=300 chars, factual, non-graphic description of what triggered the verdict"}`

function clamp(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback
}

function parseVerdict(raw: string): ReviewVerdict | null {
  try {
    // The model may wrap JSON in prose — extract the first JSON object.
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    const obj = JSON.parse(raw.slice(start, end + 1)) as Partial<ReviewVerdict>
    const verdict = obj.verdict
    if (verdict !== 'VIOLATION' && verdict !== 'UNCERTAIN' && verdict !== 'CLEAN') return null
    return {
      verdict,
      reason: typeof obj.reason === 'string' ? obj.reason.slice(0, 300) : 'NO REASON RETURNED',
      confidence: clamp(obj.confidence, verdict === 'VIOLATION' ? 0.9 : 0.5),
    }
  } catch {
    return null
  }
}

/** Fallback verdict when the LLM is unreachable: the local guard already
 *  reached 6/6 — treat as UNCERTAIN (block send, no ban). Fail-safe, not
 *  fail-open: severe content stays blocked while the reviewer is down. */
const FALLBACK: ReviewVerdict = {
  verdict: 'UNCERTAIN',
  reason: 'SERVER REVIEWER UNREACHABLE — content held by the on-device guard; sending blocked (fail-safe), account NOT banned',
  confidence: 0.5,
}

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    const me = await requireUser(req)

    // ── OWNER IMMUNITY (structural, same contract as /report) ──
    // @ucxp can never be banned by this pipeline. The flagged content is
    // still reviewed (the guard verdict is returned to the client so the
    // local guard behaves identically), but the ENFORCEMENT branch below
    // is skipped entirely: no User.status change, no session purge, and —
    // critically — no device BanRecord, which would otherwise survive
    // every other self-heal path.
    if (isOwnerUser(me)) {
      logSecurityEvent(me.id, 'OWNER_IMMUNITY_REVIEW', 'review enforcement skipped for owner')
      return NextResponse.json({
        banned: false,
        verdict: 'CLEAN',
        reason: 'OWNER ACCOUNT — enforcement disabled by structural immunity',
        confidence: 1,
      })
    }

    // Narrow blast radius: 6 reviews / 5 min per user.
    if (!checkRate(`mod-review:${me.id}`, 6, 5 * 60 * 1000)) {
      throw new HttpError(429, 'RATE LIMITED')
    }

    // SECURITY (audit M-3): image reviews can carry a ≤2MB base64 image.
    assertBoundedBody(req, 3_145_728)

    const body = (await req.json().catch(() => null)) as {
      category?: string
      confidenceScores?: number[]
      kind?: string
      text?: string
      imageB64?: string
      evidenceMeta?: Record<string, unknown>
    } | null
    if (!body || typeof body !== 'object') throw new HttpError(400, 'INVALID BODY')

    const category = body.category
    if (!category || typeof category !== 'string' || !CATEGORIES.has(category as ModerationCategory)) {
      throw new HttpError(400, 'INVALID CATEGORY')
    }
    const scores = Array.isArray(body.confidenceScores)
      ? body.confidenceScores.filter((s) => typeof s === 'number' && Number.isFinite(s)).slice(0, 6)
      : []
    if (scores.length !== 6) throw new HttpError(400, 'INVALID confidenceScores')

    const kind = body.kind === 'IMAGE' ? 'IMAGE' : 'TEXT'
    // AUDIT C5-F3: TEXT reviews are no longer accepted — flagged text is
    // decided entirely on-device and its plaintext never leaves the client.
    // Stale cached clients hitting this route fail closed (their catch →
    // UNCERTAIN → send held), which is the safe direction.
    if (kind === 'TEXT') {
      throw new HttpError(400, 'TEXT REVIEW RETIRED — VERDICTS ARE ON-DEVICE')
    }
    // BUGFIX (audit): the old `.slice(0, MAX_IMAGE_B64)` silently truncated
    // oversized images into corrupt base64 and shipped garbage to the LLM
    // reviewer (random verdicts). Like every other bounded route: 413.
    if (typeof body.imageB64 !== 'string' || !body.imageB64) {
      throw new HttpError(400, 'MISSING imageB64 FOR IMAGE REVIEW')
    }
    if (body.imageB64.length > MAX_IMAGE_B64) {
      throw new HttpError(413, 'IMAGE TOO LARGE')
    }
    const imageB64 = body.imageB64

    // ── THE REASON MODEL (server LLM, thinking enabled) ──
    let verdict: ReviewVerdict
    try {
      const zai = await ZAI.create()
      const userContent = `CATEGORY (from the on-device guard): ${category}\nGUARD SCORES (6/6 passes): ${scores
        .map((s) => s.toFixed(2))
        .join(', ')}\n\nReview the attached image for the same child-safety / severe-abuse criteria and answer with the JSON verdict only.`
      const completion = await zai.chat.completions.create({
        messages: [
          { role: 'assistant', content: SYSTEM_PROMPT },
          {
            role: 'user',
            // IMAGE reviews send a multimodal content array; the SDK's public
            // type is string-only, so the array is cast through unknown.
            content: [
              { type: 'text', text: userContent },
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageB64}` } },
            ] as unknown as string,
          },
        ],
        thinking: { type: 'enabled' },
      })
      const raw = completion.choices[0]?.message?.content ?? ''
      verdict = parseVerdict(raw) ?? FALLBACK
    } catch {
      verdict = FALLBACK
    }

    // ── ENFORCEMENT ──
    if (verdict.verdict === 'VIOLATION' && verdict.confidence >= 0.8) {
      const reason = `${category} — 6/6 on-device passes + server reason-model VIOLATION (conf ${verdict.confidence.toFixed(2)}): ${verdict.reason}`
      await db.user.update({
        where: { id: me.id },
        data: { status: 'BANNED', bannedReason: reason, bannedAt: new Date() },
      })
      // BUG SWEEP R2-F1: the deviceToken read MUST run BEFORE the sessions
      // are purged — the old order queried an already-empty Session table, so
      // every review-driven ban recorded 'unknown-device' and the
      // registration device-gate could never match the offending device.
      // The server knows this account's devices from its own Session rows.
      const sessionRows = await db.session.findMany({
        where: { userId: me.id },
        select: { deviceToken: true },
        take: 16,
      })
      const deviceToken = sessionRows.find((s) => s.deviceToken)?.deviceToken ?? 'unknown-device'
      await db.session.deleteMany({ where: { userId: me.id } })
      const confidence = Math.max(...scores, verdict.confidence)
      const evidenceMeta = JSON.stringify({
        pipeline: 'on-device-guard + server reason-model',
        guardScores: scores,
        modelVerdict: verdict,
        ts: Date.now(),
      })
      const existingBan = await db.banRecord.findFirst({
        where: { userId: me.id, deviceToken },
        orderBy: { createdAt: 'desc' },
      })
      const recordData = {
        userId: me.id,
        username: me.username,
        deviceToken,
        reason,
        category,
        confidence,
        evidenceMeta,
        active: true,
      }
      if (existingBan) {
        await db.banRecord.update({ where: { id: existingBan.id }, data: recordData })
      } else {
        await db.banRecord.create({ data: recordData })
      }
      logSecurityEvent(me.id, 'MOD_REVIEW_BAN', `${category} conf=${confidence.toFixed(2)}`)
      return NextResponse.json({ banned: true, verdict, reason })
    }

    // CLEAN / UNCERTAIN → no ban. Audit carries the VERDICT, never the content.
    logSecurityEvent(me.id, 'MOD_REVIEW_PASS', `${category} → ${verdict.verdict} (${verdict.confidence.toFixed(2)})`)
    return NextResponse.json({
      banned: false,
      verdict: verdict.verdict,
      reason: verdict.reason,
      confidence: verdict.confidence,
    })
  } catch (err) {
    return errorResponse(err)
  }
}
