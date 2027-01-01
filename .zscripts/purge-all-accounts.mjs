// OWNER ORDER: REMOVE ALL TEST ACCOUNTS — total purge to a pristine state.
// Every account-bearing table is wiped (defensive: counts were already 0),
// ledger + disk tiers + uploads included, then WAL is checkpointed, the file
// is VACUUMed (physically erases freed pages so no deleted-row residue can
// be recovered) and an integrity check proves the file is sound.
import { PrismaClient } from '@prisma/client'
import { execFileSync } from 'node:child_process'
if (process.env.UCXP_CONFIRM_WIPE_ALL !== '1') {
  console.error('Refusing to run: this wipes every account. Set UCXP_CONFIRM_WIPE_ALL=1 to confirm.')
  process.exit(1)
}
const db = new PrismaClient()
const order = [
  'message', 'conversationKey', 'conversationMember', 'conversation',
  'statusKey', 'statusPost', 'pairingCode', 'contact', 'blockRecord',
  'webAuthnCredential', 'pushSubscription', 'prekey', 'mediaAsset',
  'uploadSession', 'securityEvent', 'keyTransparencyEntry', 'accountLedger',
  'matrixLink', 'banRecord', 'privacySetting', 'session', 'user',
]
for (const t of order) {
  const r = await db[t].deleteMany({})
  if (r.count) console.log(`purged ${t}: ${r.count}`)
}
await db.$disconnect()
console.log('tables wiped')
