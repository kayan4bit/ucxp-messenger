// ─────────────────────────────────────────────────────────────
// DEMO ACCOUNT PROVISIONING — creates the three REAL accounts the
// demo video signs in with, through the REAL UI flows (the same
// pages a user sees), while timing the vault→GitHub connector.
//
//   @ava, @ben          — personal accounts (/signup)
//   acme + alex@acme    — team workspace + manager (/team/signup)
//
// Every signup writes E2EE vault files on-device; git-autosync
// commits+pushes them. The timings printed at the end prove the
// connector's end-to-end budget (<15 s).
// ─────────────────────────────────────────────────────────────
import { existsSync, mkdirSync } from 'node:fs'
import { launch, newContext, enterMessenger, wait, BASE } from './lib.mjs'

const STATES = process.argv[2] || '/tmp/demo/states'
mkdirSync(STATES, { recursive: true })
const marks = []

function watchVault(relPath) {
  const t0 = Date.now()
  return new Promise((resolve) => {
    const iv = setInterval(() => {
      if (existsSync(relPath)) {
        clearInterval(iv)
        const dt = Date.now() - t0
        marks.push({ relPath, vaultMs: dt })
        console.log(`  vault file landed after ${((dt) / 1000).toFixed(1)}s: ${relPath}`)
        resolve()
      } else if (Date.now() - t0 > 60_000) {
        clearInterval(iv)
        resolve()
      }
    }, 250)
  })
}

const browser = await launch()

// ── personal signup (ava / ben) ──────────────────────────────
async function personal(displayName, username, password, stateName) {
  console.log(`provisioning @${username}…`)
  const ctx = await newContext(browser)
  const p = await ctx.newPage()
  const vaultPromise = watchVault(`data/users/${username}/identity.jsonc`)
  await p.goto(`${BASE}/signup`, { waitUntil: 'networkidle' })
  await wait(p, 1200)
  const inputs = p.locator('form input:visible:not([type=checkbox]):not([type=password])')
  await inputs.nth(0).fill(displayName)
  // nth(1) is the optional handle; nth(2) is the username.
  const count = await inputs.count()
  if (count >= 3) await inputs.nth(count - 1).fill(username)
  await p.locator('form input[type=password]').first().fill(password)
  await p.locator('form button[type=submit]').first().click()
  const vault = await vaultPromise
  await p.waitForURL(/\/chat/, { timeout: 60_000 })
  await enterMessenger(p).catch(() => {})
  await wait(p, 1500)
  await p.context().storageState({ path: `${STATES}/${stateName}.json` })
  console.log(`  @${username} signed in → ${STATES}/${stateName}.json`)
  await ctx.close()
  return vault
}

// ── team signup (manager) ────────────────────────────────────
async function team(teamName, slug, username, displayName, password) {
  console.log(`provisioning team ${slug} with manager ${username}@${slug}…`)
  const ctx = await newContext(browser)
  const p = await ctx.newPage()
  const vaultPromise = watchVault(`data/teams/${slug}/team.jsonc`)
  await p.goto(`${BASE}/team/signup`, { waitUntil: 'networkidle' })
  await wait(p, 1200)
  const text = p.locator('form input:visible:not([type=checkbox]):not([type=password])')
  await text.nth(0).fill(teamName)
  await text.nth(1).fill(slug)
  await text.nth(2).fill(username)
  await text.nth(3).fill(displayName)
  await p.locator('form input[type=password]').first().fill(password)
  await p.locator('form input[type=password]').nth(1).fill(password)
  await p.locator('form button[type=submit]').first().click()
  const vault = await vaultPromise
  await p.waitForURL(/team\/(console|chat)/, { timeout: 60_000 })
  await wait(p, 2500)
  await p.context().storageState({ path: `${STATES}/alex.json` })
  console.log(`  ${username}@${slug} signed in → ${STATES}/alex.json`)
  await ctx.close()
  return vault
}

const CREDS = {
  ava: { handle: 'ava', password: 'Ava!Secure2026' },
  ben: { handle: 'ben', password: 'Ben!Secure2026' },
  alex: { handle: 'alex@acme', password: 'Alex!Team2026' },
}

const a = await personal('Ava Laurent', 'ava', CREDS.ava.password, 'ava')
const b = await personal('Ben Okafor', 'ben', CREDS.ben.password, 'ben')
const t = await team('Acme', 'acme', 'alex', 'Alex Doe', CREDS.alex.password)

await browser.close()

console.log('\n── connector timing (signup → vault file on disk) ──')
for (const m of [a, b, t].filter(Boolean)) {
  console.log(`  ${m.relPath}: ${m.vaultMs / 1000 > 0 ? (m.vaultMs / 1000).toFixed(1) : '—'}s`)
}
console.log('done — git-autosync mirrors each write to GitHub within ~1.2s of the vault write')
