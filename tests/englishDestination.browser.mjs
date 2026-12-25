import assert from 'node:assert/strict'

export async function checkEnglishDestinations(browser, origin) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'en-AU',
    timezoneId: 'Australia/Melbourne',
    serviceWorkers: 'block',
  })
  context.setDefaultTimeout(12000)
  const calls = [],
    issues = []
  try {
    await context.addInitScript(() => {
      window.gpsCount = 0
      Object.defineProperty(navigator.geolocation, 'getCurrentPosition', {
        value: () => {
          window.gpsCount++
        },
      })
      class LocalPack {
        onaudiostart = null
        static async available() {
          return 'available'
        }
        get processLocally() {
          return true
        }
        set processLocally(value) {}
        start() {
          if (!window.testPermission)
            return queueMicrotask(() => this.onerror?.({ error: 'not-allowed' }))
          this.onstart?.()
          window.testAudioStart = () => this.onaudiostart?.()
          window.testFinal = () =>
            this.onresult?.({
              results: [
                Object.assign([{ transcript: 'take me to Melbourne Central' }], { isFinal: true }),
              ],
              resultIndex: 0,
            })
        }
        abort() {}
      }
      Object.defineProperty(window, 'SpeechRecognition', { value: LocalPack })
    })
    await context.route('**/*', (route) => {
      const u = new URL(route.request().url())
      if (u.origin === origin && !u.pathname.startsWith('/api/')) return route.continue()
      if (u.pathname === '/api/tripkeep/features') return route.fulfill({ json: { victoria: false } })
      if (u.pathname.startsWith('/api/') || u.pathname.includes('geocode'))
        calls.push([u.pathname, u.searchParams.get('directModes')])
      return route.abort()
    })
    const p = await context.newPage()
    p.on('pageerror', (e) => issues.push(e.message))
    const btn = (name) => p.getByRole('button', { name, exact: true })
    const input = (name) => p.getByRole('textbox', { name, exact: true })
    const box = input('Ask about a route')
    const start = input('Start'),
      dest = input('Destination'),
      offer = p.locator('.miniIsland .catPick')
    const send = async (text) => {
      if (!(await box.isVisible())) await btn('Ask Tripkeep').click()
      await box.fill(text)
      await box.press('Enter')
    }
    const target = 'i wanna go to flinderstreeeet'
    const street = btn('Find an address on Flinders Street')
    await p.goto(origin + '/?view=map&lang=en')
    await btn('Ask Tripkeep').click()
    await p.locator('.miniIsland .voiceAction').click()
    await p.locator('.voiceStatus').filter({ hasText: 'Microphone blocked' }).waitFor()
    await p.evaluate(() => {
      window.testPermission = true
    })
    await p.locator('.miniIsland .voiceAction').click()
    const status = p.locator('.voiceStatus')
    await status.filter({ hasText: 'Waiting for microphone access' }).waitFor()
    assert.doesNotMatch(await status.innerText(), /Listening/)
    await p.evaluate(() => window.testAudioStart())
    await status.filter({ hasText: 'Listening' }).waitFor()
    await p.evaluate(() => window.testFinal())
    await offer.filter({ hasText: 'Melbourne Central Station' }).waitFor()
    await send(target)
    await offer.waitFor()
    assert.equal(await box.inputValue(), target)
    assert.equal(await offer.locator('b').innerText(), 'Flinders Street Station')
    await street.waitFor()
    assert.equal(await dest.count(), 0)
    assert.deepEqual(calls, [])
    await p.setViewportSize({ width: 320, height: 568 })
    assert.ok(await offer.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await offer.click()
    await p.locator('input[aria-label="Start"]:focus').waitFor()
    assert.equal(await dest.inputValue(), 'Flinders Street Station')
    assert.equal(await start.inputValue(), '')
    assert.equal(await p.evaluate(() => window.gpsCount), 0)
    await send('i wanna go to Flinders Street')
    await street.click()
    await p.waitForFunction(() => {
      const e = document.querySelector('input[aria-label="Destination"]')
      return (
        document.activeElement === e &&
        e.value === 'Flinders Street' &&
        e.selectionStart === 0 &&
        e.selectionEnd === 0
      )
    })
    const numberPrompt = p.getByText('Enter a street number', { exact: true })
    await numberPrompt.waitFor()
    assert.equal(
      await p
        .locator('.instantText strong')
        .filter({ hasText: /^Flinders Street Station$/ })
        .count(),
      0,
    )
    await p.keyboard.type('241')
    assert.equal(await dest.inputValue(), '241 Flinders Street')
    assert.equal(await numberPrompt.count(), 0)
    await p.keyboard.press('Space')
    assert.equal(await dest.inputValue(), '241 Flinders Street')
    await p.keyboard.press('Backspace')
    assert.equal(await dest.inputValue(), '24 Flinders Street')
    // A fast worker can reply before the sheet has resized and shifted the
    // map centre. The distance refresh must not flash an empty list.
    await p.evaluate(() => {
      window.lostBank = false
      let visible = false
      window.bankMonitor = new MutationObserver(() => {
        const first = document.querySelector('.instantPlace .instantText strong')?.textContent
        if (first === 'Southbank') visible = true
        else if (visible && !first) window.lostBank = true
      })
      window.bankMonitor.observe(document.body, { subtree: true, childList: true })
    })
    await send('I want to go to south bank')
    await offer.first().filter({ hasText: 'Southbank' }).waitFor()
    assert.equal(await dest.inputValue(), '24 Flinders Street')
    await btn('Close').click()
    await dest.fill('south bank')
    const locality = p.getByRole('option').first()
    await locality.filter({ hasText: 'Southbank' }).waitFor()
    assert.match(await locality.innerText(), /3006/)
    assert.equal(await dest.inputValue(), 'south bank')
    await p.waitForTimeout(240)
    assert.equal(
      await p.evaluate(() => {
        window.bankMonitor.disconnect()
        return window.lostBank
      }),
      false,
    )
    await send('i wanna go to dogland')
    const docklands = offer.first().filter({ hasText: 'Docklands' })
    await docklands.waitFor()
    assert.equal(await dest.inputValue(), 'south bank')
    await docklands.click()
    assert.equal(await dest.inputValue(), 'Docklands')
    await btn('Clear destination').click()
    await p.setViewportSize({ width: 1240, height: 808 })
    await btn('Walk').click()
    await start.fill('Queen Victoria Market')
    await p.getByRole('option').filter({ hasText: 'Queen Victoria Market' }).first().click()
    await send(target)
    await offer.waitFor()
    await box.fill('cancel')
    assert.equal(await offer.count(), 0)
    await send("don't go to Flinders Street")
    assert.equal(await offer.count(), 0)
    assert.equal(await start.inputValue(), 'Queen Victoria Market')
    await send(target)
    await offer.waitFor()
    assert.deepEqual(calls, [])
    const sent = p.waitForRequest((r) => new URL(r.url()).pathname === '/api/v6/plan')
    await offer.click()
    await sent
    await p.locator('.roadProblem').first().waitFor()
    assert.deepEqual(calls, [['/api/v6/plan', 'WALK']])
    assert.equal(await p.evaluate(() => window.gpsCount), 0)
    assert.deepEqual(issues, [])
    console.log(
      'PASS English cat: local typo, street number, mic denial, correction edit, origin and Walk, one request, no GPS',
    )
  } finally {
    await context.close()
  }
}
