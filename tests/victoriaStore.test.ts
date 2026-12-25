import { newConnections } from '../server/connections.ts'
import { windowsVictoriaStore, type VictoriaStore } from '../server/victoriaStore.ts'
import test from 'node:test'
import { mkdtempSync, readFileSync, readdirSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import bindings from 'gtfs-realtime-bindings'

const example = 'fixture-local-test-only'
const connect = { action: 'connect', service: 'victoria', key: example }
const signal = new AbortController().signal
function response() {
  const message = bindings.transit_realtime.FeedMessage
  const body = message
    .encode(
      message.create({
        header: { gtfsRealtimeVersion: '2.0', timestamp: Math.floor(Date.now() / 1000) },
        entity: [
          {
            id: 'tram',
            tripUpdate: { trip: { tripId: 'tram-example-58' }, stopTimeUpdate: [{ stopId: '1' }] },
          },
        ],
      }),
    )
    .finish()
  return new Response(Uint8Array.from(body))
}
function vault() {
  let value: string | undefined
  return {
    read: () => value,
    save: (key: string) => {
      value = key
    },
    forget: () => {
      value = undefined
    },
  }
}
test('Victoria sessions only persist after opt-in and a verified tram response', async () => {
  const storage = vault()
  const start = (request: typeof fetch) => newConnections({}, undefined, request, storage)
  const session = start(async () => response())
  assert.equal(session.state().victoria, false)
  assert.equal((await session.change(connect, signal)).status, 200)
  assert.equal(storage.read(), undefined)
  const declined = start(async () => new Response(null, { status: 403 }))
  assert.equal((await declined.change({ ...connect, remember: true }, signal)).status, 403)
  assert.equal(storage.read(), undefined)
  const invalid = start(async () => new Response('not a feed'))
  assert.equal((await invalid.change({ ...connect, remember: true }, signal)).status, 502)
  assert.equal(storage.read(), undefined)
  const opted = start(async () => response())
  const accepted = await opted.change({ ...connect, remember: true }, signal)
  assert.equal(accepted.status, 200)
  assert.ok(!JSON.stringify(accepted).includes(example))
  assert.equal(storage.read(), example)
  let calls = 0
  const reopened = start(async (url, init) => {
    calls++
    assert.equal(new URL(String(url)).hostname, 'api.opendata.transport.vic.gov.au')
    assert.equal(new Headers(init?.headers).get('KeyID'), example)
    return response()
  })
  assert.ok(reopened.state().rememberedVictoria)
  assert.ok(reopened.state().victoria)
  assert.ok(!JSON.stringify(reopened.state()).includes(example))
  assert.equal(calls, 0)
  assert.equal((await reopened.change({ action: 'check', service: 'victoria' }, signal)).status, 200)
  assert.equal(calls, 1)
  assert.equal(
    (await reopened.change({ action: 'disconnect', service: 'victoria' }, signal)).status,
    200,
  )
  assert.equal(storage.read(), undefined)
  assert.equal(start(async () => response()).state().victoria, false)
})
test('No model keys, extra properties, silent saves or unsafe fallback in the vault', async () => {
  const broken: VictoriaStore = {
    read: () => {
      throw Error(example)
    },
    save: () => {
      throw Error(example)
    },
    forget: () => {
      throw Error(example)
    },
  }
  const s = newConnections({}, undefined, async () => response(), broken)
  assert.equal(s.state().unreadableVictoria, true)
  for (const bad of [
    { ...connect, service: 'qianwen-cn', remember: true },
    { ...connect, remember: 1 },
    { ...connect, remember: true, url: 'other' },
  ]) {
    assert.equal((await s.change(bad, signal)).status, 400)
  }
  const r = await s.change({ ...connect, remember: true }, signal)
  assert.equal(r.status, 200)
  assert.ok(!JSON.stringify(r).includes(example))
  assert.equal(s.state().victoria, true)
  assert.equal(s.state().rememberedVictoria, false)
  const blocked = newConnections({}, undefined, async () => response(), {
    ...broken,
    read: () => example,
  })
  assert.equal((await blocked.change({ service: 'victoria', action: 'disconnect' }, signal)).status, 500)
  assert.ok(blocked.state().victoria)
  const disabled = newConnections({}, undefined, async () => response())
  assert.equal((await disabled.change({ ...connect, remember: true }, signal)).status, 400)
})
test(
  'Windows account protection survives a fresh store and removes the encrypted file',
  { skip: process.platform !== 'win32' },
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'tripkeep-victoria-'))
    const s = windowsVictoriaStore(dir)!
    try {
      assert.equal(s.read(), undefined)
      s.save(example)
      const files = readdirSync(dir)
      assert.equal(files.length, 1)
      const bytes = readFileSync(join(dir, files[0]), 'utf8')
      assert.ok(!bytes.includes(example))
      assert.ok(!bytes.includes(Buffer.from(example).toString('base64')))
      assert.equal(windowsVictoriaStore(dir)!.read(), example)
    } finally {
      s.forget()
      assert.equal(s.read(), undefined)
      rmdirSync(dir)
    }
  },
)
