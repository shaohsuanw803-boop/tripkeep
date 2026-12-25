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
        header: { gtfsRealtimeVersion: '2.0', timestamp: Math.floor(clock / 1000) - (stale ? 150 : 0) },
        entity: [
          {
            id: '58-north',
            tripUpdate: {
              trip: { tripId: gtfs, startDate: '20261225', startTime: '15:19:00' },
              stopTimeUpdate: [
                { stopId: '18201', stopSequence: 10, departure: { time: depart / 1000 + shift * 60 } },
                { stopId: '18546', stopSequence: 20, arrival: { time: arrive / 1000 + shift * 60 } },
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
      [['updated', depart, arrive]],
    )
    const next = async (minutes) => {
      shift = minutes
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
    await button('Stop alerts for this trip').click()
    await page.clock.fastForward(125000)
    assert.equal(requests, 6)
    assert.equal(queries, 1)
    assert.deepEqual(errors, [])
    console.log(
      'PASS Route 58 replay through GTFS parser, timing change, alert, duplicate suppression, recovery, stale feed and stop',
    )
  } finally {
    await ctx.close()
  }
}
