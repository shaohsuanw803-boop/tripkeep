import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { choicesWithEvidence } from '../src/candidates.ts'
import { rank, defaultPreference } from '../src/ranking.ts'
import { evaluateBatch } from '../src/agent.ts'
import { openDB } from 'idb'
import {
  clearTrips,
  follow,
  forgetAverage,
  library,
  readAverage,
  remember,
  restore,
  setAverage,
  updateTrip,
  wasNewAlert,
} from '../src/store.ts'
import type { Change, Journey } from '../src/types.ts'

// A second instance opens its own connection to the same in-memory IndexedDB.
const secondTab: typeof import('../src/store.ts') = await import(
  new URL('../src/store.ts?second-tab', import.meta.url).href
)

function plan(id: string, offset = 0): Journey {
  const savedAt = Date.UTC(2026, 11, 1, 21) + offset * 60_000
  const from = { name: 'A', lat: -37.9, lon: 145 }
  const to = { name: 'B', lat: -37.9, lon: 145.02 }
  return {
    id,
    savedAt,
    from,
    to,
    source: 'demo',
    legs: [
      {
        mode: 'bus',
        from,
        to,
        start: savedAt + 540_000,
        end: savedAt + 1_200_000,
        route: '900',
        tripId: 'bus-' + id,
        direction: 'B',
        distance: 1800,
        stops: [],
        path: [
          [from.lon, from.lat],
          [to.lon, to.lat],
        ],
      },
    ],
  }
}

const empty = { history: [], selected: undefined, followed: undefined }
afterEach(async () => {
  await clearTrips()
  await forgetAverage()
})

test('a first launch has no route, followed journey, pace or eligible alert', async () => {
  assert.deepEqual(await restore(), empty)
  assert.equal(await readAverage(), undefined)
  assert.equal(await wasNewAlert('A', 'A:0:tight'), false)
})

test('a saved ID always restores the original snapshot, including nested data', async () => {
  const original = plan('A')
  const input = structuredClone(original)
  await remember(input)
  input.legs[0].path[0][0] = 0
  input.legs[0].start += 120_000
  input.savedAt += 60_000
  await remember(input)
  const reopened = await secondTab.restore()
  assert.deepEqual(reopened.history, [original])
  assert.deepEqual(reopened.selected, original)
  reopened.selected!.legs[0].start = 0
  assert.deepEqual((await restore()).selected, original)
})

test('history sorts by saved time while reopening selects the last viewed journey', async () => {
  const a = plan('A')
  const b = plan('B', 5)
  await remember(a)
  await remember(b)
  await follow(b.id)
  await remember(a)
  assert.deepEqual(await secondTab.restore(), { history: [b, a], selected: a, followed: b.id })
})

test('only the followed journey can alert, and following can be switched or stopped', async () => {
  await remember(plan('A'))
  await remember(plan('B', 1))
  await follow('A')
  assert.equal(await wasNewAlert('B', 'B:0:miss'), false)
  await secondTab.follow('B')
  assert.equal((await restore()).followed, 'B')
  assert.equal(await wasNewAlert('A', 'A:0:miss'), false)
  assert.equal(await wasNewAlert('B', 'B:0:miss'), true)
  await follow()
  assert.equal((await secondTab.restore()).followed, undefined)
  assert.equal(await secondTab.wasNewAlert('B', 'B:0:cancelled'), false)
})

test('two connections racing on the same event produce exactly one alert', async () => {
  await remember(plan('A'))
  await follow('A')
  const results = await Promise.all(
    Array.from({ length: 16 }, (_, i) => {
      const claim = i % 2 ? wasNewAlert : secondTab.wasNewAlert
      return claim('A', 'A:0:tight')
    }),
  )
  assert.equal(results.filter(Boolean).length, 1)
  assert.equal(await secondTab.wasNewAlert('A', 'A:0:tight'), false)
  assert.equal(await secondTab.wasNewAlert('A', 'A:0:miss'), true)
})

test('clearing trips removes routes, selections, subscriptions and alert receipts only', async () => {
  await setAverage(1.15)
  await remember(plan('A'))
  await follow('A')
  assert.equal(await wasNewAlert('A', 'A:0:miss'), true)
  await clearTrips()
  assert.deepEqual(await secondTab.restore(), empty)
  assert.equal(await secondTab.readAverage(), 1.15)
  await remember(plan('A'))
  await follow('A')
  assert.equal(await wasNewAlert('A', 'A:0:miss'), true)
})

test('opening, saving and following a route never opens the metrics store', async (t) => {
  await setAverage(1.42)
  const transaction = t.mock.method(IDBDatabase.prototype, 'transaction')
  const a = plan('A')
  await remember(a)
  await follow('A')
  assert.deepEqual(await secondTab.restore(), { history: [a], selected: a, followed: 'A' })
  await wasNewAlert('A', 'A:0:tight')
  const touched = transaction.mock.calls.flatMap((call) => {
    const stores = call.arguments[0]
    return typeof stores === 'string' ? [stores] : Array.from(stores)
  })
  assert.ok(touched.includes('plans') && touched.includes('state'))
  assert.ok(!touched.includes('metrics'))
  transaction.mock.restore()
})

test('only one valid average persists and forgetting it leaves routes intact', async () => {
  const a = plan('A')
  await remember(a)
  for (const valid of [0.5, 2.5, 1.35]) {
    await setAverage(valid)
    assert.equal(await secondTab.readAverage(), valid)
  }
  for (const invalid of [NaN, Infinity, -1, 0.49, 2.51]) await setAverage(invalid)
  const db = await openDB('tripkeep-local')
  try {
    assert.deepEqual(await db.getAllKeys('metrics'), ['average'])
    assert.deepEqual(await db.getAll('metrics'), [1.35])
    await forgetAverage()
    assert.equal(await db.count('metrics'), 0)
    assert.equal(await secondTab.readAverage(), undefined)
    assert.deepEqual((await restore()).history, [a])
  } finally {
    db.close()
  }
})

function liveService(): Journey {
  const j = plan('original')
  j.source = 'live'
  j.legs[0].from.id = 'vic:A'
  j.legs[0].to.id = 'vic:B'
  return j
}

test('only one tab can enable reminders when both expect no active trip', async () => {
  await remember(plan('A'))
  await remember(plan('B'))
  const [a, b] = await Promise.all([follow('A', null), secondTab.follow('B', null)])
  assert.notEqual(a, b)
  assert.equal((await restore()).followed, a ? 'A' : 'B')
})

test('stale confirmation cannot replace or stop a new reminder, and undefined stays unconditional', async () => {
  for (const id of ['A', 'B', 'C']) await remember(plan(id))
  assert.equal(await follow('A', null), true)
  assert.equal(await secondTab.follow('C', 'A'), true)
  assert.equal(await follow('B', 'A'), false)
  assert.equal(await follow(undefined, 'A'), false)
  assert.equal(await follow('B', null), false)
  assert.equal(await follow('missing', 'C'), false)
  assert.equal((await restore()).followed, 'C')
  assert.equal(await follow('B', undefined), true)
  assert.equal(await secondTab.follow(undefined, 'B'), true)
  assert.equal(await follow('A', null), true)
})

test('selecting an older search does not invalidate a later in-flight refresh on the same vehicle', async (t) => {
  const j = liveService()
  const at = j.savedAt
  await remember(j, [], at)
  await updateTrip(j.id, { pinned: true }, at)
  await follow(j.id, null)
  const result = { ...j, id: 'new-uuid', savedAt: at + 1000 }
  t.mock.method(Date, 'now', () => at + 2000)
  const ticket = await secondTab.startRefresh(j.id)
  assert.ok(ticket)
  const chosen = await remember(result, [], at + 3000)
  assert.deepEqual(chosen.journey, j)
  assert.equal(chosen.pinned, true)
  const changes: Change[] = [{ index: 0, status: 'cancelled', checkedAt: at + 4000 }]
  assert.ok(await secondTab.updateTrip(j.id, { ticket, changes }, at + 4000))
  const current = await library(at + 5000)
  assert.deepEqual(current.history, [j])
  assert.deepEqual(current.selected, j)
  assert.equal(current.followed, j.id)
  assert.equal(current.meta[j.id].pinned, true)
  assert.deepEqual(current.meta[j.id].changes, changes)
  assert.equal(await updateTrip(j.id, { ticket, changes: [] }, at + 6000), undefined)
})

test('a newer query supersedes an earlier refresh and a stale result cannot clear its cancellation', async (t) => {
  const j = liveService()
  const at = j.savedAt
  await remember(j, [], at)
  t.mock.method(Date, 'now', () => at + 1000)
  const ticket = await secondTab.startRefresh(j.id)
  assert.ok(ticket)
  const cancel: Change[] = [{ index: 0, status: 'cancelled', checkedAt: at + 3000 }]
  const result = { ...j, id: 'repeat', savedAt: at + 3000 }
  await remember(result, cancel, at + 3000)
  assert.equal(await secondTab.updateTrip(j.id, { ticket, changes: [] }, at + 4000), undefined)
  const old = { ...j, id: 'old', savedAt: at + 2000 }
  assert.deepEqual((await remember(old, [], at + 5000)).changes, cancel)
  const late = { ...j, id: 'late', savedAt: at + 6000 }
  const stale: Change[] = [{ index: 0, status: 'updated', start: j.legs[0].start, checkedAt: at + 2000 }]
  assert.deepEqual((await secondTab.remember(late, stale, at + 6000)).changes, cancel)
  assert.deepEqual((await remember(j, [], at + 7000)).changes, cancel)
})

test('an empty newer check prevents an older candidate reviving a prediction, even across tabs', async () => {
  const j = liveService()
  const at = j.savedAt
  await remember(j, [], at)
  const ticket = await secondTab.startRefresh(j.id)
  assert.ok(ticket)
  await secondTab.updateTrip(j.id, { ticket, changes: [] }, at + 3000)
  const old = { ...j, id: 'old', savedAt: at + 2000 }
  const changes: Change[] = [
    { index: 0, status: 'updated', start: j.legs[0].start, checkedAt: at + 2000 },
  ]
  assert.deepEqual((await remember(old, changes, at + 4000)).changes, [])
  await secondTab.forgetTrips([j.id])
  await remember(j, [], at + 5000)
  assert.deepEqual((await remember(old, changes, at + 5500)).changes, changes)
  assert.equal(await updateTrip(j.id, { ticket, changes: [] }, at + 6000), undefined)
})

test('two tabs choosing different copies of one service agree on one snapshot and the latest data', async () => {
  const a = liveService()
  const b = { ...a, id: 'repeat', savedAt: a.savedAt + 500 }
  const newer: Change[] = [{ index: 0, status: 'skipped', checkedAt: b.savedAt }]
  const [first, second] = await Promise.all([
    remember(a, [], b.savedAt),
    secondTab.remember(b, newer, b.savedAt),
  ])
  assert.deepEqual(first.journey, second.journey)
  const reopened = await library(b.savedAt)
  assert.deepEqual(reopened.history, [first.journey])
  assert.deepEqual(reopened.meta[first.journey.id].changes, newer)
})

test('a repeated transfer can update one ride without rolling back the other', async () => {
  const j = liveService()
  const at = j.savedAt
  const first = j.legs[0]
  const transfer = { name: 'Transfer', id: 'vic:X', lat: -37.9, lon: 145.01 }
  j.legs = [
    { ...first, to: transfer, end: at + 780_000 },
    { ...first, from: transfer, start: at + 900_000, tripId: 'bus-2', route: '601' },
  ]
  const cancellation: Change = { index: 0, status: 'cancelled', checkedAt: at + 2000 }
  await remember(j, [cancellation], at + 2000)
  const stale: Change = { index: 0, status: 'updated', start: first.start, checkedAt: at + 1000 }
  const next: Change = { index: 1, status: 'updated', end: first.end + 60_000, checkedAt: at + 3000 }
  const candidate = { ...j, id: 'another', savedAt: at + 3000 }
  const merged = await secondTab.remember(candidate, [stale, next], at + 4000)
  assert.deepEqual(merged.journey, j)
  assert.deepEqual(merged.changes, [cancellation, next])
  assert.deepEqual((await library(at + 5000)).meta[j.id].changes, [cancellation, next])
})

test('a later timetable-only response clears a stale estimate before selection in both views', async () => {
  const j = liveService()
  const t = j.savedAt
  await remember(j, [], t)
  const ticket = await secondTab.startRefresh(j.id)
  await secondTab.updateTrip(j.id, { ticket, changes: [] }, t + 3000)
  const lib = await library(t + 4000)
  const originals = lib.history.map((journey) => ({ journey, ...lib.meta[journey.id] }))
  const pending = (stamp: number) => ({
    journey: { ...j, id: 'pending', savedAt: stamp },
    changes: [{ index: 0, status: 'updated' as const, checkedAt: stamp, end: j.legs[0].end + 600000 }],
  })
  for (const age of [2000, 3000, 4000]) {
    const current = pending(t + age)
    const when = t + 5000
    const merged = choicesWithEvidence([current], null, originals)
    const list = rank(merged, defaultPreference, when)
    const card = evaluateBatch({ routes: [current] }, defaultPreference, {
      now: when,
      preference: defaultPreference,
      online: false,
      favorites: [],
      originals,
      read: async () => undefined,
    })
    for (const entry of [list.best, card?.best]) {
      assert.equal(
        entry?.arrival,
        j.legs[0].end + (age > 3000 ? 600000 : 0),
        'list and assistant must agree on the latest check',
      )
      assert.equal(entry?.predicted, age > 3000)
    }
    const saved = await remember(current.journey, current.changes, when)
    assert.equal(saved.changes.length, age > 3000 ? 1 : 0)
    assert.equal(saved.journey.savedAt, j.savedAt)
  }
})

test('a partial candidate cannot reintroduce older data on another leg', async () => {
  const j = liveService(),
    at = j.savedAt
  const ride = j.legs[0]
  j.legs.push({ ...ride, tripId: 'second', route: '2', start: at + 1500000, end: at + 2000000 })
  const original: Change = { index: 0, status: 'cancelled', checkedAt: at + 2000 }
  const stale: Change = { index: 0, status: 'updated', checkedAt: at + 1000, start: ride.start }
  const newer: Change = {
    index: 1,
    status: 'updated',
    checkedAt: at + 4000,
    start: j.legs[1].start + 60000,
  }
  const candidate = { journey: { ...j, id: 'pending', savedAt: at + 5000 }, changes: [stale, newer] }
  await remember(j, [original], at + 2000)
  const [compared] = choicesWithEvidence([candidate], null, [{ journey: j, changes: [original] }])
  const selected = await remember(candidate.journey, candidate.changes, at + 6000)
  assert.deepEqual(compared.changes, selected.changes)
  assert.equal(compared.changes[0].status, 'cancelled')
})

test('a damaged journey cannot hide a healthy one or block follow, refresh and repeated search', async () => {
  const j = liveService(),
    t = j.savedAt
  await remember(j, [], t)
  const db = await openDB('tripkeep-local', 1)
  const broken = { id: 'broken', source: 'live', savedAt: t }
  try {
    await db.put('plans', broken, 'broken')
    await db.put('state', 'broken', 'last')
    await db.put('state', 'broken', 'followed')
    const lib = await secondTab.library(t + 500)
    assert.deepEqual(lib.history, [j])
    assert.equal(lib.unreadable, 1)
    assert.equal(lib.selected?.id, j.id)
    assert.equal(lib.followed, undefined)
    assert.deepEqual((await restore()).history, [j])
    assert.equal(await secondTab.selectExisting('broken'), false)
    assert.equal(await follow(j.id, null), true)
    assert.equal(await secondTab.startRefresh('broken'), undefined)
    assert.equal(await secondTab.updateTrip('broken', { changes: [] }, t + 1000), undefined)
    const saved = await remember({ ...j, id: 'later', savedAt: t + 900 }, [], t + 1000)
    assert.equal(saved.journey.id, j.id)
    const next = { ...j, id: 'another', legs: j.legs.map((leg) => ({ ...leg, tripId: 'unrelated' })) }
    await secondTab.remember(next, [], t + 1000)
    assert.equal((await library(t + 1500)).history.length, 2)
    assert.deepEqual(await db.get('plans', 'broken'), broken)
  } finally {
    db.close()
  }
})

test('history skips missing geometry, non-objects and mismatched keys without deleting the records', async () => {
  const j = liveService()
  await remember(j, [], j.savedAt)
  const db = await openDB('tripkeep-local', 1)
  try {
    await db.put('plans', null, 'empty')
    await db.put('plans', { ...j, id: 'missing', legs: [{ ...j.legs[0], from: null }] }, 'missing')
    await db.put('plans', { ...j, id: 'walk', legs: [{ ...j.legs[0], mode: 'walk' }] }, 'walk')
    await db.put('plans', j, 'different-key')
    const lib = await library(j.savedAt + 1)
    assert.deepEqual(lib.history, [j])
    assert.equal(lib.unreadable, 4)
    assert.equal(await db.count('plans'), 5)
  } finally {
    db.close()
  }
})
