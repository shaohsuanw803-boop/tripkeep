import assert from 'node:assert/strict'
export async function checkRecovery(browser, origin) {
  const now = Date.now()
  const at = (n) => new Date(now + n * 60_000).toISOString()
  const a = { name: 'Southern Cross', stopId: 'A', lat: -37.81929, lon: 144.95451 }
  const b = { name: 'Melbourne Central', stopId: 'B', lat: -37.80994, lon: 144.9626 }
  const c = { name: 'University', stopId: 'C', lat: -37.8002, lon: 144.9635 }
  const segment = (route, from, to, start, end) => ({
    mode: 'TRAM',
    tripId: 'test-' + route,
    routeShortName: String(route),
    from: {
      ...from,
      scheduledDeparture: at(start),
      departure: at(start),
      departureTimestampReason: 'PREDICTED',
    },
    to: { ...to, scheduledArrival: at(end), arrival: at(end), arrivalTimestampReason: 'PREDICTED' },
    scheduledStartTime: at(start),
    scheduledEndTime: at(end),
    startTime: at(start),
    endTime: at(end),
    realTime: true,
  })
  const normal = { transfers: 1, legs: [segment(11, a, b, 11, 20), segment(22, b, c, 26, 38)] }
  const direct = { transfers: 0, legs: [segment(58, a, c, 9, 44)] }
  const screen = {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    locale: 'zh-CN',
    timezoneId: 'Australia/Melbourne',
  }
  // Compare options without freezing the UI order. Only an isolated test profile is read.
  const lines = (p) =>
    p
      .locator('.routeRow .routes')
      .evaluateAll((rows) =>
        rows
          .map((row) => Array.from(row.querySelectorAll('span'), (el) => el.textContent.trim()))
          .sort(),
      )
  const stored = (p) =>
    p.evaluate(async () => {
      const read = (request) =>
        new Promise((resolve, reject) => {
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const db = await read(indexedDB.open('tripkeep-local'))
      try {
        const range = IDBKeyRange.bound('lookup:data:', 'lookup:data:\uffff')
        const rows = await read(db.transaction('state').objectStore('state').getAll(range))
        return rows
          .flatMap((raw) =>
            JSON.parse(raw).routes.map(({ journey }) => ({ id: journey.id, legs: journey.legs })),
          )
          .sort((a, b) => a.id.localeCompare(b.id))
      } finally {
        db.close()
      }
    })
  async function fixture({ demo = false, all = false } = {}) {
    const ctx = await browser.newContext(screen)
    const locationRequests = []
    await ctx.exposeFunction('recordPositionRequest', (key) => locationRequests.push(key))
    await ctx.addInitScript(() => {
      for (const key of ['getCurrentPosition', 'watchPosition'])
        Object.defineProperty(navigator.geolocation, key, {
          value: () => {
            void window.recordPositionRequest(key)
            return 0
          },
        })
    })
    const p = await ctx.newPage()
    const calls = [],
      errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(7500)
    await p.clock.setFixedTime(new Date(now))
    await ctx.route('https://**/*', async (r) => {
      const u = new URL(r.request().url())
      if (u.hostname === 'api.transitous.org') {
        calls.push(u)
        if (u.pathname.endsWith('/trip'))
          return r.fulfill({ json: { legs: [{ ...direct.legs[0], cancelled: true }] } })
        if (u.pathname.endsWith('/plan'))
          return r.fulfill({
            json: {
              itineraries:
                u.searchParams.get('maxTransfers') === '0'
                  ? [direct]
                  : all
                    ? [normal, direct]
                    : [normal],
            },
          })
      }
      return r.abort()
    })
    const tap = (name, root = p) => root.getByRole('button', { name, exact: true }).click()
    const ask = async (message, trip = false) => {
      const box = p.getByRole('textbox', { name: trip ? '关于这趟行程的问题' : '告诉小途', exact: true })
      await box.fill(message)
      await box.press('Enter')
    }
    const recent = async () => {
      await tap('主菜单')
      await tap('最近行程', p.locator('dialog'))
    }
    const submit = async () => {
      await tap('搜索目的地')
      for (const name of ['The University of Melbourne', 'Southern Cross Station'])
        await tap(name, p.locator('.quickList'))
      await p.locator('.routeRow').first().waitFor()
    }
    const close = async () => {
      await ctx.close()
      assert.deepEqual(errors, [])
    }
    await p.goto(origin + (demo ? '/?demo=1' : '/?view=map'))
    await p.waitForFunction(() => navigator.serviceWorker.controller !== null)
    return { ctx, p, tap, ask, calls, submit, recent, close, locationRequests }
  }
  // Dismiss only the search. Never auto-open a trip or ask for a location.
  {
    const { p, ctx, tap, submit, calls, locationRequests, close } = await fixture({ all: true })
    try {
      await submit()
      await p.locator('.routeRow').filter({ hasText: '电车 22' }).click()
      await tap('开启这趟提醒')
      const following = p.getByRole('button', { name: '关闭这趟提醒', exact: true })
      await following.waitFor()
      await tap('返回地图')
      await p.locator('.resumeCard').waitFor()
      await p.clock.setFixedTime(new Date(now + 60000))
      await submit()
      await tap('返回地图')
      await tap('收起上次查询提示')
      await p.locator('.hideLookup').waitFor({ state: 'detached' })
      const before = calls.length
      await ctx.setOffline(true)
      await p.reload()
      await p.locator('.startSearch').waitFor()
      const resume = p.getByRole('button', { name: '继续已关注行程', exact: true })
      assert.equal(
        await resume.count(),
        1,
        'a dismissed search must leave a way back to the followed trip',
      )
      assert.equal(await p.locator('.resumeLookup,.journeyTimeline').count(), 0)
      await resume.click()
      await following.waitFor()
      await p.locator('.fullSteps > summary').click()
      const tags = p.locator('.journeyTimeline .lineChip')
      await tags.first().waitFor()
      assert.deepEqual(await tags.allInnerTexts(), ['11', '22'])
      assert.equal(calls.length, before, 'offline recovery must not replan or request an update')
      assert.deepEqual(locationRequests, [])
    } finally {
      await close()
    }
  }
  // A preview, not a chosen service. No navigation button, sign-in or GPS granted.
  {
    const { p, ctx, tap, submit, calls, recent, close, locationRequests } = await fixture({ all: true })
    try {
      await submit()
      assert.equal(await p.locator('.routeRow').count(), 2)
      const before = await lines(p)
      assert.deepEqual(before, [['电车 11', '电车 22'], ['电车 58']])
      await p.clock.setFixedTime(new Date(now + 360000))
      await recent()
      await p.locator('.lookupRow').waitFor()
      assert.equal(await p.locator('.recentRow').count(), 1)
      const saved = await stored(p)
      assert.equal(new Set(saved.map((row) => row.id)).size, 2)
      assert.deepEqual(
        saved
          .flatMap((row) => row.legs.map((leg) => leg.tripId))
          .filter(Boolean)
          .sort(),
        ['test-11', 'test-22', 'test-58'],
      )
      await ctx.setOffline(true)
      await p.reload()
      await p.locator('.continueLookup').waitFor()
      assert.match(await p.locator('.resumeLookup').innerText(), /6 分钟前/)
      assert.doesNotMatch(await p.locator('.resumeLookup').innerText(), /University|Southern/)
      await p.locator('.continueLookup').click()
      await p.locator('.replayInfo').filter({ hasText: '离线' }).waitFor()
      assert.equal(await p.locator('.routeRow').count(), 2)
      assert.deepEqual(await lines(p), before)
      assert.deepEqual(await stored(p), saved)
      assert.deepEqual(locationRequests, [])
      assert.equal(calls.length, 1)
      assert.ok(calls[0].pathname.endsWith('/plan'))
      assert.match(await p.locator('.choiceList').innerText(), /需核对/)
      assert.doesNotMatch(await p.locator('.choiceList').innerText(), /没有合适的路线/)
      await p.locator('.map .endTag').first().waitFor({ state: 'attached' })
      await tap('返回地图')
      await tap('收起上次查询提示')
      await p.locator('.resumeLookup').waitFor({ state: 'detached' })
      await p.reload()
      await p.locator('.startSearch').waitFor()
      assert.equal(await p.locator('.resumeLookup').count(), 0)
      await recent()
      await p.locator('.lookupRow .recentTrip').click()
      await p.locator('.replayInfo').waitFor()
      assert.equal(calls.length, 1, 'reopening the cached preview cannot request a new route')
      await ctx.setOffline(false)
      await tap('返回地图')
      await tap('主菜单')
      await tap('常用地点')
      for (const [i, label] of ['家', '学校', '公司'].entries()) {
        if (i) await tap('添加地点')
        await p.getByLabel('收藏名称').fill(label)
        await p.getByLabel('收藏地址').fill('-37.85' + i + '00, 144.94567')
        await tap('查找地址')
        await tap('保存地点')
        await p.locator('.placeList .placeRow').filter({ hasText: label }).waitFor()
      }
      await tap('关闭')
      await tap('搜索目的地')
      await p.locator('.recentAddress').first().waitFor()
      assert.equal(await p.locator('.quickList .placeRow').count(), 2)
      assert.equal(await p.locator('.recentAddress').count(), 1)
      await tap('全部收藏')
      assert.equal(await p.locator('.quickList .placeRow').count(), 3)
      await tap('收起')
      await p.locator('.recentAddress').click()
      assert.match(await p.getByLabel('终点', { exact: true }).inputValue(), /University/)
      await tap('返回地图')
      await recent()
      await tap('管理')
      await p.locator('.lookupRow .recentTrip').click()
      await p.getByRole('button', { name: /删除所选/ }).click()
      await tap('确认删除')
      await p.getByText(/^还没有最近行程。查到路线后/).waitFor()
      await tap('关闭')
      await tap('搜索目的地')
      await p.locator('.quickList').waitFor()
      assert.equal(await p.locator('.recentAddress').count(), 0)
      assert.equal(calls.length, 1)
    } finally {
      await close()
    }
  }
  // Isolated demo workspace and the real empty-state link, including the very first visit.
  {
    const { p, tap, ask, calls, recent, close } = await fixture()
    try {
      await recent()
      await tap('查看演示行程')
      await p.locator('.lookupRow').waitFor()
      assert.match(p.url(), /demo=1/)
      await tap('关闭')
      await tap('小途助手')
      await ask('不要查换乘')
      await p.locator('.guideNotice').waitFor()
      assert.equal(await p.locator('.replayInfo').count(), 0)
      await ask('在哪换乘？')
      await p.locator('.replayInfo').filter({ hasText: '先选' }).waitFor()
      await p.locator('.routeRow').filter({ hasText: 'Mernda' }).first().click()
      await p.locator('.answerCard').filter({ hasText: 'Melbourne Central' }).waitFor()
      await ask('我想少换车，晚十分钟以内都行', true)
      await p.locator('.agentAnswer').filter({ hasText: '电车 58' }).waitFor()
      assert.match(await p.locator('.agentAnswer').innerText(), /直达/)
      assert.match(await p.locator('.journeyTimeline').textContent(), /Mernda/)
      for (const width of [320, 390, 1280]) {
        await p.setViewportSize({ width, height: width === 320 ? 568 : 844 })
        assert.equal(
          await p.locator('.agentAnswer').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          true,
        )
        const r = await p.locator('.agentCTA').boundingBox()
        assert.ok(r.x >= 0 && r.x + r.width <= width + 1 && r.height >= 43)
      }
      assert.match(await p.locator('.agentAnswer').innerText(), /比原方案晚到 6 分钟/)
      await tap('选这趟并查看')
      await p
        .locator('.journeyTimeline .ride .rideContent')
        .filter({ hasText: '58' })
        .waitFor({ state: 'attached' })
      await p.reload()
      await p
        .locator('.journeyTimeline .ride .rideContent')
        .filter({ hasText: '58' })
        .waitFor({ state: 'attached' })
      await tap('返回地图')
      await tap('小途助手')
      await ask('帮我把刚刚那班车调出来')
      await p
        .locator('.journeyTimeline .ride .rideContent')
        .filter({ hasText: '58' })
        .waitFor({ state: 'attached' })
      assert.equal(calls.length, 0)
      await p.goto(origin + '/?view=map')
      await recent()
      await p.getByText(/^还没有最近行程。查到路线后/).waitFor()
    } finally {
      await close()
    }
  }
  // A prior selection consumes its visible list, but a repeat question must
  // still see the other services, even from the map in a fresh offline tab.
  {
    const { p, tap, ask, calls, submit, close, ctx, locationRequests } = await fixture({ all: true })
    try {
      await submit()
      await p.locator('.routeRow').filter({ hasText: '22' }).first().click()
      await p.locator('.journeyTimeline').filter({ hasText: '22' }).waitFor({ state: 'attached' })
      const originalTimeline = await p.locator('.journeyTimeline').textContent()
      await ctx.setOffline(true)
      const tab = await ctx.newPage()
      await tab.clock.setFixedTime(new Date(now))
      await tab.goto(origin, { waitUntil: 'commit' })
      await tab.locator('.journeyTimeline').filter({ hasText: '22' }).waitFor({ state: 'attached' })
      assert.equal(await tab.locator('.journeyTimeline').textContent(), originalTimeline)
      assert.deepEqual(locationRequests, [])
      assert.equal(calls.length, 1)
      await tab.close()
      await p.reload()
      await tap('返回地图')
      await tap('小途助手')
      await ask('还有直达的吗？')
      await p.locator('.agentAnswer').filter({ hasText: '电车 58' }).waitFor()
      await tap('选这趟并查看')
      await p.locator('.journeyTimeline').filter({ hasText: '58' }).waitFor({ state: 'attached' })
      assert.equal(calls.filter((u) => u.pathname.endsWith('/plan')).length, 1)
    } finally {
      await close()
    }
  }
  // Live path with synthetic responses. "Direct" is a constraint. No background query.
  {
    const { p, tap, ask, calls, submit, close } = await fixture()
    try {
      await submit()
      await p.locator('.routeRow').first().click()
      await tap('问这趟')
      await ask('还有直达的吗？', true)
      await p.locator('.agentAnswer').filter({ hasText: 'Transitous' }).waitFor()
      assert.equal(calls.filter((u) => u.pathname.endsWith('/plan')).length, 1)
      await tap('关闭')
      await tap('问这趟')
      await ask('还有直达的吗？', true)
      await tap('查直达路线')
      await p.locator('.agentAnswer').filter({ hasText: '电车 58' }).waitFor()
      const routes = calls.filter((u) => u.pathname.endsWith('/plan'))
      assert.equal(routes.length, 2)
      assert.equal(routes[1].searchParams.get('maxTransfers'), '0')
      for (const field of ['fromPlace', 'toPlace']) {
        assert.ok(routes[0].searchParams.get(field))
        assert.equal(routes[0].searchParams.get(field), routes[1].searchParams.get(field))
      }
      assert.doesNotMatch(decodeURIComponent(routes[1].href), /直达|University|Southern|还有/)
      assert.match(await p.locator('.journeyTimeline').textContent(), /11/)
      await tap('关闭')
      await p.reload()
      await p
        .locator('.journeyTimeline .ride .rideContent')
        .filter({ hasText: '11' })
        .waitFor({ state: 'attached' })
      await tap('问这趟')
      await ask('还有直达的吗？', true)
      await p.locator('.agentAnswer').filter({ hasText: '电车 58' }).waitFor()
      assert.equal(calls.filter((u) => u.pathname.endsWith('/plan')).length, 2)
    } finally {
      await close()
    }
  }
  // Same operating service, new query ID. Do not discard a new observation and
  // do not activate an old cancellation until the passenger explicitly accepts it.
  {
    const { p, tap, ask, calls, submit, close, recent } = await fixture({ all: true })
    try {
      await submit()
      await p.locator('.routeRow').filter({ hasText: '58' }).first().click()
      await p.clock.setFixedTime(new Date(now + 10_000))
      await tap('刷新车况')
      await p.locator('.risk.cancelled').waitFor()
      await p.clock.setFixedTime(new Date(now + 20_000))
      await tap('问这趟')
      await ask('去机场在几号站台上车', true)
      await p
        .locator('.answerCard,.guideNotice')
        .filter({ hasText: /无法确认|终点不匹配/ })
        .waitFor()
      await ask('还有直达的吗？', true)
      await tap('查直达路线')
      await p.locator('.agentAnswer').filter({ hasText: '电车 58' }).waitFor()
      assert.equal(await p.locator('.risk.cancelled').count(), 1)
      await tap('更新这趟车况')
      await p.locator('.risk.cancelled').waitFor({ state: 'detached' })
      await p.reload()
      await p.locator('.journeyTimeline').filter({ hasText: '58' }).waitFor({ state: 'attached' })
      assert.equal(await p.locator('.risk.cancelled').count(), 0)
      await recent()
      await p.locator('.recentRow').first().waitFor()
      assert.equal(await p.locator('.recentRow').count(), 1)
      assert.equal(calls.filter((u) => u.pathname.endsWith('/plan')).length, 2)
    } finally {
      await close()
    }
  }
  console.log(
    'PASS recovery + local agent: offline 6 min, hide/reopen/delete, 3 favorites, first sample, deferred question, local planning, one network consent, preserve original',
  )
}
