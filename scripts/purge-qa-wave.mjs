#!/usr/bin/env node
// Purge ONLY the QA-wave test account + its direct conversation from the
// dev vault (surgical — the real vault users stay untouched). The
// pg-vault-bridge daemon converges the deletions to Postgres on its next
// pass (pull-before-push + tombstone deletion).
import { PrismaClient } from '@prisma/client'
import { rmSync, existsSync } from 'fs'
import { join } from 'path'

const db = new PrismaClient()
const USERNAME = process.argv[2] ?? 'qawave7664'

const ACCOUNTS_DIR = join(process.cwd(), 'db', 'accounts')
const MESSAGES_DIR = join(process.cwd(), 'db', 'messages')

function purgeFile(dir, id) {
  const p = join(dir, `${id}.json`)
  try {
    if (existsSync(p)) rmSync(p, { force: true })
  } catch (e) {
    console.error('purge failed', p, e)
  }
}

async function main() {
  const user = await db.user.findUnique({ where: { username: USERNAME } })
  if (!user) {
    console.log(`no user ${USERNAME} — nothing to purge`)
    return
  }
  console.log(`purging ${USERNAME} (${user.id})`)

  // 1) conversations containing ONLY this user (direct chats with the QA account)
  const memberships = await db.conversationMember.findMany({ where: { userId: user.id } })
  for (const m of memberships) {
    const members = await db.conversationMember.findMany({ where: { conversationId: m.conversationId } })
    const otherMembers = members.filter((x) => x.userId !== user.id)
    if (otherMembers.length === 0) {
      // conversation belongs solely to the QA account → wipe fully
      await db.wrappedKey.deleteMany({ where: { conversationId: m.conversationId } })
      await db.message.deleteMany({ where: { conversationId: m.conversationId } })
      await db.conversationMember.deleteMany({ where: { conversationId: m.conversationId } })
      await db.conversation.deleteMany({ where: { id: m.conversationId } })
      purgeFile(MESSAGES_DIR, m.conversationId)
      console.log(`  wiped conversation ${m.conversationId}`)
    } else {
      // shared conversation → remove only the QA membership + their messages
      await db.message.deleteMany({ where: { conversationId: m.conversationId, senderId: user.id } })
      await db.conversationMember.delete({ where: { id: m.id } })
      console.log(`  left shared conversation ${m.conversationId} (QA rows removed)`)
    }
  }

  // 2) the account row (cascades identity keys / sessions per schema)
  await db.user.delete({ where: { id: user.id } })
  purgeFile(ACCOUNTS_DIR, user.id)
  console.log(`  deleted user row + account file`)
  console.log('DONE')
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
