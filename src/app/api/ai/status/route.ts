// ─────────────────────────────────────────────────────────────
// GET /api/ai/status — does this deployment have a drafting model?
//
// The client uses this to decide whether to render the "Draft with
// AI" control at all. Nothing secret is returned: only whether the
// server holds a key. An unconfigured deployment answers
// { enabled: false } and the UI stays clean.
// ─────────────────────────────────────────────────────────────
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET() {
  const enabled = Boolean(process.env.UCXP_AI_API_KEY && process.env.UCXP_AI_BASE_URL)
  return NextResponse.json({ enabled, model: enabled ? process.env.UCXP_AI_MODEL || 'default' : null })
}
