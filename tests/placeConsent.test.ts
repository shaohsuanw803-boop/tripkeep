import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { openDB } from 'idb'
import { databaseName } from '../src/scope.ts'
import { demoResults } from '../src/demo.ts'
import * as repo from '../src/store.ts'

// Each tab opens its own connection to the same in-memory test database.
const other: typeof repo = await import(new URL('../src/store.ts?recent', import.meta.url).href)
const place = { name: 'Example Point', lat: -37.8155, lon: 144.9633, detail: 'private detail' }
const at = Date.UTC(2026, 11, 22, 3)
const day = 86_400_000
const recentKey = 'config-recent-favorites'
const choices = async (now = at) => (await other.library(now)).recentIds
async function stored() {
  const db = await openDB(databaseName)
  try {
    return await db.get('state', recentKey)
  } finally {
    db.close()
  }
}

afterEach(async () => {
  await repo.clearTrips()
  await repo.forgetAverage()
  const db = await openDB(databaseName)
  await db.clear('state')
  db.close()
})

test('recent ranking starts off and never backfills from favorites or saved journeys', async () => {
  const f = await repo.saveFavorite('实验室', place)
  const initial = await repo.library(at)
  assert.equal(initial.recentEnabled, false)
  assert.deepEqual(initial.recentIds, [])
  await other.confirmFavorite(f.id, at)
  assert.equal(await stored(), undefined)
  await repo.remember(demoResults()[0].journey, [], at)
  await other.setRecentEnabled(true)
  await repo.saveFavorite('图书馆', place)
  const lib = await repo.library(at)
  assert.equal(lib.recentEnabled, true)
  assert.deepEqual(lib.recentIds, [])
})

test('only confirmed IDs and timestamps persist, with the most recent confirmation first', async () => {
  const a = await repo.saveFavorite('实验室', place)
  const b = await repo.saveFavorite('图书馆', place)
  await repo.setRecentEnabled(true)
  await repo.confirmFavorite(a.id, at)
  await other.confirmFavorite(b.id, at)
  assert.deepEqual(await choices(), [b.id, a.id])
  await repo.confirmFavorite(a.id, at + 1, a)
  await other.setRecentEnabled(true)
  await other.confirmFavorite('unknown', at + 2)
  await other.confirmFavorite(b.id, NaN)
  assert.deepEqual(await choices(at + 2), [a.id, b.id])
  assert.deepEqual(JSON.parse(await stored()), {
    enabled: true,
    entries: [
      { id: a.id, at: at + 1 },
      { id: b.id, at },
    ],
  })
})

test('the 30-day boundary removes entries on disk and a confirmation restarts only its own clock', async () => {
  const a = await repo.saveFavorite('实验室', place)
  const b = await repo.saveFavorite('公司', place)
  await repo.setRecentEnabled(true)
  await repo.confirmFavorite(a.id, at)
  await repo.confirmFavorite(b.id, at + day)
  await repo.confirmFavorite(b.id, at + 29 * day)
  assert.deepEqual(await choices(at + 30 * day - 1), [b.id, a.id])
  assert.deepEqual(await choices(at + 30 * day), [b.id])
  assert.ok(!(await stored()).includes(a.id))
  assert.deepEqual(await choices(at + 59 * day), [])
  assert.deepEqual(JSON.parse(await stored()), { enabled: true, entries: [] })
})

test('two tabs keep at most twenty different active favorites even for out-of-order writes', async () => {
  const ids: string[] = []
  for (let i = 0; i < 22; i++) ids.push((await repo.saveFavorite('教室' + i, place)).id)
  await repo.setRecentEnabled(true)
  await Promise.all(ids.map((id, i) => (i % 2 ? repo : other).confirmFavorite(id, at + i)))
  await other.confirmFavorite(ids[0], at - 1)
  assert.equal(JSON.parse(await stored()).entries.length, 20)
  assert.deepEqual(await choices(at + 22), ids.slice(2).reverse())
})

test('revocation wins a race with a stale confirmation and re-enabling starts empty', async () => {
  const f = await repo.saveFavorite('实验室', place)
  await repo.setRecentEnabled(true)
  await repo.confirmFavorite(f.id, at)
  await Promise.all([other.setRecentEnabled(false), repo.confirmFavorite(f.id, at + 1, f)])
  await repo.confirmFavorite(f.id, at + 2)
  assert.equal(await stored(), undefined)
  assert.equal((await repo.library(at + 2)).recentEnabled, false)
  await repo.setRecentEnabled(true)
  assert.deepEqual(await choices(at + 3), [])
})

test('renaming, moving and deleting erase the affected record before any reload', async () => {
  const f = await repo.saveFavorite('实验室', place)
  const b = await repo.saveFavorite('图书馆', place)
  await repo.setRecentEnabled(true)
  await repo.confirmFavorite(b.id, at)
  await repo.confirmFavorite(f.id, at + 1)
  await assert.rejects(other.saveFavorite(b.label, place, f), /已存在/)
  await other.saveFavorite(f.label, place, f)
  assert.deepEqual(await choices(at + 1), [f.id, b.id])
  const renamed = await other.saveFavorite('办公室', place, f)
  assert.ok(!(await stored()).includes(f.id))
  await repo.confirmFavorite(f.id, at + 2, f)
  assert.deepEqual(await choices(at + 2), [b.id])
  await repo.confirmFavorite(renamed.id, at + 3, renamed)
  assert.deepEqual(await choices(at + 3), [f.id, b.id])
  const moved = await other.saveFavorite(renamed.label, { ...place, lat: -37.83 }, renamed)
  assert.ok(!(await stored()).includes(f.id))
  await repo.confirmFavorite(renamed.id, at + 4, renamed)
  assert.deepEqual(await choices(at + 4), [b.id])
  await repo.confirmFavorite(moved.id, at + 5, moved)
  await other.deleteFavorite(moved)
  assert.ok(!(await stored()).includes(f.id))
  await other.saveFavorite(moved.label, moved.point)
  await repo.confirmFavorite(f.id, at + 6)
  assert.deepEqual(await choices(at + 6), [b.id])
})

test('consent, trip retention, reminders and pace stay independent', async (t) => {
  const f = await repo.saveFavorite('实验室', place)
  const j = demoResults()[0].journey
  await repo.remember(j, [], at)
  await repo.follow(j.id)
  await repo.setAverage(1.53)
  const before = await repo.library(at)
  const transactions = t.mock.method(IDBDatabase.prototype, 'transaction')
  await repo.setRecentEnabled(true)
  await other.confirmFavorite(f.id, at)
  await repo.setRecentEnabled(false)
  assert.ok(transactions.mock.calls.every((call) => String(call.arguments[0]) === 'state'))
  transactions.mock.restore()
  assert.deepEqual(await other.library(at), before)
  await repo.setRecentEnabled(true)
  await repo.confirmFavorite(f.id, at)
  await other.clearTrips()
  assert.deepEqual(await choices(), [f.id])
  assert.equal(await repo.readAverage(), 1.53)
  assert.deepEqual((await repo.library(at)).favorites, [f])
})

test('malformed consent cannot opt in and stale entries cannot prevent trip recovery', async () => {
  const f = await repo.saveFavorite('实验室', place)
  const j = demoResults()[0].journey
  await repo.remember(j, [], at)
  const db = await openDB(databaseName)
  try {
    for (const bad of ['{', 'true', '{"enabled":"true","entries":[]}', '{"enabled":true}']) {
      await db.put('state', bad, recentKey)
      await repo.confirmFavorite(f.id, at)
      const lib = await other.library(at)
      assert.equal(lib.recentEnabled, false)
      assert.deepEqual(lib.recentIds, [])
      assert.deepEqual(lib.selected, j)
    }
    const entries = [
      null,
      { id: 'unknown', at },
      { id: f.id, at: at + day },
      { id: f.id, at: '0' },
      { id: f.id, at, text: 'private input' },
      { id: f.id, at: at - 1000 },
    ]
    await db.put('state', JSON.stringify({ enabled: true, entries }), recentKey)
    assert.deepEqual(await choices(), [f.id])
    assert.deepEqual(JSON.parse(await stored()), { enabled: true, entries: [{ id: f.id, at }] })
  } finally {
    db.close()
  }
})

test('a stale confirmation racing an edit cannot promote the new location', async () => {
  const old = await repo.saveFavorite('实验室', place)
  await repo.setRecentEnabled(true)
  const [moved] = await Promise.all([
    other.saveFavorite(old.label, { ...place, lon: 144.988 }, old),
    repo.confirmFavorite(old.id, at, old),
  ])
  assert.deepEqual(await choices(), [])
  await other.confirmFavorite(moved.id, at + 1, moved)
  assert.deepEqual(await choices(at + 1), [moved.id])
})

test('the passenger workspace never reads or erases the demo workspace ranking', async () => {
  const db = await openDB('tripkeep-showcase', 1, {
    upgrade(database) {
      database.createObjectStore('state')
    },
  })
  const demo = JSON.stringify({ enabled: true, entries: [{ id: 'demo', at }] })
  try {
    await db.put('state', demo, recentKey)
    const initial = await repo.library(at)
    assert.equal(initial.recentEnabled, false)
    assert.deepEqual(initial.recentIds, [])
    await repo.setRecentEnabled(true)
    await repo.confirmFavorite('demo', at)
    assert.deepEqual(await choices(), [])
    await other.setRecentEnabled(false)
    assert.equal(await db.get('state', recentKey), demo)
  } finally {
    db.close()
  }
})
