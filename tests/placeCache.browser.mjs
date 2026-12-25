import assert from 'node:assert/strict'
export async function checkPlaceCache(browser, origin) {
  const c = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: 'Australia/Melbourne',
    locale: 'en-AU',
    serviceWorkers: 'allow',
  })
  c.setDefaultTimeout(12000)
  try {
    const open = async () => {
      const p = await c.newPage()
      await p.goto(origin + '/?view=map&lang=en', { waitUntil: 'domcontentloaded' })
      await p.waitForFunction(() => !!navigator.serviceWorker.controller)
      await p.getByRole('button', { name: 'Where to?', exact: true }).click()
      await p.getByRole('textbox', { name: 'Destination', exact: true }).fill('St Kilda Beach')
      await p
        .locator('.planner .aboutBranch')
        .and(p.getByRole('button', { name: /About St Kilda Beach/ }))
        .first()
        .waitFor()
      return p
    }
    const inspect = async (p) => {
      await p
        .locator('.planner .aboutBranch')
        .and(p.getByRole('button', { name: /About St Kilda Beach/ }))
        .first()
        .click()
      const dialog = p.getByRole('dialog', { name: 'St Kilda Beach' })
      await dialog.locator('.branchCredit').waitFor({ state: 'attached' })
      await p.waitForFunction(() => document.querySelector('.branchPhoto img')?.naturalWidth > 0)
      await dialog.getByRole('button', { name: 'What to see', exact: true }).click()
      await dialog.locator('.placeAnswer').waitFor()
      return dialog
    }
    const first = await open()
    const keys = await first.evaluate(() => caches.keys())
    assert.equal(keys.filter((k) => k.startsWith('tripkeep-place-')).length, 0)
    const firstCard = await inspect(first)
    const guide = await firstCard.locator('.placeAnswer').innerText()
    await first.waitForFunction(async () => {
      const stores = (await caches.keys()).filter((k) => k.startsWith('tripkeep-place-'))
      if (stores.length !== 2) return false
      for (const name of stores) if ((await (await caches.open(name)).keys()).length !== 1) return false
      return true
    })
    const stored = await first.evaluate(async () => {
      const requests = []
      for (const name of await caches.keys()) {
        const cache = await caches.open(name)
        for (const request of await cache.keys()) requests.push(request.url)
      }
      return requests
    })
    assert.ok(stored.every((k) => new URL(k).origin === origin && !k.includes('/api/')))
    assert.equal(stored.filter((k) => k.includes('melbourne-details-')).length, 1)
    assert.equal(stored.filter((k) => k.endsWith('.jpg')).length, 1)
    await first.close()
    await c.setOffline(true)
    const next = await open()
    const secondCard = await inspect(next)
    assert.equal(await secondCard.locator('.placeAnswer').innerText(), guide)
    await secondCard.getByRole('button', { name: 'Weather', exact: true }).click()
    await secondCard.getByText('Recent weather is unavailable.', { exact: false }).waitFor()
    assert.doesNotMatch(await secondCard.innerText(), /°C/)
    console.log(
      'PASS On-demand public venue details and one photo available offline after tab restart. No live service or stale weather cached.',
    )
  } finally {
    await c.close()
  }
}
