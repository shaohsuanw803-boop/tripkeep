import assert from 'node:assert/strict'

// A fresh browser profile, public catalogue and isolated weather response.
// Neither a real location nor saved credentials are needed for this test.
export async function checkPlacePages(browser, origin) {
  const c = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: 'Australia/Melbourne',
    locale: 'en-AU',
    serviceWorkers: 'block',
  })
  const errors = [],
    outbound = [],
    weather = []
  let files = 0
  try {
    await c.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.copiedBranch = text
          },
        },
      })
      Object.defineProperty(navigator.geolocation, 'getCurrentPosition', {
        value: () => {
          window.geoRequested = true
        },
      })
    })
    await c.route('**/*', async (route) => {
      const req = route.request(),
        u = new URL(req.url())
      if (u.origin === origin && req.method() === 'GET') {
        if (u.pathname.includes('melbourne-details-')) files++
        return route.continue()
      }
      if (u.hostname === 'api.open-meteo.com') {
        weather.push({ u, headers: req.headers() })
        return route.fulfill({
          headers: { 'Access-Control-Allow-Origin': '*' },
          json: {
            current: {
              time: Math.floor(Date.now() / 1000),
              temperature_2m: 17.1,
              weather_code: 1,
              wind_speed_10m: 10,
              precipitation: 0,
            },
            current_units: {
              time: 'unixtime',
              temperature_2m: '°C',
              wind_speed_10m: 'km/h',
              precipitation: 'mm',
            },
          },
        })
      }
      if (!u.hostname.endsWith('openfreemap.org')) outbound.push([u.hostname, u.pathname, req.method()])
      return route.abort()
    })
    const p = await c.newPage()
    p.setDefaultTimeout(9500)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(origin + '/?view=map&lang=en')
    const btn = (name, scope = p) => scope.getByRole('button', { name, exact: true })
    const dlg = p.locator('dialog.branchSheet')
    const dest = p.getByRole('textbox', { name: 'Destination', exact: true })
    const open = async (name, matcher) => {
      await dest.fill(name)
      const about = p
        .locator('.planner .aboutBranch')
        .and(p.getByRole('button', { name: matcher }))
        .first()
      await about.waitFor()
      await about.click()
      await dlg.waitFor()
      await dlg.locator('.branchCredit').waitFor({ state: 'attached' })
    }
    const ask = async (q) => {
      await btn('Ask', dlg).click()
      const box = dlg.getByRole('textbox', { name: 'Ask about this place' })
      await box.fill(q)
      await box.press('Enter')
      await dlg.locator('.placeAnswer').waitFor()
    }
    const href = async (name) =>
      new URL(await dlg.getByRole('link', { name, exact: true }).first().getAttribute('href'))
    const close = async () => {
      await btn('Close place details', dlg).click()
      await dlg.waitFor({ state: 'detached' })
    }
    await btn('Where to?').click()
    for (const q of ['Melbourne Zoo/Royal Park', 'Melbourne Zoo/Royal Park #26']) {
      await dest.fill(q)
      await p
        .getByRole('option')
        .first()
        .filter({ hasText: /Melbourne Zoo.*Royal Park.*Tram stop 26/ })
        .waitFor()
    }
    await dest.fill('Supernormal')
    await p.locator('.planner .aboutBranch').first().waitFor()
    assert.equal(files, 0)
    await open('Supernormal', /About Supernormal/)
    assert.equal(files, 1)
    assert.equal(weather.length, 0)
    assert.match((await href('Menu')).hostname, /supernormal[.]net[.]au$/)
    assert.ok((await href('Book a table')).protocol === 'https:')
    await btn('What to order', dlg).click()
    assert.match(await dlg.innerText(), /New England lobster roll/)
    await ask('我不吃肉，有推荐吗？')
    assert.match(await dlg.innerText(), /ingredients/)
    assert.doesNotMatch(await dlg.innerText(), /lobster roll/)
    await ask('Can I book a table by the window?')
    assert.match(await dlg.innerText(), /party size/)
    assert.equal(weather.length, 0)
    await btn('Save place', dlg).click()
    await dlg.getByRole('textbox', { name: 'Saved place name' }).fill('My lunch spot')
    await btn('Save', dlg).click()
    await btn('Saved place', dlg).waitFor()
    await close()
    assert.equal(await dest.inputValue(), 'Supernormal')
    await open('My lunch spot', /About Supernormal/)
    assert.ok(
      !(
        await dlg
          .locator('a')
          .evaluateAll((nodes) => nodes.map((n) => decodeURIComponent(n.href)).join(' '))
      ).match(/My[+ ]lunch/i),
    )
    await p.keyboard.press('Escape')
    await dlg.waitFor({ state: 'detached' })
    await open('St Kilda Beach', /About St Kilda Beach/)
    await btn('Copy map pin', dlg).click()
    assert.match(await p.evaluate(() => window.copiedBranch), /St Kilda Beach.*-37.86811, 144.97422/)
    assert.ok(!(await dlg.innerText()).includes('Check hours with the venue'))
    assert.equal(await dlg.getByRole('link', { name: /Google Maps/ }).count(), 1)
    await btn('Weather', dlg).click()
    await dlg.getByText('17.1°C').waitFor()
    await btn('What to see', dlg).click()
    await ask('现在天气怎么样？')
    await dlg.getByText('17.1°C').waitFor()
    assert.equal(weather.length, 1)
    assert.equal(weather[0].u.searchParams.get('latitude'), '-37.87')
    assert.equal(weather[0].headers.referer, undefined)
    await ask('Will it rain at 7pm?')
    assert.equal(weather.length, 1)
    assert.doesNotMatch(await dlg.innerText(), /17.1°C/)
    await close()
    await open('Muji Emporium', /About Muji/)
    assert.equal((await href('Website')).hostname, 'www.emporiummelbourne.com.au')
    assert.match(await dlg.innerText(), /Lonsdale Street/)
    await ask('Which floor is this store on?')
    assert.match(await dlg.locator('.placeAnswer').innerText(), /Level 2/)
    await close()
    await open('Melbourne Museum', /About Melbourne Museum/)
    assert.ok((await href('Tickets')).hostname.endsWith('museumsvictoria.com.au'))
    await ask('门票在哪里订')
    assert.match(await dlg.innerText(), /official page/)
    await btn('View full photo', dlg).click()
    await btn('Collapse photo', dlg).click()
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [1280, 785],
    ]) {
      await p.setViewportSize({ width, height })
      await p.waitForFunction(() => {
        const d = document.querySelector('.branchSheet')
        const b = d.querySelector('.branchFooter')
        const box = b.getBoundingClientRect()
        return (
          box.left >= -1 &&
          box.right <= innerWidth + 1 &&
          box.bottom <= innerHeight + 1 &&
          box.top > 0 &&
          d.scrollWidth <= d.clientWidth + 1
        )
      })
      if (width === 320) {
        await btn('What to see', dlg).click()
        await p.waitForFunction(() => {
          const box = document.querySelector('dialog.branchSheet')
          if (!box) return false
          const type = box.querySelector('.branchType').getBoundingClientRect()
          const title = box.querySelector('#branchName').getBoundingClientRect()
          const tools = box.querySelector('.branchTools').getBoundingClientRect()
          const titleRange = document.createRange()
          titleRange.selectNodeContents(box.querySelector('#branchName'))
          const words = titleRange.getBoundingClientRect()
          const answer = box.querySelector('.placeCat').getBoundingClientRect()
          const footer = box.querySelector('.branchFooter').getBoundingClientRect()
          return (
            type.top >= box.getBoundingClientRect().top + 6 &&
            title.bottom < answer.top &&
            (words.top >= tools.bottom || words.right <= tools.left) &&
            answer.bottom <= footer.top + 1
          )
        })
      }
    }
    await close()
    await open('Melbourne Zoo', /About Melbourne Zoological Gardens/)
    assert.ok((await href('Tickets')).hostname.endsWith('zoo.org.au'))
    await btn('What to see', dlg).click()
    assert.match(await dlg.innerText(), /Forest of Wonder/)
    assert.match(await dlg.innerText(), /Listed weekly hours/)
    assert.ok(
      await dlg
        .locator('a[target="_blank"]')
        .evaluateAll(
          (nodes) =>
            nodes.length > 0 &&
            nodes.every(
              (n) =>
                n.protocol === 'https:' && n.rel.includes('noreferrer') && n.rel.includes('noopener'),
            ),
        ),
    )
    assert.equal(await p.evaluate(() => !!window.geoRequested), false)
    assert.equal(files, 1)
    assert.deepEqual(outbound, [])
    await btn('Set destination', dlg).click()
    await dlg.waitFor({ state: 'detached' })
    assert.equal(await dest.inputValue(), 'Melbourne Zoological Gardens')
    assert.deepEqual(errors, [])
    console.log(
      'Place panels passed · precise saved branches, menus, tickets, English and Chinese questions, private weather cache and 3 screen sizes.',
    )
  } finally {
    await c.close()
  }
}
