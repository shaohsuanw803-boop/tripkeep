import 'fake-indexeddb/auto'
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { demoResults, DEMO_NOW, demoChanges } from '../src/demo.ts'
import { melbourneDay, shouldClean, tripState, GRACE_MS } from '../src/retention.ts'
import * as repo from '../src/store.ts'
import { assess } from '../src/risk.ts'
import { defaultPreference } from '../src/ranking.ts'
import type { Change } from '../src/types.ts'
const other: typeof repo = await import(new URL('../src/store.ts?other-retention', import.meta.url).href)
const hour = 3_600_000
const t = Date.parse
const end = t('2026-12-31T23:52:00+11:00')
function example(arrival = end) {
  // A different preview UUID alone does not identify another physical departure.
  const j = demoResults()[1].journey
  const offset = arrival - j.legs.at(-1)!.end
  j.source = 'live'
  j.id = 'trip:58'
  j.savedAt = arrival - hour
  for (const leg of j.legs) {
    leg.end += offset
    leg.start += offset
  }
  return j
}
afterEach(async () => {
  await repo.clearTrips()
  await repo.setCleanup('daily')
  await repo.savePreference(defaultPreference)
  await repo.forgetAverage()
})
test('Melbourne date and a full two-hour grace are both required, including New Year', () => {
  const m = tripState(example(), end - hour)
  assert.equal(melbourneDay(end), '2026-12-31')
  assert.equal(melbourneDay(end + hour), '2027-01-01')
  assert.equal(shouldClean(m, end + GRACE_MS - 1, 'daily'), false)
  assert.equal(shouldClean(m, end + GRACE_MS, 'daily'), true)
  assert.equal(shouldClean({ ...m, pinned: true }, end + 3 * hour, 'daily'), false)
  assert.equal(shouldClean(m, end + 3 * hour, 'manual'), false)
})
test('spring forward and fall back use elapsed time, not a 24h calendar assumption', () => {
  for (const [start, finish] of [
    ['2026-10-03T23:59:00+10:00', '2026-10-04T03:00:00+11:00'],
    ['2026-04-04T23:59:00+11:00', '2026-04-05T02:00:00+10:00'],
  ]) {
    const at = t(start)
    const m = tripState(example(at), at - hour)
    assert.equal(shouldClean(m, at + GRACE_MS - 1, 'daily'), false)
    assert.equal(shouldClean(m, t(finish), 'daily'), true)
  }
  const repeat = t('2026-04-05T02:05:00+11:00')
  assert.equal(melbourneDay(repeat), melbourneDay(repeat + hour))
})
test('a cross-midnight overnight service remains accessible on arrival day', async () => {
  const j = example(end + hour)
  await repo.remember(j, [], end - hour)
  await repo.follow(j.id)
  for (const delta of [0.5, 1, 4, 24]) {
    const lib = await other.library(end + delta * hour)
    assert.equal(lib.selected?.id, j.id)
    assert.equal(lib.followed, j.id)
  }
  assert.equal((await other.library(end + 25 * hour)).selected, undefined)
})
test('stale late prediction protects history without pretending the forecast is still live', async () => {
  const j = example()
  const now = end - 20 * 60_000
  const change: Change = { index: 1, status: 'updated', end: j.legs[1].end + hour, checkedAt: now }
  await repo.remember(j, [change], now)
  await repo.follow(j.id)
  const later = end + 15 * 60_000
  const m = (await other.library(later)).meta[j.id]
  assert.equal(m.lastArrival, end + hour)
  assert.equal(assess(j, [change], later).level, 'unknown')
  await repo.updateTrip(j.id, { changes: [] }, later)
  assert.equal(assess(j, [], later, undefined, m.lastArrival).level, 'unknown')
  assert.equal((await repo.library(end + 6 * hour)).followed, j.id)
  assert.equal((await repo.library(end + 25 * hour)).history.length, 0)
})
test('deleting one trip atomically removes pins, selected id, reminders and only its alert receipt', async () => {
  const a = example(),
    b = example()
  b.id = 'trip:580'
  b.legs[1].tripId = 'another-58-service'
  await repo.remember(b, [], end - hour)
  await repo.follow(b.id)
  assert.equal(await repo.wasNewAlert(b.id, b.id + ':1:miss'), true)
  await repo.remember(a, [], end - hour)
  await repo.follow(a.id)
  assert.equal(await repo.wasNewAlert(a.id, a.id + ':1:miss'), true)
  await repo.updateTrip(a.id, { pinned: true }, end)
  await other.forgetTrips([a.id], [a.id])
  const lib = await repo.library(end)
  assert.deepEqual(lib.history, [b])
  assert.equal(lib.followed, undefined)
  assert.equal(lib.meta[a.id], undefined)
  assert.equal(lib.selected?.id, b.id)
  assert.equal(await repo.selectExisting(a.id), false)
  assert.equal(await repo.follow(a.id), false)
  assert.equal(await repo.updateTrip(a.id, { changes: [] }), undefined)
  await repo.follow(b.id)
  assert.equal(await repo.wasNewAlert(b.id, b.id + ':1:miss'), false)
  await repo.remember(a, [], end)
  await repo.follow(a.id)
  assert.equal(await repo.wasNewAlert(a.id, a.id + ':1:miss'), true)
})
test('pinning, manual retention and clearing do not read pace or erase configuration', async (t) => {
  const a = example(),
    b = example()
  b.id = 'next'
  b.legs[1].tripId = 'another-58-service'
  await repo.setAverage(1.4)
  const tx = t.mock.method(IDBDatabase.prototype, 'transaction')
  await repo.remember(a, [], end - hour)
  await repo.remember(b, [], end - hour)
  await repo.updateTrip(a.id, { pinned: true }, end)
  await repo.setCleanup('manual')
  await repo.savePreference({ mode: 'direct', tolerance: 15 })
  assert.equal((await other.library(end + 48 * hour)).history.length, 2)
  await repo.setCleanup('daily')
  assert.equal((await repo.library(end + 48 * hour)).selected?.id, a.id)
  await repo.clearTrips()
  assert.deepEqual((await other.library(end)).preference, { mode: 'direct', tolerance: 15 })
  assert.ok(tx.mock.calls.every((c) => !String(c.arguments[0]).includes('metrics')))
  tx.mock.restore()
  assert.equal(await repo.readAverage(), 1.4)
})
test('a stale auto-stop cannot cancel a different trip followed in another tab', async () => {
  const a = example(),
    b = example()
  b.id = 'another'
  b.legs[1].tripId = 'another-58-service'
  await repo.remember(a)
  await repo.remember(b)
  await repo.follow(a.id)
  await other.follow(b.id)
  assert.equal(await repo.follow(undefined, a.id), false)
  assert.equal((await repo.restore()).followed, b.id)
})
test('demo scenarios survive switching and reopen without using the fictional date for retention', async () => {
  const [a, b] = demoResults()
  const c = demoChanges(b.journey, 'cancel')
  await repo.remember(b.journey, c, end - hour)
  await repo.remember(a.journey, a.changes, end - hour)
  await repo.selectExisting(b.journey.id)
  const lib = await other.library(end)
  assert.deepEqual(lib.meta[b.journey.id].changes, c)
  assert.equal(assess(b.journey, lib.meta[b.journey.id].changes, DEMO_NOW).level, 'cancelled')
  assert.equal(lib.selected?.id, b.journey.id)
  assert.deepEqual((await other.library(end + 4 * hour)).history, [])
})
test('late GPS callback from a second tab cannot write back a deleted average', async () => {
  await repo.setAverage(1.3)
  const before = await other.beginMeasurement()
  assert.equal(before.average, 1.3)
  await repo.forgetAverage()
  assert.equal(await other.setAverage(1.4, before.revision), false)
  assert.equal(await repo.readAverage(), undefined)
  const authorized = await repo.beginMeasurement()
  assert.notEqual(authorized.revision, before.revision)
  assert.equal(await repo.setAverage(1.1, authorized.revision), true)
  assert.equal(await repo.readAverage(), 1.1)
})
test('newest initiated refresh wins and delete invalidates old tickets across connections', async () => {
  const j = example(),
    now = end - hour
  await repo.remember(j, [], now)
  const slow = await repo.startRefresh(j.id),
    fast = await other.startRefresh(j.id)
  assert.ok(fast && slow && fast !== slow)
  const cancel: Change[] = [{ index: 1, status: 'cancelled', checkedAt: now }]
  await other.updateTrip(j.id, { changes: cancel, ticket: fast }, now)
  assert.equal(await repo.updateTrip(j.id, { changes: [], ticket: slow }, now), undefined)
  assert.deepEqual((await repo.library(now)).meta[j.id].changes, cancel)
  const stale = await other.startRefresh(j.id)
  await repo.forgetTrips([j.id])
  assert.equal(await repo.startRefresh(j.id), undefined)
  await repo.remember(j, [], now)
  assert.equal(await other.updateTrip(j.id, { ticket: stale, changes: cancel }, now), undefined)
  assert.deepEqual((await repo.library(now)).meta[j.id].changes, [])
})
test('newly eligible items require fresh consent when switching from manual cleanup', async () => {
  const a = example(),
    b = example(end + 5 * 60_000)
  b.id = 'second'
  await repo.setCleanup('manual')
  await repo.remember(a, [], end - hour)
  await repo.remember(b, [], end - hour)
  const later = end + 3 * hour
  await assert.rejects(repo.setCleanup('daily', [a.id], later), repo.RetentionConflict)
  const lib = await other.library(later)
  assert.equal(lib.cleanup, 'manual')
  assert.equal(lib.history.length, 2)
  await other.updateTrip(b.id, { pinned: true }, later)
  await repo.setCleanup('daily', [a.id, b.id], later)
  assert.deepEqual((await repo.library(later)).history, [b])
  await assert.rejects(repo.updateTrip(b.id, { pinned: false }, later), repo.RetentionConflict)
  assert.equal((await other.library(later)).meta[b.id].pinned, true)
  await repo.updateTrip(b.id, { pinned: false, allowExpired: true }, later)
  assert.deepEqual((await repo.library(later)).history, [])
})
test('late first preview preserves a historical delay even one millisecond after freshness expires', async () => {
  const scheduled = t('2026-12-31T23:55:00+11:00')
  const j = example(scheduled)
  const seen = scheduled - 60 * 60_000
  const c: Change = { index: 1, status: 'updated', end: j.legs[1].end + 150 * 60_000, checkedAt: seen }
  for (const age of [90000, 90001, 10 * 60_000]) {
    const opened = seen + age
    await repo.remember(j, [c], opened)
    const lib = await other.library(scheduled + 2 * hour)
    assert.equal(lib.meta[j.id].lastArrival, t('2027-01-01T02:25:00+11:00'))
    assert.equal(assess(j, [c], scheduled + 2 * hour).level, 'unknown')
    if (age > 90000) assert.equal(assess(j, [c], opened).level, 'unknown')
    await repo.clearTrips()
  }
  assert.equal(tripState(j, seen - 1, undefined, [c]).lastArrival, scheduled)
})
test('finishing the egress faster than planned cannot create a fictional delay', () => {
  const j = example()
  const faster = assess(j, [], end - 60_000, 2)
  assert.doesNotMatch(faster.reason, /延误/)
  assert.equal(faster.level, 'unknown')
})

test('latest explicit preview leads recent trips, even with equal clocks, pins and intervening updates', async () => {
  const [a, b, c] = demoResults().map((r) => r.journey)
  const now = end - hour
  for (const j of [a, b, c]) await repo.remember(j, [], now)
  const ids = async () => (await other.library(now)).history.map((j) => j.id)
  assert.deepEqual(await ids(), [c.id, b.id, a.id])
  await other.updateTrip(b.id, { pinned: true }, now)
  await other.follow(b.id)
  await repo.updateTrip(a.id, { changes: [] }, now)
  assert.deepEqual(await ids(), [c.id, b.id, a.id])
  assert.equal(await repo.selectExisting(a.id), true)
  assert.deepEqual(await ids(), [a.id, c.id, b.id])
  await other.remember(c, [], now)
  assert.deepEqual(await ids(), [c.id, a.id, b.id])
  await repo.forgetTrips([c.id])
  assert.equal((await other.library(now)).selected?.id, a.id)
  assert.equal((await other.library(now)).followed, b.id)
})
test('returning to a live service preserves the first opening, trip identity and cleanup date', async () => {
  const a = example()
  for (const l of a.legs)
    if (l.mode !== 'walk') {
      l.from = { ...l.from, id: 'from' }
      l.to = { ...l.to, id: 'to' }
    }
  const b = example(end + hour)
  b.id = 'different'
  await repo.remember(a, [], end - hour)
  await repo.remember(b, [], end - hour / 2)
  const revisited = { ...a, id: 'same-via-requery', savedAt: end + hour }
  const record = await other.remember(revisited, [], end + hour)
  assert.equal(record.journey.id, a.id)
  assert.equal(record.opened, end - hour)
  assert.deepEqual((await repo.library(end + hour)).history, [a, b])
  assert.deepEqual((await other.library(end + 2 * hour)).history, [b])
})
test('a bookmark made after bulk selection prevents the whole stale delete, even from a second tab', async () => {
  const [a, b] = demoResults().map((r) => r.journey)
  await repo.remember(a, [], end)
  await repo.remember(b, [], end)
  await other.updateTrip(a.id, { pinned: true }, end)
  await assert.rejects(repo.forgetTrips([a.id, b.id], []), repo.RetentionConflict)
  const current = await other.library(end)
  assert.deepEqual(
    current.history.map((j) => j.id),
    [b.id, a.id],
  )
  assert.equal(current.meta[a.id].pinned, true)
  await other.forgetTrips([a.id], [a.id])
  assert.deepEqual((await repo.library(end)).history, [b])
})

test('the last spoken prediction suppresses one minute of jitter across windows and ignores a revoked subscription', async () => {
  const j = example()
  await repo.remember(j, [], end - hour)
  await repo.follow(j.id)
  const key = j.id + ':1:time'
  assert.equal(await repo.wasNewAlert(j.id, key, 6), true)
  assert.equal(await other.wasNewAlert(j.id, key, 7), false)
  assert.equal(await other.wasNewAlert(j.id, key, 5), false)
  assert.equal(await other.wasNewAlert(j.id, key, 8), true)
  assert.equal(await repo.wasNewAlert(j.id, key, 8), false)
  assert.equal(await repo.wasNewAlert(j.id, key, -1), true)
  await repo.follow(undefined, j.id)
  assert.equal(await other.wasNewAlert(j.id, key, 7), false)
})
test('foreground feed updates persist separately, only while followed and newer than existing evidence', async () => {
  const j = example()
  const c: Change = {
    index: 1,
    checkedAt: end - hour,
    status: 'updated',
    start: j.legs[1].start + 6 * 60000,
  }
  const ctrl = new AbortController()
  const save = (x: Change) => repo.saveBroadcast(j.id, [x], ctrl.signal, end - hour + 4000)
  await repo.remember(j, [], end - hour)
  assert.equal(await save(c), false)
  await other.follow(j.id)
  assert.equal(await save(c), true)
  assert.equal(await save({ ...c, start: j.legs[1].start, checkedAt: c.checkedAt - 100 }), false)
  assert.equal(await save({ ...c, checkedAt: c.checkedAt + 5000 }), false)
  assert.equal((await other.library(end - hour)).meta[j.id].changes[0].start, c.start)
  assert.equal((await other.restore()).selected?.legs[1].start, j.legs[1].start)
  await repo.follow(undefined, j.id)
  assert.equal(await save({ ...c, checkedAt: c.checkedAt + 2000 }), false)
  await other.follow(j.id)
  ctrl.abort()
  assert.equal(await save({ ...c, checkedAt: c.checkedAt + 3000 }), false)
})

test('the first verified Victoria forecast can predate planner receipt without losing its actual timestamp', async () => {
  const j = example()
  const now = end - hour
  const signal = new AbortController().signal
  const manual: Change = {
    index: 1,
    status: 'updated',
    checkedAt: now,
    start: j.legs[1].start + 7 * 60000,
  }
  const source: Change = {
    index: 1,
    status: 'updated',
    checkedAt: now - 18000,
    end: j.legs[1].end - 2 * 60000,
  }
  await repo.remember(j, [manual], now)
  await repo.follow(j.id)
  const original = (await repo.restore()).selected
  const saved = async () => (await other.library(now + 50)).meta[j.id].changes[0]
  assert.equal(await repo.saveBroadcast(j.id, [source], signal, now), true)
  const fresh = await saved()
  assert.equal(fresh.origin, 'victoria')
  assert.equal(fresh.status, 'updated')
  assert.equal(fresh.checkedAt, source.checkedAt)
  assert.equal(fresh.end, source.end)
  assert.equal(fresh.start, undefined)
  assert.equal(fresh.lastDeparture?.start, manual.start)
  assert.equal(fresh.lastDeparture?.checkedAt, manual.checkedAt)
  assert.equal(await repo.saveBroadcast(j.id, [source], signal, now), false)
  assert.equal(
    await repo.saveBroadcast(j.id, [{ ...source, checkedAt: now - 100000 }], signal, now),
    false,
  )
  assert.deepEqual(await saved(), fresh)
  assert.deepEqual((await repo.restore()).selected, original)
})

test('an outstanding Victoria refresh cannot write after alerts are stopped in another tab', async () => {
  const journey = example(),
    now = end - hour
  await repo.remember(journey, [], now)
  await repo.follow(journey.id)
  const ticket = await repo.startRefresh(journey.id)
  assert.ok(ticket)
  await other.follow(undefined, journey.id)
  const changes: Change[] = [
    {
      index: 1,
      origin: 'victoria',
      status: 'updated',
      checkedAt: now - 12000,
      end: journey.legs[1].end + 2 * 60000,
    },
  ]
  assert.equal(await repo.updateTrip(journey.id, { ticket, changes }, now), undefined)
  await repo.follow(journey.id)
  assert.equal(await repo.updateTrip(journey.id, { ticket, changes }, now), undefined)
  assert.deepEqual((await repo.library(now)).meta[journey.id].changes, [])
})

test('racing refreshes preserve a newer Victoria arrival and authoritative closures', async () => {
  const j = example()
  const now = end - hour
  const signal = new AbortController().signal
  const older: Change = {
    index: 1,
    status: 'updated',
    origin: 'victoria',
    checkedAt: now - 5000,
    end: j.legs[1].end,
  }
  const direct: Change = { ...older, checkedAt: now - 1000, end: j.legs[1].end + 120000 }
  await repo.remember(j, [], now)
  await repo.follow(j.id)
  await repo.saveBroadcast(j.id, [direct], signal, now)
  const saved = async () => (await other.library(now + 50)).meta[j.id].changes[0]
  await repo.updateTrip(j.id, { changes: [older] }, now)
  assert.deepEqual(await saved(), direct)
  await repo.updateTrip(j.id, { changes: [{ ...older, origin: undefined, checkedAt: now }] }, now)
  assert.deepEqual(await saved(), direct)
  const cancel: Change = { index: 1, status: 'cancelled', checkedAt: now }
  await repo.updateTrip(j.id, { changes: [cancel] }, now)
  assert.deepEqual(await saved(), cancel)
  assert.equal(await repo.saveBroadcast(j.id, [direct], signal, now), false)
  assert.deepEqual(await saved(), cancel)
  await repo.updateTrip(j.id, { changes: [direct] }, now)
  assert.deepEqual(await saved(), cancel)
  const recovered = { ...direct, checkedAt: now + 92000 }
  assert.equal(await repo.saveBroadcast(j.id, [recovered], signal, now + 92000), true)
  assert.deepEqual((await other.library(now + 92000)).meta[j.id].changes[0], recovered)
})

test('a fresh official closure survives a later HTTP receipt and can be cleared by a newer official feed', async () => {
  const j = example()
  const now = end - hour
  const signal = new AbortController().signal
  const normal: Change = {
    index: 1,
    checkedAt: now,
    status: 'updated',
    start: j.legs[1].start + 6 * 60000,
  }
  await repo.remember(j, [normal], now)
  await repo.follow(j.id)
  const closed: Change = { index: 1, status: 'cancelled', checkedAt: now - 5500 }
  assert.equal(await repo.saveBroadcast(j.id, [closed], signal, now), true)
  const change = async () => (await other.library(now + 5000)).meta[j.id].changes[0]
  assert.equal((await change()).status, 'cancelled')
  await other.updateTrip(j.id, { changes: [{ ...normal, checkedAt: now + 1000 }] }, now + 1000)
  assert.equal((await change()).status, 'cancelled')
  assert.equal(
    await repo.saveBroadcast(j.id, [{ ...normal, checkedAt: now + 3000 }], signal, now + 4000),
    true,
  )
  assert.equal((await change()).status, 'updated')
})
test('an arrival-only update does not become a new departure or erase the last prediction', () => {
  const j = example()
  const start = j.legs[1].start
  const before = tripState(j, start - minutes(2), undefined, [
    { index: 1, start, checkedAt: start - minutes(2), status: 'updated' },
  ])
  const after = tripState(j, start + minutes(1), before, [
    { index: 1, end: j.legs[1].end, checkedAt: start + minutes(1), status: 'updated' },
  ])
  assert.equal(after.changes[0].start, undefined)
  assert.deepEqual(after.changes[0].lastDeparture, { start, checkedAt: start - minutes(2) })
  function minutes(n: number) {
    return n * 60000
  }
})

test('a quiet update corrects an earlier spoken delay only once, even across windows', async () => {
  const j = example()
  await repo.remember(j, [], end - hour)
  await repo.follow(j.id)
  const key = j.id + ':1:departure'
  assert.equal(await repo.claimAlert(j.id, key, 0, true), undefined)
  assert.equal(await repo.claimAlert(j.id, key, 1, true), undefined)
  assert.ok(await other.claimAlert(j.id, key, 6))
  assert.equal((await repo.claimAlert(j.id, key, 0, true))?.prior, 6)
  assert.equal(await other.claimAlert(j.id, key, 0, true), undefined)
  assert.equal(await other.claimAlert(j.id, key, 1, true), undefined)
  assert.ok(await repo.claimAlert(j.id, key, -1))
})

test('manual times and changed platforms cannot erase a still-fresh closure with an earlier official timestamp', () => {
  const j = example(),
    now = end - hour
  for (const status of ['cancelled', 'skipped'] as const) {
    for (const manual of [
      { start: j.legs[1].start },
      { start: j.legs[1].start + 360000 },
      { platform: '10' },
    ]) {
      const prior = tripState(j, now, undefined, [
        { index: 1, status: 'updated', checkedAt: now - 1500, ...manual },
      ])
      const official = tripState(j, now, prior, [
        { index: 1, status, origin: 'victoria', checkedAt: now - 8000 },
      ])
      assert.equal(official.changes[0].status, status)
      const later = tripState(j, now + 1, official, [
        { index: 1, status: 'updated', checkedAt: now + 1, start: j.legs[1].start },
      ])
      assert.equal(later.changes[0].status, status)
    }
  }
})
