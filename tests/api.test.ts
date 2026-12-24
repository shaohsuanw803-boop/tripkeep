import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import polyline from '@mapbox/polyline'
import { geocode, plan, refresh } from '../src/api.ts'

// Compact fixtures based on the MOTIS v6 schema. No automated calls to the shared server.
const origin = { name: 'Caulfield', lat: -37.8774, lon: 145.0424 }
const destination = { name: 'Monash', lat: -37.913696, lon: 145.13177 }
const time = (min: number) => new Date(Date.UTC(2026, 11, 21, 12, min)).toISOString()
const ms = (min: number) => Date.parse(time(min))
const id = '20261221_23:47_au-vic-bus_900'
const from = {
  ...origin,
  stopId: 'A',
  track: '2',
  scheduledDeparture: time(47),
  departure: time(48),
  departureTimestampReason: 'PREDICTED',
}
const to = {
  ...destination,
  stopId: 'B',
  scheduledArrival: time(80),
  arrival: time(81),
  arrivalTimestampReason: 'PROPAGATED',
}
const ride = {
  mode: 'BUS',
  from,
  to,
  routeShortName: '900',
  headsign: 'Stud Park SC',
  tripId: id,
  realTime: true,
  startTime: time(48),
  endTime: time(81),
  scheduledStartTime: time(47),
  scheduledEndTime: time(80),
  intermediateStops: [{ ...origin, name: 'Oakleigh', stopId: 'O' }],
  legGeometry: {
    precision: 6,
    points: polyline.encode(
      [
        [origin.lat, origin.lon],
        [destination.lat, destination.lon],
      ],
      6,
    ),
  },
}
const walk = {
  mode: 'WALK',
  from: { ...origin, name: 'START' },
  to: from,
  startTime: time(41),
  endTime: time(46),
  distance: 370,
}
const planBody = { itineraries: [{ legs: [walk, ride] }] }
const trip = {
  ...ride,
  from: { ...from, name: 'Earlier', stopId: 'X' },
  to: { ...to, name: 'Stud Park SC', stopId: 'Y' },
  intermediateStops: [from, { ...to, arrivalTimestampReason: 'PREDICTED' }],
}

function intercept(t: TestContext, respond: (url: URL) => unknown) {
  return t.mock.method(globalThis, 'fetch', async (request: URL, init: RequestInit) => {
    const url = new URL(request)
    assert.equal(url.origin, 'https://api.transitous.org')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.referrerPolicy, 'strict-origin')
    const data = respond(url)
    return data instanceof Response ? data : Response.json(data)
  })
}

test('geocode biases to Melbourne, keeps suburbs, removes duplicates and distant results', async (t) => {
  const match = {
    ...origin,
    id: 'stop-1',
    type: 'STOP',
    areas: [{ adminLevel: 9, name: 'Caulfield East' }],
  }
  const network = intercept(t, (url) => {
    assert.equal(url.pathname, '/api/v1/geocode')
    assert.equal(url.searchParams.get('text'), 'Caulfield & A')
    assert.ok(url.searchParams.has('place'))
    return [
      match,
      match,
      { ...origin, lat: 51 },
      { ...origin, name: 'Main', type: 'ADDRESS', houseNumber: '7', street: 'Main St' },
    ]
  })
  assert.deepEqual(await geocode('  '), [])
  const places = await geocode(' Caulfield & A ')
  assert.deepEqual(
    places.map((p) => p.name),
    ['Caulfield', '7 Main St'],
  )
  assert.match(places[0].detail!, /Caulfield East/)
  assert.equal(network.mock.callCount(), 1)
})

test('plan sorts by arrival, separates schedules and predictions, and decodes lon/lat', async (t) => {
  intercept(t, (url) => {
    assert.equal(url.pathname, '/api/v6/plan')
    assert.match(url.searchParams.get('transitModes') ?? '', /SUBWAY/)
    assert.equal(url.searchParams.get('fromPlace'), '-37.877400,145.042400')
    return {
      itineraries: [
        { legs: [{ ...ride, mode: 'SUBWAY', endTime: time(89), tripId: 'other' }] },
        { legs: [{ ...ride, cancelled: true }] },
        { legs: [{ ...ride, to: { ...to, dropoffType: 'NOT_ALLOWED' } }] },
        { legs: [walk, ride] },
      ],
    }
  })
  const results = await plan(origin, destination)
  assert.deepEqual(
    results.map((r) => r.journey.legs.at(-1)?.mode),
    ['bus', 'train'],
  )
  const { journey, changes } = results[0]
  const leg = journey.legs[1]
  assert.equal(journey.legs[0].from.name, origin.name)
  assert.equal(leg.start, ms(47))
  assert.equal(leg.end, ms(80))
  assert.equal(leg.tripId, id)
  assert.equal(leg.stops[0].id, 'O')
  assert.equal(leg.platform, '2')
  assert.deepEqual(leg.path[0], [origin.lon, origin.lat])
  assert.equal(changes[0].index, 1)
  assert.equal(changes[0].start, ms(48))
  assert.equal(changes[0].end, undefined)
})

test('direct-only requests one transit ride, allowing access and egress walks', async (t) => {
  const exit = { ...walk, from: to, to: destination, startTime: time(81), endTime: time(85) }
  const network = intercept(t, (url) => {
    assert.equal(url.pathname, '/api/v6/plan')
    assert.equal(url.searchParams.get('maxTransfers'), '0')
    assert.equal(url.searchParams.get('joinInterlinedLegs'), 'true')
    assert.equal(url.searchParams.get('directModes'), '')
    const modes = url.searchParams.get('transitModes')?.split(',')
    for (const mode of ['RAIL', 'SUBWAY', 'TRAM', 'BUS']) assert.ok(modes?.includes(mode))
    return {
      direct: [{ legs: [walk] }],
      itineraries: [
        { transfers: 0, legs: [walk, ride, exit] },
        { legs: [{ ...ride, mode: 'TRAM', tripId: 'tram' }] },
        { transfers: 0, legs: [{ ...ride, cancelled: true }] },
      ],
    }
  })
  const results = await plan(origin, destination, undefined, true)
  assert.equal(network.mock.callCount(), 1)
  assert.deepEqual(
    results.map((r) => r.journey.legs.map((l) => l.mode)),
    [['tram'], ['walk', 'bus', 'walk']],
  )
  assert.equal(results[1].changes[0].index, 1)
  assert.equal(results[1].journey.legs[1].tripId, id)
})

test('direct-only rejects ambiguous trips and conflicting transfer counts without a fallback query', async (t) => {
  const next = { ...ride, tripId: 'different-trip-same-route' }
  const network = intercept(t, () => ({
    itineraries: [
      { transfers: 0, legs: [walk] },
      { transfers: 1, legs: [ride] },
      { transfers: '0', legs: [ride] },
      { transfers: null, legs: [ride] },
      { transfers: 0, legs: [ride, next] },
      { legs: [ride, walk, next] },
      { transfers: 0, legs: [ride, { ...next, interlineWithPreviousLeg: true }] },
    ],
  }))
  assert.deepEqual(await plan(origin, destination, undefined, true), [])
  assert.equal(network.mock.callCount(), 1)
})

test('ordinary planning continues to allow transfers on the same route', async (t) => {
  const network = intercept(t, (url) => {
    assert.equal(url.searchParams.has('maxTransfers'), false)
    assert.equal(url.searchParams.get('joinInterlinedLegs'), 'true')
    return { itineraries: [{ transfers: 1, legs: [ride, { ...ride, tripId: 'other' }] }] }
  })
  const [{ journey }] = await plan(origin, destination)
  assert.deepEqual(
    journey.legs.map((leg) => leg.tripId),
    [id, 'other'],
  )
  assert.equal(network.mock.callCount(), 1)
})

test('ordinary results cannot become false direct rides when filtered locally', async (t) => {
  const next = { ...ride, tripId: 'other' }
  intercept(t, () => ({
    itineraries: [
      { transfers: 1, legs: [walk, ride] },
      { transfers: '0', legs: [ride] },
      { transfers: null, legs: [ride] },
      { transfers: 0, legs: [ride, next] },
      { transfers: 3, legs: [ride, walk, next] },
      { legs: [ride, { ...next, interlineWithPreviousLeg: true }] },
      { transfers: 0, legs: [walk, { ...ride, tripId: 'valid' }] },
      { legs: [ride, walk, next] },
    ],
  }))
  const results = await plan(origin, destination)
  assert.deepEqual(
    results.map((r) => r.journey.legs.filter((l) => l.mode !== 'walk').map((l) => l.tripId)),
    [['valid'], [id, 'other']],
  )
})

test('a late departure remains available for retention without inventing an arrival', async (t) => {
  const delayed = {
    ...ride,
    from: { ...from, departure: time(90) },
    to: { ...to, arrival: time(123), arrivalTimestampReason: 'PROPAGATED' },
    startTime: time(90),
    endTime: time(123),
  }
  intercept(t, (url) =>
    url.pathname.endsWith('/plan') ? { itineraries: [{ legs: [delayed] }] } : { legs: [delayed] },
  )
  const [{ journey, changes }] = await plan(origin, destination)
  for (const [update] of [changes, await refresh(journey)]) {
    assert.equal(update.status, 'updated')
    assert.equal(update.start, ms(90))
    assert.equal(update.end, undefined)
  }
  assert.equal(journey.legs[0].end, ms(80))
})

test('refresh uses trip and stop identities across midnight, without mutating the snapshot', async (t) => {
  intercept(t, (url) => {
    if (url.pathname.endsWith('/plan')) return planBody
    assert.equal(url.pathname, '/api/v6/trip')
    assert.equal(url.searchParams.get('tripId'), id)
    assert.equal(url.searchParams.has('fromPlace'), false)
    return {
      legs: [
        {
          ...trip,
          intermediateStops: [
            { ...from, scheduledDeparture: time(37) },
            { ...from, departure: time(53) },
            trip.intermediateStops[1],
          ],
        },
      ],
    }
  })
  const [{ journey }] = await plan(origin, destination)
  const before = structuredClone(journey)
  const [update] = await refresh(journey)
  assert.equal(update.index, 1)
  assert.equal(update.start, ms(53))
  assert.equal(update.end, ms(81))
  assert.deepEqual(journey, before)
})

test('wrong trip, duplicate loop visit or changed service day cannot silently replace a trip', async (t) => {
  let payload: unknown
  intercept(t, (url) => (url.pathname.endsWith('/plan') ? planBody : payload))
  const [{ journey }] = await plan(origin, destination)
  for (const segment of [
    { ...trip, tripId: 'other', cancelled: true },
    {
      ...trip,
      cancelled: true,
      intermediateStops: [{ ...from, scheduledDeparture: time(47 + 1440) }, to],
    },
    { ...trip, cancelled: true, intermediateStops: [{ ...from, stopId: 'different' }, to] },
    { ...trip, cancelled: true, intermediateStops: [to, from] },
    { ...trip, intermediateStops: [from, ...trip.intermediateStops] },
    { ...trip, intermediateStops: [{ ...from, scheduledDeparture: time(47 + 1440) }, to] },
    { ...trip, intermediateStops: [to, from] },
    { ...trip, intermediateStops: [from, { ...to, stopId: 'other' }] },
  ]) {
    payload = { legs: [segment] }
    assert.equal((await refresh(journey))[0].status, 'unknown')
  }
})

test('cancellation, skipped stop and applicable closure override fresh times, absent data stays schedule-only', async (t) => {
  let payload: unknown
  intercept(t, (url) => (url.pathname.endsWith('/plan') ? planBody : { legs: [payload] }))
  const [{ journey }] = await plan(origin, destination)
  payload = { ...trip, cancelled: true }
  assert.equal((await refresh(journey))[0].status, 'cancelled')
  payload = { ...trip, intermediateStops: [from, { ...to, cancelled: true }] }
  assert.equal((await refresh(journey))[0].status, 'skipped')
  payload = {
    ...trip,
    alerts: [{ effect: 'NO_SERVICE', impactPeriod: [{ start: time(47), end: time(50) }] }],
  }
  assert.equal((await refresh(journey))[0].status, 'cancelled')
  payload = { ...trip, intermediateStops: [{ ...from, departureTimestampReason: 'NO_RT_DATA' }, to] }
  assert.deepEqual(await refresh(journey), [])
  payload = {
    ...trip,
    intermediateStops: [{ ...from, departureTimestampReason: 'INCONSISTENT_RT' }, to],
  }
  assert.deepEqual(await refresh(journey), [])
})

test('one failed trip does not hide the other result, and demo refresh never contacts the network', async (t) => {
  const network = intercept(t, (url) => {
    if (url.pathname.endsWith('/plan')) return planBody
    if (url.searchParams.get('tripId') !== id) return new Response(null, { status: 404 })
    return { legs: [trip] }
  })
  const [{ journey }] = await plan(origin, destination)
  assert.deepEqual(await refresh({ ...journey, source: 'demo' }), [])
  assert.equal(network.mock.callCount(), 1)
  journey.legs.push({ ...journey.legs[1], tripId: 'missing' })
  const updates = await refresh(journey)
  assert.deepEqual(
    updates.map((u) => u.status),
    ['updated', 'unknown'],
  )
})

test('abort and invalid inputs are local, rate limit error is actionable', async (t) => {
  const network = intercept(t, () => new Response(null, { status: 429 }))
  await assert.rejects(plan(origin, { ...destination, lat: 45 }), /墨尔本/)
  await assert.rejects(geocode('station', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(network.mock.callCount(), 0)
  await assert.rejects(plan(origin, destination), /太频繁/)
})
test('walking legs tied to a delayed service move to its schedule exactly once, even for propagated times', async (t) => {
  const access = {
    ...walk,
    startTime: time(39),
    endTime: time(49),
    scheduledStartTime: time(39),
    scheduledEndTime: time(49),
  }
  const changed = {
    ...ride,
    startTime: time(49),
    from: { ...from, departure: time(49), departureTimestampReason: 'PROPAGATED' },
    to: { ...to, arrivalTimestampReason: 'PREDICTED' },
  }
  const exit = { ...walk, from: to, to: destination, startTime: time(81), endTime: time(92) }
  intercept(t, () => ({ itineraries: [{ legs: [access, changed, exit] }] }))
  const [r] = await plan(origin, destination)
  assert.deepEqual(
    r.journey.legs.map((l) => [l.start, l.end]),
    [
      [ms(37), ms(47)],
      [ms(47), ms(80)],
      [ms(80), ms(91)],
    ],
  )
  assert.equal(r.changes[0].start, undefined, 'a propagated departure remains unconfirmed')
  assert.equal(r.changes[0].end, ms(81))
  const { destinationEstimate } = await import('../src/ranking.ts')
  assert.equal(destinationEstimate(r, Date.now()), ms(92), 'the one-minute delay is counted once')
})
test('an early alighting changes the egress walk only once, never an unrelated planned wait', async (t) => {
  const earlier = {
    ...ride,
    endTime: time(78),
    to: { ...to, arrival: time(78), arrivalTimestampReason: 'PREDICTED' },
  }
  const exit = { ...walk, from: to, to: destination, startTime: time(78), endTime: time(85) }
  intercept(t, () => ({ itineraries: [{ legs: [walk, earlier, exit] }] }))
  const [r] = await plan(origin, destination)
  assert.deepEqual(
    r.journey.legs.map((l) => [l.start, l.end]),
    [
      [ms(41), ms(46)],
      [ms(47), ms(80)],
      [ms(80), ms(87)],
    ],
  )
  const { destinationEstimate } = await import('../src/ranking.ts')
  assert.equal(destinationEstimate(r, Date.now()), ms(85))
})
