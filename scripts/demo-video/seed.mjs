// Seeds the demo cast for the narrated video: two consumer accounts, one team
// workspace with its single manager, and a short conversation between the
// consumer accounts. Idempotent — an account that can already sign in is left
// alone, so re-running after a wipe only recreates what is missing.
import { launch, newContext, enterMessenger, signIn, wait, BASE, CREDS } from './lib.mjs'

const browser = await launch()

async function canSignIn(who) {
  const ctx = await newContext(browser)
  const page = await ctx.newPage()
  try {
    await signIn(page, who)
    await page.waitForURL(/\/(chat|team\/(chat|console))/, { timeout: 25_000 })
    return true
  } catch {
    return false
  } finally {
    await ctx.close()
  }
}

async function signUpConsumer(who, displayName) {
  if (await canSignIn(who)) return console.log(`${who}: already exists`)
  const ctx = await newContext(browser)
  const page = await ctx.newPage()
  const c = CREDS[who]
  await page.goto(`${BASE}/signup`, { waitUntil: 'networkidle' })
  const inputs = page.locator('form input')
  await inputs.nth(0).fill(displayName)
  await inputs.nth(1).fill(c.handle)
  await page.locator('form input[type=password]').first().fill(c.password)
  await page.locator('form button[type=submit], form button').last().click()
  await enterMessenger(page)
  console.log(`${who}: created → ${page.url()}`)
  await ctx.close()
}

async function signUpTeam() {
  if (await canSignIn('alex')) return console.log('alex@acme: already exists')
  const ctx = await newContext(browser)
  const page = await ctx.newPage()
  const c = CREDS.alex
  await page.goto(`${BASE}/team/signup`, { waitUntil: 'networkidle' })
  const inputs = page.locator('form input')
  await inputs.nth(0).fill('Acme Inc.')
  await inputs.nth(1).fill('acme')
  await inputs.nth(2).fill('alex')
  await inputs.nth(3).fill('Alex Doe')
  const passwords = page.locator('form input[type=password]')
  await passwords.nth(0).fill(c.password)
  await passwords.nth(1).fill(c.password)
  await page.locator('form button[type=submit], form button').last().click()
  await enterMessenger(page)
  console.log(`alex@acme: created → ${page.url()}`)
  await ctx.close()
}

await signUpConsumer('ava', 'Ava Lindqvist')
await signUpConsumer('ben', 'Ben Okafor')
await signUpTeam()

// One conversation with a few messages, so scene 3 has something real to show.
const ctx = await newContext(browser)
const page = await ctx.newPage()
await signIn(page, 'ava')
await enterMessenger(page)
const started = await page.evaluate(async () => {
  const res = await fetch('/api/conversations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'ben' }),
  })
  return { status: res.status, body: await res.text() }
})
console.log('conversation:', started.status, started.body.slice(0, 120))
await wait(page, 500)
await ctx.close()
await browser.close()
