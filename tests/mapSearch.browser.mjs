import assert from 'node:assert/strict'
import polyline from '@mapbox/polyline'
import { distance } from '@turf/distance'

// The same public example as the Melbourne map walkthrough. No real service,
// location permission, API key or network timing is needed by this regression.
export async function checkMapSearch(browser, origin) {
  const ctx = await browser.newContext({
    viewport: { width: 1366, height: 760 },
    timezoneId: 'Australia/Melbourne',
    locale: 'en-AU',
    serviceWorkers: 'block',
  })
  let holdTransit = false,
    releaseTransit
  const requests = [],
    errors = []
  await ctx.addInitScript(() => {
    window.sensorCalls = 0
    Object.defineProperty(navigator.geolocation, 'getCurrentPosition', {
      value: () => {
        window.sensorCalls++
      },
    })
  })
  await ctx.route('**/*', async (route) => {
    const req = route.request(),
      u = new URL(req.url())
    if (u.origin === origin && req.method() === 'GET') return route.continue()
    if (u.hostname !== 'api.transitous.org') return route.abort()
    requests.push(u)
    if (!u.pathname.endsWith('/plan')) return route.fulfill({ json: [] })
    const [a, b] = ['fromPlace', 'toPlace'].map((k) => u.searchParams.get(k).split(',').map(Number))
    const mode = u.searchParams.get('directModes')
    if (mode) {
      const duration = mode === 'CAR' ? 300 : 2000
      const leg = {
        duration,
        mode,
        distance: Math.round(distance([a[1], a[0]], [b[1], b[0]], { units: 'meters' })),
        legGeometry: { points: polyline.encode([a, b], 6), precision: 6 },
        steps: [{ streetName: 'Peel Street', distance: 550 }],
      }
      return route.fulfill({ json: { direct: [{ duration, legs: [leg] }] } }).catch(() => {})
    }
    if (holdTransit)
      await new Promise((resolve) => {
        releaseTransit = resolve
      })
    const now = Date.now(),
      time = (n) => new Date(now + n * 60000).toISOString()
    const service = (line, m) => {
      const depart = time(m),
        arrive = time(m + 15)
      return {
        transfers: 0,
        legs: [
          {
            mode: 'TRAM',
            routeShortName: line,
            tripId: 'tram-' + line,
            from: {
              name: 'University of Melbourne',
              lat: a[0],
              lon: a[1],
              stopId: 'A',
              scheduledDeparture: depart,
            },
            to: { name: 'Docklands', lat: b[0], lon: b[1], stopId: 'B', scheduledArrival: arrive },
            startTime: depart,
            endTime: arrive,
            scheduledStartTime: depart,
            scheduledEndTime: arrive,
          },
        ],
      }
    }
    return route.fulfill({ json: { itineraries: [service('58', 10), service('96', 19)] } })
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(7200)
  p.on('pageerror', (e) => errors.push(e.message))
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const field = (name) => p.getByRole('textbox', { name, exact: true })
  const options = p.getByRole('option')
  const first = p.locator('.instantPlace').first()
  const tabs = p.locator('.transportTabs')
  const top = async () => Math.round((await tabs.boundingBox()).y)
  const checkTrip = async () => {
    assert.match(await p.locator('aside h3').first().innerText(), /University of Melbourne → Docklands/)
  }
  try {
    await p.goto(origin + '/?view=map&lang=en')
    const cat = p.locator('.guideButton')
    await cat.hover()
    assert.equal(
      await cat.locator('.catLid').evaluate((el) => getComputedStyle(el).animationName),
      'catWink',
    )
    assert.equal(await cat.locator('img').evaluate((el) => getComputedStyle(el).transform), 'none')
    await p.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(
      await cat.locator('.catLid').evaluate((el) => getComputedStyle(el).animationName),
      'none',
    )
    await btn('Where to?').click()
    const dest = field('Destination')
    await p.locator('input[name="destination"]:focus').waitFor()
    for (const [query, expected] of [
      ['beach near me', /Beach/],
      ['加油站', /Petrol station/],
      ['7/11', /7-Eleven/i],
      ['coffee Carlton', /Café/],
      ['Victoria St/Melville Rd', /Victoria St.*Melville Rd/i],
      ['beach', /Beach/],
    ]) {
      await dest.fill(query)
      await first.filter({ hasText: expected }).waitFor()
      assert.ok(await first.locator('.placeDistance').isVisible())
      if (query !== 'beach') await dest.clear()
    }
    assert.equal(await options.count(), 10)
    assert.ok(
      (await options.allTextContents()).every((s) => s.includes('Beach') && !s.includes('Tram stop')),
    )
    await btn('Show on map').click()
    await p.locator('.matchHeading').waitFor()
    assert.equal(await p.locator('.matchNumber').count(), 10)
    for (const [width, height] of [
      [390, 844],
      [320, 568],
      [1366, 760],
    ]) {
      await p.setViewportSize({ width, height })
      await p.waitForFunction(
        ([w, h]) => {
          const pins = Array.from(document.querySelectorAll('.mapMatch'), (el) =>
            el.getBoundingClientRect(),
          )
          if (innerWidth !== w || innerHeight !== h || pins.length !== 10) return false
          return pins.every((a, i) =>
            pins.every((b, j) => i === j || Math.hypot(a.x - b.x, a.y - b.y) >= 38),
          )
        },
        [width, height],
      )
    }
    await p.getByRole('button', { name: /Choose result \d+ · St Kilda Beach/ }).click()
    await p.getByRole('dialog', { name: 'St Kilda Beach' }).waitFor()
    await btn('Set destination').click()
    assert.equal(await dest.inputValue(), 'St Kilda Beach')
    await btn('Clear destination').click()
    assert.equal(await p.evaluate(() => window.sensorCalls), 0)
    assert.deepEqual(requests, [], 'categories, stop names and map markers stay local')
    await p.keyboard.type('do')
    await first.filter({ hasText: 'Docklands' }).waitFor()
    await p.keyboard.type('gland')
    await first.waitFor()
    assert.equal(await first.locator('strong').innerText(), 'Docklands')
    assert.match(await p.locator('.instantHeading').innerText(), /Straight line from map centre/)
    assert.equal(await dest.inputValue(), 'dogland')
    await dest.press('Escape')
    await first.waitFor({ state: 'hidden' })
    await dest.clear()
    await field('Start').fill('300 Collins Street')
    await dest.fill('dock')
    await first.filter({ hasText: 'Docklands' }).waitFor()
    await btn('Find both places').waitFor()
    await dest.clear()
    await field('Start').fill('University of Melbourne')
    await p.locator('.placeCandidate').first().click()
    await dest.fill('Footscray')
    await dest.fill('dogland')
    await first.filter({ hasText: 'Docklands' }).waitFor()
    assert.match(await p.locator('.instantHeading').innerText(), /Straight line from start/)
    assert.match(await first.innerText(), /VIC 3008/)
    assert.equal(await first.locator('.placeDistance').innerText(), '2.6 km')
    assert.ok((await options.count()) <= 4)
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [390, 844],
      [1366, 760],
    ]) {
      await p.setViewportSize({ width, height })
      assert.equal(await first.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
      if (width <= 390) {
        const topBar = await p.locator('.mapActions .backMap').boundingBox()
        const sheet = await p.locator('aside').boundingBox()
        assert.ok(sheet.y - topBar.height - topBar.y >= 78, 'Leave room for the pin control below Back')
        assert.equal(
          await p.locator('.planner .inputBlock').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          true,
        )
      }
    }
    await dest.press('ArrowDown')
    assert.equal(await dest.getAttribute('aria-activedescendant'), 'hint-0')
    await dest.press('Enter')
    assert.equal(await p.evaluate(() => window.sensorCalls), 0)
    assert.equal(
      await btn('Find transit routes').count(),
      0,
      'A final keyboard pick must route directly',
    )
    const rows = p.locator('.routeRow')
    await rows.nth(1).waitFor()
    await checkTrip()
    const y = await top()
    const mapRoute = (line) => p.locator('.routeTag').filter({ hasText: line }).first().waitFor()
    await mapRoute('58')
    await rows.nth(1).hover()
    await mapRoute('96')
    await btn('Drive').hover()
    await mapRoute('58')
    await rows.first().focus()
    await p.keyboard.press('Tab')
    await mapRoute('96')
    await p.keyboard.press('Shift+Tab')
    await mapRoute('58')
    assert.equal(requests.length, 1)
    for (const mode of ['Drive', 'Walk']) {
      await btn(mode).click()
      await p.locator('.roadFigures').waitFor()
      await checkTrip()
      assert.equal(await btn(mode).getAttribute('aria-pressed'), 'true')
      assert.ok(Math.abs((await top()) - y) <= 1, 'Travel mode tabs should stay aligned')
    }
    await btn('Transit').click()
    await rows.nth(1).waitFor()
    assert.equal(await btn('Transit').getAttribute('aria-pressed'), 'true')
    assert.equal(requests.length, 3)
    assert.deepEqual(
      requests.map((u) => u.searchParams.get('directModes') || 'TRANSIT'),
      ['TRANSIT', 'CAR', 'WALK'],
    )
    for (const key of ['fromPlace', 'toPlace'])
      assert.equal(new Set(requests.map((u) => u.searchParams.get(key))).size, 1)

    // If a trip starts with a drive, one explicit click on Transit looks up
    // alternatives. With two confirmed places, choosing a mode is sufficient.
    await btn('Edit start and destination').click()
    await btn('Drive').click()
    assert.equal(await btn('Find a drive').count(), 0)
    await p.locator('.roadFigures').waitFor()
    holdTransit = true
    const firstTransit = p.waitForRequest((req) => new URL(req.url()).pathname.endsWith('/plan'))
    await btn('Transit').click()
    await firstTransit
    await p.getByText('Finding transit routes…').waitFor()
    assert.equal(await field('Start').count(), 0)
    await checkTrip()
    releaseTransit()
    await rows.first().waitFor()
    assert.equal(requests.length, 5)
    assert.equal(requests.at(-1).searchParams.get('directModes') || '', '')
    assert.deepEqual(errors, [])
    console.log(
      'Local spelling, distances, keyboard selection, map previews and one-click mode switching passed.',
    )
  } finally {
    await ctx.close()
  }
}
