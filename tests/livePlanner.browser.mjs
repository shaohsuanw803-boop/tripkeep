import assert from 'node:assert/strict'

// The normal browser run never contacts a mapping service. Verify the consent
// boundary and out-of-order results with a fresh profile and a tiny address book.
export async function checkLivePlanner(browser, origin) {
  const context = await browser.newContext({
    viewport: { width: 360, height: 760 },
    timezoneId: 'Australia/Melbourne',
    locale: 'en-AU',
    serviceWorkers: 'block',
  })
  const calls = [],
    errors = []
  let stale
  const plans = []
  const place = (name, n) => ({
    type: 'ADDRESS',
    name,
    lat: -37.81 + n / 100,
    lon: 144.96 + n / 100,
    areas: [{ adminLevel: 9, name: 'Melbourne' }],
    zip: '3000',
  })
  await context.route('**/*', async (r) => {
    const req = r.request(),
      url = new URL(req.url())
    if (url.origin === origin && req.method() === 'GET') return r.continue()
    if (url.hostname === 'api.transitous.org' && url.pathname === '/api/v1/geocode') {
      const term = url.searchParams.get('text')
      calls.push(term)
      assert.equal(req.method(), 'GET')
      if (term === 'Market Street') {
        stale = () => r.fulfill({ json: [place('An old result', 1)] }).catch(() => {})
        return
      }
      if (term === 'Missing Court') return r.fulfill({ json: [] })
      return r.fulfill({ json: [place(term, term.startsWith('328') ? 1 : 2), place(term + ' East', 3)] })
    }
    if (url.hostname === 'api.transitous.org' && url.pathname === '/api/v6/plan') {
      plans.push(url.searchParams.get('fromPlace'))
      return r.fulfill({ status: 422, json: {} })
    }
    if (url.origin === origin || url.hostname === 'api.transitous.org') errors.push(url.pathname)
    return r.abort()
  })
  const p = await context.newPage()
  p.setDefaultTimeout(7000)
  p.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => p.getByRole('button', { name, exact: true })
  const input = (name) => p.getByRole('textbox', { name, exact: true })
  const ask = async (q) => {
    const el = input('Ask about a route')
    await el.fill(q)
    await el.press('Enter')
  }
  try {
    await p.goto(origin + '/?demo=1')
    const link = p.getByRole('link', { name: /Plan a real trip/ })
    await link.click()
    await input('Start').waitFor()
    assert.equal(new URL(p.url()).searchParams.has('demo'), false)
    assert.equal(await input('Destination').inputValue(), '')
    await button('Ask Tripkeep').click()
    await ask('Hello')
    await p.locator('.guideNotice').filter({ hasText: 'Melbourne' }).waitFor()
    await ask('How do I get from 328 Swanston Street to 180 St Kilda Road?')
    await button('Check places').click()
    await button('Find both places').waitFor()
    assert.equal(await input('Start').inputValue(), '328 Swanston Street')
    assert.equal(await input('Destination').inputValue(), '180 St Kilda Road')
    await input('Start').press('Enter')
    assert.deepEqual(calls, [])
    await button('Find both places').click()
    await p.locator('.mapMatch').first().waitFor()
    assert.deepEqual(calls.slice().sort(), ['180 St Kilda Road', '328 Swanston Street'])
    await p.locator('.mapMatch').first().click()
    await p.getByText('Choose a destination', { exact: true }).waitFor()
    await p.locator('.planner .listItem').first().click()
    await button('Retry').waitFor()
    assert.equal(plans.length, 1)
    await button('Swap start and destination').click()
    await button('Retry').waitFor()
    assert.equal(plans.length, 2)
    assert.notEqual(plans[0], plans[1])
    assert.equal(await input('Start').inputValue(), '180 St Kilda Road')
    await button('Clear start').click()
    await input('Start').fill('Market Street')
    const pending = p.waitForRequest((r) => r.url().includes('Market+Street'))
    await input('Start').press('Enter')
    await pending
    await input('Start').fill('Dandenong Road')
    await button('Find starting point').click()
    await p.locator('.planner .listItem').filter({ hasText: 'Dandenong Road' }).first().waitFor()
    await stale()
    assert.equal(await p.getByText('An old result').count(), 0)
    await input('Start').fill('Missing Court')
    await button('Find starting point').click()
    await p
      .getByRole('alert')
      .filter({ hasText: /No matches/ })
      .waitFor()
    await p.goto(origin + '/?view=plan')
    await input('Start').fill('School')
    await input('Destination').fill('Lygon Street')
    assert.equal(await button('Find both places').count(), 0)
    await button('Find destination').click()
    await p.locator('.planner .listItem').filter({ hasText: 'Lygon Street' }).first().waitFor()
    assert.deepEqual(calls.slice(2), [
      'Market Street',
      'Dandenong Road',
      'Missing Court',
      'Lygon Street',
    ])
    await p.setViewportSize({ width: 320, height: 568 })
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await p.goto(origin + '/?demo=1&view=map')
    const demo = p.getByRole('navigation').getByText('Demo', { exact: true })
    await demo.waitFor()
    const fits = await demo.evaluate(async (label) => {
      await document.fonts.ready
      return label.scrollWidth <= label.clientWidth
    })
    assert.ok(fits, 'Demo must fit in its own space before Plan a real trip')
    assert.deepEqual(errors, [])
    console.log(
      'PASS Live planner, dual search, English cat, map choices, address privacy, stale results and 320px layout',
    )
  } finally {
    await context.close()
  }
}
