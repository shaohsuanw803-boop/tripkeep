import assert from 'node:assert/strict'
const min = 60_000
const n = Date.parse('2026-03-03T08:39:00+11:00')
const at = (i) => n + i * min
const iso = (i) => new Date(at(i)).toISOString()
const tag = 'au-vic-Transport-Victoria-metro-trams_'
const a = {
  id: tag + '8',
  name: 'Melbourne Central Station/Swanston St #8',
  lat: -37.81037,
  lon: 144.96421,
}
const b = { id: tag + '1', name: 'Melbourne University/Swanston St #1', lat: -37.79921, lon: 144.96422 }
const c = { name: 'Campus', lat: -37.797, lon: 144.965 }
const tram = {
  from: a,
  to: b,
  mode: 'tram',
  route: '3',
  tripId: '20260303_08:20_' + tag + 'test-service',
  direction: 'Melbourne University',
  stops: [],
  distance: 1220,
  path: [
    [a.lon, a.lat],
    [b.lon, b.lat],
  ],
  start: at(1),
  end: at(8),
}
const plan = {
  id: 'fixture-fg',
  source: 'live',
  timeBasis: 'schedule-v1',
  savedAt: at(-2),
  from: a,
  to: c,
  legs: [
    tram,
    {
      from: b,
      to: c,
      mode: 'walk',
      direction: 'Campus',
      stops: [],
      route: '',
      distance: 150,
      path: [
        [b.lon, b.lat],
        [c.lon, c.lat],
      ],
      start: at(8),
      end: at(10),
    },
  ],
}
function board(time = 10) {
  function run(line, from, to) {
    const same = line === '3'
    return {
      mode: 'TRAM',
      tripId: same ? tram.tripId : '20260303_08:32_' + tag + 'next',
      headsign: tram.direction,
      routeShortName: line,
      realTime: true,
      tripCancelled: false,
      cancelled: false,
      pickupDropoffType: 'NORMAL',
      reservation: 'NONE',
      place: {
        ...a,
        stopId: a.id,
        pickupType: 'NORMAL',
        departure: iso(from),
        scheduledDeparture: iso(same ? 1 : from),
        departureTimestampReason: 'PREDICTED',
      },
      nextStops: [
        {
          ...b,
          stopId: b.id,
          dropoffType: 'NORMAL',
          arrival: iso(to),
          scheduledArrival: iso(same ? 8 : to),
          arrivalTimestampReason: 'PREDICTED',
        },
      ],
    }
  }
  return { stopTimes: [run('3', 16, 23), run('72', time, 17)] }
}
async function seed(page, origin, followed = false, fixture = plan, changes = []) {
  await page.goto(origin + '/mark.svg')
  await page.evaluate(
    async ({ plan, followed, changes }) => {
      const db = await new Promise((resolve, reject) => {
        const o = indexedDB.open('tripkeep-local', 1)
        o.onupgradeneeded = () => {
          for (const t of ['state', 'plans', 'metrics']) o.result.createObjectStore(t)
        }
        o.onsuccess = () => resolve(o.result)
        o.onerror = () => reject(o.error)
      })
      const tx = db.transaction(['state', 'plans'], 'readwrite')
      tx.objectStore('plans').put(plan, plan.id)
      const state = tx.objectStore('state')
      state.put(
        JSON.stringify({
          pinned: true,
          opened: plan.savedAt,
          lastArrival: plan.legs.at(-1).end,
          changes,
        }),
        'trip-' + plan.id,
      )
      state.put(plan.id, 'last')
      if (followed) state.put(plan.id, 'followed')
      await new Promise((ok, no) => {
        tx.oncomplete = ok
        tx.onerror = no
      })
      db.close()
    },
    { plan: fixture, followed, changes },
  )
}
async function instrument(ctx) {
  await ctx.addInitScript(() => {
    window.localSpeech = []
    window.positionReads = 0
    window.voiceStarts = 0
    window.voiceText = '让我看看怎么溜达去 Monash 上课'
    // Control visibility without changing the foreground window on a developer's desktop.
    window.background = false
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.background })
    for (const k of ['getCurrentPosition', 'watchPosition'])
      Object.defineProperty(navigator.geolocation, k, { value: () => ++window.positionReads })
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => [
          { localService: false, lang: 'zh-CN', name: 'cloud' },
          { localService: true, lang: 'zh-CN', name: 'fixture' },
        ],
        speak: (u) => window.localSpeech.push([u.text, u.voice?.name]),
        cancel: () => {},
      },
    })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        constructor(t) {
          this.text = t
        }
      },
    })
    class Speech {
      static async available(opts) {
        if (!opts.processLocally) throw Error('remote speech')
        return 'available'
      }
      get processLocally() {
        return this.local
      }
      set processLocally(value) {
        this.local = value
      }
      start() {
        if (!this.local) throw Error('remote speech')
        window.voiceStarts++
        this.onstart?.()
        const send = (transcript, isFinal) =>
          this.onresult?.({ results: [Object.assign([{ transcript }], { isFinal })], resultIndex: 0 })
        send('一段尚未说完的路线问题', false)
        this.timer = setTimeout(() => {
          send(window.voiceText, true)
          this.onend?.()
        }, 85)
      }
      stop() {
        this.onend?.()
      }
      abort() {
        clearTimeout(this.timer)
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: Speech, configurable: true })
  })
}
async function prepare(browser, origin, width = 390) {
  const ctx = await browser.newContext({
    viewport: { width, height: width === 320 ? 568 : 844 },
    locale: 'zh-CN',
    timezoneId: 'Australia/Melbourne',
    serviceWorkers: 'block',
  })
  ctx.setDefaultTimeout(5600)
  const requests = { model: [], forecast: [], station: [], trip: [], unexpected: [], errors: [] }
  const state = {
    observations: [],
    reply: { intent: 'go', from: '-', to: 'P0' },
    board: board(),
    wait: 0,
  }
  await instrument(ctx)
  await ctx.route('**/*', async (r) => {
    const req = r.request(),
      url = new URL(req.url())
    if (url.origin === origin) {
      if (url.pathname === '/api/tripkeep/features')
        return r.fulfill({ json: { ai: 'glm', victoria: true } })
      if (url.pathname === '/api/tripkeep/interpret') {
        requests.model.push(req.postDataJSON())
        const json = state.reply
        if (state.wait) await new Promise((resolve) => setTimeout(resolve, state.wait))
        return r.fulfill({ json }).catch(() => {})
      }
      if (url.pathname === '/api/tripkeep/updates') {
        const data = req.postDataJSON()
        requests.forecast.push(data)
        // The selected vehicle changes index in a one-ride recheck. Resolve
        // the forecast by the requested service as the real gateway does.
        if (state.supplyAlternate) {
          const json = data.rides.flatMap(({ tripId, index }) =>
            tripId === state.board.stopTimes[1].tripId
              ? [{ index, status: 'updated', checkedAt: at(8), start: at(10), end: at(17) }]
              : [],
          )
          return r.fulfill({ json })
        }
        return r.fulfill({ json: state.observations })
      }
      return r.continue()
    }
    if (url.hostname === 'api.transitous.org' && url.pathname.endsWith('/stoptimes')) {
      requests.station.push(url)
      return r.fulfill({ json: state.board })
    }
    if (url.hostname === 'api.transitous.org' && url.pathname.endsWith('/trip')) {
      const event = state.board.stopTimes[1]
      requests.trip.push(url)
      return r.fulfill({
        json: {
          legs: [
            {
              mode: 'TRAM',
              realTime: true,
              tripId: event.tripId,
              routeShortName: event.routeShortName,
              headsign: event.headsign,
              from: event.place,
              to: { ...event.nextStops[0], cancelled: !!state.closed },
            },
          ],
        },
      })
    }
    if (!url.hostname.endsWith('.openfreemap.org')) requests.unexpected.push(url.hostname + url.pathname)
    return r.abort()
  })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => requests.errors.push(e.message))
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const enter = async (name, value) => {
    const field = p.getByRole('textbox', { name, exact: true })
    await field.fill(value)
    await field.press('Enter')
  }
  const toggle = async (name) => {
    await click('主菜单')
    await click('设置与隐私')
    const control = p.getByRole('switch', { name, exact: true })
    await control.click()
    assert.equal(await control.getAttribute('aria-checked'), 'true')
    await click('关闭')
  }
  const clean = async () => {
    assert.deepEqual(requests.errors, [])
    assert.deepEqual(requests.unexpected, [])
    assert.equal(await p.evaluate(() => window.positionReads), 0)
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  }
  return { ctx, p, click, btn, enter, toggle, clean, requests, state }
}

// Isolated same-origin API fixtures. This suite never sends text to a provider.
async function checkFallback(browser, origin) {
  const { ctx, p, click, btn, enter, toggle, clean, requests, state } = await prepare(browser, origin)
  const ask = (text) => enter('告诉小途', text)
  const colloquial = '让我看看怎么溜达去 Monash 上课'
  try {
    await p.goto(origin + '/?view=map')
    await click('小途助手')
    await ask(colloquial)

    await p.waitForTimeout(160)
    assert.equal(requests.model.length, 0)
    await p.goto(origin + '/?view=map')
    await toggle('听不懂时用云端')
    await click('小途助手')
    await ask(colloquial)
    await btn('核对地点').waitFor()
    assert.deepEqual(requests.model, [{ provider: 'glm', phrase: '让我看看怎么溜达去 P0 上课' }])
    assert.equal(await p.locator('.placeCandidate').count(), 0)
    // The same voice control must stay mounted when a typed result is replaced.
    await click('语音输入')
    await p.waitForFunction(() => window.voiceStarts === 1)
    await btn('核对地点').waitFor()
    await p.waitForFunction(() => window.voiceStarts === 1)
    assert.equal(requests.model.length, 2)
    assert.deepEqual(requests.model[0], requests.model[1])
    await click('核对地点')
    await p.locator('.placeCandidate').nth(1).waitFor()
    assert.equal(await p.locator('.placeCandidate').count(), 2)
    await click('返回地图')
    await click('小途助手')
    await ask('去 Monash')
    await p.locator('.placeCandidate').nth(1).waitFor()
    assert.equal(requests.model.length, 2)
    await click('返回地图')
    await click('小途助手')
    state.reply = { intent: 'go', from: '-', to: 'P0', eta: '08:42' }
    await ask(colloquial)
    await p.locator('.guideNotice').filter({ hasText: '没听懂' }).waitFor()
    assert.equal(await btn('核对地点').count(), 0)
    state.reply = { intent: 'go', from: '-', to: 'P0' }
    state.wait = 400
    await ask(colloquial)
    await p.locator('.guideNotice').filter({ hasText: '正在理解' }).waitFor()
    await p.getByRole('textbox', { name: '告诉小途' }).fill('不要上网，我想看看 Monash 路线')
    await p.waitForTimeout(470)
    assert.equal(await btn('核对地点').count(), 0)
    const before = requests.model.length
    await p.getByRole('textbox', { name: '告诉小途' }).press('Enter')
    await p.waitForTimeout(135)
    assert.equal(requests.model.length, before)
    await p.goto(origin + '/?view=map')
    await click('主菜单')
    await click('设置与隐私')
    assert.equal(
      await p.getByRole('switch', { name: '听不懂时用云端' }).getAttribute('aria-checked'),
      'false',
    )
    assert.equal(requests.forecast.length + requests.station.length, 0)
    await clean()
    console.log(
      'PASS local first, per-page opt-in, final-only speech, campus confirmation, invalid replies and stale cloud responses',
    )
  } catch (e) {
    console.error(
      (await p.locator('body').innerText()).replace(/\s+/gu, ' ').slice(-410),
      requests.errors.slice(0, 2),
    )
    throw e
  } finally {
    await ctx.close()
  }
}
async function checkForecast(browser, origin) {
  const { ctx, p, btn, click, toggle, enter, requests, clean, state } = await prepare(browser, origin)
  const setVisibility = (hidden) =>
    p.evaluate((v) => {
      window.background = v
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  const ask = (text) => enter('关于这趟行程的问题', text)
  try {
    await p.clock.install({ time: new Date(n) })
    await seed(p, origin)
    state.observations = [{ index: 0, checkedAt: n, status: 'updated', start: at(7), end: at(14) }]
    await p.goto(origin)
    await btn('开启这趟提醒').waitFor()
    await toggle('朗读车况变化')
    await toggle('听不懂时用云端')
    assert.equal(requests.forecast.length, 0)
    await click('开启这趟提醒')
    await p.waitForFunction(() => window.localSpeech.length > 0)
    const spoken = await p.evaluate(() => window.localSpeech)
    assert.equal(spoken.length, 1)
    assert.equal(spoken[0][1], 'fixture')
    assert.match(spoken[0][0], /3 路.*8点46分.*晚 6 分钟/)
    assert.equal(requests.forecast.length, 1)
    assert.deepEqual(requests.forecast[0], {
      rides: [
        {
          index: 0,
          mode: 'tram',
          fromId: a.id,
          toId: b.id,
          tripId: tram.tripId,
          start: tram.start,
          end: tram.end,
        },
      ],
    })
    assert.equal(await p.locator('.stillWaiting').count(), 0)
    await click('问这趟')
    await ask('去 Box Hill')
    await p.locator('.placeCandidate').filter({ hasText: 'Box Hill' }).first().waitFor()
    await click('关闭')
    await btn('问这趟').waitFor()
    assert.equal(requests.model.length, 0)
    await click('问这趟')
    await ask('72路往 Camberwell 能上吗')
    await btn('核对 72 路').waitFor()
    assert.equal(requests.station.length, 0)
    await click('核对 72 路')
    await p.locator('.waitAnswer').filter({ hasText: '未能核实' }).waitFor()
    assert.equal(await btn('改乘 72 路').count(), 0)
    await click('关闭')
    await click('问这趟')
    state.reply = { intent: 'alight', from: '-', to: '-' }
    await ask('这趟车还得折腾几次才能下去呀')
    await btn('查看结果').waitFor()
    await click('查看结果')
    await p.locator('.answerCard').filter({ hasText: b.name }).waitFor()
    await click('关闭')
    await setVisibility(true)
    await setVisibility(true)
    state.observations = []
    await p.clock.fastForward(8 * 60_000)
    assert.equal(requests.forecast.length, 1)
    await setVisibility(false)
    await p.locator('.stillWaiting').waitFor()
    assert.equal(requests.station.length, 1)
    // Actual Melbourne stop boards often propagate times from another stop.
    // A directly matched Victoria report can supply the missing departure.
    state.board.stopTimes[1].place.departureTimestampReason = 'PROPAGATED'
    state.supplyAlternate = true
    await p.locator('.waitOpen').click()
    await btn('改乘 72 路').waitFor()
    const summary = await p.locator('.waitAnswer').innerText()
    assert.match(summary, /08:58/)
    assert.match(summary, /坐 1 站/)
    assert.doesNotMatch(summary, /09:04|比原|查于|模拟车况/)
    assert.equal(requests.station.length, 2)
    assert.equal(
      requests.forecast.at(-1).rides.some((x) => x.tripId === state.board.stopTimes[1].tripId),
      true,
    )
    assert.equal(
      requests.forecast.at(-1).rides.some((x) => 'lat' in x || 'name' in x),
      false,
    )
    assert.equal(requests.station[1].searchParams.get('stopId'), a.id)
    assert.equal(requests.station[1].searchParams.has('radius'), false)
    assert.equal(requests.model.length, 1)
    assert.equal(requests.trip.length, 0)
    state.closed = true
    await click('改乘 72 路')
    await p.locator('.waitAnswer').filter({ hasText: '不停靠' }).waitFor()
    assert.equal(await btn('改乘 72 路').count(), 0)
    state.closed = false
    await click('重新核对')
    await btn('改乘 72 路').waitFor()
    await click('改乘 72 路')
    await btn('返回原行程').waitFor()
    assert.match(await p.locator('.originalLink').innerText(), /原行程提醒已暂停/)
    assert.equal(requests.trip.length, 2)
    assert.equal(requests.trip[1].searchParams.get('tripId'), state.board.stopTimes[1].tripId)
    assert.match(await p.locator('.rideSummary').innerText(), /电车 72/)
    assert.equal(await p.getByText(/步行约 0 分钟/).count(), 0)
    // Advance beyond the original service's refresh interval. The saved
    // follow must neither poll here nor move to the alternative.
    const paused = requests.forecast.length
    await p.clock.fastForward(61_000)
    await clean()
    const afterMinute = requests.forecast.length
    assert.equal(afterMinute, paused)
    const resumed = p.waitForResponse((r) => r.url() === origin + '/api/tripkeep/updates')
    await click('返回原行程')
    await resumed
    assert.equal(requests.forecast.length, paused + 1)
    assert.equal(requests.forecast.at(-1).rides[0].tripId, tram.tripId)
    console.log(
      'PASS forecast requests on switch, after 61 s and on return:',
      paused,
      afterMinute,
      requests.forecast.length,
    )
    await p.locator('.waitOpen').waitFor()
    assert.match(await p.locator('.rideSummary').innerText(), /电车 3/)
    await click('收起等车提示')
    await p.reload()
    await btn('关闭这趟提醒').waitFor()
    assert.equal(await p.locator('.waitOpen').count(), 0)
    await click('关闭这趟提醒')
    await btn('开启这趟提醒').waitFor()
    const count = requests.forecast.length
    await setVisibility(true)
    await setVisibility(false)
    await p.waitForTimeout(110)
    assert.equal(requests.forecast.length, count)
    await clean()
    console.log(
      'PASS real-mode fixture, opt-in speech, redacted watch, visibility, no station auto-query, direction, switching, restores and revocation',
    )
  } catch (e) {
    console.error(
      (await p.locator('body').innerText()).replace(/\s+/gu, ' ').slice(-410),
      requests.errors.slice(0, 2),
    )
    throw e
  } finally {
    await ctx.close()
  }
}
// A stale departure for the second tram must not hide a newly impossible
// transfer. Its official arrival is an independent event with its own label.
export async function checkLateTransfer(browser, origin) {
  const { ctx, p, clean } = await prepare(browser, origin)
  try {
    const first = { ...tram, route: '1', tripId: 'feeder', from: b, to: a, start: at(-10), end: at(-3) }
    const itinerary = { ...plan, from: b, legs: [first, ...plan.legs] }
    const reports = [
      { index: 0, status: 'updated', checkedAt: at(2), end: at(3) },
      {
        index: 1,
        status: 'updated',
        origin: 'victoria',
        checkedAt: at(2),
        end: at(11),
        lastDeparture: { start: at(1), checkedAt: at(0) },
      },
    ]
    await p.clock.setFixedTime(new Date(at(2)))
    await seed(p, origin, true, itinerary, reports)
    await p.route('**/api/tripkeep/updates', (r) => r.abort())
    await p.goto(origin)
    const stops = p.locator('.rideSummary .rideGroup').last()
    await stops.waitFor()
    const actual = {
      risk: await p.locator('.risk.miss').count(),
      retry: await p.locator('.resolveTrip').count(),
      live: await stops.locator('.clockLive').count(),
      arrival: await stops.locator('.stopClock strong').last().innerText(),
    }
    assert.deepEqual(actual, { risk: 1, retry: 1, live: 1, arrival: '08:50' })
    await clean()
  } finally {
    await ctx.close()
  }
}

async function checkCorrections(browser, origin) {
  const { ctx, p, requests, state, clean } = await prepare(browser, origin)
  try {
    await seed(p, origin, true)
    await p.clock.install({ time: new Date(at(-6)) })
    const atFeed = (when, shift) => [
      { index: 0, checkedAt: at(when), status: 'updated', start: at(1 + shift), end: at(8 + shift) },
    ]
    state.observations = atFeed(-6, 6)
    await p.goto(origin)
    const toast = p.locator('.toast')
    await toast.filter({ hasText: '比原定晚 6 分钟' }).waitFor()
    assert.equal(requests.forecast.length, 1)
    const next = async (observations) => {
      state.observations = observations
      const fetched = p.waitForResponse('**/api/tripkeep/updates')
      await p.clock.fastForward(62000)
      await fetched
      await p.waitForTimeout(450)
    }
    await next(atFeed(-5, 7))
    assert.equal(await toast.count(), 0, 'do not speak one-minute jitter')
    assert.match(await p.locator('.rideSummary').innerText(), /08:47/)
    await next(atFeed(-4, 0))
    await toast.filter({ hasText: '改回 08:40 发车，比上次预报早 6 分钟' }).waitFor()
    await next(atFeed(-3, 0))
    assert.equal(await toast.count(), 0, 'a correction is only spoken once')
    await next(atFeed(-2, -1))
    await toast.filter({ hasText: '提前 1 分钟' }).waitFor()
    await next([{ index: 0, checkedAt: at(-1), status: 'cancelled' }])
    await toast.filter({ hasText: '已取消' }).waitFor()
    assert.equal(requests.forecast.length, 6)
    assert.equal(requests.model.length + requests.station.length, 0)
    assert.equal((await p.evaluate(() => window.localSpeech)).length, 0)
    await ctx.setOffline(true)
    await p.waitForFunction(() => !navigator.onLine)
    await p.clock.fastForward(125000)
    await p.waitForTimeout(200)
    assert.equal(requests.forecast.length, 6)
    await clean()
    console.log(
      'PASS six timed polls: delay, quiet jitter, single correction, earlier departure, cancellation, offline pause',
    )
  } finally {
    await ctx.close()
  }
}
async function checkTramTrial(browser, origin) {
  const { ctx, p, btn, requests, clean } = await prepare(browser, origin)
  try {
    await p.goto(origin + '/?view=tram')
    const find = btn('公交')
    await find.waitFor()
    assert.match(
      await p.getByRole('textbox', { name: '起点', exact: true }).inputValue(),
      /Melbourne Central/,
    )
    assert.match(
      await p.getByRole('textbox', { name: '终点', exact: true }).inputValue(),
      /Melbourne University/,
    )
    assert.equal(new URL(p.url()).search, '')
    assert.equal(await btn('退出演示').count(), 0)
    assert.equal(requests.model.length + requests.station.length + requests.forecast.length, 0)
    await clean()
    const searches = []
    await p.route('https://api.transitous.org/api/v6/plan?*', (r) => {
      searches.push(new URL(r.request().url()).searchParams)
      return r.fulfill({ status: 422, json: {} })
    })
    await find.click()
    await p
      .getByText(/无法匹配，试试附近的站点/)
      .first()
      .waitFor()
    assert.equal(searches.length, 1)
    assert.equal(searches[0].get('transitModes'), 'TRAM')
    await btn('交换起终点').click()
    await p
      .getByText(/无法匹配，试试附近的站点/)
      .first()
      .waitFor()
    assert.equal(searches.length, 2)
    assert.match(searches[1].get('transitModes'), /TRAM,BUS/)
    await clean()
    console.log(
      'PASS public tram link, no auto search, GPS or model, full transit restored after changing stops',
    )
  } finally {
    await ctx.close()
  }
}
async function checkTransferGuide(browser, origin) {
  const { ctx, p, btn, click, enter, requests, clean, state } = await prepare(browser, origin)
  try {
    const route = structuredClone(plan)
    const target = { name: 'North Melbourne Station', lat: -37.8076, lon: 144.9428 }
    route.to = target
    route.legs.push({
      ...tram,
      mode: 'bus',
      from: c,
      to: target,
      route: '401',
      direction: 'North Melbourne Station',
      stops: [{ name: 'Royal Melbourne Hospital', lat: -37.799, lon: 144.956 }],
      start: at(23),
      end: at(36),
      tripId: '20260303_08:51_au-vic-Transport-Victoria-metro-buses_second',
      path: [
        [c.lon, c.lat],
        [target.lon, target.lat],
      ],
    })
    await p.clock.setFixedTime(new Date(n))
    await seed(p, origin, false, route)
    await p.goto(origin)
    await click('问这趟')
    await enter('关于这趟行程的问题', '我还在等 3 路')
    await click('查同站其他车')
    const guide = p.locator('.waitAnswer')
    await guide.locator('.nextRide').waitFor()
    assert.equal(await guide.locator('.rideStrip').count(), 2)
    const guideText = await guide.innerText()
    assert.match(
      guideText,
      /72 路[\s\S]*换乘[\s\S]*Melbourne University[\s\S]*预计 08:56 到站[\s\S]*步行 2 分钟换乘[\s\S]*401 路[\s\S]*原定 09:02 发车[\s\S]*North Melbourne[\s\S]*坐 2 站/,
    )
    assert.equal(await btn('改乘 72 路').count(), 0)
    assert.equal(await guide.locator('.rideETA').count(), 0)
    assert.match(guideText, /原计划 09:15 到/)
    assert.equal(requests.model.length, 0)
    assert.equal(requests.station.length, 1)
    assert.ok(await guide.evaluate((x) => x.scrollWidth === x.clientWidth))
    await click('关闭')
    state.board.stopTimes[1].nextStops[0].arrival = iso(22)
    await click('问这趟')
    await enter('关于这趟行程的问题', '我还在等 3 路')
    await click('查同站其他车')
    await guide.getByText('需另查班次').waitFor()
    assert.equal(await guide.locator('.nextRide .waitPath, .ridePlanned, .rideETA').count(), 0)
    assert.equal(await btn('改乘 72 路').count(), 0)
    await click('关闭')
    state.board.stopTimes[1].headsign = 'Moreland'
    state.board.stopTimes[1].place.alerts = [
      { effect: 'UNKNOWN_EFFECT', headerText: 'Planned Disruption' },
    ]
    await click('问这趟')
    await enter('关于这趟行程的问题', '我还在等 3 路')
    await click('查同站其他车')
    await guide.getByText('请核对站牌').waitFor()
    const notice = await guide.innerText()
    assert.match(notice, /车头方向\s*Moreland[\s\S]*上车[\s\S]*Melbourne Central/)
    assert.doesNotMatch(notice, /改乘 72 路|建议上车/)
    await clean()
    console.log(
      'PASS alternate with onward transfer shows both vehicles, station counts and no unverified through ETA',
    )
  } catch (e) {
    console.log((await p.locator('body').innerText()).slice(-540))
    throw e
  } finally {
    await ctx.close()
  }
}
async function checkWaitDemo(browser, origin) {
  const { ctx, p, btn, click, clean, requests } = await prepare(browser, origin, 320)
  try {
    await p.goto(origin + '/?demo=1&view=wait')
    await p
      .getByText(/模拟提醒.*08:46.*晚 6 分钟/)
      .first()
      .waitFor({ timeout: 8500 })
    await p.locator('.waitOpen').waitFor({ timeout: 9000 })
    assert.match(await p.locator('.headline').innerText(), /上次预计 08:46 发车/)
    await p.locator('.waitOpen').click()
    const button = btn('改乘 72 路')
    await button.waitFor()
    const card = p.locator('.waitAnswer')
    assert.equal(await card.locator('.waitPath').count(), 1)
    assert.match(await card.evaluate((e) => getComputedStyle(e).fontFamily), /Nunito/)
    assert.ok(await card.evaluate((e) => parseFloat(getComputedStyle(e).borderRadius) >= 22))
    const info = await card.innerText()
    assert.doesNotMatch(info, /模拟|查于|09:04|同站上车|3 路 预计/)
    for (const name of [
      'Melbourne Central',
      'Melbourne University',
      '8 号站牌',
      '1 号站牌',
      '坐 4 站',
      '08:49',
      '08:58',
      '步行 2 分钟',
    ])
      assert.ok(info.includes(name), name + ' ' + info)
    assert.doesNotMatch(info, /RMIT|Queensberry|Lincoln Square/)
    assert.ok(
      await card.evaluate(
        (e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1,
      ),
    )
    await card.locator('summary').click()
    assert.match(await card.innerText(), /RMIT.*[\s\S]*Queensberry.*[\s\S]*Lincoln Square/)
    assert.match(await card.innerText(), /中途停 3 站/)
    assert.equal(await card.locator('.viaBlock li').count(), 3)
    assert.doesNotMatch(
      await card.locator('.viaBlock').innerText(),
      /Melbourne Central|Melbourne University/,
    )
    assert.doesNotMatch(await p.locator('body').innerText(), /模拟车况/)
    await card.locator('summary').click()
    const box = await button.boundingBox()
    assert.ok(box.width >= 44 && box.height >= 44)
    await button.click()
    await btn('返回原行程').waitFor()
    await clean()
    await click('返回原行程')
    await p.locator('.waitOpen').waitFor()
    await click('主菜单')
    await click('设置与隐私')
    await p.getByRole('switch', { name: '朗读车况变化' }).click()
    await click('重播等车提醒')
    await p.waitForFunction(() => window.localSpeech.length > 0, undefined, { timeout: 7500 })
    assert.match((await p.evaluate(() => window.localSpeech))[0][0], /模拟提醒.*8点46分.*晚 6 分钟/)
    await p.goto(origin + '/?view=map')
    await btn('小途助手').waitFor()
    await click('主菜单')
    await p
      .getByRole('button', { name: /最近行程/ })
      .first()
      .click()
    await p.locator('dialog[open]').waitFor()
    assert.equal(await p.locator('.recentRow').count(), 0)
    assert.equal(
      requests.model.length + requests.forecast.length + requests.station.length + requests.trip.length,
      0,
    )
    await clean()
    console.log('PASS isolated 320px accelerated replay, no profile, network or location traffic')
  } catch (e) {
    console.error(
      (await p.locator('body').innerText()).replace(/\s+/gu, ' ').slice(-410),
      requests.errors.slice(0, 2),
    )
    throw e
  } finally {
    await ctx.close()
  }
}
export async function checkNext(browser, origin) {
  // This preview was created with envDir:false. A real browser POST must reach
  // the loopback-only gateway with its Origin header, even with no configured key.
  const fresh = await browser.newContext({ serviceWorkers: 'block' })
  try {
    const page = await fresh.newPage()
    await page.goto(origin + '/mark.svg')
    assert.deepEqual(
      await page.evaluate(async () => {
        const root = '/api/tripkeep/'
        const f = await fetch(root + 'features')
        const post = await fetch(root + 'interpret', {
          method: 'POST',
          credentials: 'omit',
          referrerPolicy: 'strict-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'glm', phrase: '测试' }),
        })
        return [f.status, await f.json(), post.status]
      }),
      [200, { victoria: false }, 503],
    )
  } finally {
    await fresh.close()
  }
  await checkTramTrial(browser, origin)
  await checkTransferGuide(browser, origin)
  await checkFallback(browser, origin)
  await checkForecast(browser, origin)
  await checkLateTransfer(browser, origin)
  await checkCorrections(browser, origin)
  await checkWaitDemo(browser, origin)
}
