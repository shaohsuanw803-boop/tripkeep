import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { gateway } from '../server/gateway.ts'
import bindings from 'gtfs-realtime-bindings'
const feeds = bindings.transit_realtime

// Use a separate server and fresh profile. No external calls or credentials.
export async function checkConnections(browser) {
  let scenario = 'ok'
  const sent = [],
    problems = []
  let protectedToken,
    failSave = false
  const vault = {
    read: () => protectedToken,
    save: (token) => {
      if (failSave) throw Object.assign(new Error('DO-NOT-DISPLAY'), { code: 'EACCES' })
      protectedToken = token
    },
    forget: () => {
      protectedToken = undefined
    },
  }
  const start = () =>
    gateway(
      {},
      undefined,
      async (url, opts) => {
        const to = String(url)
        sent.push(to)
        if (to.includes('transport.vic.gov.au')) {
          const good = new Headers(opts.headers).get('KeyID') === 'sample-vic'
          if (!good) return new Response('denied', { status: 401 })
          const msg = feeds.FeedMessage.create({
            header: { gtfsRealtimeVersion: '2.0', timestamp: Math.floor(Date.now() / 1000) - 5 },
            entity: [{ id: '1', tripUpdate: { trip: { tripId: 'tram_sample' } } }],
          })
          return new Response(Uint8Array.from(feeds.FeedMessage.encode(msg).finish()))
        }
        if (scenario === 'overload')
          return Response.json(
            { error: { code: '1305', message: 'DO-NOT-DISPLAY' } },
            {
              status: 429,
              headers: { 'retry-after': '29' },
            },
          )
        if (scenario === 'region')
          return Response.json(
            { error: { code: 'InvalidApiKey', message: 'DO-NOT-DISPLAY' } },
            { status: 401 },
          )
        if (scenario === 'limit') return Response.json({ error: { code: 1302 } }, { status: 429 })
        return Response.json({
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify({ intent: 'go', from: 'P0', to: 'P1' }) },
            },
          ],
        })
      },
      undefined,
      vault,
    )
  let bridge = start()
  const cat = await readFile('public/green-cat.svg')
  const server = createServer((req, res) =>
    bridge(req, res, () => {
      if (req.url === '/green-cat.svg') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' })
        res.end(cat)
      } else {
        res.writeHead(404)
        res.end()
      }
    }),
  )
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const origin = 'http://127.0.0.1:' + server.address().port
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'zh-CN',
    serviceWorkers: 'block',
  })
  try {
    const p = await ctx.newPage()
    p.setDefaultTimeout(5000)
    p.on('pageerror', (e) => problems.push(e.message))
    p.on('request', (req) => {
      if (new URL(req.url()).origin !== origin) problems.push('External URL')
    })
    await p.goto(origin + '/api/tripkeep/connect?lang=zh')
    const vic = p.locator('#vic'),
      ai = p.locator('#ai')
    const input = (l) => l.locator('input[type="password"]')
    const verify = (l) => l.getByRole('button', { name: '验证连接' })
    const drop = (l) => l.getByRole('button', { name: '断开' })
    await vic.getByText('未连接').waitFor()
    assert.equal(await p.locator('input[type=password]').count(), 2)
    assert.equal(sent.length, 0)
    await input(vic).fill('sample-bad')
    await verify(vic).click()
    await vic.getByText(/密钥或权限不正确/).waitFor()
    assert.equal(await input(vic).inputValue(), '')
    await input(vic).fill('sample-vic')
    await input(vic).press('Enter')
    await vic.getByText(/1 条电车班次更新/).waitFor()
    assert.equal(await input(vic).inputValue(), '')
    assert.equal(protectedToken, undefined, 'a normal check is session-only')
    await input(ai).fill('sample-cn.test')
    await ai.locator('select').selectOption('glm')
    assert.equal(await input(ai).inputValue(), '')
    await ai.locator('select').selectOption('glm-cn')
    await input(ai).fill('sample-cn.test')
    await verify(ai).click()
    await ai.getByText(/已识别起点和终点/).waitFor()
    assert.equal(await input(ai).inputValue(), '')
    assert.deepEqual(await p.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0])
    assert.ok(!p.url().includes('sample-'))
    assert.equal(sent.length, 3)
    assert.match(sent[2], /^https:\/\/open\.bigmodel\.cn\//)
    await p.reload()
    await drop(ai).waitFor()
    await drop(vic).click()
    await verify(vic).waitFor()
    await drop(ai).click()
    await verify(ai).waitFor()
    assert.equal(sent.length, 3)
    assert.deepEqual(problems, [])
    const pick = ai.locator('select')
    await input(ai).fill('sk-ws-test.example-only')
    await verify(ai).click()
    await ai.getByText(/未发往智谱.*千问/).waitFor()
    assert.equal(await input(ai).inputValue(), '')
    assert.equal(sent.length, 3)
    await input(ai).fill('wrong-id-only')
    await verify(ai).click()
    await ai.getByText(/请复制含英文点号/).waitFor()
    assert.equal(sent.length, 3)
    scenario = 'overload'
    await input(ai).fill('sample-cn.test')
    await verify(ai).click()
    await ai.getByText(/智谱接口.*429.*1305/).waitFor()
    await ai.getByRole('button', { name: /秒后重试/ }).waitFor()
    assert.match(await ai.innerText(), /当前繁忙/)
    assert.doesNotMatch(await ai.innerText(), /DO-NOT-DISPLAY/)
    if (process.env.TRIPKEEP_TEST_SHOTS)
      await p.screenshot({ path: process.env.TRIPKEEP_TEST_SHOTS + '/code.png', fullPage: true })
    await input(ai).fill('do-not-carry-over.test')
    await pick.selectOption('qwen-cn')
    assert.equal(await input(ai).inputValue(), '')
    assert.equal(await verify(ai).isEnabled(), true)
    assert.match(await ai.innerText(), /按量计费/)
    assert.equal(await ai.locator('output').innerText(), '')
    assert.doesNotMatch(await ai.locator('#which').innerText(), /智谱|1305/)
    assert.match(await ai.locator('h2').innerText(), /千问/)
    scenario = 'region'
    await input(ai).fill('sk-fixture-qwen')
    await verify(ai).click()
    await ai.getByText(/阿里云百炼（北京）接口.*401.*InvalidApiKey/).waitFor()
    assert.equal(await input(ai).inputValue(), '')
    assert.doesNotMatch(await ai.innerText(), /DO-NOT-DISPLAY/)
    assert.ok(sent.at(-1).includes('dashscope.aliyuncs.com/'))
    scenario = 'ok'
    await pick.selectOption('qwen')
    const beforeBadPaste = sent.length
    for (const [example, expected] of [
      ['sk-sp-example-only', /套餐专用/],
      ['sk-cp-example-only', /前缀/],
      ['example-only.example-only', /以 sk- 开头/],
      ['sk-example-only...xxx', /遮罩/],
      ['example-only', /密钥编号/],
    ]) {
      await input(ai).fill(example)
      await verify(ai).click()
      await ai.getByText(expected).waitFor()
      assert.match(await ai.locator('output').innerText(), /未发往阿里云百炼（新加坡）/)
      assert.doesNotMatch(await ai.innerText(), /example-only/)
      assert.equal(await input(ai).inputValue(), '')
      assert.equal(sent.length, beforeBadPaste)
    }
    await input(ai).fill('sk-fixture-qwen-2')
    await verify(ai).click()
    await ai.getByText(/已识别起点和终点/).waitFor()
    assert.ok(sent.at(-1).includes('dashscope-intl.aliyuncs.com/'))
    await p.reload()
    await drop(ai).waitFor()
    assert.equal(await pick.inputValue(), 'qwen')
    assert.ok(await pick.isDisabled())
    await drop(ai).click()
    await verify(ai).waitFor()
    await pick.selectOption('glm')
    scenario = 'limit'
    for (let i = 0; i < 8; i++) {
      await input(ai).fill('test.fake')
      await verify(ai).click()
      await ai.getByText(/429.*1302/).waitFor()
      await verify(ai).waitFor()
    }
    const count = sent.length
    await input(ai).fill('test.fake')
    await verify(ai).click()
    await ai.getByText(/Tripkeep 本机.*未发往/).waitFor()
    assert.equal(sent.length, count)
    assert.ok(await ai.getByRole('button', { name: /秒后重试/ }).isDisabled())
    if (process.env.TRIPKEEP_TEST_SHOTS)
      await p.screenshot({ path: process.env.TRIPKEEP_TEST_SHOTS + '/local.png', fullPage: true })
    await pick.selectOption('qwen-cn')
    assert.ok(await verify(ai).isEnabled())
    await p.setViewportSize({ width: 320, height: 568 })
    assert.ok(await p.evaluate(() => document.body.scrollWidth <= window.innerWidth))
    if (process.env.TRIPKEEP_TEST_SHOTS)
      await p.screenshot({ path: process.env.TRIPKEEP_TEST_SHOTS + '/qwen.png', fullPage: true })
    assert.deepEqual(await p.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0])
    const before = sent.length
    scenario = 'ok'
    await input(ai).fill('do-not-carry-over')
    await p.goto(origin + '/api/tripkeep/connect?lang=zh#qianwen')
    await ai.getByRole('link', { name: /管理千问 API Key/ }).waitFor()
    assert.equal(await input(ai).inputValue(), '')
    assert.equal(await pick.inputValue(), 'qianwen-cn')
    assert.equal(
      await ai.locator('#which a').getAttribute('href'),
      'https://platform.qianwenai.com/home/api-keys',
    )
    assert.doesNotMatch(await ai.locator('#which').innerText(), /智谱|百炼/)
    assert.ok(await p.evaluate(() => document.body.scrollWidth <= window.innerWidth))
    await p.reload()
    await ai.getByRole('link', { name: /管理千问 API Key/ }).waitFor()
    assert.equal(await pick.inputValue(), 'qianwen-cn')
    assert.equal(sent.length, before)
    await input(ai).fill('sk-sp-example-only')
    await verify(ai).click()
    await ai.getByText(/未发往千问 AI 平台.*套餐专用/).waitFor()
    assert.equal(sent.length, before)
    assert.equal(await input(ai).inputValue(), '')
    await input(ai).fill('sk-ws-test.mask****only')
    await verify(ai).click()
    await ai.getByText(/未发往千问 AI 平台.*遮罩/).waitFor()
    assert.equal(await input(ai).inputValue(), '')
    assert.equal(sent.length, before)
    await input(ai).fill('sk-ws-test.example-only')
    await verify(ai).click()
    await ai
      .locator('output')
      .getByText(/已识别起点和终点|未发往/)
      .waitFor()
    assert.match(await ai.locator('output').innerText(), /已识别起点和终点/)
    assert.equal(await input(ai).inputValue(), '')
    assert.doesNotMatch(await ai.innerText(), /test\.example-only/)
    assert.deepEqual(sent.slice(before), [
      'https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions',
    ])
    await drop(ai).click()
    await verify(ai).waitFor()
    assert.deepEqual(await p.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0])
    assert.deepEqual(problems, [])
    // Check the English setup screen with isolated credentials and a mock upstream.
    const baseline = sent.length
    await p.goto(origin + '/api/tripkeep/connect#qianwen')
    await ai.getByRole('link', { name: /Manage Qianwen keys/ }).waitFor()
    assert.equal(await pick.inputValue(), 'qianwen-cn')
    assert.equal(await p.locator('html').getAttribute('lang'), 'en-AU')
    const submitEnglish = ai.getByRole('button', { name: 'Verify', exact: true })
    await input(ai).fill('sk-ws-test.mask****only')
    await submitEnglish.click()
    await ai
      .locator('output')
      .filter({ hasText: /asterisks/ })
      .waitFor()
    assert.equal(sent.length, baseline)
    await input(ai).fill('sk-ws-test.example-only')
    await submitEnglish.click()
    await ai
      .locator('output')
      .filter({ hasText: /Both locations recognised/ })
      .waitFor()
    assert.equal(sent.length, baseline + 1)
    assert.equal(await input(ai).inputValue(), '')
    assert.doesNotMatch(await p.locator('body').innerText(), /[\u4e00-\u9fff]|example-only/)
    await ai.getByRole('button', { name: 'Disconnect', exact: true }).click()
    await submitEnglish.waitFor()
    await pick.selectOption('glm-cn')
    scenario = 'overload'
    await input(ai).fill('sample-cn.test')
    await submitEnglish.click()
    await ai
      .locator('output')
      .filter({ hasText: /429.*1305/ })
      .waitFor()
    assert.doesNotMatch(await ai.innerText(), /[\u4e00-\u9fff]|DO-NOT-DISPLAY|sample-cn/)
    assert.deepEqual(problems, [])
    const remember = vic.getByRole('checkbox', { name: 'Remember on this Windows account' })
    await remember.waitFor()
    assert.equal(await remember.isChecked(), false)
    await remember.check()
    await input(vic).fill('sample-bad')
    await vic.getByRole('button', { name: 'Verify', exact: true }).click()
    await vic.locator('output').filter({ hasText: /401/ }).waitFor()
    assert.equal(protectedToken, undefined, 'a failed key is never saved')
    await remember.check()
    await input(vic).fill('sample-vic')
    await vic.getByRole('button', { name: 'Verify', exact: true }).click()
    await vic.getByText(/Saved with Windows protection/).waitFor()
    assert.equal(protectedToken, 'sample-vic')
    const verified = sent.length
    bridge = start()
    await p.reload()
    await vic.getByText(/Saved with Windows protection/).waitFor()
    assert.equal(sent.length, verified, 'no implicit provider call on restart')
    assert.deepEqual(await p.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0])
    assert.doesNotMatch(await p.locator('body').innerText(), /sample-vic|[\u4e00-\u9fff]/)
    await vic.getByRole('button', { name: 'Disconnect', exact: true }).click()
    await remember.waitFor()
    assert.equal(protectedToken, undefined)
    bridge = start()
    await p.reload()
    await remember.waitFor()
    assert.equal(await remember.isChecked(), false)
    assert.deepEqual(problems, [])
    const again = vic.getByRole('button', { name: 'Verify again', exact: true })
    const connect = vic.getByRole('button', { name: 'Verify', exact: true })
    const disconnect = vic.getByRole('button', { name: 'Disconnect', exact: true })
    const storage = vic.locator('#savedStatus')
    const verifyAndSave = async () => {
      const submission = p.waitForRequest(
        (req) => req.method() === 'POST' && new URL(req.url()).pathname === '/api/tripkeep/connect',
      )
      await again.click()
      const body = (await submission).postDataJSON()
      assert.equal(body.service, 'victoria')
      assert.equal(body.action, 'check')
      assert.equal(body.remember, true)
      assert.equal(typeof body.saveSession, 'string')
      assert.equal(Object.hasOwn(body, 'key'), false)
    }
    async function verifyAndWait() {
      const check = p.waitForResponse(
        (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/tripkeep/connect',
      )
      await again.click()
      assert.deepEqual((await check).request().postDataJSON(), { service: 'victoria', action: 'check' })
    }
    await input(vic).fill('sample-vic')
    await connect.click()
    await storage.filter({ hasText: /Session only.*Verify again/ }).waitFor()
    assert.equal(await remember.isEnabled(), true)
    await verifyAndWait()
    assert.equal(protectedToken, undefined, 'Verify again without opt-in stays session-only')
    await remember.check()
    failSave = true
    await verifyAndSave()
    await storage.filter({ hasText: /Session only.*permissions/ }).waitFor()
    assert.equal(protectedToken, undefined)
    await p.reload()
    await storage.filter({ hasText: /Session only.*permissions/ }).waitFor()
    assert.equal(await remember.isChecked(), false)
    assert.equal(await input(vic).isVisible(), false)
    assert.doesNotMatch(await vic.innerText(), /sample-vic|DO-NOT-DISPLAY|[\u4e00-\u9fff]/)
    failSave = false
    await remember.check()
    await verifyAndSave()
    await storage.filter({ hasText: /Saved with Windows protection/ }).waitFor()
    assert.equal(protectedToken, 'sample-vic')
    assert.equal(await remember.isVisible(), false)
    bridge = start()
    await p.reload()
    await storage.filter({ hasText: /Saved with Windows protection/ }).waitFor()
    await disconnect.click()
    await remember.waitFor()
    assert.equal(protectedToken, undefined)
    // A 3.0 server rereads the new form but only understands session-only rechecks.
    await p.route('**/api/tripkeep/connect/state', (r) =>
      r.fulfill({
        json: {
          setupVersion: 2,
          victoria: true,
          canRememberVictoria: true,
          rememberedVictoria: false,
        },
      }),
    )
    await p.route('**/api/tripkeep/connect', (r) =>
      r.request().method() === 'POST'
        ? r.fulfill({ json: { count: 1, at: Date.now(), fresh: true, remembered: false } })
        : r.continue(),
    )
    await p.reload()
    await storage.filter({ hasText: /Session only/ }).waitFor()
    assert.equal(await remember.isVisible(), false)
    await verifyAndWait()
    await vic
      .locator('output')
      .filter({ hasText: /Melbourne time/ })
      .waitFor()
    assert.equal(await remember.isVisible(), false)
    assert.doesNotMatch(await vic.innerText(), /[\u4e00-\u9fff]/)
    assert.deepEqual(problems, [])
    console.log(
      'PASS Victoria save on recheck, safe diagnostics after reload and original bridge fallback',
    )
    console.log('PASS Victoria opt-in, failed check, restart without network and permanent disconnect')
    console.log('PASS English connection form, local key checks and provider errors')
    console.log('PASS dotted workspace keys, local rejection of masked or misrouted keys, no key reuse')
    console.log(
      'PASS GLM 1305 vs 1302 vs local cooldown, Bailian regional keys, no reflection, no spillover',
    )
    console.log(
      'PASS session-only setup: guarded local form, wrong key handling, verified count, GLM region isolation, no external resources or persistence, independent disconnect',
    )
  } finally {
    await ctx.close()
    server.closeAllConnections()
    server.close()
  }
}
