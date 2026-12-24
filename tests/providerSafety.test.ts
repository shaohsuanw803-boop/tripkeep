import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { geocode, plan, refresh } from '../src/api.ts'

const startTime = '2026-12-22T20:00:00Z'
const endTime = '2026-12-22T20:25:00Z'
const from = {
  name: 'Station A',
  lat: -37.82,
  lon: 144.96,
  stopId: 'A',
  scheduledDeparture: startTime,
  departure: startTime,
  departureTimestampReason: 'PREDICTED',
}
const to = { name: 'Station B', lat: -37.81, lon: 144.99, stopId: 'B', scheduledArrival: endTime }
const ride = {
  mode: 'BUS',
  tripId: 'good',
  routeShortName: '12',
  headsign: 'Station B',
  startTime,
  endTime,
  from,
  to,
  realTime: true,
}

// No network traffic. These malformed entries must survive a JSON round trip.
function fixture(t: TestContext) {
  const data: { geocode: unknown; plan: unknown; trip: unknown } = {
    geocode: [],
    plan: { itineraries: [{ legs: [ride] }] },
    trip: { legs: [ride] },
  }
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname.endsWith('/geocode')) return Response.json(data.geocode)
    if (url.pathname.endsWith('/plan')) return Response.json(data.plan)
    return Response.json(data.trip)
  })
  return data
}
function alongsideGood(...overrides: Record<string, unknown>[]) {
  return {
    itineraries: [
      ...overrides.map((raw) => ({ legs: [{ ...ride, tripId: 'bad', ...raw }] })),
      { legs: [ride] },
    ],
  }
}

for (const alerts of [[null], {}, [{ effect: 'NO_SERVICE', impactPeriod: [null] }]]) {
  test('a malformed alert cannot hide another itinerary: ' + JSON.stringify(alerts), async (t) => {
    const data = fixture(t)
    data.plan = alongsideGood({ alerts }, { from: { ...from, alerts } }, { to: { ...to, alerts } })
    const rows = await plan(from, to)
    assert.deepEqual(
      rows.map((row) => row.journey.legs[0].tripId),
      ['good'],
    )
    assert.equal(rows[0].changes[0].status, 'updated')
  })
}

test('wrongly typed route, headsign, names or timestamps never reach the itinerary or questions', async (t) => {
  const data = fixture(t)
  data.plan = alongsideGood(
    { routeShortName: 123 },
    { routeLongName: {} },
    { displayName: ['test'] },
    { headsign: 42 },
    { from: { ...from, name: [] } },
    { to: { ...to, name: true } },
    { intermediateStops: [{ ...to, name: {} }] },
    { startTime: [startTime] },
    { endTime: { toString: null } },
    { tripId: 17 },
    { distance: 'long' },
  )
  const rows = await plan(from, to)
  assert.deepEqual(
    rows.map((row) => row.journey.legs[0].tripId),
    ['good'],
  )
  const leg = rows[0].journey.legs[0]
  assert.deepEqual(
    [leg.route, leg.direction, leg.from.name, leg.to.name],
    ['12', 'Station B', 'Station A', 'Station B'],
  )
})

test('bad area entries cannot suppress a valid place or stringify corrupt metadata', async (t) => {
  const data = fixture(t)
  data.geocode = [
    {
      ...from,
      areas: [null, { adminLevel: 9, name: {} }, { adminLevel: 9, name: 'Central' }],
      zip: {},
      id: 4,
    },
    { ...to, name: 123 },
    { ...to, name: '   ' },
    { ...to, name: { toString: null } },
    { ...to, type: 'ADDRESS', houseNumber: {}, street: 'Example St', areas: {} },
  ]
  const places = await geocode('station')
  assert.deepEqual(
    places.map((p) => p.name),
    ['Station A', 'Station B'],
  )
  assert.equal(places[0].detail, 'Central')
  assert.equal(places[0].id, undefined)
})

test('invalid service evidence cannot authorize a new trip or a fresh prediction', async (t) => {
  const data = fixture(t)
  const [{ journey }] = await plan(from, to)
  const bad = [
    { alerts: [null] },
    { alerts: {} },
    { alerts: [{ effect: 42 }] },
    { from: { ...from, departure: [startTime] } },
    { from: { ...from, departureTimestampReason: {} } },
    { alerts: [{ effect: 'NO_SERVICE', impactPeriod: {} }] },
    { alerts: [{ effect: 'NO_SERVICE', impactPeriod: [{ start: 'broken' }] }] },
    { alerts: [{ effect: 'NO_SERVICE', impactPeriod: [{ start: endTime, end: startTime }] }] },
    { from: { ...from, alerts: [{ effect: 'NO_SERVICE', impactPeriod: [null] }] } },
    { to: { ...to, alerts: [{}] } },
    { cancelled: 'false' },
    { realTime: 'true' },
    { from: { ...from, pickupType: [] } },
  ]
  data.plan = alongsideGood(...bad)
  for (const override of bad) {
    data.trip = { legs: [{ ...ride, ...override }] }
    const [report] = await refresh(journey)
    assert.equal(report?.status, 'unknown', JSON.stringify(override))
    assert.equal(report.start, undefined)
  }
  assert.deepEqual(
    (await plan(from, to)).map((row) => row.journey.legs[0].tripId),
    ['good'],
  )
})

test('confirmed closures take priority while expired and unrelated alerts keep valid services', async (t) => {
  const data = fixture(t)
  const [{ journey }] = await plan(from, to)
  data.trip = { legs: [{ ...ride, alerts: [null, { effect: 'NO_SERVICE' }] }] }
  assert.equal((await refresh(journey))[0].status, 'cancelled')
  data.trip = { legs: [{ ...ride, alerts: [null], to: { ...to, dropoffType: 'NOT_ALLOWED' } }] }
  assert.equal((await refresh(journey))[0].status, 'skipped')
  data.trip = {
    legs: [
      {
        ...ride,
        alerts: [
          { effect: 'NO_SERVICE', impactPeriod: [{ end: startTime }] },
          { effect: 'UNKNOWN_EFFECT' },
          { effect: 'NEW_EFFECT' },
          { effect: 'DETOUR' },
        ],
      },
    ],
  }
  assert.equal((await refresh(journey))[0].status, 'updated')
  data.plan = { itineraries: [data.trip] }
  assert.equal((await plan(from, to))[0]?.journey.legs[0].route, '12')
})

test('one malformed trip refresh preserves a different ride and does not rerun routing', async (t) => {
  const arrive = '2026-12-22T20:50:00Z'
  const follow = {
    ...ride,
    tripId: 'other',
    from: {
      ...to,
      scheduledDeparture: endTime,
      departure: endTime,
      departureTimestampReason: 'OBSERVED',
    },
    to: { ...from, scheduledArrival: arrive },
    startTime: endTime,
    endTime: arrive,
  }
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    const id = url.searchParams.get('tripId')
    calls.push(id ?? 'plan')
    if (!id) return Response.json({ itineraries: [{ legs: [ride, follow] }] })
    return Response.json({ legs: [id === ride.tripId ? { ...ride, alerts: {} } : follow] })
  })
  const [{ journey }] = await plan(from, to)
  const before = structuredClone(journey)
  const changes = await refresh(journey)
  assert.deepEqual(
    changes.map(({ index, status }) => [index, status]),
    [
      [0, 'unknown'],
      [1, 'updated'],
    ],
  )
  assert.deepEqual(journey, before)
  assert.deepEqual(calls, ['plan', 'good', 'other'])
})
