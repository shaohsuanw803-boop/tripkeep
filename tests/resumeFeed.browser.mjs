// Controlled transfer and cancellation cases. No provider calls.
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { setTimeout as tick } from 'node:timers/promises'
import { now, tram, tramFeed, tripFeed } from './tram58.fixture.mjs'
import { createVictoria } from '../server/victoria.ts'
import { updatesPath, featuresPath } from '../src/cloudContract.ts'
import { gateway } from '../server/gateway.ts'

// The bus first enters the 30-minute watch window at +60s. Its feed can
// serve the rider while the tram feed is rate-limited until +130s.
const busSource = 'au-vic-Transport-Victoria-myki-buses_'
const leaves = new Date(now + 31 * 60000).toISOString()
const arrives = new Date(now + 40 * 60000).toISOString()
const transfer = {
  mode: 'BUS',
  routeShortName: '404',
  headsign: 'Test terminus',
  tripId: '20261225_16:16_' + busSource + 'connection',
  from: {
    name: 'Zoo',
    lat: tram.to.lat,
    lon: tram.to.lon,
    stopId: busSource + 'b1',
    scheduledDeparture: leaves,
  },
  to: {
    name: 'Terminus',
    lat: -37.774,
    lon: 144.94,
    stopId: busSource + 'b2',
    scheduledArrival: arrives,
  },
  startTime: leaves,
  endTime: arrives,
  scheduledStartTime: leaves,
  scheduledEndTime: arrives,
}

// Exercise the real loopback HTTP boundary, including request cancellation.
// Only the provider and the page clock are simulated.
export async function checkResumeFeed(browser, config) {
  await exercise(browser, config, 'cancel')
  await exercise(browser, config, 'transfer')
}
async function exercise(browser, config, scenario) {
  const multi = scenario === 'transfer'
  const modes = []
  let ms = 0,
    aborts = 0
  const calls = [],
    reads = []
  const watch = createVictoria(
    'fixture',
    async (url, { signal }) => {
      calls.push(ms)
      const mode = String(url).includes('/bus/') ? 'bus' : 'tram'
      modes.push(mode)
      if (multi && mode === 'tram')
        return new Response(null, { status: 429, headers: { 'Retry-After': '130' } })
      if (!multi && calls.length === 1)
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
      if (mode === 'bus')
        return tripFeed(now + ms, {
          tripId: 'connection',
          startTime: '16:16:00',
          board: 'b1',
          alight: 'b2',
          departure: Date.parse(leaves) + 60000,
          arrival: Date.parse(arrives) + 60000,
        })
      return tramFeed(now + ms, 2, 4, 5)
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
        if ([featuresPath, updatesPath].includes(req.url)) return handle(req, res, next)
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
        ? r.fulfill({
            json: {
              itineraries: [{ transfers: multi ? 1 : 0, legs: multi ? [tram, transfer] : [tram] }],
            },
          })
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
      if (multi) {
        await status.filter({ hasText: 'Updates paused' }).waitFor({ state: 'attached' })
        assert.deepEqual(modes, ['tram'])
        await advance(59999)
        assert.deepEqual(reads, [0])
        await advance(1)
        await confirm(
          () => calls.length >= 2,
          'the new bus feed should start at +60s despite a 130s tram limit',
        )
        assert.deepEqual(calls, [0, 60000])
        assert.deepEqual(modes, ['tram', 'bus'])
        await status.filter({ hasText: 'Live updates' }).waitFor({ state: 'attached' })
        assert.match(await p.locator('.journeyTimeline').textContent(), /16:17/)
        assert.match(await p.locator('.journeyTimeline').textContent(), /16:26/)
        assert.deepEqual(reads, [0, 60000])
        assert.deepEqual(errors, [])
        console.log(
          'PASS independent feeds: bus eligible and requested at 60s, tram still waiting until 130s',
        )
        return
      }
      await advance(100)
      await visible(false)
      await confirm(() => aborts === 1, 'server cancelled last reader')
      await advance(58900)
      const resumed = p.waitForResponse((r) => r.url().endsWith(updatesPath) && r.status() === 503)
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
      const timeline = await p.locator('.journeyTimeline').textContent()
      assert.match(timeline, /15:57/) // saved departure
      assert.match(timeline, /15:59/) // fresh prediction
      assert.match(timeline, /16:14/) // independently delayed arrival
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
