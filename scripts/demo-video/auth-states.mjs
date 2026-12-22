// Captures reusable login cookies so each recorded scene starts signed in
// without spending 20 seconds of the video on the sign-in form.
import { mkdirSync } from 'node:fs'
import { launch, newContext, signIn, enterMessenger, wait, CREDS } from './lib.mjs'

const outDir = process.argv[2] || '/tmp/demo/states'
mkdirSync(outDir, { recursive: true })

const browser = await launch()
for (const who of ['ava', 'ben', 'alex']) {
  const ctx = await newContext(browser)
  const page = await ctx.newPage()
  await signIn(page, who)
  await enterMessenger(page, { password: CREDS[who].password })
  await page.context().storageState({ path: `${outDir}/${who}.json` })
  console.log(`${who}: ${page.url()} → ${outDir}/${who}.json`)
  await wait(page, 300)
  await ctx.close()
}
await browser.close()
