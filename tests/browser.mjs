import { checkTram58, checkConfirmed58 } from './tram58.browser.mjs'
import { checkMapSearch } from './mapSearch.browser.mjs'
import { checkDiscovery } from './discovery.browser.mjs'
import { checkEnglishDestinations } from './englishDestination.browser.mjs'
import { checkPlaceCache } from './placeCache.browser.mjs'
import { checkPlacePages } from './placePage.browser.mjs'
import { checkLivePlanner } from './livePlanner.browser.mjs'
import { checkEnglish, chineseBrowser } from './language.browser.mjs'
import { checkConnections } from './connect.browser.mjs'
import { checkSubpath } from './subpath.browser.mjs'
import { checkResumeFeed } from './resumeFeed.browser.mjs'
import { checkRecovery } from './recovery.browser.mjs'
import { checkPlatform } from './platform.browser.mjs'
import { checkNext } from './next.browser.mjs'
import { checkV2 } from './v2.browser.mjs'
import { checkUpgrade } from './upgrade.browser.mjs'
import { checkPlaces } from './places.browser.mjs'
import { checkHome } from './home.browser.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'
import { checkRouting } from './routing.browser.mjs'

const port = 4389
const origin = 'http://127.0.0.1:' + port
// Always exercise the provider UI with intercepted responses, even in a demo-only checkout.
// Never read local env files or replace a passenger's dist/ with a fixture build.
const root = await realpath(fileURLToPath(new URL('..', import.meta.url)))
const tmp = join(root, '.tmp')
await mkdir(tmp, { recursive: true })
assert.equal(await realpath(tmp), tmp)
const fixtures = await mkdtemp(join(tmp, 'browser-'))
const config = {
  root,
  configLoader: 'native',
  envDir: false,
  define: { 'import.meta.env.VITE_PROJECT_CONTACT': JSON.stringify('https://example.org/tripkeep') },
  cacheDir: join(fixtures, 'cache'),
  build: { outDir: join(fixtures, 'dist') },
  logLevel: 'warn',
}
let server, browser
try {
  await build(config)
  server = await preview({
    ...config,
    preview: { host: '127.0.0.1', port, strictPort: true, open: false },
  })
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chromium'),
    // Each suite mocks HTTPS. Block external traffic if any request slips past its handler.
    proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1,localhost' },
  })
  await checkEnglish(browser, origin)
  await checkEnglishDestinations(browser, origin)
  await checkDiscovery(browser, origin)
  await checkLivePlanner(browser, origin)
  await checkMapSearch(browser, origin)
  await checkPlacePages(browser, origin)
  await checkPlaceCache(browser, origin)
  await checkResumeFeed(browser, config)
  await checkSubpath(browser, config)
  await checkTram58(browser, origin)
  await checkConfirmed58(browser, origin)
  const zh = chineseBrowser(browser)
  await checkV2(zh, origin)
  await checkPlatform(zh, origin)
  await checkConnections(browser)
  await checkNext(zh, origin)
  const ctx = await zh.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'allow',
  })
  ctx.setDefaultTimeout(6500)
  const unexpected = [],
    errors = []
  await ctx.route('https://**/*', (route) => {
    if (route.request().url().includes('transitous.org/api/')) unexpected.push(route.request().url())
    return route.abort()
  })
  ctx.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)))
  // Test instrumentation in an isolated browser. No real sensor or external traffic.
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
  let p = await ctx.newPage()
  const btn = (name, q = p) => q.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name, q = p) => btn(name, q).click()
  const text = (s, q = p) => q.getByText(s, { exact: false }).first().waitFor({ state: 'visible' })
  const settings = async (q = p) => {
    await click('主菜单', q)
    await click('设置与隐私', q)
  }
  const simulate = async (name) => {
    await settings()
    await click(name)
    await p.locator('dialog').waitFor({ state: 'detached' })
  }
  const recent = async (q = p) => {
    if (!(await btn('最近行程', q).isVisible())) await click('主菜单', q)
    await click('最近行程', q)
  }
  const row = (s, q = p) =>
    q
      .locator('dialog .routeRow, dialog .recentTrip')
      .filter({
        has: q.locator('.routes,.tripCopy', { hasText: new RegExp(s === '58' ? '电车 58' : s) }),
      })
      .first()
  const on = (s, q = p) => q.locator('.risk').filter({ hasText: s }).waitFor()
  const normal = async (s) => {
    await p.locator('.rideSummary').waitFor()
    const routine = p.locator('.fullSteps .risk.ok').filter({ hasText: s })
    await routine.waitFor({ state: 'attached' })
    assert.equal(await routine.isVisible(), false, 'no repeated departure on a normal trip')
  }
  const setOrder = async (mode) => {
    await settings()
    const order = p.getByRole('combobox', { name: '路线排序' })
    await order.selectOption(mode)
    await p.waitForFunction(
      (value) => document.querySelector('.defaultOrder select')?.value === value,
      mode,
    )
    await click('关闭')
  }
  const paceMenu = async () => {
    await settings()
    await click('本趟步速与授权')
  }
  const verifySummary = async () => {
    assert.equal(
      await p.locator('.actions,.alternative,.segmented,footer,.paceLink,.compareLine').count(),
      0,
    )
    assert.equal(await btn('比较路线').count(), 0)
    assert.equal(await p.locator('.fullSteps').getAttribute('open'), null)
    assert.match(await p.locator('.fullSteps > summary').innerText(), /下车后步行 11 分钟/)
    const stops = p.locator('.rideSummary .stopCue')
    assert.match(await stops.first().innerText(), /上车[\s\S]*Collins St/)
    assert.match(await stops.last().innerText(), /下车[\s\S]*Royal Melbourne Hospital/)
    assert.match(await p.locator('.routeBand').innerText(), /West Coburg/)
    assert.ok(
      await stops
        .last()
        .evaluate(
          (el) =>
            el.getBoundingClientRect().bottom <= window.innerHeight &&
            el.closest('.scroll').scrollTop === 0,
        ),
      'alighting stop fits without scrolling',
    )
  }
  const noOverflow = async (q = p) =>
    assert.equal(
      await q.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.app,aside,.sheetBody,.rideGroup,.rideSummary,.mapActionGroup,.discoveryBar,.stopCue,.recentTrip,.tripCopy,.tripAddress,.fullSteps > summary',
          ),
        ].every((el) => el.clientWidth === 0 || el.scrollWidth <= el.clientWidth + 1),
      ),
      true,
      'no horizontal overflow',
    )
  const waitSaved = (q = p) =>
    q
      .locator('.saveStatus')
      .filter({ hasText: /已自动保存|本机已保留/ })
      .waitFor()
  await p.goto(origin + '/?demo=1')
  await row('58').waitFor()
  assert.equal(
    await p.locator('.saveStatus,.resumeCard,.navHistory').count(),
    0,
    'opening demo does not seed a trip',
  )
  await row('58').click()
  await normal('预计 08:29 到站台 · 08:32 发车')
  assert.equal(await p.getByRole('button', { name: '晚点 6 分' }).count(), 0)
  assert.equal(await p.locator('.departureShift').count(), 0)
  await p.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await waitSaved()
  assert.equal(await p.locator('.serviceSummary').innerText(), '电车 58')
  await verifySummary()
  const size = await p.locator('.bellButton').boundingBox()
  assert.ok(size.width < 92 && size.height >= 44)
  await click('开启这趟提醒')
  await text('这趟用模拟步速')
  assert.equal(await p.locator('dialog').count(), 0, 'a reminder does not open the pace consent modal')
  await click('这次不用')
  assert.deepEqual(await p.evaluate(() => window.meter), { samples: 0, reads: 0, released: 0 })
  await simulate('晚点 6 分')
  await normal('预计 08:29 到站台 · 08:38 发车')
  assert.equal(await p.locator('.risk.ok .timingTitle strong').count(), 0)
  assert.match(await p.locator('.stopClock').first().innerText(), /08:32[\s\S]*08:38/)
  assert.match(await p.locator('.stopClock').last().innerText(), /08:44[\s\S]*08:50/)
  await p.locator('.fullSteps > summary').click()
  await p.locator('.departureShift').filter({ hasText: '晚点 6 分钟发车' }).waitFor()
  assert.equal(await p.locator('.ride .stepTime s').innerText(), '08:32')
  await p.locator('.fullSteps > summary').click()
  await p.locator('.revised').filter({ hasText: '晚 6 分钟' }).waitFor()
  assert.match(await p.locator('.headline h1').innerText(), /09:01/)
  assert.match(await p.locator('.totals').innerText(), /40 分钟/)
  assert.match(await p.locator('.revised').innerText(), /08:55/)
  assert.doesNotMatch(await p.locator('body').innerText(), /余量/)
  await p.locator('.fullSteps > summary').click()
  await p.locator('.boardingTimes summary').click()
  await on('步行 7 分钟')
  await p.locator('.fullSteps > summary').click()
  await text('模拟提醒 · 电车 58 晚点 6 分钟')
  await click('关闭提示')
  await recent()
  assert.match(await row('58').innerText(), /08:32 发车[\s\S]*08:38 发车/)
  assert.equal(await p.locator('.pinTrip,.manageBar,.cleanupControl,[role=checkbox]').count(), 0)
  await click('关闭')
  await click('返回查询结果')
  assert.match(await row('58').innerText(), /09:01/)
  assert.match(await row('58').innerText(), /08:32 发车[\s\S]*08:38 发车/)
  assert.doesNotMatch(await row('58').innerText(), /08:21 出发/)
  await click('关闭')
  await simulate('准点')
  await simulate('取消')
  await on('已取消')
  assert.equal(await p.locator('.rideGroup.disrupted .stopClock del').count(), 2)
  assert.match(await p.locator('.serviceIssue').innerText(), /原计划.*已取消/)
  await text('模拟提醒 · 电车 58 已取消')
  await click('关闭提示')
  await simulate('准点')
  await simulate('取消')
  await on('已取消')
  await p.waitForTimeout(340)
  assert.equal(await p.getByRole('alert').count(), 0, 'one alert per severity and vehicle')
  await setOrder('direct')
  await click('查看其他车次')
  await text('这次没找到合适的直达车')
  assert.equal(await p.locator('dialog .recommended').count(), 0)
  await click('显示含换乘的路线')
  await row('Mernda').click()
  await on('上车时间紧')
  assert.match(await p.locator('.risk.tight .boardingTimes summary').innerText(), /步行约 8 分钟/)
  assert.doesNotMatch(await p.locator('.risk.tight').innerText(), /公里\/小时/)
  await p.locator('.risk.tight .boardingTimes summary').click()
  await on('08:30 发车')
  await on('8 分钟走 600 米 · 参考步速 4.5 公里/小时')
  await p.locator('.risk.tight .boardingTimes summary').click()
  assert.doesNotMatch(await p.locator('.risk').innerText(), /可能|刚好|开走|余量/)
  await p.waitForTimeout(360)
  const lastStop = p.locator('.stopCue').last()
  assert.match(await lastStop.innerText(), /08:47[\s\S]*下车[\s\S]*Melbourne University/)
  assert.ok(
    await lastStop.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
    '390px: one transfer and its final alighting stop are visible',
  )
  await waitSaved()
  await simulate('晚点 6 分')
  await on('08:44 到站台 · 08:40 发车')
  await on('换乘时间不足')
  assert.doesNotMatch(await p.locator('.risk').innerText(), /建议看下一班/)
  assert.doesNotMatch(await p.locator('.risk').innerText(), /可能|刚好|参考步速/)
  await simulate('准点')
  await recent()
  await row('58').getByLabel('提醒已开').waitFor()
  await row('58').click()
  await on('电车 58 已取消')
  await p.reload()
  await on('电车 58 已取消')
  await btn('关闭这趟提醒').waitFor()
  await simulate('准点')
  await setOrder('fewer')
  await click('返回查询结果')
  assert.match(await p.locator('.recommended').innerText(), /电车 58/)
  assert.equal(await p.locator('dialog select, .segmented,.compareLine').count(), 0)
  await click('关闭')
  const tolerance = () => p.getByRole('combobox', { name: '最多晚到几分钟' })
  await settings()
  assert.equal(await tolerance().inputValue(), '10')
  await tolerance().selectOption('5')
  await p.waitForFunction(() => document.querySelectorAll('.defaultOrder select')[1]?.value === '5')
  await p.keyboard.press('Escape')
  await p.reload()
  await normal('预计 08:29 到站台 · 08:32 发车')
  await click('返回查询结果')
  assert.match(await p.locator('.recommended').innerText(), /Mernda/)
  await click('关闭')
  await settings()
  assert.equal(await tolerance().inputValue(), '5')
  await click('关闭')
  await setOrder('direct')
  await click('返回查询结果')
  assert.equal(await p.locator('dialog .routeRow').count(), 1)
  await click('关闭')
  await setOrder('fewer')
  await click('返回查询结果')
  await row('905').click()
  await waitSaved()
  await recent()
  assert.equal(await p.locator('dialog .recentRow').count(), 3)
  assert.equal(await p.locator('dialog .recentRow button').count(), 3)
  assert.match(await p.locator('.recentRow').first().innerText(), /公交 905/)
  await click('管理')
  await click('全选未保留')
  assert.equal(await p.locator('dialog [role=checkbox][aria-checked=true]').count(), 3)
  await click(/^保留 电车 58/)
  await btn(/^取消保留 电车 58/).waitFor()
  assert.match(
    await p.locator('.recentRow').first().innerText(),
    /公交 905/,
    'pin never changes reading order',
  )
  assert.equal(await p.locator('dialog [role=checkbox][aria-checked=true]').count(), 2)
  assert.equal(await row('58').getAttribute('aria-checked'), 'false')
  await click(/删除所选/)
  await p.locator('.confirmBox').getByRole('button', { name: '取消' }).click()
  await click('完成')
  await row('58').click()
  await normal('预计 08:29 到站台 · 08:32 发车')
  await paceMenu()
  await click('用模拟步速体验 · 1 米/秒')
  await text('步速 1.00')
  assert.match(await p.locator('.totals').innerText(), /步行 23 分钟/)
  assert.match(await p.locator('h1').innerText(), /08:58/)
  assert.equal(await p.locator('.scroll').evaluate((el) => el.scrollTop), 0)
  await simulate('晚点 6 分')
  await text('电车晚到 6 分钟，下车后步行多用 3 分钟')
  assert.match(await p.locator('h1').innerText(), /09:04/)
  assert.match(await p.locator('.totals').innerText(), /43 分钟/)
  await simulate('准点')
  await p.locator('h1').filter({ hasText: '08:58' }).waitFor()
  await click('返回查询结果')
  assert.match(await row('58').innerText(), /步行 23 分钟/)
  assert.match(await row('Mernda').innerText(), /步行 13 分钟/)
  await click('关闭')
  await recent()
  await row('Mernda').click()
  await on('参考步速 4.5 公里/小时')
  assert.equal(await p.evaluate(() => window.meter.reads), 0)
  await paceMenu()
  assert.equal(await btn('这趟允许').count(), 0, 'demo never starts a real pace measurement')
  await click('这次不用')
  const second = await ctx.newPage()
  await second.goto(origin + '/?demo=1')
  await settings(second)
  assert.equal(
    await btn('删除本机平均步速', second).count(),
    0,
    'demo does not expose the personal pace store',
  )
  await click('关闭', second)
  assert.deepEqual(await p.evaluate(() => window.meter), { reads: 0, samples: 0, released: 0 })
  await recent()
  await row('58').click()
  await p.locator('h1').filter({ hasText: '08:55' }).waitFor()
  assert.match(await p.locator('.totals').innerText(), /步行 18 分钟/)
  await click('返回查询结果')
  await recent(second)
  await click('管理', second)
  await row('905', second).click()
  await click(/删除所选/, second)
  // A fresh bookmark in another tab invalidates a confirmation that is already on screen.
  await click('关闭')
  await recent()
  await click('管理')
  await click(/^保留 公交 905/)
  await second.locator('dialog .confirmBox').waitFor({ state: 'detached' })
  await second.locator('dialog [role=alert]').filter({ hasText: '状态已变化' }).waitFor()
  assert.equal(await row('905', second).getAttribute('aria-checked'), 'false')
  await click(/^取消保留 公交 905/)
  await btn(/^保留 公交 905/, second).waitFor()
  await click('关闭')
  await click('返回查询结果')
  await row('905', second).click()
  await click(/删除所选/, second)
  await click('确认删除', second)
  await p.locator('dialog').waitFor({ state: 'detached' })
  await second.close()
  await recent()
  assert.equal(await p.locator('dialog .recentRow').count(), 2)
  assert.match(await p.locator('.recentRow').first().innerText(), /电车 58/)
  await click('关闭')
  await simulate('晚点 6 分')
  await normal('预计 08:29 到站台 · 08:38 发车')
  await p.locator('.headline h1').filter({ hasText: '09:01' }).waitFor()
  const original = await p.locator('.journeyTimeline').textContent()
  await p.close()
  await ctx.setGeolocation({ latitude: -37.8051, longitude: 144.9631, accuracy: 8 })
  await ctx.grantPermissions(['geolocation'], { origin })
  await ctx.setOffline(true)
  const samples = []
  for (let i = 0; i < 5; i++) {
    p = await ctx.newPage()
    const start = performance.now()
    await p.goto(origin + '/?demo=1', { waitUntil: 'commit' })
    await normal('预计 08:29 到站台 · 08:38 发车')
    await p.locator('.recoveryLabel').waitFor()
    samples.push(Math.round(performance.now() - start))
    assert.equal(await p.locator('.journeyTimeline').textContent(), original)
    if (i < 4) await p.close()
  }
  await click('我的位置')
  await text('原路线未改变')
  await p.locator('.myDot').waitFor({ state: 'attached' })
  const shadows = await p
    .locator('.startTag i, .myDot')
    .evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).boxShadow))
  assert.equal(shadows.length, 2)
  assert.notEqual(shadows[0], shadows[1], 'saved origin and current position have distinct markers')
  assert.equal(await p.locator('.journeyTimeline').textContent(), original)
  await btn('关闭这趟提醒').waitFor()
  await p.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await p.locator('.myDot').waitFor({ state: 'detached' })
  assert.equal(await p.locator('.journeyTimeline').textContent(), original)
  assert.deepEqual(await p.evaluate(() => window.meter), { samples: 0, reads: 0, released: 0 })
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [390, 844],
    [768, 1024],
    [1440, 900],
  ]) {
    await p.setViewportSize({ width, height })
    await p.waitForTimeout(420)
    await p.locator('.scroll').evaluate((el) => (el.scrollTop = 0))
    await noOverflow()
    await verifySummary()
    if (width === 320) {
      await p.locator('.fullSteps > summary').click()
      await p.locator('.boardingTimes summary').click()
      await p.waitForFunction(() => {
        const details = document.querySelector('.boardingTimes')
        return (
          details.open &&
          details.getBoundingClientRect().bottom <=
            document.querySelector('.scroll').getBoundingClientRect().bottom + 1
        )
      })
      await p.locator('.boardingTimes summary').click()
      await p.locator('.fullSteps > summary').click()
    }
    const overlaps = await p.evaluate(() => {
      const intersects = (a, b) =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
      const rect = (s) => document.querySelector(s).getBoundingClientRect()
      return ['.startTag span', '.endTag span'].some((a) =>
        ['.modeTag', '.mapActionGroup', '.backMap', '.mapTools'].some((b) =>
          intersects(rect(a), rect(b)),
        ),
      )
    })
    assert.equal(overlaps, false, 'map labels clear essential controls at ' + width)
    await p.locator('.stopCue').first().click()
    await p.waitForTimeout(420)
    assert.equal(
      await p.evaluate(() => {
        const r = document.querySelector('.focusPoint b').getBoundingClientRect()
        const header = document.querySelector('.modeTag').getBoundingClientRect()
        const pin = document.querySelector('.focusPoint i').getBoundingClientRect()
        const map = document.querySelector('.mapRegion').getBoundingClientRect()
        return (
          r.left >= map.left &&
          r.right <= map.right &&
          r.top > header.bottom &&
          r.height < 80 &&
          r.bottom < pin.top &&
          Math.abs(pin.left + pin.width / 2 - map.left - map.width / 2) < 4
        )
      }),
      true,
      'the boarding label is readable and remains centered after the mobile sheet moves at ' + width,
    )
    await click('查看整条路线')
    if (width < 760) await click('返回行程')
    await click('返回查询结果')
    await noOverflow()
    await click('关闭')
  }
  await recent()
  await click('管理')
  await p.getByRole('combobox', { name: '清理方式' }).selectOption('manual')
  await text('直到你手动删除')
  await click('全选未保留')
  await click(/删除所选/)
  await click('确认删除')
  await p.locator('dialog .recentRow').last().waitFor()
  assert.equal(await p.locator('dialog .recentRow').count(), 1)
  await click('管理')
  await row('58').click()
  await click(/删除所选/)
  await text('这会同时关闭该趟提醒')
  await click('确认删除')
  await text('还没有最近行程')
  await p.reload()
  await row('58').waitFor()
  await click('关闭')
  await recent()
  await text('还没有最近行程')
  await click('管理')
  assert.equal(await p.getByRole('combobox', { name: '清理方式' }).inputValue(), 'manual')
  assert.deepEqual(unexpected, [])
  assert.deepEqual(errors, [])
  console.log(
    'PASS demo: mobile, small screen, desktop, settings-only preferences, visible alighting, single-tap history, delay, cancellation, no consent, 2 tabs, history, offline after moving, no route requests',
  )
  console.log(
    'Offline new tab navigation to recovered route and status in ms:',
    samples.join(', '),
    'median',
    samples.slice().sort((a, b) => a - b)[2],
    'bell width',
    size.width,
  )
  await ctx.close()
  await checkRecovery(zh, origin)
  await checkRouting(zh, origin)
  await checkHome(zh, origin)
  await checkUpgrade(zh, origin)
  await checkPlaces(zh, origin)
} finally {
  try {
    await Promise.all([browser?.close(), server?.close()])
  } finally {
    assert.equal(dirname(await realpath(fixtures)), tmp)
    await rm(fixtures, { recursive: true, force: true, maxRetries: 3 })
  }
}
