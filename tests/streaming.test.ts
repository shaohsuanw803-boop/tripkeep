import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { WebSocket, WebSocketServer } from 'ws'
import { gateway } from '../server/gateway.ts'
import { featuresPath } from '../src/cloudContract.ts'
import { maxFrame, maxAudioBytes } from '../src/streamContract.ts'

const protocol = 'tripkeep.speech.v1'
async function setup(t: TestContext, provider = 'qianwen-cn') {
  const vendor = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(vendor, 'listening')
  const v = vendor.address()
  if (!v || typeof v === 'string') throw Error('local vendor')
  const server = createServer()
  let calls = 0
  const usage: unknown[] = []
  const handle = gateway(
    { TRIPKEEP_AI_PROVIDER: provider, TRIPKEEP_AI_KEY: 'fixture' },
    undefined,
    fetch,
    {
      server,
      connect: () => {
        calls++
        return new WebSocket('ws://127.0.0.1:' + v.port)
      },
      onUsage: (u: unknown) => usage.push(u),
    },
  )
  server.on('request', (req, res) => handle(req, res, () => res.end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const a = server.address()
  if (!a || typeof a === 'string') throw Error('local app')
  const origin = 'http://127.0.0.1:' + a.port
  const sockets = new Set<WebSocket>()
  const open = (from: string | null = origin, sub = protocol, query = '') => {
    const ws = new WebSocket(origin.replace('http', 'ws') + '/api/tripkeep/speech' + query, sub, {
      ...(from ? { origin: from } : {}),
      handshakeTimeout: 1200,
    })
    ws.on('error', () => {})
    sockets.add(ws)
    return ws
  }
  t.after(() => {
    for (const s of sockets) s.terminate()
    for (const s of vendor.clients) s.terminate()
    vendor.close()
    server.closeAllConnections()
    server.close()
  })
  const features = await (await fetch(origin + featuresPath)).json()
  return { features, open, vendor, usage, calls: () => calls }
}
async function pair(t: TestContext) {
  const s = await setup(t)
  assert.equal(s.features.speech, 'qianwen-cn')
  assert.equal(s.calls(), 0)
  const connected = once(s.vendor, 'connection')
  const c = s.open()
  await once(c, 'open')
  const [up] = (await connected) as [WebSocket]
  const [first] = await once(up, 'message')
  const packet = JSON.parse(String(first))
  const reply = (event: string, payload: unknown = {}) =>
    up.send(JSON.stringify({ header: { task_id: packet.header.task_id, event }, payload }))
  const sentence = (text: string, end = false) =>
    reply('result-generated', { output: { sentence: { text, sentence_end: end } } })
  return { ...s, c, up, packet, reply, sentence }
}
const read = async (ws: WebSocket) => JSON.parse(String((await once(ws, 'message'))[0]))
test(
  'speech requires the exact local origin, protocol and Beijing account',
  { timeout: 5000 },
  async (t) => {
    const s = await setup(t)
    await Promise.all(
      [
        s.open(null),
        s.open('https://elsewhere.invalid'),
        s.open(undefined, 'other'),
        s.open(undefined, protocol, '?key=anything'),
      ].map(async (ws) => {
        const opened = await new Promise<boolean>((r) => {
          ws.on('open', () => r(true))
          ws.on('error', () => r(false))
        })
        assert.equal(opened, false)
      }),
    )
    assert.equal(s.calls(), 0)
    const other = await setup(t, 'qwen')
    assert.equal(other.features.speech, undefined)
    await once(other.open(), 'error')
    assert.equal(other.calls(), 0)
  },
)
test(
  'PCM is held until task-started, drafts are replaceable, one result and anonymous usage',
  { timeout: 5000 },
  async (t) => {
    const { packet, c, up, sentence, reply, usage } = await pair(t)
    assert.equal(packet.header.action, 'run-task')
    assert.equal(packet.payload.model, 'qwen-audio-3.1-asr-flash-streaming')
    assert.equal(packet.payload.parameters.format, 'pcm')
    assert.equal(packet.payload.parameters.sample_rate, 16000)
    assert.ok(packet.payload.parameters.vocabulary['Flinders Street'])
    assert.doesNotMatch(JSON.stringify(packet), /fixture|收藏|我的位置/)
    const pcm = Buffer.alloc(2048, 7)
    let count = 0
    up.on('message', () => count++)
    c.send(pcm)
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(count, 0)
    const raw = once(up, 'message')
    reply('task-started')
    assert.deepEqual((await raw)[0], pcm)
    const draft = read(c)
    sentence('去墨')
    assert.deepEqual(await draft, { type: 'partial', text: '去墨' })
    const stop = read(up)
    const final = read(c)
    sentence('去墨大。', true)
    assert.equal((await stop).header.action, 'finish-task')
    assert.deepEqual(await final, { type: 'final', text: '去墨大。' })
    // A final sentence may be displayed before the accounting round trip.
    c.close()
    await once(c, 'close')
    reply('task-finished', {
      usage: { duration: 3, input_tokens: 65, output_tokens: 7, secret: 'never' },
    })
    await once(up, 'close')
    assert.deepEqual(usage, [{ duration: 3, input_tokens: 65, output_tokens: 7 }])
  },
)
test(
  'manual finish flushes the audio but never promotes a partial when the provider fails',
  { timeout: 5000 },
  async (t) => {
    const { c, up, reply, sentence } = await pair(t)
    const packet = once(up, 'message')
    c.send(Buffer.alloc(2048))
    reply('task-started')
    await packet
    const draft = read(c)
    sentence('从 Box Hill')
    assert.equal((await draft).type, 'partial')
    const end = read(up)
    c.send('finish')
    assert.equal((await end).header.action, 'finish-task')
    const error = read(c)
    reply('task-failed', { message: 'private upstream detail' })
    assert.deepEqual(await error, { type: 'error', code: 'unavailable' })
  },
)
test(
  'disconnect before provider is ready closes the provider with no replay',
  { timeout: 5000 },
  async (t) => {
    const { c, up, calls } = await pair(t)
    const closed = once(up, 'close')
    c.send(Buffer.alloc(2048))
    c.close()
    await closed
    assert.equal(calls(), 1)
  },
)
test(
  'one active speech session, malformed audio and arbitrary control frames stop locally',
  { timeout: 5000 },
  async (t) => {
    const { c, up, open, calls } = await pair(t)
    await once(open(), 'error')
    assert.equal(calls(), 1)
    const end = once(up, 'close')
    const problem = read(c)
    c.send('{"instructions":"use a different URL"}')
    assert.deepEqual(await problem, { type: 'error', code: 'invalid' })
    await end
  },
)
test('the bridge rejects partial PCM samples without waiting for ASR', { timeout: 5000 }, async (t) => {
  const { c, up } = await pair(t)
  const end = once(up, 'close')
  const problem = read(c)
  c.send(Buffer.alloc(3))
  assert.deepEqual(await problem, { type: 'error', code: 'invalid' })
  await end
})

test(
  'oversized frames close the browser stream without sending bytes upstream',
  { timeout: 5000 },
  async (t) => {
    const { c, up } = await pair(t)
    let forwarded = 0
    up.on('message', (_, binary) => {
      if (binary) forwarded++
    })
    const shut = once(up, 'close')
    const code = new Promise<number>((resolve) => c.once('close', resolve))
    c.send(Buffer.alloc(maxFrame + 2))
    assert.equal(await code, 1009)
    await shut
    assert.equal(forwarded, 0)
  },
)
test(
  'audio has a hard 12 second limit even when the browser does not stop',
  { timeout: 5000 },
  async (t) => {
    const { c, up, reply, sentence } = await pair(t)
    let forwarded = 0
    const stop = new Promise<string>((resolve) =>
      up.on('message', (raw, binary) => {
        if (binary) forwarded += Buffer.byteLength(raw as Buffer)
        else resolve(JSON.parse(String(raw)).header.action)
      }),
    )
    reply('task-started')
    for (let i = 0; i < maxAudioBytes; i += maxFrame)
      c.send(Buffer.alloc(Math.min(maxAudioBytes - i, maxFrame)))
    c.send(Buffer.alloc(512))
    assert.equal(await stop, 'finish-task')
    assert.equal(forwarded, maxAudioBytes)
    const final = read(c)
    sentence('Box Hill', true)
    assert.deepEqual(await final, { type: 'final', text: 'Box Hill' })
    reply('task-finished')
    await once(up, 'close')
    assert.equal(forwarded, maxAudioBytes)
  },
)
test('a result for another task cannot reach the rider', { timeout: 5000 }, async (t) => {
  const { c, up, reply } = await pair(t)
  reply('task-started')
  const problem = read(c)
  up.send(
    JSON.stringify({
      header: { event: 'result-generated', task_id: 'stale' },
      payload: { output: { sentence: { sentence_end: true, text: 'Wrong place' } } },
    }),
  )
  assert.deepEqual(await problem, { type: 'error', code: 'unavailable' })
})
