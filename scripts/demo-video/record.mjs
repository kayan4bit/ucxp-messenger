// Records one WebM clip per scene against a running instance, paced to the
// narration length so the editor can line them up without guessing.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { launch, newContext, enterMessenger, glide, wait, BASE, CREDS } from './lib.mjs'

const OUT = process.argv[2] || '/tmp/demo/raw'
const STATES = process.argv[3] || '/tmp/demo/states'
const DURATIONS = process.argv[4] || '/tmp/demo/audio/durations.json'
mkdirSync(OUT, { recursive: true })

const durations = JSON.parse(readFileSync(DURATIONS, 'utf8'))
const PAD_MS = 1800
const target = (id) => (durations[id].duration * 1000) + PAD_MS

/** Holds the scene open until it has consumed `totalMs`. */
function pacer(totalMs) {
  const start = Date.now()
  return async (page, ms) => {
    const left = totalMs - (Date.now() - start) - ms
    await wait(page, Math.max(200, Math.min(ms, left)))
  }
}

const PUBLIC_SCENES = new Set(['01-landing', '02-signup', '06-close'])

async function record(browser, id, fn) {
  const dir = `${OUT}/${id}`
  mkdirSync(dir, { recursive: true })
  const who = id === '05-teams' ? 'alex' : 'ava'
  const storageState = PUBLIC_SCENES.has(id) ? undefined : `${STATES}/${who}.json`
  const ctx = await newContext(browser, { video: { dir }, storageState })
  const page = await ctx.newPage()
  const started = Date.now()
  try {
    await fn(page)
  } catch (err) {
    console.log(`  ${id}: action error — ${String(err.message).split('\n')[0]}`)
  }
  const remaining = target(id) - (Date.now() - started)
  if (remaining > 0) await wait(page, remaining)
  await ctx.close()
  console.log(`  ${id}: ${(target(id) / 1000).toFixed(1)}s (narration ${durations[id].duration}s)`)
}

const browser = await launch()

await record(browser, '01-landing', async (p) => {
  const pace = pacer(target('01-landing'))
  await p.goto(BASE, { waitUntil: 'networkidle' })
  await p.mouse.move(960, 420, { steps: 12 })
  await wait(p, 3000)
  await glide(p, 1500, 22, 120)
  await wait(p, 1200)
  await glide(p, 1800, 26, 110)
  await wait(p, 1500)
  await glide(p, 1200, 16, 110)
  await pace(p, 2500)
})

const handle = `nora${Math.floor(Math.random() * 900 + 100)}`
await record(browser, '02-signup', async (p) => {
  const pace = pacer(target('02-signup'))
  await p.goto(`${BASE}/signup`, { waitUntil: 'networkidle' })
  await wait(p, 2000)
  const inputs = p.locator('form input')
  await inputs.nth(0).click()
  await inputs.nth(0).type('Nora Bergström', { delay: 45 })
  await inputs.nth(1).click()
  await inputs.nth(1).type(handle, { delay: 55 })
  const pw = p.locator('form input[type=password]').first()
  await pw.click()
  await pw.type('Nora!Demo2026', { delay: 45 })
  await pace(p, 2200)
  await p.locator('form button[type=submit], form button').last().click()
  await enterMessenger(p)
  await pace(p, 1200)
  await p.getByRole('button', { name: /new conversation/i }).first().click().catch(() => {})
  await pace(p, 900)
  await p.getByRole('button', { name: /Open direct chat/i }).first().hover().catch(() => {})
  await pace(p, 2500)
  await p.keyboard.press('Escape').catch(() => {})
  await pace(p, 1500)
})

let sidekick
await record(browser, '03-realtime', async (p) => {
  const pace = pacer(target('03-realtime'))
  await p.goto(`${BASE}/chat`, { waitUntil: 'networkidle' })
  await enterMessenger(p, { password: CREDS.ava.password }).catch(() => {})
  await wait(p, 1500)
  await p.getByRole('button', { name: /Ben Okafor/i }).first().click().catch(() => {})
  await pace(p, 2600)

  // A second signed-in device answers mid-sentence — real socket delivery.
  sidekick = await newContext(browser, { storageState: `${STATES}/ben.json` })
  const ben = await sidekick.newPage()
  await ben.goto(`${BASE}/chat`, { waitUntil: 'networkidle' })
  await enterMessenger(ben, { password: CREDS.ben.password }).catch(() => {})
  await ben.getByRole('button', { name: /Ava Laurent/i }).first().click().catch(() => {})
  await wait(ben, 1500)

  const box = p.locator('textarea').first()
  await box.click()
  await box.type('On device — sending you the signed numbers now.', { delay: 40 })
  await box.press('Enter')
  await pace(p, 2500)
  const benBox = ben.locator('textarea').first()
  await benBox.type('Received. Fingerprints match on my end.', { delay: 30 })
  await benBox.press('Enter')
  await pace(p, 3000)
  await p.locator('textarea').first().type('Then we ship it.', { delay: 55 })
  await pace(p, 1200)
  await p.locator('textarea').first().press('Enter').catch(() => {})
  await pace(p, 2500)
  await p.mouse.move(980, 60, { steps: 16 })
  await pace(p, 1500)
})
if (sidekick) await sidekick.close()

await record(browser, '04-privacy', async (p) => {
  const pace = pacer(target('04-privacy'))
  await p.goto(`${BASE}/chat`, { waitUntil: 'networkidle' })
  await enterMessenger(p, { password: CREDS.ava.password }).catch(() => {})
  await wait(p, 1200)
  await p.getByRole('button', { name: /^Privacy$/i }).first().click().catch(() => {})
  await pace(p, 2500)
  await glide(p, 700, 12, 130)
  await pace(p, 2000)
  await p.mouse.move(1200, 600, { steps: 20 })
  await pace(p, 1500)
  await glide(p, 800, 12, 130)
  await pace(p, 2200)
})

await record(browser, '05-teams', async (p) => {
  const pace = pacer(target('05-teams'))
  await p.goto(`${BASE}/team/signin`, { waitUntil: 'networkidle' })
  await wait(p, 1800)
  const handleInput = p.locator('form input').first()
  await handleInput.click()
  await handleInput.type('alex@acme', { delay: 90 })
  await pace(p, 800)
  await p.locator('form input[type=password]').first().type('Alex!Team2026', { delay: 45 })
  await pace(p, 700)
  await p.locator('form button[type=submit], form button').last().click()
  await p.waitForURL(/team\/(console|chat)/, { timeout: 45_000 }).catch(() => {})
  await pace(p, 2500)
  await glide(p, 500, 10, 130)
  await pace(p, 2000)
  const form = p.locator('form').first()
  const member = `noor${Math.floor(Math.random() * 90 + 10)}`
  const fields = form.locator('input:not([type=checkbox])')
  await fields.nth(0).click().catch(() => {})
  await fields.nth(0).type(member, { delay: 60 }).catch(() => {})
  await fields.nth(1).type('Noor Haddad', { delay: 45 }).catch(() => {})
  await form.locator('input[type=checkbox]').check().catch(() => {})
  await pace(p, 900)
  await form.locator('button[type=submit]').click().catch(() => {})
  await pace(p, 3000)
  await p.mouse.move(1300, 700, { steps: 18 })
  await pace(p, 1800)
})

await record(browser, '06-close', async (p) => {
  const pace = pacer(target('06-close'))
  await p.goto(BASE, { waitUntil: 'networkidle' })
  await wait(p, 1500)
  await glide(p, 900, 12, 120)
  await wait(p, 1200)
  await glide(p, 1200, 14, 130)
  await pace(p, 1500)
  await glide(p, 1600, 18, 130)
  await pace(p, 2000)
})

await browser.close()
writeFileSync(`${OUT}/manifest.json`, JSON.stringify({ handle, scenes: Object.keys(durations) }, null, 2))
console.log('recorded to', OUT)
