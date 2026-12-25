import assert from 'node:assert/strict'

// Recreate the 0.2 schema in a disposable browser. No real person's trip is read.
export async function checkUpgrade(browser, origin) {
  const ctx = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 320, height: 568 },
  })
  ctx.setDefaultTimeout(7500)
  const now = Date.now(),
    minute = 60000
  const start = now - 30 * minute,
    end = now - 10 * minute,
    forecast = end + 18 * minute
  const from = { name: 'Southern Cross Station', id: 'A', lat: -37.81825, lon: 144.95254 }
  const to = { name: 'University', id: 'B', lat: -37.8002, lon: 144.9635 }
  const destination = { name: 'Campus', lat: -37.797, lon: 144.965 }
  const ride = {
    from,
    to,
    start,
    end,
    mode: 'tram',
    stops: [],
    path: [],
    distance: 0,
    route: '58',
    direction: 'West Coburg',
    tripId: 'legacy58',
  }
  // The old WALK already included an earlier six-minute delay.
  const walk = {
    ...ride,
    from: to,
    to: destination,
    mode: 'walk',
    start: end + 6 * minute,
    end: end + 11 * minute,
    distance: 375,
    route: '',
    tripId: undefined,
  }
  const plan = {
    id: 'legacy-live',
    from,
    to: destination,
    savedAt: start,
    source: 'live',
    legs: [ride, walk],
  }
  const legacyDemo = { ...plan, id: 'demo-route', source: 'demo' }
  const calls = [],
    errors = []
  const time = (t) =>
    new Intl.DateTimeFormat('en-AU', {
      timeZone: 'Australia/Melbourne',
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    }).format(t)
  const iso = (t) => new Date(t).toISOString()
  await ctx.route('https://**/*', (r) => {
    const url = new URL(r.request().url())
    if (url.hostname !== 'api.transitous.org') return r.abort()
    calls.push(url.pathname)
    if (!url.pathname.endsWith('/trip')) return r.abort()
    return r.fulfill({
      json: {
        legs: [
          {
            ...ride,
            mode: 'TRAM',
            realTime: true,
            from: { ...from, stopId: 'A', scheduledDeparture: iso(start) },
            to: {
              ...to,
              stopId: 'B',
              scheduledArrival: iso(end),
              arrival: iso(forecast),
              arrivalTimestampReason: 'PREDICTED',
            },
          },
        ],
      },
    })
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  try {
    await page.goto(origin + '/mark.svg')
    await page.evaluate(
      async ([live, demo]) => {
        const db = await new Promise((ok, fail) => {
          const open = indexedDB.open('tripkeep-local', 1)
          open.onupgradeneeded = () => {
            for (const name of ['plans', 'state', 'metrics']) open.result.createObjectStore(name)
          }
          open.onsuccess = () => ok(open.result)
          open.onerror = () => fail(open.error)
        })
        const tx = db.transaction(['plans', 'state'], 'readwrite')
        for (const j of [live, demo]) {
          tx.objectStore('plans').put(j, j.id)
          tx.objectStore('state').put(
            JSON.stringify({
              pinned: true,
              opened: j.savedAt,
              lastArrival: j.legs.at(-1).end,
              changes: [],
            }),
            'trip-' + j.id,
          )
        }
        tx.objectStore('state').put(demo.id, 'last')
        tx.objectStore('state').put(demo.id, 'followed')
        tx.objectStore('state').put(
          JSON.stringify({ mode: 'direct', tolerance: 10 }),
          'config-preference',
        )
        await new Promise((ok, fail) => {
          tx.oncomplete = ok
          tx.onerror = fail
        })
        db.close()
      },
      [plan, legacyDemo],
    )
    // The original route ended two minutes ago according to the old saved card.
    await page.clock.setFixedTime(new Date(now + 3 * minute))
    await page.goto(origin)
    await page.locator('.risk.ended').waitFor()
    await button('最近行程').click()
    assert.equal(await page.locator('.recentRow').count(), 1)
    await button('关闭').click()
    assert.equal(await page.locator('.demoEntry').count(), 0)
    assert.match(await page.locator('.saveStatus').innerText(), /本机已保留/)
    await button('重新查路').click()
    await button('公交').waitFor()
    await page.getByText('点公交只查直达。').waitFor()
    assert.equal(await page.locator('dialog select,dialog .segmented').count(), 0)
    await button('关闭').click()
    assert.deepEqual(calls, [])
    await button('核对这班车').click()
    await page.locator('.risk').filter({ hasText: '若已上车' }).waitFor()
    assert.match(await page.locator('.risk').innerText(), new RegExp(time(forecast)))
    assert.match(await page.locator('h1').innerText(), new RegExp(time(forecast + 5 * minute)))
    assert.match(await page.locator('.revised').innerText(), new RegExp(time(end + 11 * minute)))
    await button('开启这趟提醒').click()
    await button('关闭这趟提醒').waitFor()
    await page.reload()
    await button('关闭这趟提醒').waitFor()
    assert.deepEqual(calls, ['/api/v6/trip'])
    await page.clock.setFixedTime(new Date(now + 180 * minute))
    await page.reload()
    await page.locator('.risk.ended').waitFor()
    assert.equal(await button('核对这班车').count(), 0)
    assert.deepEqual(errors, [])
    console.log(
      'PASS upgrade: 0.2 timetable and real bookmark kept, hidden demo pointer, overdue lookup, fresh conditional ETA, no duplicate delay, no replanning',
    )
  } finally {
    await ctx.close()
  }
}
