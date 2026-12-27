import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { access } from 'node:fs/promises'
import manifest from '../package.json' with { type: 'json' }

// Smoke-test the actual public build in a new profile. Never touch a commuter's browser.
// Use after a clean npm run build, with no VITE_PROJECT_CONTACT configured.
const root = fileURLToPath(new URL('..', import.meta.url))
const dist = resolve(root, process.env.TRIPKEEP_RELEASE_DIR || 'dist')
await access(resolve(dist, 'index.html'))
const port = 4477
let server, browser
try {
  server = await preview({
    configFile: false,
    envDir: false,
    root,
    build: { outDir: dist },
    preview: { port, host: '127.0.0.1', strictPort: true, open: false },
  })
  const origin = 'http://127.0.0.1:' + port
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chromium'),
    headless: true,
    proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1,localhost' },
  })
  for (const zh of [false, true]) {
    const ctx = await browser.newContext({
      locale: zh ? 'zh-CN' : 'en-AU',
      viewport: { width: 320, height: 568 },
      hasTouch: true,
    })
    if (zh) await ctx.addInitScript(() => localStorage.setItem('tripkeep.language', 'zh'))
    const p = await ctx.newPage()
    const bad = [],
      errs = []
    p.setDefaultTimeout(15000)
    p.on('pageerror', (e) => errs.push(String(e)))
    ctx.on('request', (r) => {
      if (/api\.transitous\.org|\/voice\/zh-|\/assets\/(voice-model|localSpeech)-/.test(r.url()))
        bad.push(r.url())
    })
    await ctx.route('https://**/*', (r) => r.abort())
    const button = (name) => p.getByRole('button', { name, exact: true })
    try {
      await p.goto(origin + '/?view=map')
      assert.match(
        await p.locator('.startSearch').innerText(),
        zh ? /体验墨尔本公交路线/ : /Try a Melbourne trip/,
        'This release check requires a clean build without VITE_PROJECT_CONTACT.',
      )
      const open = button(zh ? '小途助手' : 'Ask Tripkeep')
      await open.tap()
      const island = p.locator('.miniIsland')
      await island.waitFor()
      const size = await island.boundingBox()
      assert.ok(size.height < 112 && size.width <= 320)
      assert.equal(await p.locator('dialog[open]').count(), 0)
      await p.keyboard.press('Escape')
      await open.waitFor()
      await p.waitForFunction(() => !!navigator.serviceWorker.controller)
      await p.locator('.startSearch').tap()
      await p.locator('.routeRow').filter({ hasText: 'Mernda' }).first().tap()
      const timeline = p.locator('.journeyTimeline')
      await timeline.waitFor({ state: 'attached' })
      const original = await timeline.textContent()
      assert.match(original, /Mernda/)
      await p
        .getByText(zh ? '已自动保存' : 'Saved', { exact: false })
        .first()
        .waitFor({ state: 'attached' })
      const demoUrl = p.url()
      assert.match(demoUrl, /demo=1/)
      await ctx.setOffline(true)
      await p.reload({ waitUntil: 'domcontentloaded' })
      assert.match(await p.locator('.recoveryLabel').innerText(), zh ? /已恢复原路线/ : /Trip restored/)
      assert.equal(await timeline.textContent(), original)
      await button(zh ? '问这趟' : 'Ask about this trip').tap()
      const q = p.getByRole('textbox', { name: zh ? '关于这趟行程的问题' : 'Ask about this trip' })
      await q.fill(zh ? '如果火车晚六分钟呢？' : 'What if the train is 6 minutes late?')
      await q.press('Enter')
      await p.locator('.answerMath summary').tap()
      await p.waitForFunction(() => {
        const el = (s) => document.querySelector(s)?.getBoundingClientRect()
        const answer = el('.islandAnswer'),
          arrival = el('.headline'),
          risk = el('.risk.tight')
        return (
          answer &&
          arrival &&
          risk &&
          answer.bottom <= arrival.top &&
          arrival.top < risk.top &&
          risk.top < innerHeight
        )
      })
      const small = await p.evaluate(() => {
        const calc = (s) => document.querySelector(s).getBoundingClientRect()
        return {
          answer: calc('.islandAnswer').bottom,
          arrival: calc('.headline').top,
          risk: calc('.risk.tight').top,
          overflow: document.documentElement.scrollWidth > innerWidth,
        }
      })
      assert.ok(
        small.answer <= small.arrival &&
          small.arrival < small.risk &&
          small.risk < 568 &&
          !small.overflow,
      )
      await p.goto(origin + '/?view=settings')
      assert.equal(await p.locator('.appVersion').innerText(), 'Tripkeep · ' + manifest.version)
      assert.deepEqual(bad, [])
      assert.deepEqual(errs, [])
      console.log(
        'PASS 320x568 release with no contact. No route or speech model requests. Offline recovery and saved-trip question.',
        { language: zh ? 'zh' : 'en', size, small },
      )
    } catch (e) {
      console.error((await p.locator('body').innerText()).slice(0, 570), errs, bad.length)
      throw e
    } finally {
      await ctx.close()
    }
  }
} finally {
  await browser?.close()
  await server?.close()
}
