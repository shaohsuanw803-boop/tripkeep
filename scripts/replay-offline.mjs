// Reproduce a passenger closing the whole browser before choosing a service.
// Run from the repository root. Both the transit feed and location are isolated.
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { mkdir, mkdtemp, realpath, rm, lstat } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview, build } from 'vite'

const T = Date.parse('2026-12-21T11:00:00+11:00'),
  minute = 60000
const time = (n) => new Date(T + n * minute).toISOString()
const a = { name: 'Southern Cross', stopId: 'A', lat: -37.81929, lon: 144.95451 }
const b = { name: 'Melbourne Central', stopId: 'B', lat: -37.80994, lon: 144.9626 }
const c = { name: 'University', stopId: 'C', lat: -37.8002, lon: 144.9635 }
function seg(line, from, to, start, end, ps = start, pe = end) {
  return {
    mode: 'TRAM',
    tripId: 'test-' + line,
    routeShortName: String(line),
    headsign: to.name,
    from: {
      ...from,
      scheduledDeparture: time(start),
      departure: time(ps),
      departureTimestampReason: 'PREDICTED',
    },
    to: { ...to, scheduledArrival: time(end), arrival: time(pe), arrivalTimestampReason: 'PREDICTED' },
    scheduledStartTime: time(start),
    scheduledEndTime: time(end),
    startTime: time(ps),
    endTime: time(pe),
    realTime: true,
  }
}
const normal = { transfers: 1, legs: [seg(11, a, b, 2, 10), seg(22, b, c, 15, 26)] }
const later = { transfers: 0, legs: [seg(58, a, c, 12, 40)] }
const start = (p) => p.locator('.startSearch')
const compact = async (l) => (await l.innerText()).replace(/\s+/g, ' ').slice(0, 470)

const browserOptions = {
  channel: process.platform === 'win32' ? 'msedge' : 'chromium',
  headless: true,
  viewport: { width: 390, height: 844 },
  timezoneId: 'Australia/Melbourne',
  locale: 'en-AU',
  hasTouch: true,
  proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1,localhost' },
  args: [
    '--no-first-run',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-component-update',
  ],
}
const errors = []
let geo = 0,
  plans = 0,
  tripChecks = 0
async function open(origin, profile, restart) {
  const url = origin + '/?view=map&lang=en'
  const ctx = await chromium.launchPersistentContext(profile, { ...browserOptions, offline: restart })
  try {
    await ctx.exposeFunction('gpsUsed', () => geo++)
    await ctx.addInitScript(() => {
      for (const k of ['getCurrentPosition', 'watchPosition'])
        Object.defineProperty(navigator.geolocation, k, {
          value: () => {
            void window.gpsUsed()
            return 0
          },
        })
    })
    await ctx.route('**/*', async (r) => {
      const u = new URL(r.request().url())
      if (u.origin === origin && !restart) {
        if (u.pathname.endsWith('/features')) return r.fulfill({ json: { victoria: false } })
        if (u.pathname.startsWith('/api/')) return r.abort()
        return r.continue()
      }
      if (u.hostname === 'api.transitous.org' && u.pathname.endsWith('/trip')) tripChecks++
      if (u.hostname === 'api.transitous.org' && u.pathname.endsWith('/plan')) {
        plans++
        if (!restart) return r.fulfill({ json: { itineraries: [normal, later] } })
      }
      return r.abort()
    })
    const p = ctx.pages()[0] ?? (await ctx.newPage())
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(15000)
    await p.clock.setFixedTime(new Date(T + (restart ? 6 : 0) * minute))
    const res = await p.goto(url, { waitUntil: 'domcontentloaded' })
    await p.waitForFunction(() => navigator.serviceWorker.controller !== null)
    const connected = await p.evaluate(() => navigator.onLine)
    console.log(
      restart ? 'Restart, server stopped' : 'First session, local fixture',
      JSON.stringify({ connected, documentFromWorker: res.fromServiceWorker() }),
    )
    assert.equal(connected, !restart)
    if (restart) assert.equal(res.fromServiceWorker(), true)
    const tap = (name, root = p) => root.getByRole('button', { name, exact: true }).click()
    const search = async () => {
      await start(p).click()
      for (const name of ['The University of Melbourne', 'Southern Cross Station'])
        await tap(name, p.locator('.quickList'))
      await p.locator('.routeRow').first().waitFor({ state: 'attached' })
      await p
        .locator('.disclosure')
        .filter({ hasText: /Saved to Recent/ })
        .first()
        .waitFor({ state: 'attached' })
    }
    const stored = () =>
      p.evaluate(async () => {
        const get = (r) =>
          new Promise((ok, bad) => {
            r.onsuccess = () => ok(r.result)
            r.onerror = () => bad(r.error)
          })
        const db = await get(indexedDB.open('tripkeep-local'))
        try {
          const s = db.transaction(['state', 'plans'])
          const req = s.objectStore('state')
          const [rows, plans] = await Promise.all([
            get(req.getAll(IDBKeyRange.bound('lookup:data:', 'lookup:data:\uffff'))),
            get(s.objectStore('plans').getAll()),
          ])
          const ids = (js) => js.map((j) => j.legs.map((l) => l.tripId || l.mode).join('+'))
          return {
            options: rows.map((x) => ids(JSON.parse(x).routes.map((r) => r.journey))),
            plans: ids(plans),
          }
        } finally {
          db.close()
        }
      })

    if (!restart) {
      await search()
      const s = await stored()
      assert.deepEqual(s, { options: [['test-11+test-22', 'test-58']], plans: [] })
      console.log('Saved before closing', JSON.stringify(s))
    } else {
      const last = p.locator('.continueLookup')
      await last.waitFor()
      console.log('Reopened card', await compact(last))
      await last.click()
      await p.locator('.replayInfo').waitFor()
      const s = await stored()
      assert.deepEqual(s, { options: [['test-11+test-22', 'test-58']], plans: [] })
      console.log('Restored after full browser exit', JSON.stringify(s))
      const row = p.locator('.routeRow').filter({ hasText: 'Tram 22' })
      await row.waitFor()
      assert(await p.locator('.routeRow').filter({ hasText: 'Tram 58' }).isVisible())
      console.log('Options', await compact(p.locator('.choiceList')))
      await row.click()
      await p.locator('.journeyTimeline').filter({ hasText: '22' }).waitFor({ state: 'attached' })
      await tap('Ask about this trip')
      const box = p.locator('.miniIsland input, .miniIsland textarea').first()
      await box.fill('Where do I change?')
      await box.press('Enter')
      await p.locator('.answerCard').waitFor()
      const answer = await compact(p.locator('.answerCard'))
      assert.match(answer, /Melbourne Central/)
      assert.match(answer, /Tram 22/)
      console.log('Answer', answer)
    }
  } finally {
    await ctx.close()
  }
}

const root = await realpath(process.cwd())
const parent = join(root, '.tmp')
await mkdir(parent, { recursive: true })
assert.equal(await realpath(parent), parent)
const work = await mkdtemp(join(parent, 'offline-replay-'))
assert.equal(await realpath(work), work)
process.env.TEMP = process.env.TMP = process.env.TMPDIR = work
const profile = join(work, 'profile')
const outDir = join(work, 'dist')
let server
try {
  await build({
    root,
    configLoader: 'native',
    envDir: false,
    cacheDir: join(work, 'build-cache'),
    define: { 'import.meta.env.VITE_PROJECT_CONTACT': JSON.stringify('https://example.org/tripkeep') },
    build: { outDir },
    logLevel: 'error',
  })
  server = await preview({
    configFile: false,
    envDir: false,
    root,
    build: { outDir },
    preview: { host: '127.0.0.1', port: 0, open: false },
    logLevel: 'error',
  })
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  await open(origin, profile, false)
  await server.close()
  server = undefined
  console.log('Browser and server closed. Reopening offline with the same isolated browser profile.')
  await open(origin, profile, true)
  assert.deepEqual({ plans, tripChecks, geo, errors }, { plans: 1, tripChecks: 0, geo: 0, errors: [] })
  console.log(
    'PASS after a simulated six-minute gap. Both options returned, one plan request in total, no trip or GPS requests.',
  )
} finally {
  await server?.close()
  assert.equal(dirname(await realpath(work)), parent)
  assert.equal(await realpath(work), work)
  assert.equal((await lstat(work)).isSymbolicLink(), false)
  await rm(work, { recursive: true, maxRetries: 4, retryDelay: 250 })
}
