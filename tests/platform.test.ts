import 'fake-indexeddb/auto'
import test, { afterEach, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from 'idb'
import { plan, refresh } from '../src/api.ts'
import { demoResults } from '../src/demo.ts'
import { databaseName } from '../src/scope.ts'
import { lastWarning, preserveEvidence } from '../src/observations.ts'
import { clearTrips, follow, library, remember, restore, updateTrip } from '../src/store.ts'
import { FRESH_MS } from '../src/utils.ts'
import type { Change } from '../src/types.ts'

// Synthetic MOTIS v6 responses only. The trip endpoint returns the full service.
const now = Date.parse('2026-12-21T22:00:00Z')
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
const from = {
  name: 'Station A',
  lat: -37.81825,
  lon: 144.95254,
  stopId: 'A',
  scheduledDeparture: at(10),
  departure: at(11),
  departureTimestampReason: 'PREDICTED',
  scheduledTrack: '2',
  track: '4',
}
const to = {
  name: 'Station B',
  lat: -37.80994,
  lon: 144.9626,
  stopId: 'B',
  scheduledArrival: at(25),
  arrival: at(25),
  scheduledTrack: '7',
  track: '8',
}
const ride = {
  mode: 'RAIL',
  tripId: 'synthetic:train',
  routeShortName: 'Mernda',
  realTime: true,
  from,
  to,
  scheduledStartTime: at(10),
  startTime: at(11),
  scheduledEndTime: at(25),
  endTime: at(25),
}

function fixture(t: TestContext) {
  const data: { now: number; plan: unknown; trip: unknown } = {
    now,
    plan: { itineraries: [{ legs: [ride] }] },
    trip: {
      legs: [
        {
          ...ride,
          from: { ...from, stopId: 'X', track: '22' },
          to: { ...to, stopId: 'Y', track: '23' },
          intermediateStops: [{ ...from, track: '6' }, to],
        },
      ],
    },
  }
  t.mock.method(Date, 'now', () => data.now)
  t.mock.method(globalThis, 'fetch', async (url: URL) =>
    Response.json(url.pathname.endsWith('/plan') ? data.plan : data.trip),
  )
  return data
}
afterEach(clearTrips)

test('the saved platform is 2, the first prediction is 4 and refreshing the exact stop reports 6', async (t) => {
  const data = fixture(t)
  const [result] = await plan(from, to)
  const { journey, changes } = result
  const leg = journey.legs[0]
  assert.equal(leg.platform, '2')
  assert.equal(changes[0].platform, '4')
  const { platformInfo } = await import('../src/platform.ts')
  const initial = platformInfo(leg, changes[0], now)
  assert.equal(initial.original, '2')
  assert.equal(initial.current, '4')
  assert.equal(initial.changed, true)
  assert.equal(initial.stale, false)
  const frozen = structuredClone(journey)
  await remember(journey, changes, now)
  await follow(journey.id)
  data.now += 12_000
  const next = await refresh(journey)
  assert.equal(next[0].platform, '6')
  await updateTrip(journey.id, { changes: next }, data.now)
  const loaded = await library(data.now)
  assert.deepEqual(loaded.selected, frozen)
  assert.equal(loaded.followed, journey.id)
  const updated = platformInfo(leg, loaded.meta[journey.id].changes[0], data.now)
  assert.equal(updated.current, '6')
  assert.equal(updated.original, '2')
  assert.equal(updated.checkedAt, data.now)
  assert.deepEqual(journey, frozen)
  // A stale comparison result must not roll this update back to 4.
  await remember({ ...journey, id: 'duplicate' }, changes, data.now + 1)
  const reopened = await library(data.now + 1)
  assert.equal(reopened.history.length, 1)
  assert.equal(reopened.meta[journey.id].changes[0].platform, '6')
})

test('a platform-only update never invents a forecast or borrows a platform from another stop', async (t) => {
  const data = fixture(t)
  const noTime = { ...from, departureTimestampReason: 'NO_RT_DATA' }
  data.plan = { itineraries: [{ legs: [{ ...ride, from: noTime }] }] }
  const [{ journey, changes }] = await plan(from, to)
  assert.equal(changes[0]?.platform, '4')
  assert.equal(changes[0]?.start, undefined)
  assert.equal(changes[0]?.end, undefined)
  data.trip = { legs: [{ ...ride, from: { ...from, stopId: 'other' } }] }
  const [missing] = await refresh(journey)
  assert.equal(missing.status, 'unknown')
  assert.equal(missing.platform, undefined)
  data.trip = { legs: [{ ...ride, from: { ...noTime, track: undefined } }] }
  assert.deepEqual(await refresh(journey), [])
})

test('an isolated track is neither the original platform nor a live confirmation', async (t) => {
  const data = fixture(t)
  data.plan = { itineraries: [{ legs: [{ ...ride, from: { ...from, scheduledTrack: undefined } }] }] }
  const [{ journey, changes }] = await plan(from, to)
  const { platformInfo } = await import('../src/platform.ts')
  const leg = journey.legs[0]
  assert.equal(leg.platform, '4')
  assert.equal(leg.platformSource, 'unverified')
  const view = platformInfo(leg, changes[0], now)
  assert.equal(view.original, undefined)
  assert.equal(view.current, undefined)
  assert.equal(view.unverified, '4')
  const [fresh] = await refresh(journey)
  const checked = platformInfo(leg, fresh, now)
  assert.equal(checked.original, '2')
  assert.equal(checked.current, '6')
  assert.equal(checked.unverified, undefined)
  assert.equal(leg.platform, '4')
})

test('an unconfirmed or expired platform change stays dated and never becomes a new prediction', async (t) => {
  fixture(t)
  const { platformInfo } = await import('../src/platform.ts')
  const [{ journey }] = await plan(from, to)
  const leg = journey.legs[0]
  const changed: Change = { index: 0, status: 'updated', platform: '4', checkedAt: now }
  assert.equal(platformInfo(leg, changed, now + FRESH_MS).current, '4')
  const expired = platformInfo(leg, changed, now + FRESH_MS + 1)
  assert.equal(expired.current, undefined)
  assert.equal(expired.lastKnown, '4')
  assert.equal(expired.stale, true)
  assert.equal(expired.changed, false)
  const failed = preserveEvidence(journey, [changed], [], now + 1000)
  const unknown = platformInfo(leg, failed[0], now + 1100)
  assert.equal(unknown.original, '2')
  assert.equal(unknown.current, undefined)
  assert.equal(unknown.lastKnown, '4')
  assert.equal(unknown.checkedAt, now)
  assert.ok(unknown.stale)
  assert.match(lastWarning(journey, failed, now + 1200) ?? '', /站台.*4.*待核实/)
  const timeOnly: Change = { index: 0, status: 'updated', checkedAt: now + 2000, start: leg.start }
  const next = preserveEvidence(journey, failed, [timeOnly], now + 2000)
  assert.equal(next[0].start, leg.start)
  assert.equal(next[0].platform, undefined)
  const missing = platformInfo(leg, next[0], now + 2000)
  assert.equal(missing.current, undefined)
  assert.equal(missing.lastKnown, '4')
  assert.equal(missing.checkedAt, now)
  assert.equal(missing.stale, true)
  const again = preserveEvidence(journey, next, [], now + 3000)
  assert.equal(platformInfo(leg, again[0], now + 3000).lastKnown, '4')
  const restored = preserveEvidence(
    journey,
    again,
    [{ ...timeOnly, platform: '2', checkedAt: now + 4000 }],
    now + 4000,
  )
  assert.equal(platformInfo(leg, restored[0], now + 4000).lastKnown, undefined)
  assert.equal(platformInfo(leg, restored[0], now + 4000).current, '2')
  const future = platformInfo(leg, changed, now - 1)
  assert.equal(future.current, undefined)
  assert.equal(future.lastKnown, undefined)
})

test('cancellation, skipped stop, non-real-time and a return to schedule override older platform predictions', async (t) => {
  const data = fixture(t)
  const { platformInfo } = await import('../src/platform.ts')
  const [{ journey, changes }] = await plan(from, to)
  const leg = journey.legs[0]
  for (const override of [{ cancelled: true }, { from: { ...from, cancelled: true } }]) {
    data.trip = { legs: [{ ...ride, ...override }] }
    const [blocked] = await refresh(journey)
    const view = platformInfo(leg, blocked, now)
    assert.equal(view.blocked, true)
    assert.equal(view.current, undefined)
    assert.equal(view.original, undefined)
    assert.equal(view.lastKnown, undefined)
  }
  data.trip = { legs: [{ ...ride, realTime: false }] }
  assert.equal((await refresh(journey))[0]?.platform, undefined)
  data.trip = { legs: [{ ...ride, from: { ...from, track: '2' } }] }
  const [back] = preserveEvidence(journey, changes, await refresh(journey), now)
  const reset = platformInfo(leg, back, now)
  assert.equal(reset.original, '2')
  assert.equal(reset.changed, false)
  assert.equal(reset.lastKnown, undefined)
  assert.notEqual(reset.current, '4')
})

test('reading a legacy live snapshot cannot silently promote its ambiguous platform to a schedule', async (t) => {
  fixture(t)
  const { platformInfo } = await import('../src/platform.ts')
  const [{ journey }] = await plan(from, to)
  const leg = journey.legs[0]
  leg.platform = '4'
  delete leg.platformSource
  await library(now)
  const db = await openDB(databaseName)
  try {
    await db.put('plans', journey, journey.id)
    for (const loaded of [(await restore()).selected!, (await library(now)).selected!]) {
      const view = platformInfo(loaded.legs[0], undefined, now)
      assert.equal(view.unverified, '4')
      assert.equal(view.original, undefined)
      assert.equal(view.current, undefined)
      assert.equal(loaded.id, journey.id)
    }
    assert.deepEqual(await db.get('plans', journey.id), journey)
  } finally {
    db.close()
  }
  assert.equal(platformInfo(demoResults()[0].journey.legs[1], undefined, now).original, '9')
})

test('one corrupt itinerary cannot hide usable results, including unnamed door-to-door walking endpoints', async (t) => {
  const data = fixture(t)
  const broken = [
    { from: { ...from, name: undefined } },
    { to: { ...to, name: '  ' } },
    { from: { ...from, name: 42 } },
    { to: { ...to, lat: null } },
    { from: { ...from, lon: '144.95254' } },
    { to: { ...to, lon: -999 } },
    { intermediateStops: {} },
    { intermediateStops: [null] },
    { intermediateStops: [{ ...from, name: 23 }] },
  ]
  const entry = { mode: 'WALK', from: { ...from, name: '' }, to: from, startTime: at(1), endTime: at(8) }
  const exit = {
    mode: 'WALK',
    from: to,
    to: { ...to, name: undefined },
    startTime: at(25),
    endTime: at(31),
  }
  data.plan = {
    itineraries: [
      ...broken.map((bad) => ({ legs: [{ ...ride, ...bad }] })),
      { legs: [ride] },
      { legs: [entry, ride, exit] },
    ],
  }
  const results = await plan(from, to)
  assert.equal(results.length, 2)
  assert.equal(results[0].journey.legs[0].from.name, from.name)
  assert.equal(results[1].journey.legs[0].from.name, from.name)
  assert.equal(results[1].journey.legs.at(-1)?.to.name, to.name)
})

test('platform labels distinguish a train platform from a street stop and preserve a named bay', async () => {
  const { platformLabel } = await import('../src/platform.ts')
  const train = demoResults()[0].journey.legs[1]
  assert.equal(platformLabel(train, '9'), '9 号站台')
  assert.equal(platformLabel({ ...train, mode: 'tram' }, '8'), '8 号站牌')
  assert.equal(platformLabel({ ...train, mode: 'bus' }, '7A'), '7A 号站牌')
  assert.equal(platformLabel(train, 'Bay A'), 'Bay A')
})

test('a later departure-only report preserves the earlier platform time across storage and a failed retry', async (t) => {
  const data = fixture(t)
  const { platformInfo } = await import('../src/platform.ts')
  const [{ journey, changes }] = await plan(from, to)
  await remember(journey, changes, now)
  data.now += 40_000
  data.trip = { legs: [{ ...ride, from: { ...from, track: undefined, departure: at(15) } }] }
  const next = await refresh(journey)
  await updateTrip(journey.id, { changes: next }, data.now)
  const loaded = await library(data.now)
  const [timeOnly] = loaded.meta[journey.id].changes
  assert.equal(timeOnly.start, Date.parse(at(15)))
  assert.equal(timeOnly.platform, undefined)
  const view = platformInfo(journey.legs[0], timeOnly, data.now)
  assert.equal(view.lastKnown, '4')
  assert.equal(view.current, undefined)
  assert.equal(view.checkedAt, now)
  assert.ok(view.stale)
  await updateTrip(journey.id, { changes: [] }, data.now + 1000)
  const again = (await library(data.now + 1000)).meta[journey.id].changes[0]
  assert.equal(again.previous?.start, Date.parse(at(15)))
  const prior = platformInfo(journey.legs[0], again, data.now + 1000)
  assert.equal(prior.lastKnown, '4')
  assert.equal(prior.checkedAt, now)
  assert.equal(prior.current, undefined)
})

test('a legacy track that matches a later prediction stays distinct from the newly confirmed schedule', async (t) => {
  const data = fixture(t)
  const { platformInfo } = await import('../src/platform.ts')
  const [{ journey }] = await plan(from, to)
  const leg = journey.legs[0]
  delete leg.platformSource
  leg.platform = '4'
  await library(now)
  const db = await openDB(databaseName)
  try {
    await db.put('plans', journey, journey.id)
  } finally {
    db.close()
  }
  const restored = (await library(now)).selected!
  data.trip = { legs: [ride] }
  await updateTrip(restored.id, { changes: await refresh(restored) }, now)
  const [live] = (await library(now)).meta[restored.id].changes
  assert.equal(platformInfo(restored.legs[0], live, now).original, '2')
  data.now += 30_000
  data.trip = { legs: [{ ...ride, from: { ...from, track: undefined } }] }
  await updateTrip(restored.id, { changes: await refresh(restored) }, data.now)
  const [partial] = (await library(data.now)).meta[restored.id].changes
  const shown = platformInfo(restored.legs[0], partial, data.now)
  assert.equal(shown.original, '2')
  assert.equal(shown.current, undefined)
  assert.equal(shown.lastKnown, '4')
  assert.equal(shown.checkedAt, now)
})
