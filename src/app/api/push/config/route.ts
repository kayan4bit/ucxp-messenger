// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — GET /api/push/config
// Public VAPID application-server key so browsers can subscribe.
// The public key is public by design; the private key never leaves
// the server. 204 → push disabled on this deployment.
// ─────────────────────────────────────────────────────────────
import { NextResponse } from 'next/server'
import { getVapid } from '@/lib/push'

export async function GET() {
  const vapid = getVapid()
  if (!vapid) return NextResponse.json({ publicKey: null }, { status: 204 })
  return NextResponse.json({ publicKey: vapid.publicKey })
}
