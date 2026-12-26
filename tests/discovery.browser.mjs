import assert from 'node:assert/strict'

export async function checkDiscovery(browser, origin) {
  const c = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'en-AU',
    serviceWorkers: 'block',
    timezoneId: 'Australia/Melbourne',
  })
  c.setDefaultTimeout(11000)
  const calls = [],
    issues = []
  try {
    await c.addInitScript(() => {
      window.geoCalls = 0
      for (const key of ['getCurrentPosition', 'watchPosition'])
        Object.defineProperty(navigator.geolocation, key, { value: () => ++window.geoCalls })
      class LocalVoice {
        onaudiostart = null
        static async available() {
          return 'available'
        }
        get processLocally() {
          return true
        }
        set processLocally(v) {}
        start() {
          this.onstart?.()
          this.onaudiostart?.()
          window.finalVoice = (transcript) =>
            this.onresult?.({
              results: [Object.assign([{ transcript }], { isFinal: true })],
              resultIndex: 0,
            })
        }
        abort() {}
      }
      Object.defineProperty(window, 'SpeechRecognition', { value: LocalVoice })
    })
    await c.route('**/*', (route) => {
      const u = new URL(route.request().url())
      if (u.origin === origin && !u.pathname.startsWith('/api/')) return route.continue()
      if (u.pathname === '/api/tripkeep/features') return route.fulfill({ json: { victoria: false } })
      if (u.pathname.startsWith('/api/') || u.pathname.includes('geocode'))
        calls.push([u.pathname, u.searchParams.get('directModes')])
      return route.abort()
    })
    const p = await c.newPage()
    p.on('pageerror', (e) => issues.push(e.message))
    const btn = (name) => p.getByRole('button', { name, exact: true })
    const field = (name) => p.getByRole('textbox', { name, exact: true })
    const box = field('Ask about a route'),
      dest = field('Destination'),
      start = field('Start')
    const card = p.locator('.miniIsland .ideaCard'),
      title = card.locator('.ideaTitle')
    async function send(text, name) {
      if (!(await box.isVisible())) await btn('Ask Tripkeep').click()
      await box.fill(text)
      await box.press('Enter')
      if (name) await title.filter({ hasText: name }).waitFor()
    }
    const url = origin + '/?view=map&lang=en'
    await p.goto(url)
    await btn('Ask Tripkeep').click()
    await p.locator('.miniIsland .voiceAction').click()
    await p.locator('.voiceStatus').filter({ hasText: 'Listening' }).waitFor()
    await p.evaluate(() => window.finalVoice('the most popular bitch in'))
    await title.filter({ hasText: 'St Kilda Beach' }).waitFor()
    assert.equal(await box.inputValue(), 'the most popular beach in')
    assert.match(await card.innerText(), /sunset/)
    assert.doesNotMatch(await card.innerText(), /most popular|#1|bitch|ranked/i)
    assert.equal(await dest.count(), 0)
    await btn('Another pick').click()
    assert.equal(await title.innerText(), 'Dendy Street Beach')
    await send('how about a quieter one?', 'Sandridge Beach')
    await send('for photos?', 'Dendy Street Beach')
    await send('推荐墨尔本适合野餐的beach', 'Elwood Beach')
    await send('Which beach should I visit?', 'St Kilda Beach')
    await send('In Melbourne, what is the most popular beach?', 'St Kilda Beach')
    await send('Recommend the best baech', 'St Kilda Beach')
    await send('take me to the best beach in Melbourne', 'St Kilda Beach')
    await btn('About St Kilda Beach').click()
    await p.locator('dialog.branchSheet #branchName').filter({ hasText: 'St Kilda Beach' }).waitFor()
    await p.keyboard.press('Escape')
    await p.locator('dialog.branchSheet').waitFor({ state: 'detached' })
    await title.waitFor()
    await p.setViewportSize({ width: 320, height: 568 })
    assert.ok(
      await card.evaluate(
        (e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().bottom <= innerHeight,
      ),
    )
    await send('recommend a café in Carlton')
    await title.waitFor()
    assert.match(await card.innerText(), /Carlton/i)
    // The suburb must come from the address, even if the guide only talks about food.
    assert.match(await card.locator('.ideaName small').innerText(), /Carlton/i)
    await btn('Another pick').click()
    assert.match(await card.locator('.ideaName small').innerText(), /Carlton/i)
    await send('beach near me')
    await card.filter({ hasText: 'Straight line from map centre' }).waitFor()
    await send('best beach in Sydney')
    await p.locator('.miniIsland .guideNotice').filter({ hasText: 'No matching' }).waitFor()
    await send('Most popular beach in Melbourne', 'St Kilda Beach')
    await send('Is the beach busy right now?')
    await p.locator('.miniIsland .guideNotice').filter({ hasText: 'live crowd' }).waitFor()
    await send('recommend something fun')
    await p.locator('.miniIsland .guideNotice').filter({ hasText: 'museum' }).waitFor()
    await send('the moon is made of cheese')
    await p.locator('.miniIsland .guideNotice').filter({ hasText: 'Which place' }).waitFor()
    assert.equal(await dest.count(), 0)
    for (const name of ['Queen Victoria Market', 'Marvel Stadium']) {
      await send('Take me to ' + name)
      await p.locator('.miniIsland .catPick b').first().filter({ hasText: name }).waitFor()
      assert.equal(await dest.count(), 0)
    }
    await send('take me to 241 Flinders Street')
    await p.locator('.miniIsland .catPick').filter({ hasText: 'Check address' }).waitFor()
    assert.equal(await dest.count(), 0)
    // Twelve typed cases in three languages. Each follow-up has the same starting card.
    const notice = p.locator('.miniIsland .guideNotice')
    const cases = [
      [
        'Which beach should I visit?',
        'A quieter one?',
        'No more beach recommendations, please',
        'Take me there',
      ],
      ['墨尔本哪个海滩最受欢迎？', '有安静点的吗', '别再推荐海滩了', '带我去那里'],
      ['推荐墨尔本最好的 beach', '有安静一点的 beach 吗', '别再推荐 beach 了', '就去这个 beach'],
    ]
    for (const [ask, refine, stop, choose] of cases) {
      await p.goto(url)
      await send(ask, 'St Kilda Beach')
      assert.equal(await dest.count(), 0)
      await send(refine, 'Sandridge Beach')
      assert.equal(await dest.count(), 0)
      await send(stop)
      await notice.filter({ hasText: 'Suggestions stopped' }).waitFor()
      assert.equal(await title.count(), 0)
      await send('Take me there')
      await notice.filter({ hasText: 'Which place do you mean?' }).waitFor()
      assert.equal(await dest.count(), 0)
      await send('What is the best quiet beach?', 'Sandridge Beach')
      await send(choose)
      await p.locator('input[aria-label="Start"]:focus').waitFor()
      assert.equal(await dest.inputValue(), 'Sandridge Beach')
      assert.equal(await start.inputValue(), '')
    }
    assert.deepEqual(calls, [])
    console.log('PASS Cat: 12/12 ask, refine, stop, choose turns and all 3 stale-reference controls')
    await p.goto(url)
    await send('a quiet beach', 'Sandridge Beach')
    await send('take me there')
    await p.locator('input[aria-label="Start"]:focus').waitFor()
    assert.equal(await dest.inputValue(), 'Sandridge Beach')
    assert.equal(await start.inputValue(), '')
    await send('popular beach', 'St Kilda Beach')
    await btn('Another pick').click()
    await btn('Close').click()
    assert.equal(await dest.inputValue(), 'Sandridge Beach')
    await btn('Clear destination').click()
    await p.setViewportSize({ width: 1240, height: 819 })
    await btn('Walk').click()
    await start.fill('Queen Victoria Market')
    await p.getByRole('option').filter({ hasText: 'Queen Victoria Market' }).first().click()
    await dest.fill('24 Flinders Street')
    await send('the most popular beach in Melbourne', 'St Kilda Beach')
    assert.equal(await start.inputValue(), 'Queen Victoria Market')
    assert.equal(await dest.inputValue(), '24 Flinders Street')
    await send('想去刚刚提过的那个呀')
    await notice.filter({ hasText: 'Which place?' }).waitFor()
    assert.equal(await dest.inputValue(), '24 Flinders Street')
    for (const ambiguous of [
      '就去这个 beach',
      '就去这个地方',
      '就去这个 beach 谢谢',
      'Take me to this beach, no transfers',
      '就去刚才推荐的那个 beach',
    ]) {
      await send('recommend a café', 'Seven Seeds')
      await send(ambiguous)
      await notice.filter({ hasText: 'Which place do you mean?' }).waitFor()
      assert.equal(await dest.inputValue(), '24 Flinders Street')
    }
    for (const stop of ['Thanks, no more beach recommendations, please', '请你别再推荐 beach 了']) {
      await send('a quiet beach', 'Sandridge Beach')
      await send(stop)
      await notice.filter({ hasText: 'Suggestions stopped' }).waitFor()
      assert.equal(await title.count(), 0)
      assert.equal(await dest.inputValue(), '24 Flinders Street')
    }
    await send('popular beach', 'St Kilda Beach')
    await send('Is this beach quiet?')
    await notice.filter({ hasText: 'live crowd levels' }).waitFor()
    assert.equal(await title.count(), 0)
    assert.equal(await dest.inputValue(), '24 Flinders Street')
    await send('a quiet beach', 'Sandridge Beach')
    await send('No more beach recommendations, please')
    await notice.filter({ hasText: 'Suggestions stopped' }).waitFor()
    assert.equal(await start.inputValue(), 'Queen Victoria Market')
    await send('Take me to the beach you just recommended')
    await notice.filter({ hasText: 'Which place do you mean?' }).waitFor()
    await send('a beach for photos', 'Dendy Street Beach')
    assert.equal(await dest.inputValue(), '24 Flinders Street')
    assert.equal(await p.evaluate(() => window.geoCalls), 0)
    assert.deepEqual(calls, [])
    const plan = p.waitForRequest((r) => new URL(r.url()).pathname === '/api/v6/plan')
    await btn('Directions').click()
    await plan
    await p.locator('.roadProblem').first().waitFor()
    assert.deepEqual(calls, [['/api/v6/plan', 'WALK']])
    await p
      .locator('h3')
      .filter({ hasText: 'Queen Victoria Market → Dendy Street Beach' })
      .first()
      .waitFor()
    await p.goto(url)
    await send('popular beach', 'St Kilda Beach')
    await btn('About St Kilda Beach').click()
    await btn('Set start').click()
    assert.equal(await start.inputValue(), 'St Kilda Beach')
    assert.equal(await dest.inputValue(), '')
    await p.goto(origin + '/?demo=1&lang=en')
    await p.locator('.routeRow').nth(1).click()
    await btn('Ask about this trip').click()
    const trip = field('Ask about this trip')
    await trip.fill('Recommend a good beach')
    await trip.press('Enter')
    await title.filter({ hasText: 'St Kilda Beach' }).waitFor()
    const original = await p.locator('.journeyTimeline').textContent()
    await trip.fill('No more beach recommendations, please')
    await trip.press('Enter')
    await notice.filter({ hasText: 'Suggestions stopped' }).waitFor()
    await trip.fill('就去这个 beach')
    await trip.press('Enter')
    await notice.filter({ hasText: 'Which place do you mean?' }).waitFor()
    assert.equal(await p.locator('.journeyTimeline').textContent(), original)
    for (const question of [
      'Which stop do you recommend I get off the train at?',
      'Where do I change?',
    ]) {
      await trip.fill(question)
      await trip.press('Enter')
      await p.locator('.answerCard h3').filter({ hasText: 'Melbourne Central Station' }).waitFor()
      assert.equal(await p.locator('.journeyTimeline').textContent(), original)
    }
    assert.equal(await title.count(), 0)
    await p.goto(origin + '/?view=map&lang=zh')
    await btn('小途助手').click()
    await field('告诉小途').fill('推荐墨尔本最好的beach')
    await field('告诉小途').press('Enter')
    await title.filter({ hasText: 'St Kilda Beach' }).waitFor()
    await btn('换一个').click()
    assert.equal(await title.innerText(), 'Dendy Street Beach')
    assert.equal(await field('终点').count(), 0)
    assert.deepEqual(issues, [])
    console.log(
      'PASS Cat discovery: voice correction, follow-ups, details, no planner writes or GPS, explicit route, preserve Walk, trip Q&A',
    )
  } finally {
    await c.close()
  }
}
