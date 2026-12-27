import assert from 'node:assert/strict'
// UI, the saved original and the answer must all refer to the same service.
export async function checkPlatform(browser, origin) {
  for (const fault of ['none', 'read', 'clear']) await platformScenario(browser, origin, fault)
}

async function platformScenario(browser, origin, fault) {
  const ctx = await browser.newContext({
    viewport: { width: 375, height: 780 },
    locale: 'zh-CN',
    timezoneId: 'Australia/Melbourne',
  })
  ctx.setDefaultTimeout(6500)
  // Check the first observable detail, even when a later read would mask a flash.
  await ctx.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const summary = document.querySelector('.rideSummary')
      if (!summary) return
      window.firstPlatform = summary.querySelector('.platformName')?.textContent ?? ''
      observer.disconnect()
    })
    observer.observe(document, { childList: true, subtree: true, characterData: true })
  })
  const p = await ctx.newPage()
  const now = Date.now(),
    stamp = (n) => new Date(now + n * 60000).toISOString()
  let requests = 0,
    updates = 0
  const service = (track) => ({
    mode: 'RAIL',
    tripId: 'track-demo',
    routeShortName: 'Mernda',
    headsign: 'Mernda',
    from: {
      name: 'Southern Cross Station',
      stopId: 'A',
      lat: -37.81825,
      lon: 144.95254,
      scheduledTrack: '2',
      track,
      scheduledDeparture: stamp(12),
      departure: stamp(12),
      departureTimestampReason: 'PREDICTED',
    },
    to: {
      name: 'Melbourne Central Station',
      stopId: 'B',
      lat: -37.80994,
      lon: 144.9626,
      scheduledArrival: stamp(22),
      arrival: stamp(22),
      arrivalTimestampReason: 'PREDICTED',
    },
    scheduledStartTime: stamp(12),
    scheduledEndTime: stamp(22),
    startTime: stamp(12),
    endTime: stamp(22),
    realTime: true,
  })
  await ctx.route('https://**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.hostname !== 'api.transitous.org') return r.abort()
    if (u.pathname.endsWith('/plan')) {
      requests++
      return r.fulfill({ json: { itineraries: [{ transfers: 0, legs: [service('4')] }] } })
    }
    if (u.pathname.endsWith('/trip')) {
      updates++
      return r.fulfill({ json: { legs: [service(updates === 1 ? '6' : undefined)] } })
    }
    return r.abort()
  })
  const click = (name, scope = p) => scope.getByRole('button', { name, exact: true }).click()
  const header = p.locator('.rideSummary .platformName')
  async function answer() {
    await click('问这趟')
    const input = p.getByLabel('关于这趟行程的问题')
    await input.fill('Mernda 几号站台？')
    await input.press('Enter')
    const content = await p.locator('.answerCard').innerText()
    await click('关闭')
    return content
  }
  try {
    await p.goto(origin + '/?view=map')
    await click('搜索目的地')
    await click('The University of Melbourne', p.locator('.quickList'))
    await click('Southern Cross Station', p.locator('.quickList'))
    if (fault !== 'none') {
      await p.evaluate((kind) => {
        // Insert a competing clear or a single read failure between the
        // selection commit and the library read, without timers.
        const store = IDBObjectStore.prototype
        const put = store.put
        store.put = function (value, key) {
          const request = put.apply(this, arguments)
          if (this.name !== 'state' || key !== 'last') return request
          store.put = put
          if (kind === 'clear') {
            const tx = this.transaction.db.transaction(['plans', 'state'], 'readwrite')
            tx.objectStore('plans').clear()
            tx.objectStore('state').clear()
          } else {
            const get = store.get
            store.get = function (key) {
              if (this.name !== 'state' || key !== 'last') return get.apply(this, arguments)
              store.get = get
              window.failedRead = true
              throw new DOMException('read interrupted', 'UnknownError')
            }
          }
          return request
        }
      }, fault)
    }
    await p.locator('.routeRow').first().click()
    if (fault === 'clear') {
      await p.getByText('这趟行程已被清理', { exact: true }).waitFor()
      assert.equal(await p.evaluate(() => window.firstPlatform), undefined)
      assert.equal(await p.locator('.rideSummary').count(), 0)
      console.log('PASS platform selection respects a concurrent clear')
      return
    }
    await p.locator('.rideSummary').waitFor()
    assert.equal(await p.evaluate(() => window.firstPlatform), '改到 4 号站台（原 2 号站台）')
    if (fault === 'read') assert.equal(await p.evaluate(() => window.failedRead), true)
    assert.match(await header.innerText(), /4 号站台/)
    const before = await answer()
    assert.match(before, /4 号站台/)
    assert.match(before, /2 号站台/)
    await p.locator('.refreshBtn').click()
    await header.filter({ hasText: '6 号站台' }).waitFor()
    if (fault === 'read') {
      assert.match(await answer(), /6 号站台/)
      console.log('PASS new platform replaces a temporary answer after a failed read')
      return
    }
    await p.reload()
    await p.locator('.recoveryLabel').waitFor()
    assert.equal(await p.evaluate(() => window.firstPlatform), '改到 6 号站台（原 2 号站台）')
    assert.match(await header.innerText(), /6 号站台/)
    const after = await answer()
    assert.match(after, /6 号站台/)
    assert.match(after, /2 号站台/)
    await p.locator('.refreshBtn').click()
    await header.filter({ hasText: /核实|待确认/ }).waitFor()
    assert.match(await answer(), /核实|待确认/)
    assert.deepEqual([requests, updates], [1, 2], 'reading a platform does not replan or refresh')
    console.log('PASS platforms: scheduled 2, reported 4, confirmed 6, reopen, update without platform')
  } finally {
    await ctx.close()
  }
}
