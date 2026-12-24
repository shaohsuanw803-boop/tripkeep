import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import bindings from 'gtfs-realtime-bindings'
import { gateway } from '../server/gateway.ts'
import { cloudConfig } from '../server/intent.ts'

const rt = bindings.transit_realtime
const path = '/api/tripkeep/connect'
const state = '/api/tripkeep/features'
const code = 'demo-only-no-real-key.fixture'
function feed(age = 2) {
  const timestamp = Math.floor(Date.now() / 1000) - age
  const msg = rt.FeedMessage.create({
    header: { gtfsRealtimeVersion: '2.0', timestamp },
    entity: [
      {
        id: 'tram',
        tripUpdate: {
          trip: { tripId: 'testService' },
          stopTimeUpdate: [{ stopId: 'stop', departure: { time: timestamp + 100 } }],
        },
      },
      { id: 'deleted', isDeleted: true },
    ],
  })
  return new Response(Uint8Array.from(rt.FeedMessage.encode(msg).finish()))
}
function message(intent = 'go') {
  return Response.json({
    choices: [
      { finish_reason: 'stop', message: { content: JSON.stringify({ intent, from: 'P0', to: 'P1' }) } },
    ],
  })
}
async function local(t: test.TestContext, upstream: typeof fetch, env: Record<string, string> = {}) {
  const handle = gateway(env, undefined, upstream)
  const server = createServer((req, res) =>
    handle(req, res, () => {
      res.writeHead(404)
      res.end()
    }),
  )
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const a = server.address()
  if (!a || typeof a === 'string') throw new Error('loopback')
  const root = 'http://127.0.0.1:' + a.port
  const post = (body: unknown, origin = root, uri = path, ok = true) =>
    fetch(root + uri, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        origin,
        ...(ok ? { 'X-Tripkeep-Setup': '1' } : {}),
      },
      body: JSON.stringify(body),
    })
  return {
    get: async (uri = state) => fetch(root + uri),
    post,
    features: async () => (await fetch(root + state)).json(),
  }
}
test('BigModel and Z.ai have different hosts with a fixed free model', () => {
  const config = (id: string) => cloudConfig({ TRIPKEEP_AI_PROVIDER: id, TRIPKEEP_AI_KEY: code })
  assert.equal(config('glm-cn')?.url, 'https://open.bigmodel.cn/api/paas/v4/chat/completions')
  assert.equal(config('glm')?.url, 'https://api.z.ai/api/paas/v4/chat/completions')
  for (const id of ['glm-cn', 'glm']) assert.equal(config(id)?.model, 'glm-4.7-flash')
  assert.equal(config('other'), undefined)
})
test('setup page is isolated, no secrets in HTML, no writes across origins or unsigned forms', async (t) => {
  let calls = 0
  const { get, post, features } = await local(t, async () => {
    calls++
    return message()
  })
  const page = await get(path)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type') || '', /^text\/html/)
  assert.match(page.headers.get('content-security-policy') || '', /frame-ancestors 'none'/)
  assert.match(page.headers.get('cache-control') || '', /no-store/)
  const html = await page.text()
  assert.equal((html.match(/type="password"/g) || []).length, 2)
  assert.doesNotMatch(html, /localStorage|sessionStorage|indexedDB|demo-only-no-real-key/i)
  assert.match(html, /API tokens/)
  assert.match(html, /Connect services/)
  assert.match(html, /Standard API/)
  assert.match(html, /lang="en-AU"/)
  const chinese = await get(path + '?lang=zh')
  assert.equal(chinese.status, 200)
  assert.match(await chinese.text(), /模型标准 API/)
  const b = { action: 'connect', service: 'glm-cn', key: code }
  assert.equal((await post(b, 'https://unrelated.invalid')).status, 403)
  assert.equal((await post(b, undefined, path, false)).status, 403)
  assert.equal((await post({ ...b, url: 'https://unrelated.invalid' })).status, 400)
  assert.equal((await post({ ...b, service: 'not-allowed' })).status, 400)
  assert.equal((await post({ ...b, key: 'a\nb' })).status, 400)
  assert.equal((await post({ ...b, key: '' })).status, 400)
  assert.equal((await post({ ...b, key: code.repeat(100) })).status, 400)
  assert.equal(calls, 0)
  assert.deepEqual(await features(), { victoria: false })
})
test('real response types required before enabling both services, separate disconnects and no server echo', async (t) => {
  const calls: { url: string; init?: RequestInit }[] = []
  const { post, get, features } = await local(t, async (url, init) => {
    calls.push({ url: String(url), init })
    return String(url).includes('transport.vic.gov.au') ? feed() : message()
  })
  const vic = await post({ action: 'connect', service: 'victoria', key: code })
  assert.equal(vic.status, 200)
  const result = await vic.json()
  assert.equal(result.count, 1)
  assert.ok(result.fresh && result.at > 0)
  assert.deepEqual(await features(), { victoria: true })
  assert.equal(
    calls[0].url,
    'https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime/v1/tram/trip-updates',
  )
  assert.equal(new Headers(calls[0].init?.headers).get('KeyID'), code)
  const reply = await post({ action: 'connect', service: 'glm-cn', key: code + '-2' })
  assert.equal(reply.status, 200)
  assert.doesNotMatch(await reply.text(), new RegExp(code))
  const body = JSON.parse(String(calls[1].init?.body))
  assert.equal(calls[1].url, 'https://open.bigmodel.cn/api/paas/v4/chat/completions')
  assert.equal(new Headers(calls[1].init?.headers).get('Authorization'), 'Bearer ' + code + '-2')
  assert.equal(body.messages[1].content, '从 P0 去 P1')
  assert.equal(body.model, 'glm-4.7-flash')
  assert.equal(body.thinking.type, 'disabled')
  assert.equal(body.response_format.type, 'json_object')
  assert.deepEqual(await features(), { victoria: true, ai: 'glm-cn' })
  const inferred = await post(
    { provider: 'glm-cn', phrase: '从 P0 去 P1' },
    undefined,
    '/api/tripkeep/interpret',
  )
  assert.equal(inferred.status, 200)
  assert.equal((await inferred.json()).intent, 'go')
  assert.doesNotMatch(await (await get(path)).text(), new RegExp(code))
  assert.equal((await post({ action: 'disconnect', service: 'glm-cn' })).status, 200)
  assert.deepEqual(await features(), { victoria: true })
  assert.equal((await post({ action: 'disconnect', service: 'victoria' })).status, 200)
  assert.deepEqual(await features(), { victoria: false })
  assert.equal(calls.length, 3)
})
test('authentication failures, quota, invalid responses or wrong model answer never mark a service connected', async (t) => {
  for (const [service, response, status] of [
    ['victoria', new Response(code, { status: 401 }), 401],
    ['victoria', new Response('not protobuf'), 502],
    ['glm-cn', new Response(code, { status: 403 }), 403],
    ['glm', new Response(code, { status: 429 }), 429],
    ['glm', new Response('<html>success</html>'), 502],
    ['glm-cn', message('drive'), 502],
  ] as const) {
    let calls = 0
    const { post, features } = await local(t, async () => {
      calls++
      return response
    })
    const r = await post({ action: 'connect', service, key: code })
    assert.equal(r.status, status)
    assert.doesNotMatch(await r.text(), new RegExp(code))
    assert.deepEqual(await features(), { victoria: false })
    assert.equal(calls, 1)
  }
})
test('keep stale timestamps separate from live information, never fabricate updates', async (t) => {
  const { post } = await local(t, async () => feed(480))
  const r = await post({ action: 'connect', service: 'victoria', key: code })
  assert.equal(r.status, 200)
  assert.equal((await r.json()).fresh, false)
})
test('local settings are never returned or overwritten by a temporary connection', async (t) => {
  let calls = 0
  const { get, post, features } = await local(
    t,
    async () => {
      calls++
      return message()
    },
    { TRIPKEEP_AI_PROVIDER: 'glm', TRIPKEEP_AI_KEY: code },
  )
  assert.doesNotMatch(await (await get(path)).text(), new RegExp(code))
  assert.equal((await post({ action: 'connect', service: 'glm-cn', key: 'fixture' })).status, 409)
  assert.equal((await post({ action: 'disconnect', service: 'glm' })).status, 409)
  assert.equal(calls, 0)
  assert.deepEqual(await features(), { victoria: false, ai: 'glm' })
})

test('local guard excludes the network, counts per endpoint and reports Retry-After', async (t) => {
  let sent = 0
  const { post, get } = await local(t, async () => {
    sent++
    return Response.json({ error: { code: '1305', message: code } }, { status: 429 })
  })
  const req = { action: 'connect', service: 'glm-cn', key: code }
  for (const key of ['not-a-complete-id', 'id.', '.only-secret', 'id...masked']) {
    const bad = await post({ ...req, key })
    assert.equal(bad.status, 400)
    assert.deepEqual(await bad.json(), { error: 'incomplete', source: 'local' })
  }
  assert.equal(sent, 0)
  for (let i = 0; i < 8; i++) {
    const upstream = await (await post(req)).json()
    assert.equal(upstream.source, 'provider')
    assert.equal(upstream.code, '1305')
  }
  const blocked = await post(req)
  assert.equal(blocked.status, 429)
  const data = await blocked.json()
  assert.equal(data.source, 'local')
  assert.equal(data.error, 'quota')
  assert.ok(data.retryAfter >= 1 && data.retryAfter <= 60)
  assert.equal(blocked.headers.get('retry-after'), String(data.retryAfter))
  assert.equal(sent, 8)
  const state = await (await get(path + '/state')).json()
  assert.deepEqual(state.lastAIError, { service: 'glm-cn', status: 429, source: 'local' })
  await post({ ...req, service: 'victoria' })
  await post({ ...req, service: 'qwen-cn', key: 'sk-fixture-only' })
  assert.equal(sent, 10)
})

test('whitelisted upstream codes remain distinct, no response text or unknown code can leak', async (t) => {
  for (const [raw, expected, pattern] of [
    [1305, '1305', /繁忙/],
    ['1302', '1302', /速率/],
    [1308, '1308', /用量/],
    ['1113', '1113', /余额/],
    ['1315', '1315', /套餐/],
    ['__proto__', undefined, /未能确认/],
    [code, undefined, /未能确认/],
  ] as const) {
    const { post, get } = await local(t, async () =>
      Response.json(
        { error: { code: raw, message: code }, request_id: code },
        { status: 429, headers: { 'Retry-After': '19' } },
      ),
    )
    const r = await post({ action: 'connect', service: 'glm-cn', key: code })
    assert.equal(r.status, 429)
    assert.equal(r.headers.get('Retry-After'), '19')
    const data = await r.json()
    assert.equal(data.status, 429)
    assert.equal(data.source, 'provider')
    assert.equal(data.code, expected)
    assert.match(data.message, pattern)
    const state = await (await get(path + '/state')).json()
    assert.equal(state.lastAIError.code, expected)
    assert.ok(!JSON.stringify([data, state]).includes(code))
  }
  for (const badBody of [
    '<html>' + code,
    'not-json',
    JSON.stringify({ error: { code: 1302, message: 'a'.repeat(9000) } }),
  ]) {
    const { post } = await local(
      t,
      async () => new Response(badBody, { status: 429, headers: { 'Retry-After': 'unsafe' } }),
    )
    const res = await (await post({ action: 'connect', service: 'glm', key: code })).json()
    assert.equal(res.status, 429)
    assert.equal(res.source, 'provider')
    assert.equal(res.code, undefined)
    assert.equal(res.retryAfter, undefined)
    assert.ok(!JSON.stringify(res).includes(code))
  }
})

test('a dotted Qwen workspace key cannot be mistaken for a GLM key', async (t) => {
  let calls = 0
  const { post } = await local(t, async () => {
    calls++
    return message()
  })
  for (const service of ['glm-cn', 'glm']) {
    const r = await post({ action: 'connect', service, key: 'sk-ws-test.example-only' })
    assert.equal(r.status, 400)
    assert.deepEqual(await r.json(), { error: 'wrongProduct', source: 'local' })
    assert.equal(calls, 0)
  }
})

test('a workspace key with a dot reaches only the selected Qwen host with the dot intact', async (t) => {
  const key = 'sk-ws-test.example-only'
  for (const [service, host] of [
    ['qianwen-cn', 'cn-beijing.maas.qianwenaiapi.com'],
    ['qwen-cn', 'dashscope.aliyuncs.com'],
    ['qwen', 'dashscope-intl.aliyuncs.com'],
  ]) {
    let calls = 0
    const { post, get } = await local(t, async (url, init) => {
      calls++
      assert.equal(new URL(String(url)).hostname, host)
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + key)
      assert.ok(!String(init?.body).includes(key))
      return message()
    })
    const r = await post({ action: 'connect', service, key })
    assert.equal(r.status, 200)
    assert.equal(calls, 1)
    assert.ok(!(await r.text()).includes(key))
    assert.ok(!(await (await get(path + '/state')).text()).includes(key))
  }
})

test('masked keys, plans, wrong-provider input and the base URL never reach Qwen', async (t) => {
  let calls = 0
  const { post } = await local(t, async () => {
    calls++
    return message()
  })
  for (const key of [
    'sk-ws-test.mask****only',
    'sk-legacy****masked',
    'sk-ws-test...only',
    'sk-sp-test.example',
    'sk-cp-test.example',
    'sk-ws-',
    '123456',
    'not-qwen.fixture',
    'https://example.invalid',
  ]) {
    const r = await post({ action: 'connect', service: 'qianwen-cn', key })
    assert.equal(r.status, 400)
    assert.equal((await r.json()).source, 'local')
    assert.equal(calls, 0)
  }
})

test('Qianwen AI and Bailian keys use only the selected platform and region for probe, inference and check', async (t) => {
  for (const [service, domain] of [
    ['qianwen-cn', 'cn-beijing.maas.qianwenaiapi.com'],
    ['qwen-cn', 'dashscope.aliyuncs.com'],
    ['qwen', 'dashscope-intl.aliyuncs.com'],
  ] as const) {
    let sent = 0
    const { post, get, features } = await local(t, async (url, init) => {
      sent++
      assert.equal(String(url), 'https://' + domain + '/compatible-mode/v1/chat/completions')
      const body = JSON.parse(String(init?.body))
      assert.equal(body.model, 'qwen3.7-flash')
      assert.equal(body.enable_thinking, false)
      assert.equal(body.response_format.json_schema.strict, true)
      assert.equal(body.messages[1].content, '从 P0 去 P1')
      assert.equal(init?.redirect, 'error')
      if (sent === 1)
        return Response.json({ code: 'Throttling.RateQuota', message: code }, { status: 429 })
      return message()
    })
    const req = { action: 'connect', service, key: 'sk-fixture-bailian' }
    assert.equal((await post({ ...req, key: code })).status, 400)
    assert.equal((await post({ ...req, key: 'sk-sp-test-only' })).status, 400)
    assert.equal((await post({ ...req, url: 'https://example.invalid' })).status, 400)
    assert.equal((await post({ ...req, workspace: 'evil' })).status, 400)
    assert.equal(sent, 0)
    const fail = await (await post(req)).json()
    assert.equal(fail.code, 'Throttling.RateQuota')
    assert.match(fail.message, /速率/)
    assert.equal(sent, 1)
    assert.deepEqual(await features(), { victoria: false })
    assert.equal((await post(req)).status, 200)
    const state = await (await get(path + '/state')).json()
    assert.equal(state.setupVersion, 2)
    assert.equal(state.qianwenPlatform, true)
    assert.equal(state.lastAIError, undefined)
    assert.ok(!JSON.stringify(state).includes(req.key))
    assert.deepEqual(await features(), { victoria: false, ai: service })
    assert.equal((await post({ service, action: 'check' })).status, 200)
    const ask = '/api/tripkeep/interpret'
    const phrase = '从 P0 去 P1'
    assert.equal((await post({ provider: 'glm', phrase }, undefined, ask)).status, 400)
    assert.equal((await post({ provider: service, phrase }, undefined, ask)).status, 200)
    assert.equal(sent, 4)
    assert.equal((await post({ service, action: 'disconnect' })).status, 200)
    assert.deepEqual(await features(), { victoria: false })
  }
})

test('network failure, invalid inference, denied access and API overload have separate diagnostics', async (t) => {
  for (const [send, status, source] of [
    [
      async () => {
        throw new Error(code)
      },
      503,
      'network',
    ],
    [async () => message('drive'), 502, 'verify'],
    [
      async () => Response.json({ error: { code: 'InvalidApiKey', message: code } }, { status: 401 }),
      401,
      'provider',
    ],
    [
      async () =>
        Response.json({ error: { code: 'ServiceUnavailable', message: code } }, { status: 503 }),
      503,
      'provider',
    ],
  ] as const) {
    const { post, get } = await local(t, send)
    const r = await post({ action: 'connect', service: 'qwen-cn', key: 'sk-fixture-qwen' })
    assert.equal(r.status, status)
    const data = await r.json()
    assert.equal(data.source, source)
    if (status === 401) assert.match(data.message, /地域/)
    if (source === 'verify') assert.equal(data.status, 200)
    assert.ok(!JSON.stringify(data).includes(code))
    assert.ok(!(await (await get(path + '/state')).text()).includes(code))
  }
})
