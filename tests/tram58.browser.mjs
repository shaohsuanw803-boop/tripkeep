// Public Route 58 stop and trip identifiers from the Flagstaff → Zoo query.
// The clock and feed changes here are controlled test inputs, never passenger data.
import assert from 'node:assert/strict'
import bindings from 'gtfs-realtime-bindings'
import { createVictoria } from '../server/victoria.ts'

export async function checkTram58(browser, origin) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: 'Australia/Melbourne',
    locale: 'en-AU',
    serviceWorkers: 'block',
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const rt = bindings.transit_realtime
  const gtfs = '03-58--11-UL-149434945'
  const source = 'au-vic-Transport-Victoria-metro-trams_'
  const tripId = '20261225_15:19_' + source + gtfs
  const now = Date.parse('2026-12-25T04:45:00Z')
  const depart = Date.parse('2026-12-25T04:57:00Z')
  const arrive = Date.parse('2026-12-25T05:10:00Z')
  const a = {
    name: '7-Flagstaff Station/William St',
    lat: -37.81203,
    lon: 144.95651,
    stopId: source + '18201',
    scheduledDeparture: new Date(depart).toISOString(),
  }
  const b = {
    name: '26-Melbourne Zoo/Royal Park',
    lat: -37.78243,
    lon: 144.94925,
    stopId: source + '18546',
    scheduledArrival: new Date(arrive).toISOString(),
  }
  const tram = {
    mode: 'TRAM',
    routeShortName: '58',
    headsign: 'West Coburg',
    tripId,
    from: a,
    to: b,
    startTime: a.scheduledDeparture,
    endTime: b.scheduledArrival,
    scheduledStartTime: a.scheduledDeparture,
    scheduledEndTime: b.scheduledArrival,
  }
  let clock = now,
    shift = 0,
    arrivalShift = 4,
    manualReads = 0,
    stale = false,
    requests = 0,
    queries = 0
  const watch = createVictoria(
    'fixture-only',
    async (url, init) => {
      assert.equal(
        new URL(String(url)).pathname,
        '/opendata/public-transport/gtfs/realtime/v1/tram/trip-updates',
      )
      assert.equal(new Headers(init.headers).get('KeyID'), 'fixture-only')
      requests++
      const msg = rt.FeedMessage.create({
        header: { gtfsRealtimeVersion: '2.0', timestamp: Math.floor(clock / 1000) - (stale ? 150 : 15) },
        entity: [
          {
            id: '58-north',
            tripUpdate: {
              trip: { tripId: gtfs, startDate: '20261225', startTime: '15:19:00' },
              stopTimeUpdate: [
                { stopId: '18201', stopSequence: 10, departure: { time: depart / 1000 + shift * 60 } },
                {
                  stopId: '18546',
                  stopSequence: 20,
                  arrival: { time: arrive / 1000 + arrivalShift * 60 },
                },
              ],
            },
          },
        ],
      })
      return new Response(Uint8Array.from(rt.FeedMessage.encode(msg).finish()))
    },
    () => clock,
  )
  let connected = false,
    inferred = false
  const changes = []
  const button = (name) => page.getByRole('button', { name, exact: true })
  try {
    await page.clock.install({ time: new Date(now) })
    await ctx.route('**/*', async (r) => {
      const request = r.request(),
        url = new URL(request.url())
      if (url.origin === origin) {
        if (url.pathname === '/api/tripkeep/features')
          return r.fulfill({ json: { victoria: connected } })
        if (url.pathname === '/api/tripkeep/updates') {
          const body = request.postDataJSON()
          assert.deepEqual(body, {
            rides: [
              {
                index: 0,
                mode: 'tram',
                tripId,
                fromId: a.stopId,
                toId: b.stopId,
                start: depart,
                end: arrive,
              },
            ],
          })
          clock = await page.evaluate(() => Date.now())
          const json = await watch(body, new AbortController().signal)
          changes.push(json)
          return r.fulfill({ json })
        }
        return r.continue()
      }
      if (url.hostname === 'api.transitous.org' && url.pathname === '/api/v6/trip') {
        manualReads++
        assert.equal(url.searchParams.get('tripId'), tripId)
        return r.fulfill({
          json: {
            legs: [
              {
                ...tram,
                realTime: true,
                from: {
                  ...a,
                  departure: new Date(depart + 60000).toISOString(),
                  departureTimestampReason: 'PROPAGATED',
                },
                to: {
                  ...b,
                  arrival: new Date(arrive + 60000).toISOString(),
                  arrivalTimestampReason: inferred ? 'PROPAGATED' : 'PREDICTED',
                },
              },
            ],
          },
        })
      }
      if (url.hostname === 'api.transitous.org' && url.pathname === '/api/v6/plan') {
        queries++
        assert.equal(url.searchParams.get('transitModes'), 'TRAM')
        return r.fulfill({ json: { itineraries: [{ transfers: 0, legs: [tram] }] } })
      }
      return r.abort()
    })
    await page.goto(origin + '/?view=tram58&lang=en')
    await button('Transit').waitFor()
    assert.equal(queries, 0)
    await button('Transit').click()
    await page.locator('.routeRow').filter({ hasText: '58' }).first().click()
    const toast = page.locator('.toast')
    assert.equal(requests, 0)
    const firstFeatureCheck = page.waitForResponse('**/api/tripkeep/features')
    await button('Get alerts for this trip').click()
    await firstFeatureCheck
    const connect = page.getByRole('link', { name: 'Connect Victoria' })
    await connect.waitFor()
    assert.equal(await connect.getAttribute('href'), '/api/tripkeep/connect#vic')
    assert.match(await page.locator('.activeInfo').innerText(), /Manual refresh only/)
    assert.equal(requests, 0)
    await button('Refresh').click()
    await page.locator('.stopCue').filter({ hasText: '16:11' }).waitFor()
    assert.match(await page.locator('.stopCue').first().innerText(), /15:57/)
    assert.doesNotMatch(await page.locator('.stopCue').first().innerText(), /15:58/)
    assert.match(await page.locator('.liveStatus').innerText(), /Checked/)
    assert.match(await page.locator('.revised').innerText(), /1 min late/)
    await page.clock.fastForward(2500)
    assert.equal(
      await toast.count(),
      0,
      'one minute at the destination stays in the trip, without a popup',
    )
    assert.equal(requests, 0)
    inferred = true
    await button('Refresh').click()
    await toast.filter({ hasText: 'No live estimate. Showing scheduled times.' }).waitFor()
    assert.equal(await page.locator('.pastWarning,.revised').count(), 0)
    assert.equal(await page.locator('.routeRow').count(), 0)
    assert.match(await page.locator('.stopCue').last().innerText(), /16:10/)
    await page.clock.fastForward(5500)
    // A planner receipt is newer than the feed timestamp, even though the
    // official vehicle observation is the one the passenger should see.
    inferred = false
    await button('Refresh').click()
    await page.locator('.stopCue').filter({ hasText: '16:11' }).waitFor()
    assert.equal(manualReads, 3)
    assert.doesNotMatch(await page.locator('.liveStatus').innerText(), /Transport Victoria/)
    connected = true
    await page.evaluate(() => {
      const channel = new BroadcastChannel('tripkeep-service-change')
      channel.postMessage('refresh')
      channel.close()
    })
    await page
      .getByText(/Live updates/)
      .first()
      .waitFor()
    assert.equal(requests, 1)
    assert.equal(await connect.count(), 0)
    assert.deepEqual(
      changes[0].map((c) => [c.status, c.start, c.end]),
      [['updated', depart, arrive + 4 * 60000]],
    )
    await toast.filter({ hasText: /Tram 58 reaches Melbourne Zoo.*16:14.*4 min late/ }).waitFor()
    assert.doesNotMatch(await toast.innerText(), /departs/)
    assert.match(await page.locator('.stopCue').first().innerText(), /15:57/)
    assert.match(await page.locator('.stopCue').last().innerText(), /16:14/)
    assert.match(await page.locator('.liveStatus').innerText(), /Transport Victoria/)
    await page.clock.fastForward(5500)
    const direct = page.waitForResponse('**/api/tripkeep/updates')
    await button('Refresh').click()
    await direct
    await button('Refresh').waitFor()
    await page.clock.fastForward(1000)
    assert.equal(await toast.count(), 0)
    assert.equal(manualReads, 3, 'a matched vehicle needs no second journey-provider request')
    assert.equal(requests, 1, 'manual checks share the 60-second upstream snapshot')
    assert.equal(changes.length, 2)
    assert.match(await page.locator('.liveStatus').innerText(), /Transport Victoria/)
    const next = async (minutes) => {
      shift = arrivalShift = minutes
      const loaded = page.waitForResponse('**/api/tripkeep/updates')
      await page.clock.fastForward(62000)
      await loaded
      await page.waitForTimeout(490)
    }
    await next(6)
    await toast.filter({ hasText: /Tram 58.*16:03.*6 min late/ }).waitFor()
    await page.locator('details.fullSteps > summary').click()
    assert.match(await page.locator('.journeyTimeline').innerText(), /16:16/)
    assert.ok((await page.locator('.journeyTimeline s').allInnerTexts()).includes('15:57'))
    await next(6)
    assert.equal(await toast.count(), 0)
    await next(7)
    assert.equal(await toast.count(), 0)
    await next(0)
    await toast.filter({ hasText: /Tram 58.*15:57.*On time/ }).waitFor()
    stale = true
    await next(12)
    assert.deepEqual(changes.at(-1), [])
    assert.equal(await toast.count(), 0)
    await page.clock.fastForward(32000)
    await page
      .locator('.activeInfo')
      .filter({ hasText: /No new estimate/ })
      .waitFor()
    assert.doesNotMatch(await page.locator('.liveStatus').innerText(), /Transport Victoria/)
    await button('Stop alerts for this trip').click()
    await page.clock.fastForward(125000)
    assert.equal(requests, 6)
    assert.equal(queries, 1)
    assert.deepEqual(errors, [])
    console.log(
      'PASS Route 58 official-first refresh, separate arrival and departure, duplicate suppression, recovery, stale feed and stop',
    )
  } finally {
    await ctx.close()
  }
}

// Brearley Parade and Bell Street are consecutive stops. Reproduce the
// 25 December feed shape, including its sub-minute dwell and the already
// visible planner delay. This test has no access to a live token.
export async function checkConfirmed58(browser, origin) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: 'Australia/Melbourne',
    locale: 'en-AU',
    serviceWorkers: 'block',
  })
  try {
    const p = await ctx.newPage()
    p.setDefaultTimeout(9500)
    const time = (h) => Date.parse('2026-12-25T06:' + h + 'Z')
    await p.clock.install({ time: new Date(time('28:04')) })
    const agency = 'au-vic-Transport-Victoria-metro-trams_'
    const tram = {
      mode: 'TRAM',
      routeShortName: '58',
      headsign: 'West Coburg',
      realTime: true,
      tripId: '20261225_16:29_' + agency + '03-58--11-UL-149434952',
      from: {
        name: 'Brearley Pde/Melville Rd #44',
        stopId: agency + '18564',
        lat: -37.741966,
        lon: 144.94513,
        departure: '2026-12-25T06:37:00Z',
        scheduledDeparture: '2026-12-25T06:35:00Z',
        departureTimestampReason: 'PREDICTED',
      },
      to: {
        name: '45-Bell St/Melville Rd',
        stopId: agency + '18086',
        lat: -37.740208,
        lon: 144.94556,
        arrival: '2026-12-25T06:37:00Z',
        scheduledArrival: '2026-12-25T06:36:00Z',
        arrivalTimestampReason: 'PREDICTED',
      },
      startTime: '2026-12-25T06:37:00Z',
      endTime: '2026-12-25T06:37:00Z',
      scheduledStartTime: '2026-12-25T06:35:00Z',
      scheduledEndTime: '2026-12-25T06:36:00Z',
    }
    let count = 0
    await ctx.route('**/*', async (route) => {
      const req = route.request(),
        u = new URL(req.url())
      if (u.origin === origin) {
        if (u.pathname === '/api/tripkeep/features') return route.fulfill({ json: { victoria: true } })
        if (u.pathname === '/api/tripkeep/updates') {
          count++
          const ride = req.postDataJSON().rides[0]
          assert.equal(ride.tripId, tram.tripId)
          return route.fulfill({
            json: [
              {
                index: ride.index,
                status: 'updated',
                checkedAt: time('27:54'),
                start: time('37:00'),
                end: time('37:30'),
              },
            ],
          })
        }
        return route.continue()
      }
      if (u.hostname === 'api.transitous.org' && u.pathname === '/api/v6/plan')
        return route.fulfill({ json: { itineraries: [{ transfers: 0, legs: [tram] }] } })
      return route.abort()
    })
    const b = (name) => p.getByRole('button', { name, exact: true })
    await p.goto(origin + '/?view=map&lang=en')
    await b('Where to?').click()
    await p.getByRole('textbox', { name: 'Destination', exact: true }).fill('Bell St/Melville Rd')
    await p
      .getByRole('option')
      .filter({ hasText: /Bell St.*Melville Rd/ })
      .first()
      .click()
    await p.getByRole('textbox', { name: 'Start', exact: true }).fill('Brearley Pde/Melville Rd')
    await p
      .getByRole('option')
      .filter({ hasText: /Brearley Pde.*Melville Rd/ })
      .first()
      .click()
    await p.locator('.routeRow').first().click()
    const dep = p.locator('.stopCue').first(),
      arr = p.locator('.stopCue').last(),
      toast = p.locator('.toast')
    await dep.filter({ hasText: '17:37' }).waitFor()
    assert.equal(count, 0)
    await b('Get alerts for this trip').click()
    await toast.filter({ hasText: /Tram 58 departs at 17:37.*2 min late/ }).waitFor()
    assert.match(await dep.innerText(), /17:37:00/)
    assert.match(await arr.innerText(), /17:37:30/)
    await p.clock.fastForward(4800)
    await b('Refresh').click()
    await b('Refresh').waitFor()
    await p.waitForTimeout(380)
    assert.equal(count, 2)
    assert.equal(await toast.count(), 0)
    console.log(
      'PASS Official confirmation of a forecast shown in the initial preview, seconds on adjacent stops and no repeat on refresh',
    )
  } finally {
    await ctx.close()
  }
}
