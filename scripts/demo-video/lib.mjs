// Shared helpers for the demo recording: login, silent auth-state capture,
// and the little cursor dot that makes a headless recording readable.
// playwright-core is intentionally NOT a project dependency: the deploy build
// runs `bun install` and an extra dev dependency there is a build risk. Install
// it ad hoc when re-recording (`npm i --no-save playwright-core`).
let chromium
try {
  ;({ chromium } = await import('playwright-core'))
} catch {
  console.error('playwright-core is not installed — run: npm i --no-save playwright-core')
  process.exit(1)
}

export const BASE = process.env.DEMO_BASE_URL || 'http://127.0.0.1:3000'
export const CHROME =
  process.env.DEMO_CHROMIUM ||
  process.env.PLAYWRIGHT_CHROMIUM ||
  '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'

export const CREDS = {
  // Handles as registered in the vault (display names became the handles):
  ava: { handle: 'avalaurent', password: 'Ava!Secure2026' },
  ben: { handle: 'benokafor', password: 'Ben!Secure2026' },
  alex: { handle: 'alex@acme', password: 'Alex!Team2026', team: true },
}

export async function launch() {
  return chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-device-scale-factor=1', '--font-render-hinting=none'],
  })
}

export const VIEWPORT = { width: 1920, height: 1080 }

export async function newContext(browser, { storageState, video } = {}) {
  const ctx = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    permissions: ['notifications'],
    reducedMotion: 'no-preference',
    storageState,
    ...(video ? { recordVideo: { dir: video.dir, size: VIEWPORT } } : {}),
  })
  await ctx.addInitScript(() => {
    const boot = () => {
      const dot = document.createElement('div')
      dot.id = '__demo_cursor'
      Object.assign(dot.style, {
        position: 'fixed', left: '960px', top: '540px', width: '22px', height: '22px',
        marginLeft: '-11px', marginTop: '-11px', borderRadius: '50%',
        background: 'radial-gradient(circle at 35% 30%, rgba(255,255,255,.95), rgba(120,160,255,.55) 60%, rgba(60,90,200,.15))',
        boxShadow: '0 4px 14px rgba(30,60,150,.35)', pointerEvents: 'none', zIndex: '2147483647',
        transition: 'transform .06s linear, opacity .2s', opacity: '0',
      })
      document.body.appendChild(dot)
      window.addEventListener('mousemove', (e) => {
        dot.style.opacity = '0.9'
        dot.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`
      }, true)
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
    else boot()
  })
  return ctx
}

export const wait = (page, ms) => page.waitForTimeout(ms)

export async function fillSlowly(locator, text, delay = 55) {
  await locator.click()
  await locator.type(text, { delay })
}

/** Accept the post-login gates and step into the messenger.
 *  Handles BOTH gates: the vault-unseal screen (password + remember-keys
 *  toggle) and the beta terms gate. Pass the account password. */
export async function enterMessenger(page, opts = {}) {
  const timeout = opts.timeout ?? 60_000
  const password = opts.password ?? null

  await page.waitForURL(/\/(chat|team\/(chat|console))/, { timeout })
  await wait(page, 1200)

  // Gate 1 — vault unseal (only when keys were not remembered).
  if (password) {
    const pwField = page.locator('form input[type=password]').first()
    if (await pwField.count()) {
      // Flip "remember keys" ON so later contexts skip this screen.
      const sw = page.locator('button[role=switch]').first()
      if ((await sw.count()) && (await sw.getAttribute('aria-checked')) !== 'true') {
        await sw.click({ force: true }).catch(() => {})
        await wait(page, 350)
      }
      await pwField.fill(password)
      await page.locator('form button[type=submit]').first().click().catch(() => {})
      await wait(page, 3000)
    }
  }

  // Gate 2 — beta terms switches.
  for (let i = 0; i < 15; i++) {
    const sw = page.locator('button[role=switch]').first()
    if (!(await sw.count())) break
    if ((await sw.getAttribute('aria-checked')) === 'true') break
    await sw.click({ force: true }).catch(() => {})
    await wait(page, 350)
  }
  const enter = page.getByRole('button', { name: /ENTER MESSENGER|ENTER TEAM CHAT/i }).first()
  if (await enter.count()) {
    await enter.click({ force: true }).catch(() => {})
    await wait(page, 3000)
  }
}

/** File-first builds gate a key-less device behind the vault unlock screen. */
export async function unlockVault(page, who) {
  const c = CREDS[who]
  if (!c) return
  const gate = page.getByText(/Unlock your vault/i).first()
  if (!(await gate.count())) return
  const pw = page.locator('input[type=password]').first()
  if (await pw.count()) await pw.fill(c.password)
  const btn = page.getByRole('button', { name: /Unlock/i }).first()
  if (await btn.count()) await btn.click({ force: true }).catch(() => {})
  await wait(page, 3000)
}

export async function signIn(page, who) {
  const c = CREDS[who]
  await page.goto(`${BASE}${c.team ? '/team/signin' : '/signin'}`, { waitUntil: 'networkidle' })
  await page.locator('form input').first().fill(c.handle)
  await page.locator('form input[type=password]').first().fill(c.password)
  await page.locator('form button[type=submit], form button').last().click()
}

/** Smooth, human-paced scroll used for the 3D landing sequence. */
export async function glide(page, distance, steps = 14, pauseMs = 90) {
  const per = Math.round(distance / steps)
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, per)
    await wait(page, pauseMs)
  }
}
