import assert from 'node:assert/strict'
import polyline from '@mapbox/polyline'

// Public landmarks and fabricated service responses only. No user profile or devices.
export async function checkV2(browser, origin) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    locale: 'zh-CN',
    timezoneId: 'Australia/Melbourne',
  })
  ctx.setDefaultTimeout(4200)
  const requests = [],
    errors = [],
    roads = []
  ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
  await ctx.addInitScript(() => {
    window.utterance = '去莫大'
    window.micUses = 0
    window.micClosed = 0
    window.gpsUses = 0
    Object.defineProperty(navigator.geolocation, 'getCurrentPosition', { value: () => window.gpsUses++ })
    class Recognition {
      static async available(opts) {
        if (!opts.processLocally) throw Error('remote recognition')
        return 'available'
      }
      set processLocally(v) {
        this.local = v
      }
      get processLocally() {
        return this.local
      }
      start() {
        if (!this.local) throw Error('remote recognition')
        window.micUses++
        if (window.utterance === 'wait') return
        setTimeout(() => {
          if (window.utterance === 'deny') this.onerror?.({ error: 'not-allowed' })
          else
            this.onresult?.({
              results: [Object.assign([{ transcript: window.utterance }], { isFinal: true })],
              resultIndex: 0,
            })
          this.onend?.()
        }, 35)
      }
      stop() {
        this.onend?.()
      }
      abort() {
        window.micClosed++
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: Recognition, configurable: true })
  })
  await ctx.route('https://**/*', async (route) => {
    const u = new URL(route.request().url())
    if (u.hostname !== 'api.transitous.org') return route.abort()
    requests.push(u)
    if (!u.pathname.endsWith('/plan')) return route.fulfill({ json: [] })
    const mode = u.searchParams.get('directModes')
    if (!mode) return route.fulfill({ json: { itineraries: [] } })
    roads.push(mode)
    const [a, b] = ['fromPlace', 'toPlace'].map((k) => u.searchParams.get(k).split(',').map(Number))
    const pts = [a, [a[0], (a[1] + b[1]) / 2], [b[0], (a[1] + b[1]) / 2], b]
    const duration = mode === 'CAR' ? 262 : 2485
    if (mode === 'CAR' && roads.length === 1) await new Promise((r) => setTimeout(r, 380))
    return route
      .fulfill({
        json: {
          direct: [
            {
              duration,
              legs: [
                {
                  duration,
                  distance: 3000,
                  mode,
                  legGeometry: { points: polyline.encode(pts, 6), precision: 6 },
                  steps: [{ streetName: 'Spencer Street', distance: 900 }],
                },
              ],
            },
          ],
        },
      })
      .catch(() => {})
  })
  const p = await ctx.newPage()
  const button = (name, where = p) =>
    where.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name, where) => button(name, where).click()
  const field = (name) => p.getByRole('textbox', { name, exact: true })
  const see = (t) => p.getByText(t, { exact: false }).first().waitFor()
  const mic = () => click('语音输入')
  const search = () => click('搜索目的地')
  const ask = async (text) => {
    await field('关于这趟行程的问题').fill(text)
    await field('关于这趟行程的问题').press('Enter')
    await p.locator('.answerCard').waitFor()
  }
  const original = async () => p.locator('.journeyTimeline').textContent()
  const geometry = () => p.locator('.roadShape polyline').last().waitFor({ state: 'attached' })
  const clean = async () => {
    assert.equal(await p.evaluate(() => window.gpsUses), 0)
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  }
  try {
    await p.goto(origin + '/?view=map')
    await p.locator('.discoveryBar').waitFor()
    assert.equal(await button('语音输入').count(), 0, 'never an always-listening home microphone')
    assert.equal(await button('小途助手').count(), 1)
    await click('小途助手')
    await field('告诉小途').waitFor()
    assert.equal(await p.locator('dialog').count(), 0, 'no assistant takeover')
    assert.ok((await p.locator('.miniIsland').boundingBox()).height <= 115)
    assert.ok((await p.locator('.islandBar').boundingBox()).height <= 60)
    await p.keyboard.press('Escape')
    await button('小途助手').waitFor()
    await click('小途助手')
    assert.equal(
      await p.locator('.miniIsland .islandCat').evaluate((el) => el.complete && el.naturalWidth > 0),
      true,
    )
    assert.equal(await p.evaluate(() => window.micUses), 0)
    await mic()
    await p.locator('.placeCandidate').first().waitFor()
    assert.equal(await field('终点').inputValue(), '去莫大')
    await see('Parkville')
    assert.ok(
      (await p.locator('aside').boundingBox()).height < 320,
      'a single suggestion should leave most of the map visible',
    )
    assert.equal(requests.length, 0, 'a transcript is never geocoded automatically')
    await click('查看莫纳什大学校区')
    await p.locator('.map .poiChoice').first().waitFor()
    assert.equal(await p.locator('.placeCandidate').count(), 2)
    await field('终点').fill('去莫大')
    await see('Parkville')
    await p.locator('.placeCandidate').first().tap()
    await field('起点').waitFor()
    assert.equal(await field('起点').inputValue(), '')
    await click('Southern Cross Station', p.locator('.quickList'))
    await click('驾车')
    assert.equal(requests.length, 0, 'a mode choice itself does not query the provider')
    await click('查询驾车路线')
    await p.locator('.roadSummary').waitFor()
    await click('步行')
    await geometry()
    await see('42 分钟')
    await p.waitForTimeout(460)
    assert.equal(await button('步行').getAttribute('aria-pressed'), 'true')
    assert.match(await p.locator('.roadSummary').innerText(), /42 分钟/)
    await clean()
    assert.deepEqual(roads, ['CAR', 'WALK'])
    assert.ok(requests.every((r) => r.searchParams.get('transitModes') === ''))
    await p.reload()
    await button('搜索目的地').waitFor()
    assert.equal(
      await p.locator('.resumeCard').count(),
      0,
      'a road route never becomes a transit service',
    )
    await p.locator('.continueLookup').filter({ hasText: '查看上次步行路线' }).waitFor()
    const prior = requests.length
    await ctx.setOffline(true)
    await p.locator('.continueLookup').click()
    await geometry()
    await see('42 分钟')
    assert.equal(requests.length, prior, 'no route requests when restoring a saved walk')
    await ctx.setOffline(false)
    await click('退出道路预览')
    await click('返回地图')
    await search()
    await field('终点').fill('-37.912345, 145.134567')
    await field('终点').press('Enter')
    await p.waitForTimeout(160)
    assert.equal(
      await p.locator('.endTag').count(),
      0,
      'Enter on coordinates must not move the basemap before confirmation',
    )
    await button('查找终点').waitFor()
    await field('终点').fill('Which platform for Mernda?')
    await field('终点').press('Enter')
    assert.equal(requests.length, 2)
    await field('终点').fill('去莫纳什')
    await p.locator('.placeCandidate').last().waitFor()
    assert.equal(await p.locator('.placeCandidate').count(), 2)
    await p.locator('.map .poiChoice').nth(1).waitFor()
    assert.equal(await p.locator('.map .poiChoice').count(), 2)
    assert.match(await p.locator('.placeCandidate b').first().innerText(), /Clayton|Caulfield/)
    await field('终点').fill('不是 Clayton，我要去 Caulfield')
    await p.locator('.placeCandidate').first().waitFor()
    assert.equal(await p.locator('.placeCandidate').count(), 1)
    assert.match(await p.locator('.placeCandidate').innerText(), /Caulfield/)
    await p.locator('.map .poiChoice').filter({ hasText: 'Caulfield' }).waitFor()
    assert.equal(await p.locator('.map .poiChoice').count(), 1)
    await p.locator('.map .poiChoice').click()
    await field('起点').waitFor()
    assert.match(await field('终点').inputValue(), /Caulfield/)
    await click('返回地图')
    await click('小途助手')
    await p.evaluate(() => (window.utterance = 'deny'))
    await mic()
    await see('麦克风权限')
    await p.evaluate(() => (window.utterance = 'wait'))
    await mic()
    await see('正在听')
    await click('取消语音')
    assert.equal(await p.evaluate(() => window.micClosed === window.micUses), true)
    // Make the optional preference observable at the storage boundary as well as in the UI.
    const recentEntry = () =>
      p.evaluate(async () => {
        const read = (request) =>
          new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
          })
        const db = await read(indexedDB.open('tripkeep-local'))
        try {
          const value = await read(
            db.transaction('state').objectStore('state').get('config-recent-favorites'),
          )
          return value ? JSON.parse(value) : null
        } finally {
          db.close()
        }
      })
    const preferences = async (enable) => {
      await click('主菜单')
      await click('设置与隐私')
      await p.locator('dialog[open]').waitFor()
      assert.ok((await button('关闭', p.locator('dialog')).boundingBox()).width >= 44)
      const control = p.getByRole('switch', { name: '优先显示最近选过的收藏' })
      assert.equal(await control.getAttribute('aria-checked'), String(!enable))
      await control.click()
      await p.getByRole('switch', { name: '优先显示最近选过的收藏', checked: enable }).waitFor()
      await click('关闭')
    }
    await click('关闭')
    await search()
    await field('终点').fill('我要去学校')
    await click('设置「学校」的地址')
    await click(/^The University of Melbourne(?:\s*Parkville)?$/, p.locator('dialog'))
    await click('保存地点')
    await p.locator('.matchedPlace').waitFor()
    await click('返回地图')
    const correctSchool = async (pick) => {
      await p.evaluate(() => (window.utterance = '我要去雪校'))
      await click('小途助手')
      await mic()
      const candidate = p.locator('.placeCandidate').filter({ hasText: '学校' })
      await candidate.waitFor()
      assert.match(await candidate.innerText(), /University of Melbourne/)
      assert.equal(
        await p.locator('.map .poiChoice').count(),
        0,
        'an alias never recenters as a public place',
      )
      assert.equal(await field('终点').inputValue(), '我要去雪校')
      if (pick) {
        await candidate.tap()
        await field('起点').waitFor()
      }
      await click('返回地图')
    }
    await correctSchool(true)
    assert.equal(await recentEntry(), null)
    await preferences(true)
    await correctSchool(false)
    assert.deepEqual(
      (await recentEntry()).entries,
      [],
      'offering a correction is not consent to store it',
    )
    await correctSchool(true)
    await p.locator('.discoveryBar').waitFor()
    const recorded = await recentEntry()
    assert.equal(recorded.entries.length, 1)
    assert.deepEqual(Object.keys(recorded.entries[0]).sort(), ['at', 'id'])
    assert.doesNotMatch(JSON.stringify(recorded), /雪校|学校|Melbourne|37\.80/)
    await preferences(false)
    assert.equal(await recentEntry(), null)
    assert.equal(requests.length, 2, 'voice corrections do not query the provider')
    await clean()
    await p.goto(origin + '/?demo=1')
    await p.locator('dialog .routeRow').first().waitFor()
    await p.locator('.map .lines polyline').first().waitFor({ state: 'attached' })
    await p.locator('.demoEntry').waitFor()
    assert.match(await p.locator('.recommendationPin').innerText(), /08:21 出发/)
    assert.match(await p.locator('.routeRow').first().innerText(), /08:32 上车/)
    await p.setViewportSize({ width: 320, height: 568 })
    const closeSize = await button('关闭', p.locator('dialog')).boundingBox()
    assert.ok(closeSize.width >= 44 && closeSize.height >= 44)
    await p.setViewportSize({ width: 390, height: 844 })
    await p.waitForFunction(() => {
      const top = document.querySelector('dialog').getBoundingClientRect().top
      return ['.startTag', '.endTag'].every((s) => {
        const tag = document.querySelector(s + ' span')?.getBoundingClientRect()
        return tag && tag.bottom < top && tag.top > 0 && tag.width > 20
      })
    })
    await p.locator('dialog .routeRow').filter({ hasText: 'Mernda' }).first().tap()
    await p.locator('.journeyTimeline').waitFor({ state: 'attached' })
    await button('问这趟').waitFor()
    const prev = await original()
    assert.match(await p.locator('.compactTiming summary').innerText(), /1 分钟进站/)
    await click('问这趟')
    await ask('在那换成')
    assert.match(await p.locator('.answerCard').innerText(), /Melbourne Central/)
    await ask('那我走过去呢？')
    await button('看步行路线').waitFor()
    assert.match(await p.locator('.answerCard').innerText(), /Melbourne Central/)
    await ask('如果火车晚六分钟呢？')
    const txt = await p.locator('.answerCard').innerText()
    assert.match(txt, /08:44/)
    assert.match(txt, /假设/)
    assert.match(txt, /晚 4 分钟/)
    assert.equal(await p.locator('.answerMath[open]').count(), 0)
    await p.locator('.answerMath summary').click()
    await see('08:43 走完')
    await p.locator('.answerMath summary').click()
    await p.setViewportSize({ width: 320, height: 568 })
    await p.waitForTimeout(360)
    assert.ok(
      await p.evaluate(
        () =>
          document.querySelector('.islandAnswer').getBoundingClientRect().bottom <=
          document.querySelector('.headline').getBoundingClientRect().top + 2,
      ),
      'small-screen arrival remains visible',
    )
    await p.locator('.answerMath summary').click()
    assert.ok(
      (await p.locator('.miniIsland').boundingBox()).height < 342,
      'details must leave the timeline visible on the narrowest screen',
    )
    assert.ok(
      await p.locator('.islandAnswer').evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
      'expanded time detail fits without cutting a row',
    )
    await p.waitForTimeout(310)
    const rects = await p.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect()
      return {
        bottom: box('.islandAnswer').bottom,
        title: box('.headline').top,
        risk: box('.risk.tight').top,
        closeWidth: box('.islandClose').width,
      }
    })
    assert.ok(
      rects.bottom <= rects.title && rects.title < rects.risk,
      'expanded detail should be separate from arrival and risk',
    )
    assert.ok(rects.closeWidth >= 44)
    await p.locator('.answerMath summary').click()
    await p.setViewportSize({ width: 390, height: 844 })
    await click('从换乘站走到终点呢？')
    await click('看步行路线')
    await geometry()
    await see('17 分钟')
    await click('返回原班次')
    assert.equal(await original(), prev)
    await click('返回查询结果')
    await click('驾车', p.locator('dialog'))
    await click('查询驾车路线', p.locator('dialog'))
    await geometry()
    await see('5 分钟')
    await click('公交')
    await click('查询公交路线', p.locator('dialog'))
    await p.locator('dialog .routeRow').first().waitFor()
    await click('驾车', p.locator('dialog'))
    await click('查询驾车路线', p.locator('dialog'))
    await geometry()
    await p.reload()
    await p.locator('.recoveryLabel').waitFor()
    assert.equal(await original(), prev, 'original service survives a road preview')
    await click('问这趟')
    await p.evaluate(() => (window.utterance = '几 号 站 台'))
    await mic()
    await p.waitForFunction(() => document.querySelector('.answerCard')?.innerText.includes('9'))
    await click('关闭')
    for (const [width, height] of [
      [320, 650],
      [390, 844],
      [1440, 900],
    ]) {
      await p.setViewportSize({ width, height })
      await click('问这趟')
      await ask('刚才那趟在哪换 3 路？')
      if (width === 320) {
        await ask('如果火车晚六分钟呢？')
        assert.ok(
          (await p.locator('.miniIsland').boundingBox()).height < 300,
          'small-screen response stays compact',
        )
        await ask('Mernda 几号站台？')
        assert.equal(await p.locator('.answerCard h3').innerText(), '9 号站台')
      }
      await clean()
      await click('关闭')
    }
    assert.deepEqual(errors, [])
    assert.equal(requests.length, 2)
    console.log(
      'PASS 2.0: voice permissions, correction, disambiguation, road mode race, hypothesis and alighting, original-trip recovery',
    )
  } finally {
    await ctx.close()
  }
}
