import assert from 'node:assert/strict'
import { build, preview } from 'vite'

// One local static preview, no account or public deployment. The caller owns
// the temporary output directory and the network-isolated browser.
export async function checkSubpath(browser, config) {
  const base = '/tripkeep/'
  const outDir = config.build.outDir + '-subpath'
  await build({ ...config, base, define: {}, build: { outDir } })
  const server = await preview({
    root: config.root,
    configFile: false,
    envDir: false,
    base,
    build: { outDir },
    preview: { host: '127.0.0.1', port: 0, open: false },
  })
  try {
    const site = 'http://127.0.0.1:' + server.httpServer.address().port + base
    const ctx = await browser.newContext({
      locale: 'en-AU',
      viewport: { width: 390, height: 844 },
    })
    try {
      await ctx.route('https://**/*', (r) => r.abort())
      const p = await ctx.newPage(),
        errors = []
      p.setDefaultTimeout(15000)
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto(site + '?view=settings&lang=en')
      const open = p.getByRole('link', { name: 'Try an alternative service' })
      assert.equal(await open.evaluate((a) => a.href), site + '?demo=1&view=wait')
      const manifestUrl = await p.locator('link[rel="manifest"]').evaluate((el) => el.href)
      assert.ok(manifestUrl.startsWith(site))
      const manifest = await (await ctx.request.get(manifestUrl)).json()
      for (const path of [manifest.start_url, manifest.scope, manifest.id ?? manifest.start_url])
        assert.equal(new URL(path, manifestUrl).href, site)
      for (const icon of manifest.icons) {
        const url = new URL(icon.src, manifestUrl).href
        assert.ok(url.startsWith(site))
        assert.match((await ctx.request.get(url)).headers()['content-type'], /^image\/png/)
      }
      await p.waitForFunction(() => !!navigator.serviceWorker.controller)
      assert.equal(await p.evaluate(async () => (await navigator.serviceWorker.ready).scope), site)
      await open.click()
      await p.locator('.waitOpen').waitFor()
      assert.equal(new URL(p.url()).pathname, base)
      await ctx.setOffline(true)
      await p.reload({ waitUntil: 'domcontentloaded' })
      await p.locator('.waitOpen').click()
      await p.getByRole('button', { name: 'Switch to Tram 72' }).waitFor()
      await p.goto(site + '?view=map')
      const image = p.locator('.catAvatar img').first()
      await image.waitFor()
      assert.equal(
        await image.evaluate(async (img) => {
          await img.decode()
          return img.src
        }),
        site + 'green-cat.svg',
      )
      assert.equal(await p.locator('.waitOpen').count(), 0)
      assert.deepEqual(errors, [])
      console.log(
        'PASS /tripkeep/ static build: settings link, icons, offline waiting example, separate rider map',
      )
    } finally {
      await ctx.close()
    }
  } finally {
    await server.close()
  }
}
