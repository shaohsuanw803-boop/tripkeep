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
test('Victoria can remember a verified live session without resending a token or writing twice', async () => {
  const vault = new Map<string, string>()
  let writes = 0
  const storage: VictoriaStore = {
    read: () => vault.get('sample'),
    save: (token) => {
      writes++
      vault.set('sample', token)
    },
    forget: () => {
      vault.delete('sample')
    },
  }
  const start = () => newConnections({}, undefined, async () => response(), storage)
  const session = start()
  const verify = { service: 'victoria', action: 'check' }
  const stop = { service: 'victoria', action: 'disconnect' }
  const first = await session.change(connect, signal)
  const saveSession = session.state().victoriaSaveSession
  assert.ok(saveSession)
  assert.equal((first.body as { victoriaSaveSession?: string }).victoriaSaveSession, saveSession)
  assert.ok(!JSON.stringify(session.state()).includes(example))
  const optIn = { ...verify, remember: true, saveSession }
  for (const invalid of [
    { ...verify, remember: true },
    { ...optIn, saveSession: '' },
    { ...optIn, key: example },
    { ...optIn, service: 'glm-cn' },
    { ...optIn, action: 'disconnect' },
    { ...optIn, remember: false },
  ])
    assert.ok((await session.change(invalid, signal)).status >= 400)
  await session.change(verify, signal)
  assert.equal(writes, 0)
  const result = await session.change(optIn, signal)
  assert.equal(result.status, 200)
  assert.equal(session.state().rememberedVictoria, true)
  assert.equal(session.state().victoriaSaveSession, undefined)
  assert.equal(storage.read(), example)
  assert.ok(!JSON.stringify(result).includes(example))
  assert.equal((await session.change(verify, signal)).status, 200)
  assert.ok(start().state().rememberedVictoria)
  assert.equal(writes, 1)
  await session.change(stop, signal)
  assert.equal(storage.read(), undefined)
  await session.change({ ...connect, key: 'alternate-sample' }, signal)
  assert.equal(
    (await session.change(optIn, signal)).status,
    409,
    'an old tab cannot persist a different session',
  )
  assert.equal(writes, 1)
  assert.equal(storage.read(), undefined)
})

test('Failed Victoria persistence remains session-only and retry checks the encrypted value', async () => {
  let fail: 'throw' | 'discard' | 'ok' = 'throw'
  const storage = vault()
  const session = newConnections({}, undefined, async () => response(), {
    ...storage,
    save: (token) => {
      if (fail === 'throw') throw Error(example)
      if (fail === 'ok') storage.save(token)
    },
  })
  const verify = { service: 'victoria', action: 'check' }
  const attempted = await session.change({ ...connect, remember: true }, signal)
  assert.equal(attempted.status, 200)
  assert.ok(session.state().victoria)
  assert.equal(session.state().rememberedVictoria, false)
  assert.equal(session.state().victoriaSaveIssue, 'save')
  assert.ok(!JSON.stringify([attempted, session.state()]).includes(example))
  await session.change(verify, signal)
  assert.equal(session.state().victoriaSaveIssue, 'save')
  const retry = { ...verify, remember: true, saveSession: session.state().victoriaSaveSession }
  fail = 'discard'
  await session.change(retry, signal)
  assert.equal(session.state().victoriaSaveIssue, 'verify')
  assert.equal(session.state().rememberedVictoria, false)
  fail = 'ok'
  await session.change(retry, signal)
  assert.equal(session.state().rememberedVictoria, true)
  assert.equal(session.state().victoriaSaveIssue, undefined)
  storage.forget()
  await session.change(verify, signal)
  assert.equal(session.state().rememberedVictoria, false)
  assert.equal(session.state().victoriaSaveIssue, 'verify')
  assert.equal(storage.read(), undefined, 'a check never silently recreates a missing file')
})

test('Victoria does not overwrite or delete another session’s saved connection', async () => {
  const storage = vault()
  const instance = () => newConnections({}, undefined, async () => response(), storage)
  const one = instance(),
    two = instance()
  await one.change(connect, signal)
  await two.change({ ...connect, key: 'second-test', remember: true }, signal)
  const saveSession = one.state().victoriaSaveSession
  await one.change({ service: 'victoria', action: 'check', remember: true, saveSession }, signal)
  assert.equal(one.state().rememberedVictoria, false)
  assert.equal(one.state().victoriaSaveIssue, 'conflict')
  assert.equal(storage.read(), 'second-test')
  assert.equal((await one.change({ service: 'victoria', action: 'disconnect' }, signal)).status, 200)
  assert.equal(storage.read(), 'second-test')
  storage.save('replacement-test')
  await two.change({ service: 'victoria', action: 'disconnect' }, signal)
  assert.equal(storage.read(), 'replacement-test')
})

test(
  'Windows protection survives a fresh app instance and removes the encrypted file',
  { skip: process.platform !== 'win32' },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tripkeep-victoria-'))
    const s = windowsVictoriaStore(dir)!
    try {
      assert.equal(s.read(), undefined)
      const start = () =>
        newConnections({}, undefined, async () => response(), windowsVictoriaStore(dir))
      const first = start()
      assert.equal((await first.change(connect, signal)).status, 200)
      assert.equal(readdirSync(dir).length, 0)
      const saved = await first.change(
        {
          service: 'victoria',
          action: 'check',
          remember: true,
          saveSession: first.state().victoriaSaveSession,
        },
        signal,
      )
      assert.equal(saved.status, 200)
      assert.equal(first.state().rememberedVictoria, true)
      const files = readdirSync(dir)
      assert.equal(files.length, 1)
      const bytes = readFileSync(join(dir, files[0]), 'utf8')
      assert.ok(!bytes.includes(example))
      assert.ok(!bytes.includes(Buffer.from(example).toString('base64')))
      const second = start()
      assert.equal(second.state().rememberedVictoria, true)
      assert.ok(second.state().victoria)
      assert.equal(
        (await second.change({ service: 'victoria', action: 'disconnect' }, signal)).status,
        200,
      )
      assert.equal(readdirSync(dir).length, 0)
    } finally {
      s.forget()
      assert.equal(s.read(), undefined)
      rmdirSync(dir)
    }
  },
)
