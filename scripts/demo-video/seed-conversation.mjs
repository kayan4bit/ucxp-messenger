// ─────────────────────────────────────────────────────────────
// Seeds the demo conversation between @avalaurent and @benokafor
// through the REAL UI (compose → search → direct chat), with a few
// investor-demo-grade messages both ways. Run once before shots/record.
// ─────────────────────────────────────────────────────────────
import { launch, newContext, enterMessenger, wait, BASE, CREDS } from './lib.mjs'

const browser = await launch()

async function openDirectAs(who, peerHandle, peerName) {
  const ctx = await newContext(browser, { storageState: `/tmp/demo/states/${who}.json` })
  const p = await ctx.newPage()
  await p.goto(`${BASE}/chat`, { waitUntil: 'networkidle' })
  await enterMessenger(p, { password: CREDS[who].password }).catch(() => {})
  await wait(p, 1500)
  await p.getByRole('button', { name: /new conversation/i }).first().click()
  await wait(p, 900)
  const search = p.locator('input[placeholder*="Search" i], input[placeholder*="handle" i], input[type=text], input:not([type=checkbox])').first()
  await search.fill(peerHandle)
  await wait(p, 1600)
  const hit = p.getByRole('button', { name: new RegExp(`with ${peerName}`, 'i') }).first()
  await hit.click({ timeout: 15_000 })
  await wait(p, 2500)
  return { ctx, p }
}

async function send(p, text) {
  const box = p.locator('textarea').first()
  await box.click()
  await box.type(text, { delay: 28 })
  await box.press('Enter')
  await wait(p, 900)
}

// 1) Ava opens the direct chat and writes the thread.
{
  const { ctx, p } = await openDirectAs('ava', 'benokafor', 'Ben Okafor')
  await wait(p, 1200)
  await send(p, 'Morning, Ben. Key fingerprints match on my side — this conversation is sealed end to end.')
  await send(p, 'Sending the quarterly brief in a minute. It never touches the server in the clear.')
  await send(p, 'And when the timer on a message runs out, the server deletes the ciphertext itself — not just hides it.')
  await wait(p, 2500)
  await ctx.close()
}

// 2) Ben answers.
{
  const ctx = await newContext(browser, { storageState: '/tmp/demo/states/ben.json' })
  const p = await ctx.newPage()
  await p.goto(`${BASE}/chat`, { waitUntil: 'networkidle' })
  await enterMessenger(p, { password: CREDS.ben.password }).catch(() => {})
  await wait(p, 1500)
  await p.getByRole('button', { name: /Ava Laurent/i }).first().click().catch(() => {})
  await wait(p, 1500)
  await send(p, 'Received. Fingerprints match on my end too — every message lands live.')
  await send(p, 'Reactions, replies, typing indicators — all in the room, none outside it.')
  await wait(p, 2500)
  await ctx.close()
}

await browser.close()
console.log('seeded the ava ↔ ben conversation through the real UI')
