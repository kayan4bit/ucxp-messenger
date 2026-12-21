// ─────────────────────────────────────────────────────────────
// POST /api/ai/assist — draft a reply, server-side only.
//
// The model credential never reaches the browser: this route is the
// only place it is read, and it is read per request. The feature is
// OFF unless UCXP_AI_BASE_URL and UCXP_AI_API_KEY are both set, so a
// deployment without a provider answers 501 instead of pretending.
//
// Privacy: only the text the caller sends is forwarded. Nothing is
// persisted here, and no conversation history is read from the
// database — the client passes the handful of lines it chooses.
// ─────────────────────────────────────────────────────────────
import { NextRequest, NextResponse } from 'next/server'
import {
  HttpError,
  assertBoundedBody,
  assertSameOrigin,
  checkRate,
  errorResponse,
  rateKeyFromRequest,
  requireUser,
} from '@/lib/auth'
import { assertDatabaseConfigured } from '@/lib/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_PROMPT = 4000
const UPSTREAM_TIMEOUT_MS = 20_000

export async function POST(req: NextRequest) {
  try {
    assertDatabaseConfigured()
    assertSameOrigin(req)
    assertBoundedBody(req, MAX_PROMPT + 512)
    const user = await requireUser(req)
    if (!checkRate(`ai-assist:${user.id}`, 30, 60 * 60 * 1000)) {
      throw new HttpError(429, 'AI draft rate limit reached — try again later')
    }

    const baseUrl = process.env.UCXP_AI_BASE_URL
    const apiKey = process.env.UCXP_AI_API_KEY
    if (!baseUrl || !apiKey) {
      throw new HttpError(501, 'AI drafting is not configured on this deployment')
    }

    const body = (await req.json().catch(() => ({}))) as { prompt?: unknown; tone?: unknown }
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    if (!prompt) throw new HttpError(400, 'prompt is required')
    if (prompt.length > MAX_PROMPT) throw new HttpError(413, 'prompt is too long')

    const tone = typeof body.tone === 'string' ? body.tone.slice(0, 24) : 'neutral'

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)
    let upstream: Response
    try {
      upstream = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: process.env.UCXP_AI_MODEL || 'gpt-4o-mini',
          temperature: 0.6,
          max_tokens: 180,
          messages: [
            {
              role: 'system',
              content:
                'You draft short chat replies. Reply with the message text only — no preamble, ' +
                `no quotes, at most 2 sentences. Tone: ${tone}.`,
            },
            { role: 'user', content: prompt },
          ],
        }),
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
    }

    if (!upstream.ok) {
      // Never surface the provider's body: it can echo the request.
      console.error('[AI] upstream rejected the draft request', upstream.status)
      throw new HttpError(502, 'The drafting provider rejected the request')
    }

    const data = (await upstream.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const text = data.choices?.[0]?.message?.content?.trim()
    if (!text) throw new HttpError(502, 'The drafting provider returned an empty draft')

    return NextResponse.json({ text })
  } catch (err) {
    return errorResponse(err)
  }
}
