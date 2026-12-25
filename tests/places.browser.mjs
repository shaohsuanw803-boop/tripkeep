import assert from 'node:assert/strict'

// These coordinates are synthetic. A second tab changes the saved point while
// the first tab still has its original selection in the route editor.
export async function checkPrivatePicks(browser, origin) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  })
  ctx.setDefaultTimeout(6500)
  const calls = []
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.origin === origin) return route.continue()
    if (u.hostname === 'api.transitous.org') {
      calls.push(u.pathname)
      if (u.pathname.endsWith('/plan')) return route.fulfill({ json: { itineraries: [] } })
    }
    return route.abort()
  })
  try {
    const p = await ctx.newPage()
    const other = await ctx.newPage()
    const click = (page, name) => page.getByRole('button', { name, exact: true }).click()
    const field = (page, name) => page.getByRole('textbox', { name, exact: true })
    const manage = async (page) => {
      await page.goto(origin + '/?view=menu')
      await click(page, '常用地点')
    }
    const favorite = (name) => other.locator('.placeList .placeRow').filter({ hasText: name })
    const label = (name) => p.locator('.endpoint').filter({ hasText: name })
    const old = '-37.912345, 145.134567'
    const moved = '-37.823456, 144.987654'
    const publicMarker = p.locator('.map .endTag')
    const privateMarker = p.locator('.map .startTag')
    const checkPins = async (why, expected = old) => {
      await publicMarker.waitFor({ state: 'attached' })
      await p.evaluate(
        () =>
          new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      )
      assert.equal(await privateMarker.count(), 0, why)
      assert.equal(await field(p, '起点').inputValue(), expected)
    }
    const save = async (page, name, coords) => {
      await field(page, '收藏名称').fill(name)
      await field(page, '收藏地址').fill(coords)
      await click(page, '查找地址')
      await click(page, '保存地点')
      await page.locator('.placeList .placeRow').filter({ hasText: name }).waitFor()
    }
    const remove = async (name) => {
      await favorite(name).click()
      await click(other, '删除地点')
      await click(other, '确认删除地点')
      await other.locator('.placeList').waitFor()
      await favorite(name).waitFor({ state: 'detached' })
    }
    await manage(p)
    await save(p, 'Fixture One', old)
    await click(p, '关闭')
    await click(p, '搜索目的地')
    const demoTour = async () => {
      await click(p, '主菜单')
      await click(p, '体验演示')
      await p.locator('dialog .routeRow').first().waitFor()
      const draft = await p.evaluate(() => sessionStorage.getItem('tripkeep-draft-return'))
      assert.doesNotMatch(draft, /Fixture/)
      await click(p, '关闭')
      await click(p, '主菜单')
      await click(p, '退出演示')
      await field(p, '终点').waitFor()
    }
    await field(p, '终点').fill('去Fixture One')
    await p.locator('.matchedPlace').waitFor()
    await demoTour()
    assert.equal(await field(p, '终点').inputValue(), '', 'do not save a pending private command')
    await p.locator('.quickList .placeRow').filter({ hasText: 'Fixture One' }).click()
    await field(p, '起点').fill('-37.867891, 145.012345')
    await click(p, '查找起点')
    await click(p, '交换起终点')
    await checkPins('a saved point stays private after swapping endpoints')
    await manage(other)
    await favorite('Fixture One').click()
    await field(other, '收藏名称').fill('Fixture Two')
    await click(other, '保存更改')
    await favorite('Fixture Two').waitFor()
    await p.bringToFront()
    await label('Fixture Two').waitFor()
    await checkPins('renaming a favorite must not unmask a pin')
    await favorite('Fixture Two').click()
    await click(other, '更换地点')
    await field(other, '收藏地址').fill(moved)
    await click(other, '查找地址')
    await click(other, '保存更改')
    await favorite(moved).waitFor()
    await p.bringToFront()
    await label('Fixture Two').waitFor({ state: 'detached' })
    await checkPins('moving a favorite must not send the former pin to the map')
    assert.deepEqual(calls, [])
    await click(p, '公交')
    await privateMarker.waitFor({ state: 'attached' })
    await click(p, '编辑起终点')
    await field(p, '起点').waitFor()
    await checkPins('back to the editor hides the private pin again')
    await click(p, '驾车')
    // Even an empty road response can be followed by returning to the same editor.
    await p.locator('.roadProblem').waitFor()
    await click(p, '编辑起终点')
    await field(p, '起点').waitFor()
    await checkPins('returning from a road preview also restores the flag')
    await demoTour()
    await checkPins('the privacy flag survives a demo hand-off')
    await field(p, '起点').fill('Fixture Two')
    await field(p, '起点').press('Enter')
    await label('Fixture Two').waitFor()
    await remove('Fixture Two')
    await p.bringToFront()
    await label('Fixture Two').waitFor({ state: 'detached' })
    await checkPins('deleting a favorite must not reveal its pin', moved)
    await field(p, '起点').fill(old)
    await click(p, '查找起点')
    // Confirming two fresh public coordinates opens the selected mode automatically.
    await click(p, '编辑起终点')
    await privateMarker.waitFor({ state: 'attached' })
    assert.equal(calls.length, 3)
    // A paired command opens the road preview in the same event as confirmation.
    // Remove both favorites before the editor remounts to test its draft alone.
    await click(p, '返回地图')
    await click(other, '添加地点')
    await save(other, '家', old)
    await click(other, '添加地点')
    await save(other, '学校', moved)
    await p.bringToFront()
    await click(p, '搜索目的地')
    await field(p, '终点').fill('从家开车去学校')
    await p.locator('.pairPreview').waitFor()
    await click(p, '驾车')
    await p.locator('.roadProblem').waitFor()
    await remove('家')
    await remove('学校')
    await p.bringToFront()
    await click(p, '编辑起终点')
    await field(p, '起点').waitFor()
    assert.equal(await field(p, '起点').inputValue(), old)
    assert.equal(await field(p, '终点').inputValue(), moved)
    await p.waitForFunction(() => !document.querySelector('.map .startTag, .map .endTag'))
    assert.equal(calls.length, 4)
    assert.ok(calls.every((path) => path.endsWith('/plan')))
    console.log(
      'PASS private picks: swap, rename, move, edit, demo, delete, replacement and paired road preview',
    )
  } finally {
    await ctx.close()
  }
}

// UI only. Two public landmarks stand in for private addresses in a new browser profile.
export async function checkPlaces(browser, origin) {
  await checkPrivatePicks(browser, origin)
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    serviceWorkers: 'allow',
  })
  ctx.setDefaultTimeout(7000)
  const calls = [],
    errors = []
  ctx.on('page', (p) => p.on('pageerror', (err) => errors.push(err.message)))
  await ctx.addInitScript(() => {
    window.gpsReads = 0
    Object.defineProperty(navigator.geolocation, 'getCurrentPosition', {
      value: () => {
        window.gpsReads++
      },
    })
  })
  const a = { lat: -37.81825, lon: 144.95254, name: 'Southern Cross Station', stopId: 'A' }
  const b = { lat: -37.8002, lon: 144.9635, name: 'The University of Melbourne', stopId: 'B' }
  const when = Date.now(),
    iso = (n) => new Date(when + n * 60000).toISOString()
  const leg = {
    mode: 'TRAM',
    tripId: 'tram-test',
    routeShortName: '58',
    headsign: 'West Coburg',
    from: { ...a, scheduledDeparture: iso(15) },
    to: { ...b, scheduledArrival: iso(40) },
    scheduledStartTime: iso(15),
    startTime: iso(15),
    scheduledEndTime: iso(40),
    endTime: iso(40),
  }
  await ctx.route('https://**/*', async (route) => {
    const u = new URL(route.request().url())
    if (u.hostname !== 'api.transitous.org') return route.abort()
    calls.push(u)
    if (u.pathname.endsWith('/plan'))
      return route.fulfill({ json: { itineraries: [{ transfers: 0, legs: [leg] }] } })
    if (u.pathname.endsWith('/geocode')) {
      const hit = (pt, suburb, zip) => ({
        ...pt,
        type: 'ADDRESS',
        name: '100 High Street',
        street: 'High Street',
        houseNumber: '100',
        areas: [{ name: suburb, adminLevel: 9 }],
        zip,
      })
      return route.fulfill({ json: [hit(a, 'Northcote', '3070'), hit(b, 'Kew', '3101')] })
    }
    return route.abort()
  })
  let p = await ctx.newPage()
  const button = (name, reg = p) => reg.getByRole('button', { name, exact: typeof name === 'string' })
  const tap = (name, reg = p) => button(name, reg).tap()
  const field = (name) => p.getByRole('textbox', { name, exact: true })
  const enter = async (t) => {
    await field('终点').fill(t)
    await field('终点').press('Enter')
  }
  const see = (s) => p.getByText(s, { exact: false }).first().waitFor()
  const manage = async () => {
    await tap('主菜单')
    await tap('常用地点')
  }
  const row = (text) => p.locator('.placeList .placeRow').filter({ hasText: text }).first()
  const pick = (text) => p.locator('.quickList .placeRow').filter({ hasText: text }).first().tap()
  const close = () => tap('关闭')
  const nav = () => tap('返回地图')
  const search = () => tap('搜索目的地')
  const checkOriginal = async (orig) => {
    await p.locator('.recoveryLabel').waitFor()
    assert.equal(await p.locator('.journeyTimeline').textContent(), orig)
    assert.equal(await p.evaluate(() => window.gpsReads), 0)
  }
  try {
    await p.goto(origin + '/?view=menu')
    await p.locator('.mainMenu').waitFor()
    assert.equal(new URL(p.url()).search, '', 'one-shot menu preview does not hijack the next launch')
    await close()
    await search()
    await field('终点').fill('-37.8002, 144.9635')
    await tap('查找终点')
    await field('起点').waitFor()
    assert.equal(await field('终点').inputValue(), '-37.8002, 144.9635')
    await nav()
    await search()
    await field('终点').fill('我要去学校')
    await tap('设置「学校」的地址')
    assert.equal(await field('收藏名称').inputValue(), '学校')
    await tap(b.name, p.locator('dialog'))
    await tap('保存地点')
    await p.locator('.matchedPlace').waitFor()
    await field('终点').press('Enter')
    await field('起点').waitFor()
    assert.equal(await field('终点').inputValue(), b.name)
    assert.equal(await p.evaluate(() => window.gpsReads), 0)
    assert.equal(calls.length, 0)
    await manage()
    await tap('添加地点')
    await tap('家')
    await tap(a.name, p.locator('dialog'))
    await tap('保存地点')
    await row('家').waitFor()
    await tap('添加地点')
    await field('收藏名称').fill('Dr Lee')
    await tap(a.name, p.locator('dialog'))
    await tap('保存地点')
    await row('Dr Lee').waitFor()
    await close()
    await pick('Dr Lee')
    assert.match(await p.locator('.endpoint').first().innerText(), /Dr Lee/)
    await tap('交换起终点')
    assert.match(await p.locator('.endpoint').last().innerText(), /Dr Lee/)
    await nav()
    await p.reload()
    await search()
    await pick('家')
    await tap('交换起终点')
    assert.equal(await field('起点').inputValue(), a.name)
    assert.equal(await field('终点').inputValue(), '')
    await field('终点').fill('从学校到家')
    await see('已有起点')
    assert.equal(await field('起点').inputValue(), a.name)
    await nav()
    await search()
    for (const t of [
      '从家到家',
      '明早去学校',
      '不去学校',
      '先去学校再回家',
      'Dr Lee → School',
      'Dr Lee to School',
      'go home tomorrow',
      'tomorrow go home',
      'school near home',
      'home or school',
      'Dr Lee or work',
    ]) {
      await field('终点').fill(t)
      await p.locator('form [role=status]').waitFor()
      assert.equal(await button('查找终点').count(), 0)
      await field('终点').press('Enter')
    }
    await field('终点').fill('Dr Lee?')
    await p.locator('.matchedPlace').waitFor()
    assert.equal(calls.length, 0)
    await p.setViewportSize({ width: 320, height: 568 })
    await field('终点').fill('从家到学校')
    const preview = p.locator('.pairPreview')
    assert.match(await preview.innerText(), /Southern Cross Station.*University of Melbourne/)
    assert.equal(await p.evaluate(() => window.gpsReads), 0)
    assert.equal(calls.length, 0)
    await p.waitForTimeout(350)
    assert.ok(await button('公交').evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
    await tap('公交')
    await p.locator('.routeRow').first().waitFor()
    assert.equal(calls.length, 1)
    assert.ok(calls[0].pathname.endsWith('/plan'))
    assert.match(calls[0].searchParams.get('fromPlace'), /37\.81825/)
    assert.match(calls[0].searchParams.get('toPlace'), /37\.8002/)
    assert.doesNotMatch(decodeURIComponent(calls[0].href), /家|学校|Dr.Lee/)
    await p.locator('.routeRow').first().tap()
    await p.locator('.saveStatus').waitFor()
    const orig = await p.locator('.journeyTimeline').textContent()
    await nav()
    await tap(/继续上次路线/)
    await checkOriginal(orig)
    await nav()
    await search()
    await enter('继续上次路线')
    await checkOriginal(orig)
    await manage()
    await row('学校').tap()
    await field('收藏名称').fill('校区')
    await tap('更换地点')
    await field('收藏地址').fill('100 High Street')
    await tap('查找地址')
    await tap(/100 High Street.*Kew/, p.locator('dialog'))
    await tap('保存更改')
    assert.match(await row('校区').innerText(), /Kew/)
    assert.equal(calls.length, 2)
    assert.equal(calls[1].searchParams.get('text'), '100 High Street')
    await row('家').tap()
    await tap('删除地点')
    await tap('确认删除地点')
    await row('家').waitFor({ state: 'detached' })
    await close()
    await checkOriginal(orig)
    await nav()
    await search()
    await field('终点').fill('我要去学校')
    await button('设置「学校」的地址').waitFor()
    await p.reload()
    await checkOriginal(orig)
    await tap('主菜单')
    await tap('体验演示')
    await p.locator('dialog .routeRow').first().waitFor()
    await close()
    await manage()
    assert.equal(await p.locator('dialog .placeList').count(), 0, 'demo does not expose private labels')
    await close()
    await p.setViewportSize({ width: 390, height: 844 })
    await tap('地图选择终点 The University of Melbourne')
    await field('起点').waitFor()
    await tap('地图选择起点 Southern Cross Station')
    await p.locator('.routeRow').first().waitFor()
    assert.equal(await p.locator('.routeRow').count(), 3)
    assert.equal(calls.length, 2, 'demo landmarks use only the bundled routes')
    await nav()
    await tap('主菜单')
    await tap('退出演示')
    await checkOriginal(orig)
    await p.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await ctx.setOffline(true)
    await p.close()
    p = await ctx.newPage()
    await p.goto(origin, { waitUntil: 'commit' })
    await checkOriginal(orig)
    await nav()
    await tap(/继续上次路线/)
    await checkOriginal(orig)
    await tap('主菜单')
    await tap('设置与隐私')
    await tap('清空全部行程')
    await tap('确认清空')
    await button('搜索目的地').waitFor()
    assert.equal(await p.locator('.resumeCard').count(), 0)
    await manage()
    assert.equal(await p.locator('.placeList .placeRow').count(), 2)
    assert.match(await row('校区').innerText(), /Kew/)
    await close()
    assert.equal(
      calls.length,
      2,
      'resuming, editing a label and clearing trips never call the route service',
    )
    assert.equal(await p.evaluate(() => window.gpsReads), 0)
    assert.deepEqual(errors, [])
    console.log(
      'PASS places: one-time menu, alias choice at either end, exact command and one plan, no implicit GPS, edit/delete, offline original, private demo separation, retention independent',
    )
  } finally {
    await ctx.close()
  }
}
