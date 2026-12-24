import assert from 'node:assert/strict'

// Intercept every external request. The same public landmarks can be used by any contributor.
export async function checkRouting(browser, origin) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  })
  ctx.setDefaultTimeout(8000)
  await ctx.addInitScript(() => {
    window.meter = { samples: 0, reads: 0, released: 0 }
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (...args) {
      if (this.name === 'metrics') window.meter.reads++
      return get.apply(this, args)
    }
    Object.defineProperty(navigator.geolocation, 'watchPosition', {
      value: () => ++window.meter.samples,
    })
    Object.defineProperty(navigator.geolocation, 'clearWatch', { value: () => ++window.meter.released })
  })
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
  const plans = [],
    trips = [],
    unexpected = [],
    errors = []
  let empty = false
  let slowResolve, slowWait
  ctx.on('page', (p) => p.on('pageerror', (err) => errors.push(err.message)))
  await ctx.route('https://**/*', async (route) => {
    const u = new URL(route.request().url())
    if (u.hostname !== 'api.transitous.org') return route.abort()
    if (u.pathname.endsWith('/plan')) {
      const only = u.searchParams.get('maxTransfers') === '0'
      plans.push(only)
      return route.fulfill({ json: { itineraries: only ? (empty ? [] : [direct]) : [normal] } })
    }
    if (u.pathname.endsWith('/trip')) {
      trips.push(u.searchParams.get('tripId'))
      const index = trips.length
      if (index === 1 && slowWait) await slowWait
      if (index === 3) return route.fulfill({ status: 503, json: {} })
      if (index === 4) return route.fulfill({ json: { legs: [{ ...direct.legs[0], realTime: false }] } })
      return route.fulfill({ json: { legs: [{ ...direct.legs[0], cancelled: index === 2 }] } })
    }
    unexpected.push(u.pathname)
    return route.abort()
  })
  const p = await ctx.newPage()
  const button = (name, q = p) => q.getByRole('button', { name, exact: typeof name === 'string' })
  const press = (name, q = p) => button(name, q).click()
  const settings = async (q = p) => {
    await press('主菜单', q)
    await press('设置与隐私', q)
  }
  const setOrder = async (value) => {
    await settings()
    await p.getByRole('combobox', { name: '路线排序' }).selectOption(value)
    await p.waitForFunction((v) => document.querySelector('.defaultOrder select')?.value === v, value)
    await press('关闭')
  }
  const see = (part, q = p) => q.getByText(part, { exact: false }).first().waitFor()
  const choose = async (line) =>
    p
      .locator('.routeRow')
      .filter({ has: p.locator('.routes', { hasText: line }) })
      .first()
      .click()
  const visibleLine = (line, q = p) => q.locator('.serviceSummary').filter({ hasText: line }).waitFor()
  try {
    await p.goto(origin)
    await press('搜索目的地')
    await press('The University of Melbourne', p.locator('.planner .quickList'))
    await press('Southern Cross Station', p.locator('.planner .quickList'))
    await press('查询公交路线')
    await see('单独查一次直达')
    const keep = p.locator('.navHistory')
    const countRecent = async () => {
      await press('最近行程')
      const n = await p.locator('.recentRow').count()
      await press('关闭')
      return n
    }
    await keep.waitFor()
    await press('最近行程')
    assert.equal(await p.locator('.lookupRow').count(), 1)
    assert.equal(
      await p.locator('.recentRow:not(.lookupRow)').count(),
      0,
      'an unopened list is not a service selection',
    )
    await press('关闭')
    assert.equal(await p.locator('.choiceList select, .choiceList .segmented').count(), 0)
    await setOrder('direct')
    await see('这次没找到合适的直达车')
    assert.deepEqual(plans, [false])
    await ctx.setOffline(true)
    await see('当前离线')
    await press('显示含换乘的路线')
    await p.locator('.routeRow .routes').filter({ hasText: '11' }).waitFor()
    await ctx.setOffline(false)
    await press('单独查一次直达')
    await p.locator('.recommended .routes').filter({ hasText: '58' }).waitFor()
    await setOrder('early')
    await p.locator('.recommended .routes').filter({ hasText: '11' }).waitFor()
    await setOrder('fewer')
    await p.locator('.recommended .routes').filter({ hasText: '58' }).waitFor()
    assert.deepEqual(plans, [false, true], 'sorting and filtering must not trigger a directions request')
    await choose('58')
    await visibleLine('58')
    await p.locator('.saveStatus').filter({ hasText: '已自动保存' }).waitFor()
    await press('返回查询结果')
    await choose('11')
    await visibleLine('11')
    await p.locator('.saveStatus').filter({ hasText: '已自动保存' }).waitFor()
    await press('返回查询结果')
    const second = await ctx.newPage()
    await second.goto(origin)
    await press(/^最近行程/, second)
    await press('管理', second)
    await second
      .locator('dialog .recentRow')
      .filter({ hasText: 'University' })
      .filter({ hasText: '电车 58' })
      .filter({ hasNotText: '演示' })
      .getByRole('checkbox')
      .click()
    await press(/删除所选/, second)
    await press('确认删除', second)
    await p.locator('dialog').waitFor({ state: 'detached' })
    await press('返回查询结果')
    assert.equal(
      await p.locator('.routeRow .routes').filter({ hasText: '58' }).count(),
      0,
      'no deleted live trip in returned list',
    )
    await press('关闭')
    await second.close()
    await setOrder('direct')
    await press('返回地图')
    await press('搜索目的地')
    await press('The University of Melbourne', p.locator('.planner .quickList'))
    await press('Southern Cross Station', p.locator('.planner .quickList'))
    empty = true
    await press('查询直达路线')
    await see('这次没找到合适的直达车')
    assert.deepEqual(plans, [false, true, true])
    await press('重新查含换乘的路线')
    await p.locator('.routeRow .routes').filter({ hasText: '11' }).waitFor()
    await press('编辑起终点')
    empty = false
    await press('查询直达路线')
    await choose('58')
    await visibleLine('58')
    await p.locator('.saveStatus').filter({ hasText: '已自动保存' }).waitFor()
    await setOrder('early')
    await press('返回查询结果')
    await see('本次只查了直达')
    await press('关闭')
    await press('开启这趟提醒')
    await press('这次不用')
    const other = await ctx.newPage()
    await other.goto(origin)
    await visibleLine('58', other)
    assert.deepEqual(await p.evaluate(() => window.meter), { samples: 0, reads: 0, released: 0 })
    await settings()
    await press('本趟步速与授权')
    await press('这趟允许')
    await p.waitForFunction(() => window.meter.samples === 1 && window.meter.reads === 1)
    await settings(other)
    await press('删除本机平均步速', other)
    await see('本机平均步速已删除', other)
    await p.waitForFunction(() => window.meter.released === 1)
    await p.locator('.paceLink').waitFor({ state: 'detached' })
    slowWait = new Promise((resolve) => {
      slowResolve = resolve
    })
    const started = p.waitForRequest((r) => r.url().includes('/v6/trip'))
    await press('刷新车况')
    await started
    await press('刷新车况', other)
    await other.locator('.risk.cancelled').waitFor()
    slowResolve()
    await button('刷新车况').waitFor()
    await p.locator('.risk.cancelled').waitFor()
    await other.close()
    await p.reload()
    await p.locator('.risk.cancelled').waitFor()
    await ctx.setOffline(true)
    await see('离线回看')
    assert.equal(
      await p.locator('.resolveTrip,.refreshBtn').count(),
      0,
      'no action requiring the network while offline',
    )
    assert.doesNotMatch(await p.locator('.activeInfo').innerText(), /请手动刷新/)
    await ctx.setOffline(false)
    await button('刷新车况').waitFor()
    assert.deepEqual(trips, ['test-58', 'test-58'])
    assert.deepEqual(plans, [false, true, true, false, true])
    await press('刷新车况')
    await p
      .locator('.pastWarning')
      .filter({ hasText: /显示电车 58 已取消，当前待核实/ })
      .waitFor()
    await p.reload()
    await p.locator('.risk.unknown .pastWarning').waitFor()
    await ctx.setOffline(true)
    await p.locator('.risk.unknown').filter({ hasText: '联网后可核对车况' }).waitFor()
    assert.equal(await p.locator('.refreshBtn').count(), 0)
    await ctx.setOffline(false)
    await button('刷新车况').waitFor()
    await press(/^最近行程/)
    await p
      .locator('.recentTrip .tripChange')
      .filter({ hasText: /显示电车 58 已取消，当前待核实/ })
      .waitFor()
    await press('关闭')
    await press('返回地图')
    await p
      .locator('.resumeNote')
      .filter({ hasText: /取消.*待核实/ })
      .waitFor()
    await press(/继续上次路线/)
    await p.locator('.risk.unknown .pastWarning').waitFor()
    assert.equal(plans.length, 5)
    await press('刷新车况')
    await see('未能确认最新车况')
    await p.locator('.risk.unknown .pastWarning').waitFor()
    await press('刷新车况')
    await p.locator('.fullSteps .risk.ok').waitFor({ state: 'attached' })
    assert.equal(
      await p.locator('.pastWarning').count(),
      0,
      'new direct evidence supersedes the dated disruption',
    )
    assert.equal(plans.length, 5)
    assert.equal(trips.length, 5)
    await setOrder('direct')
    await press('编辑路线')
    assert.equal(await p.locator('input[name=origin]').inputValue(), 'Southern Cross Station')
    assert.equal(await p.locator('input[name=destination]').inputValue(), 'The University of Melbourne')
    await p.getByRole('textbox', { name: '起点' }).fill('Caulfield Station')
    await p.getByRole('textbox', { name: '终点' }).fill('Monash University · Clayton')
    await press('关闭')
    await press('编辑路线')
    assert.equal(await p.locator('input[name=origin]').inputValue(), 'Caulfield Station')
    assert.equal(await p.locator('input[name=destination]').inputValue(), 'Monash University · Clayton')
    await press('关闭')
    await p.reload()
    await visibleLine('58')
    await press('编辑路线')
    assert.equal(await p.locator('input[name=origin]').inputValue(), 'Southern Cross Station')
    assert.equal(await p.locator('input[name=destination]').inputValue(), 'The University of Melbourne')
    await press('查询直达路线')
    await choose('58')
    await visibleLine('58')
    await button('关闭这趟提醒').waitFor()
    assert.equal(
      await countRecent(),
      2,
      'duplicate service uses the original history row and follows it',
    )
    await press('主菜单')
    await press('体验演示')
    await p.locator('.demoEntry').waitFor()
    await choose('58')
    await press('开启这趟提醒')
    await settings()
    await press('晚点 6 分')
    await press('主菜单')
    await press('退出演示')
    await visibleLine('58')
    await button('关闭这趟提醒').waitFor()
    assert.equal(await countRecent(), 2)
    assert.equal(await p.locator('.departureShift').count(), 0)
    assert.equal(plans.length, 6)
    assert.equal(trips.length, 5)
    assert.deepEqual(await p.evaluate(() => window.meter), { samples: 0, reads: 0, released: 0 })
    await settings()
    await press('清空全部行程')
    await press('确认清空')
    await button('搜索目的地').waitFor()
    await p.reload()
    await button('搜索目的地').waitFor()
    assert.equal(await keep.count(), 0)
    assert.equal(await p.locator('.serviceSummary').count(), 0)
    assert.deepEqual(unexpected, [])
    assert.deepEqual(errors, [])
    console.log(
      'PASS offline provider fixtures: direct-only, explicit retry, zero background queries, stale tab, out-of-order refresh, cancelled trip restoration',
    )
  } finally {
    slowResolve?.()
    await ctx.close()
  }
}
