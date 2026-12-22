// Captures the stills used by assemble.py. Screenshots are 1920x1080 so the
// Ken Burns pass can crop without upscaling.
import { mkdirSync, readFileSync } from 'node:fs'
import { launch, newContext, enterMessenger, wait, BASE, CREDS } from './lib.mjs'

const OUT = process.argv[2] || '/tmp/demo/shots'
const STATES = process.argv[3] || '/tmp/demo/states'
mkdirSync(OUT, { recursive: true })
const durations = JSON.parse(readFileSync('/tmp/demo/audio/durations.json', 'utf8'))

const browser = await launch()
const shot = async (page, name) => {
  await page.screenshot({ path: `${OUT}/${name}.png`, animations: 'disabled' })
  console.log('  shot', name)
}

// ── landing: three depths of the same page ──────────────────────────────────
{
  const ctx = await newContext(browser)
  const p = await ctx.newPage()
  await p.goto(BASE, { waitUntil: 'networkidle' })
  await p.mouse.move(1500, 500, { steps: 8 })
  await wait(p, 2500)
  await shot(p, '01-landing-hero')
  await p.mouse.wheel(0, 1200); await wait(p, 1600)
  await shot(p, '02-landing-features')
  await p.mouse.wheel(0, 1500); await wait(p, 1600)
  await shot(p, '03-landing-teams')
  await p.mouse.wheel(0, 1400); await wait(p, 1600)
  await shot(p, '04-landing-scroll')
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await wait(p, 1600)
  await shot(p, '05-landing-footer')
  await ctx.close()
}

// ── signup + gate ───────────────────────────────────────────────────────────
{
  const ctx = await newContext(browser)
  const p = await ctx.newPage()
  await p.goto(`${BASE}/signup`, { waitUntil: 'networkidle' })
  await wait(p, 1200)
  const inputs = p.locator('form input')
  await inputs.nth(0).fill('Nora Bergström')
  await inputs.nth(1).fill(`nora${Math.floor(Math.random() * 900 + 100)}`)
  await p.locator('form input[type=password]').first().fill('Nora!Demo2026')
  await wait(p, 600)
  await shot(p, '06-signup-filled')
  await p.locator('form button[type=submit], form button').last().click()
  await enterMessenger(p)
  await wait(p, 2500)
  await shot(p, '07-messenger-empty')
  await ctx.close()
}

// ── the seeded conversation, with a live reply caught on camera ─────────────
{
  const ctx = await newContext(browser, { storageState: `${STATES}/ava.json` })
  const p = await ctx.newPage()
  await p.goto(`${BASE}/chat`, { waitUntil: 'networkidle' })
  await enterMessenger(p, { password: CREDS.ava.password }).catch(() => {})
  await wait(p, 1500)
  await p.getByRole('button', { name: /Ben Okafor/i }).first().click().catch(() => {})
  await wait(p, 2500)
  await shot(p, '08-chat-thread')

  const side = await newContext(browser, { storageState: `${STATES}/ben.json` })
  const ben = await side.newPage()
  await ben.goto(`${BASE}/chat`, { waitUntil: 'networkidle' })
  await enterMessenger(ben, { password: CREDS.ben.password }).catch(() => {})
  await ben.getByRole('button', { name: /Ava Laurent/i }).first().click().catch(() => {})
  await wait(ben, 1500)
  const box = ben.locator('textarea').first()
  await box.click()
  await box.type('Received. Fingerprints match on my end.', { delay: 20 })
  await box.press('Enter')
  await wait(p, 2500)
  await shot(p, '09-chat-live')
  await side.close()

  await p.getByRole('button', { name: /^Privacy$/i }).first().click().catch(() => {})
  await wait(p, 2500)
  await shot(p, '10-privacy-overview')
  await p.mouse.wheel(0, 700); await wait(p, 1500)
  await shot(p, '11-privacy-sessions')
  await ctx.close()
}

// ── teams ───────────────────────────────────────────────────────────────────
{
  const ctx = await newContext(browser)
  const p = await ctx.newPage()
  await p.goto(`${BASE}/team/signin`, { waitUntil: 'networkidle' })
  await wait(p, 1000)
  await p.locator('form input').first().fill('alex@acme')
  await p.locator('form input[type=password]').first().fill('Alex!Team2026')
  await wait(p, 500)
  await shot(p, '12-team-signin')
  await ctx.close()

  const ctx2 = await newContext(browser, { storageState: `${STATES}/alex.json` })
  const q = await ctx2.newPage()
  await q.goto(`${BASE}/team/console`, { waitUntil: 'networkidle' })
  await wait(q, 2500)
  await shot(q, '13-team-console')
  await q.mouse.wheel(0, 800); await wait(q, 1400)
  await shot(q, '14-team-members')
  await ctx2.close()
}

await browser.close()
console.log('shots →', OUT, `(narration total ${Object.values(durations).reduce((a, d) => a + d.duration, 0).toFixed(1)}s)`)
