import assert from 'node:assert/strict'

export async function checkHome(browser, origin) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'allow',
  })
  ctx.setDefaultTimeout(8200)
  const requests = [],
    errors = []
  ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
  await ctx.addInitScript(() => {
    window.sensorCalls = 0
    Object.defineProperty(navigator.geolocation, 'getCurrentPosition', {
      value: (success, fail) => {
        window.sensorCalls++
        if (window.useLocation) success({ coords: { latitude: -37.81825, longitude: 144.95254 } })
        else fail({ code: 1 })
      },
    })
  })
  const a = { lat: -37.81825, lon: 144.95254, name: 'Southern Cross', stopId: 'A' }
  const b = { lat: -37.8002, lon: 144.9635, name: 'University', stopId: 'B' }
  const address = (p, suburb, zip) => ({
    ...p,
    type: 'ADDRESS',
    name: '100 High Street',
    houseNumber: '100',
    street: 'High Street',
    areas: [{ name: suburb, adminLevel: 9 }],
    zip,
  })
  const planStamp = Date.now(),
    time = (n) => new Date(planStamp + 60000 * n).toISOString()
  let planFails = true
  await ctx.route('https://**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname !== 'api.transitous.org') return route.abort()
    requests.push(url.pathname)
    if (url.pathname.endsWith('/geocode')) {
      const name = url.searchParams.get('text')
      const json =
        name === 'no matching place' ? [] : [address(a, 'Northcote', '3070'), address(b, 'Kew', '3101')]
      return route.fulfill({ json })
    }
    if (url.pathname.endsWith('/plan')) {
      if (planFails) return route.fulfill({ status: 429, json: {} })
      return route.fulfill({
        json: {
          itineraries: [
            {
              transfers: 0,
              legs: [
                {
                  mode: 'TRAM',
                  routeShortName: '58',
                  tripId: 'm1',
                  from: { ...a, scheduledDeparture: time(9) },
                  to: { ...b, scheduledArrival: time(34) },
                  startTime: time(9),
                  endTime: time(34),
                  scheduledStartTime: time(9),
                  scheduledEndTime: time(34),
                },
              ],
            },
          ],
        },
      })
    }
    return route.abort()
  })
  const p = await ctx.newPage()
  const button = (name, region = p) =>
    region.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name, region = p) => button(name, region).click()
  const field = (name) => p.getByRole('textbox', { name, exact: true })
  const see = (t) => p.getByText(t, { exact: false }).first().waitFor()
  const settings = async () => {
    await click('主菜单')
    await click('设置与隐私')
  }
  const demoTour = async () => {
    await click('主菜单')
    await click('体验演示')
    await p.locator('.demoEntry').waitFor()
    await p.locator('dialog .routeRow').first().waitFor()
    await click('关闭')
    await click('主菜单')
    await click('退出演示')
  }
  const checkDraft = async () => {
    await field('起点').waitFor()
    assert.equal(await field('起点').inputValue(), 'Southern Cross Station')
    assert.equal(await field('终点').inputValue(), 'The University of Melbourne')
    await button('公交').waitFor()
    await see('点公交只查直达。')
    assert.equal(await p.locator('.planner select,.planner .segmented').count(), 0)
  }
  try {
    await p.goto(origin)
    await button('搜索目的地').waitFor()
    await p.waitForFunction(() => navigator.serviceWorker.controller !== null)
    assert.equal(await p.locator('aside, input, .navHistory, .resumeCard, .ride, .simulate').count(), 0)
    assert.equal(await p.locator('.discoveryBar button').count(), 3, 'search, one assistant, and menu')
    assert.ok(
      await p
        .locator('.mapRegion')
        .evaluate((el) => el.getBoundingClientRect().height > innerHeight * 0.7),
    )
    assert.equal(await p.evaluate(() => window.sensorCalls), 0)
    assert.deepEqual(requests, [])
    await click('主菜单')
    assert.equal(await p.locator('.mainMenu button').count(), 4)
    assert.equal(await p.locator('dialog select,dialog .dangerLink,dialog .simulate').count(), 0)
    await click('最近行程')
    await see('还没有最近行程')
    await click('开始查路线')
    await p.waitForFunction(() => document.activeElement?.name === 'destination')
    assert.equal(await field('起点').count(), 1, 'both live endpoints are editable immediately')
    await click('返回地图')
    await click('地图选择终点 The University of Melbourne')
    await field('起点').waitFor()
    assert.equal(await field('终点').inputValue(), 'The University of Melbourne')
    await click('地图选择起点 Southern Cross Station')
    await see('查询太频繁')
    assert.deepEqual(requests.splice(0), ['/api/v6/plan'], 'the second map choice starts one plan')
    assert.equal(await p.locator('aside .segmented,aside select').count(), 0)
    await settings()
    await p.getByRole('combobox', { name: '路线排序' }).selectOption('direct')
    await p.waitForFunction(() => document.querySelector('.defaultOrder select')?.value === 'direct')
    await click('关闭')
    await checkDraft()
    await demoTour()
    await checkDraft()
    assert.equal(await p.evaluate(() => sessionStorage.getItem('tripkeep-draft-return')), null)
    await click('返回地图')
    await settings()
    await p.getByRole('combobox', { name: '路线排序' }).selectOption('fewer')
    await p.locator('.defaultOrder select').nth(1).waitFor()
    await click('关闭')
    await demoTour()
    await click('搜索目的地')
    await field('终点').waitFor()
    assert.equal(await field('终点').inputValue(), '')
    assert.deepEqual(requests, [])
    await click('The University of Melbourne', p.locator('.quickList'))
    await click('从当前位置查路线')
    await see('定位不可用')
    await field('起点').fill('no matching place')
    assert.deepEqual(requests, [], 'typing never triggers a provider call')
    await click('查找起点')
    await see('未找到匹配地点')
    await click('清除终点')
    await field('起点').fill('100 High Street')
    await click('查找起点')
    await click(/100 High Street.*Northcote/)
    assert.match(await p.locator('.endpoint').first().innerText(), /Northcote.*3070/)
    await field('终点').fill('100 High Street')
    await click('查找终点')
    await click(/100 High Street.*Kew/)
    await see('查询太频繁')
    await click('交换起终点')
    assert.match(await p.locator('.endpoint').first().innerText(), /Kew.*3101/)
    assert.match(await p.locator('.endpoint').last().innerText(), /Northcote.*3070/)
    await see('查询太频繁')
    assert.equal(await p.locator('.navHistory').count(), 0)
    assert.deepEqual(requests, [
      '/api/v1/geocode',
      '/api/v1/geocode',
      '/api/v1/geocode',
      '/api/v6/plan',
      '/api/v6/plan',
    ])
    planFails = false
    await click('重试')
    await p.locator('.routeRow').first().waitFor()
    assert.match(await p.locator('.choiceList h3').innerText(), /Kew.*Northcote/)
    const completed = requests.length
    await click('主菜单')
    await click('最近行程', p.locator('dialog'))
    await p.locator('.lookupRow .recentTrip').click()
    await p.locator('.replayInfo').waitFor()
    assert.match(await p.locator('.choiceList h3').innerText(), /Kew.*Northcote/)
    assert.equal(requests.length, completed, 'Opening an unselected preview never repeats planning')
    await click('用原起终点重新查路')
    await p.locator('.replayInfo').waitFor({ state: 'detached' })
    await p.locator('.routeRow').first().click()
    await see('已自动保存')
    assert.match(await p.locator('.tripAddress').innerText(), /Kew[\s\S]*Northcote/)
    await click(/^最近行程/)
    assert.match(await p.locator('.recentTrip').innerText(), /Kew[\s\S]*Northcote/)
    await click('管理')
    await click('全选未保留')
    await click(/删除所选/)
    await click('确认删除')
    await click('开始查路线')
    await field('终点').waitFor()
    await p.evaluate(() => (window.useLocation = true))
    await click('The University of Melbourne', p.locator('.quickList'))
    await click('从当前位置查路线')
    await p.locator('.routeRow').first().click()
    await see('已自动保存')
    await p.locator('.tripAddress').filter({ hasText: '上次定位' }).waitFor()
    await click(/^最近行程/)
    await p.locator('.tripCopy').filter({ hasText: '上次定位' }).waitFor()
    await click('关闭')
    const original = await p.locator('.journeyTimeline').textContent()
    const beforeOffline = requests.length
    assert.deepEqual(
      requests.slice(completed),
      ['/api/v6/plan', '/api/v6/plan'],
      'one explicit replan and one route from current location',
    )
    await ctx.setOffline(true)
    const next = await ctx.newPage()
    await next.goto(origin, { waitUntil: 'commit' })
    await next.locator('.rideSummary').waitFor()
    assert.equal(await next.locator('.journeyTimeline').textContent(), original)
    assert.equal(await next.evaluate(() => window.sensorCalls), 0)
    await click('编辑路线', next)
    assert.equal(await next.getByRole('textbox', { name: '起点' }).inputValue(), '上次定位')
    assert.equal(
      await next.evaluate(() => window.sensorCalls),
      0,
      'a saved address is not a geolocation request',
    )
    assert.equal(
      requests.length,
      beforeOffline,
      'offline recovery and reopening never trigger route or geocode requests',
    )
    assert.deepEqual(errors, [])
    console.log(
      'PASS home: blank state, map selections, draft hand-off, no consent, address disambiguation, retry after 429, offline restoration of a saved live itinerary',
    )
  } finally {
    await ctx.close()
  }
}
