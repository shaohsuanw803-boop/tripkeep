import assert from 'node:assert/strict'

// Older scenarios cover the Chinese interface. Keep their actual UI flows,
// using a real language preference inside each disposable context.
export const chineseBrowser = (browser) => ({
  async newContext(options) {
    const context = await browser.newContext(options)
    await context.addInitScript(() => {
      if (location.hostname === '127.0.0.1' && !location.pathname.startsWith('/api/'))
        localStorage.setItem('tripkeep.language', 'zh')
    })
    return context
  },
})

export async function checkEnglish(browser, origin) {
  const context = await browser.newContext({
    viewport: { width: 360, height: 800 },
    locale: 'en-AU',
    timezoneId: 'Australia/Melbourne',
    serviceWorkers: 'block',
  })
  const calls = [],
    errors = []
  let pendingReply = false
  const masked = []
  await context.route('**/*', (route) => {
    const req = route.request(),
      u = new URL(req.url())
    if (u.origin === origin && req.method() === 'GET') {
      if (u.pathname === '/api/tripkeep/features')
        return route.fulfill({ json: { ai: 'qianwen-cn', speech: 'qianwen-cn', victoria: false } })
      return route.continue()
    }
    if (
      pendingReply &&
      u.origin === origin &&
      req.method() === 'POST' &&
      u.pathname === '/api/tripkeep/interpret'
    ) {
      pendingReply = false
      masked.push(req.postDataJSON()?.phrase)
      return route.fulfill({ json: { intent: 'go', from: 'P0', to: 'P1' } })
    }
    if (u.origin === origin || u.hostname.includes('transitous')) calls.push(u.pathname)
    return route.abort()
  })
  try {
    const p = await context.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(8000)
    const button = (name) => p.getByRole('button', { name, exact: true })
    const sw = (name) => p.getByRole('switch', { name, exact: true })
    const field = (name) => p.getByRole('textbox', { name, exact: true })
    const open = async (text) => {
      await p.goto(origin + '/?view=map')
      await button('Ask Tripkeep').click()
      const box = field('Ask about a route')
      await box.fill(text)
      await box.press('Enter')
    }
    await p.goto(origin + '/?view=settings')
    await sw('Bilingual voice input').waitFor()
    assert.equal(await p.locator('html').getAttribute('lang'), 'en-AU')
    assert.equal(await sw('Bilingual voice input').getAttribute('aria-checked'), 'false')
    await sw('Use AI for unclear requests').click()
    assert.equal(await sw('Bilingual voice input').getAttribute('aria-checked'), 'false')
    await sw('Bilingual voice input').click()
    assert.equal(await sw('Bilingual voice input').getAttribute('aria-checked'), 'true')
    await p.goto(origin + '/?view=settings')
    await sw('Bilingual voice input').waitFor()
    for (const name of ['Use AI for unclear requests', 'Bilingual voice input']) {
      assert.equal(await sw(name).getAttribute('aria-checked'), 'false')
    }
    await sw('Use AI for unclear requests').click()
    await button('Close').click()
    await button('Ask Tripkeep').click()
    pendingReply = true
    const question = field('Ask about a route')
    // Discovery stays local even when the optional cloud fallback is enabled.
    await question.fill('the most popular bitch in')
    await question.press('Enter')
    await p.locator('.ideaTitle').filter({ hasText: 'St Kilda Beach' }).waitFor()
    assert.deepEqual(masked, [])
    assert.deepEqual(calls, [])
    assert.equal(await field('Destination').count(), 0)
    await question.fill('从 Southern Cross 坐 tram 去墨大')
    await question.press('Enter')
    await button('Check places').waitFor()
    assert.deepEqual(masked, ['从 P0 坐 tram 去P1'])
    assert.equal(
      await p.locator('.miniIsland h3').innerText(),
      'Southern Cross → University of Melbourne',
    )
    await button('Check places').click()
    await p.locator('.pairPreview').waitFor()
    await p.goto(origin + '/?view=settings')
    await p.getByRole('combobox', { name: 'Language' }).selectOption('zh')
    await p.locator('html[lang="zh-CN"]').waitFor()
    await button('主菜单').click()
    await button('设置与隐私').click()
    await p.getByRole('combobox', { name: '语言' }).selectOption('en')
    await p.locator('html[lang="en-AU"]').waitFor()
    await button('Main menu').click()
    await button('Saved places').click()
    await button('School').click()
    await p.getByText('The University of Melbourne', { exact: true }).last().click()
    await button('Save place').click()
    await p.locator('.listItem').filter({ hasText: 'School' }).first().waitFor()
    await open('From Box Hill to RMIT')
    await p.locator('.placeCandidate').first().waitFor()
    assert.equal(await field('Destination').inputValue(), 'From Box Hill to RMIT')
    assert.ok((await p.locator('.placeCandidate').count()) >= 3)
    await open('I want to walk to Melbourne Central')
    await p.locator('.placeCandidate').first().click()
    assert.deepEqual(calls, [], 'Voice and the first choice never request a plan')
    const outbound0 = p.waitForRequest((r) => new URL(r.url()).pathname === '/api/v6/plan')
    await p.locator('.quickList .placeRow').filter({ hasText: 'School' }).first().click()
    assert.equal(new URL((await outbound0).url()).searchParams.get('directModes'), 'WALK')
    await p.locator('.transportTabs [aria-pressed="true"]').waitFor()
    assert.equal((await p.locator('.transportTabs [aria-pressed="true"]').innerText()).trim(), 'Walk')
    await open('我想walk去Melbourne Central.')
    await p.locator('.placeCandidate').first().click()
    const outbound1 = p.waitForRequest((r) => new URL(r.url()).pathname === '/api/v6/plan')
    await p.locator('.quickList .placeRow').filter({ hasText: 'School' }).first().click()
    assert.equal(new URL((await outbound1).url()).searchParams.get('directModes'), 'WALK')
    await p.locator('.transportTabs [aria-pressed="true"]').waitFor()
    assert.equal((await p.locator('.transportTabs [aria-pressed="true"]').innerText()).trim(), 'Walk')
    await p.goto(origin + '/?demo=1')
    await p.locator('.routeRow').nth(1).click()
    await p.getByText('1 change', { exact: true }).first().waitFor()
    await button('Ask about this trip').click()
    for (const [q, answer] of [
      ['Where do I change?', /Get off at Melbourne Central Station/],
      ['Which platform?', /Stop 8/],
      ['How long is the final walk?', /Final walk · about 2 min/],
    ]) {
      const f = field('Ask about this trip')
      await f.fill(q)
      await f.press('Enter')
      await p.locator('.answerCard h3').filter({ hasText: answer }).waitFor()
      assert.doesNotMatch(await p.locator('.answerCard').innerText(), /[\u4e00-\u9fff]/)
    }
    assert.doesNotMatch(await p.locator('.answerCard').innerText(), / m, Based|the Train/)
    const q = field('Ask about this trip')
    await q.fill('Is there a direct service?')
    await q.press('Enter')
    await p
      .locator('.agentAnswer h3')
      .filter({ hasText: /58.*Direct/ })
      .waitFor()
    await button('Choose this trip').waitFor()
    assert.doesNotMatch(await p.locator('.agentAnswer').innerText(), /[\u4e00-\u9fff]/)
    await p.setViewportSize({ width: 320, height: 568 })
    await p.goto(origin + '/?demo=1&view=wait')
    await p.locator('.waitOpen').click({ timeout: 17000 })
    const card = p.locator('.waitAnswer')
    const change = button('Switch to Tram 72')
    await change.waitFor()
    const copy = await card.innerText()
    for (const wanted of [
      'Melbourne Central',
      'Melbourne University',
      'Stop 8',
      'Stop 1',
      '4 stops',
      '08:49',
      '08:58',
    ])
      assert.ok(copy.includes(wanted), wanted + ' in ' + copy)
    assert.doesNotMatch(copy, /[\u4e00-\u9fff]/)
    assert.ok(await card.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await card.locator('summary[aria-label="Ride 4 stops · Show stops"]').waitFor()
    const safeLayout = await card.evaluate((el) => {
      const summary = el.querySelector('summary').getBoundingClientRect()
      const depart = el.querySelector('.rideDeparture').getBoundingClientRect()
      const actions = [...el.querySelectorAll('.rideAction')]
      return (
        depart.right <= summary.left &&
        actions.every(
          (a) =>
            a.scrollWidth <= a.clientWidth + 1 &&
            a.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(a).lineHeight)) + 1,
        )
      )
    })
    assert.ok(safeLayout, 'Board, Get off and the departure should fit without overlapping')
    await card.locator('summary').click()
    assert.equal(await card.locator('ol li').count(), 3)
    await card.locator('summary').click()
    await change.click()
    await button('Original trip').waitFor()
    assert.match(await p.locator('.originalLink').innerText(), /Alerts paused/)
    await button('Original trip').click()
    await p.locator('.waitOpen').waitFor()
    assert.deepEqual(
      calls,
      ['/api/v6/plan', '/api/v6/plan'],
      'Only the two confirmed School picks send coordinates',
    )
    assert.deepEqual(errors, [])
    console.log(
      'PASS English: consent, language switching, favourites, mixed speech commands, campus choices, Q&A, direct option, same-stop alternative and return',
    )
  } finally {
    await context.close()
  }
}
