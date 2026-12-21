// ─────────────────────────────────────────────────────────────
// CATCH-ALL /api/* 404 — answers JSON, never HTML.
//
// Next's default 404 is an HTML document, so a client calling
// `fetch(...).json()` on a mistyped or removed endpoint throws a
// parse error that reads like a server crash. A wrong URL is a
// wrong URL, and it should say so in the same content type the
// caller expects. Real routes always win over this segment.
// ─────────────────────────────────────────────────────────────
import { NextResponse } from 'next/server'

const notFound = () =>
  NextResponse.json({ error: 'NOT FOUND', message: 'No API route matches this path.' }, { status: 404 })

export const GET = notFound
export const POST = notFound
export const PUT = notFound
export const PATCH = notFound
export const DELETE = notFound
export const HEAD = notFound
export const OPTIONS = notFound
