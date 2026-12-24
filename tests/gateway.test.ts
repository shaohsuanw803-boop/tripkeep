import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { gateway } from '../server/gateway.ts'
import { cloudPath, featuresPath, updatesPath } from '../src/cloudContract.ts'

test('the loopback bridge never accepts requests from other origins or caller-selected providers', async () => {
  const seen: string[] = []
  const run = gateway(
    { TRIPKEEP_AI_PROVIDER: 'glm', TRIPKEEP_AI_KEY: 'fixture' },
    undefined,
    async (url, init) => {
      seen.push(String(url))
      const body = JSON.parse(String(init?.body))
      assert.equal(body.messages[1].content, '帮我溜达到P0')
      return Response.json({
        choices: [
          { finish_reason: 'stop', message: { content: '{"intent":"walk","from":"-","to":"P0"}' } },
        ],
      })
    },
  )
  const server = createServer((req, res) =>
    run(req, res, () => {
      res.writeHead(404)
      res.end()
    }),
  )
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const a = server.address()
  if (!a || typeof a === 'string') throw new Error('loopback')
  const root = 'http://127.0.0.1:' + a.port
  const post = (input: unknown, origin = root, path = cloudPath) =>
    fetch(root + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin },
      body: JSON.stringify(input),
    })
  try {
    const cfg = await fetch(root + featuresPath)
    assert.deepEqual(await cfg.json(), { ai: 'glm', victoria: false })
    assert.match(cfg.headers.get('cache-control') ?? '', /no-store/)
    const body = { provider: 'glm', phrase: '帮我溜达到P0' }
    assert.equal((await post(body, 'https://elsewhere.invalid')).status, 403)
    assert.equal((await post({ ...body, url: 'https://elsewhere.invalid' })).status, 400)
    assert.equal((await post({ ...body, phrase: '18 Private Road' })).status, 400)
    assert.equal((await post({ ...body, provider: 'qwen' })).status, 400)
    assert.equal((await post({ rides: [] }, root, updatesPath)).status, 503)
    assert.equal(seen.length, 0)
    const output = await post(body)
    assert.equal(output.status, 200)
    assert.deepEqual(await output.json(), { intent: 'walk', from: '-', to: 'P0' })
    assert.equal(seen.length, 1)
    assert.equal((await post(body)).status, 429)
    assert.equal(seen.length, 1)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
test('without an explicit key no cloud calls are made', async () => {
  let called = false
  const middleware = gateway({}, undefined, async () => {
    called = true
    throw new Error('never')
  })
  const server = createServer((req, res) => middleware(req, res, () => res.end()))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const a = server.address()
  if (!a || typeof a === 'string') throw new Error('loopback')
  const root = 'http://127.0.0.1:' + a.port
  try {
    const r = await fetch(root + cloudPath, {
      method: 'POST',
      headers: { origin: root, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'glm', phrase: '帮我溜达到P0' }),
    })
    assert.equal(r.status, 503)
    assert.equal(called, false)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
