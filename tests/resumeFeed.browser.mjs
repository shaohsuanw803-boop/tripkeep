// Controlled Tram 58 inputs adapted from tests/tram58.browser.mjs. No provider calls.
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { setTimeout as tick } from 'node:timers/promises'
import bindings from 'gtfs-realtime-bindings'
import { createVictoria } from '../server/victoria.ts'
import { gateway } from '../server/gateway.ts'

const now = Date.parse('2026-12-25T04:45:00Z'),
  departure = now + 720000,
  arrival = now + 1500000
const operator = 'au-vic-Transport-Victoria-metro-trams_',
  id = '03-58--11-UL-149434945'
const tram = {
  mode: 'TRAM',
  routeShortName: '58',
  headsign: 'West Coburg',
  tripId: '20261225_15:19_' + operator + id,
  from: {
    name: '7-Flagstaff Station/William St',
    lat: -37.81203,
    lon: 144.95651,
    stopId: operator + '18201',
    scheduledDeparture: new Date(departure).toISOString(),
  },
  to: {
    name: '26-Melbourne Zoo/Royal Park',
    lat: -37.78243,
    lon: 144.94925,
    stopId: operator + '18546',
    scheduledArrival: new Date(arrival).toISOString(),
  },
  startTime: new Date(departure).toISOString(),
  endTime: new Date(arrival).toISOString(),
  scheduledStartTime: new Date(departure).toISOString(),
  scheduledEndTime: new Date(arrival).toISOString(),
}

// Exercise the real loopback HTTP boundary, including request cancellation.
// Only the provider and the page clock are simulated.
export async function checkResumeFeed(browser, config) {
  let ms = 0,
    aborts = 0
  const calls = [],
    reads = []
  const watch = createVictoria(
    'fixture',
    async (_url, { signal }) => {
      calls.push(ms)
      if (calls.length === 1)
        return new Promise((_, fail) => {
          signal.addEventListener(
            'abort',
            () => {
              aborts++
              fail(signal.reason)
            },
            { once: true },
          )
        })
      const { FeedMessage } = bindings.transit_realtime
      const feed = FeedMessage.create({
        header: { gtfsRealtimeVersion: '2.0', timestamp: Math.floor((now + ms) / 1000) - 5 },
        entity: [
          {
            id: '58-north',
            tripUpdate: {
              trip: { tripId: id, startDate: '20261225', startTime: '15:19:00' },
              stopTimeUpdate: [
                { stopId: '18201', stopSequence: 10, departure: { time: departure / 1000 + 120 } },
                { stopId: '18546', stopSequence: 20, arrival: { time: arrival / 1000 + 240 } },
              ],
            },
          },
        ],
      })
      return new Response(Uint8Array.from(FeedMessage.encode(feed).finish()))
    },
    () => now + ms,
  )

  const fakeTransport = {
    name: 'tripkeep-offline-test',
    enforce: 'pre',
    configurePreviewServer(server) {
      const handle = gateway(
        {},
        (body, signal, notify) => {
          reads.push(ms)
          return watch(body, signal, notify)
        },
        async () => {
          throw Error('Unexpected service in offline test')
        },
      )
      server.middlewares.use((req, res, next) => {
        if (['/api/tripkeep/features', '/api/tripkeep/updates'].includes(req.url))
          return handle(req, res, next)
        return next()
      })
    },
  }

  async function confirm(fn, name) {
    for (let n = 0; n < 120 && !fn(); n++) await tick(25)
    assert.ok(fn(), name + ' | read ' + reads + ' | upstream ' + calls + ' | cancelled ' + aborts)
  }

  const server = await preview({
    ...config,
    plugins: [fakeTransport],
    preview: { host: '127.0.0.1', port: 0, open: false },
  })
  try {
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port
    const ctx = await browser.newContext({
      locale: 'en-AU',
      timezoneId: 'Australia/Melbourne',
      viewport: { width: 390, height: 844 },
      serviceWorkers: 'block',
    })
    const p = await ctx.newPage(),
      errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(6500)
    await ctx.route('https://**/*', (r) => {
      const u = new URL(r.request().url())
      return u.hostname === 'api.transitous.org' && u.pathname.endsWith('/plan')
        ? r.fulfill({ json: { itineraries: [{ transfers: 0, legs: [tram] }] } })
        : r.abort()
    })
    const click = (name) => p.getByRole('button', { name, exact: true }).click()
    const visible = (show) =>
      p.evaluate((show) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: !show })
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: show ? 'visible' : 'hidden',
        })
        document.dispatchEvent(new Event('visibilitychange'))
      }, show)
    const advance = async (delta) => {
      ms += delta
      await p.clock.fastForward(delta)
    }
    const status = p.locator('.activeInfo')
    try {
      await p.clock.install({ time: new Date(now - 10000) })
      await p.clock.pauseAt(new Date(now))
      await p.goto(origin + '/?view=tram58&lang=en')
      await click('Transit')
      await p.locator('.routeRow').filter({ hasText: '58' }).first().click()
      await click('Get alerts for this trip')
      await confirm(() => calls.length === 1, 'initial request')
      await advance(100)
      await visible(false)
      await confirm(() => aborts === 1, 'server cancelled last reader')
      await advance(58900)
      const resumed = p.waitForResponse(
        (r) => r.url().endsWith('/api/tripkeep/updates') && r.status() === 503,
      )
      await visible(true)
      assert.equal((await resumed).headers()['retry-after'], '1')
      await confirm(() => reads.length === 2, 'resume check')
      await status.filter({ hasText: 'Updates paused' }).waitFor({ state: 'attached' })
      await advance(999)
      assert.deepEqual(calls, [0])
      await advance(1)
      await status.filter({ hasText: 'Live updates' }).waitFor({ state: 'attached' })
      assert.deepEqual(calls, [0, 60000])
      assert.deepEqual(reads, [0, 59000, 60000])
      assert.match(await p.locator('.journeyTimeline').textContent(), /15:57/)
      await visible(false)
      await status.filter({ hasText: 'Live updates' }).waitFor({ state: 'detached' })
      await advance(130000)
      assert.deepEqual(calls, [0, 60000])
      assert.deepEqual(reads, [0, 59000, 60000])
      assert.deepEqual(errors, [])
      console.log('PASS Tram 58: reader left, back at 59s, live at 60s, no reads while hidden')
    } finally {
      await ctx.close()
    }
  } finally {
    await server.close()
  }
}
