import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { pollAfterHeader } from '../src/cloudContract.ts'
import { readVictoria, watchPayload } from '../src/live.ts'
import { refreshJourney } from '../src/useRefresh.ts'
import type { Journey, Leg } from '../src/types.ts'

const now = Date.parse('2026-12-25T04:45Z')
const from = {
  name: 'Flagstaff',
  id: 'au-vic-Transport-Victoria-metro-trams_18201',
  lat: -37.812,
  lon: 144.957,
}
const to = {
  name: 'Melbourne Zoo',
  id: 'au-vic-Transport-Victoria-metro-trams_18546',
  lat: -37.782,
  lon: 144.949,
}
const tram: Leg = {
  from,
  to,
  route: '58',
  direction: 'West Coburg',
  mode: 'tram',
  tripId: '20261225_15:19_au-vic-Transport-Victoria-metro-trams_03-58--11-UL-149434945',
  start: now + 720000,
  end: now + 1500000,
  stops: [],
  path: [],
  distance: 4200,
}
const j: Journey = { id: 'fixture-only', source: 'live', from, to, savedAt: now, legs: [tram] }
const bus: Leg = {
  ...tram,
  route: '404',
  tripId: 'other-source',
  mode: 'bus',
  start: now + 1900000,
  end: now + 2100000,
}
const direct = { index: 0, checkedAt: now - 20000, status: 'updated', end: tram.end + 240000 }
const signal = new AbortController().signal

function fixture(t: TestContext, local: () => Promise<Response>, missing = false) {
  const calls: string[] = []
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { value: { hostname: '127.0.0.1' }, configurable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'location', previous)
    else Reflect.deleteProperty(globalThis, 'location')
  })
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init: RequestInit) => {
    if (String(input) === '/api/tripkeep/updates') {
      calls.push('feed')
      assert.equal(init.credentials, 'omit')
      assert.equal(init.cache, 'no-store')
      assert.deepEqual(JSON.parse(String(init.body)), watchPayload(j, now))
      return local()
    }
    const url = new URL(input)
    assert.equal(url.origin + url.pathname, 'https://api.transitous.org/api/v6/trip')
    const id = url.searchParams.get('tripId')
    const leg = id === bus.tripId ? bus : tram
    assert.equal(leg.tripId, id)
    calls.push(leg.route)
    if (missing) return new Response(null, { status: 503 })
    const arrival = new Date(leg.end).toISOString()
    return Response.json({
      legs: [
        {
          mode: leg.mode.toUpperCase(),
          tripId: id,
          realTime: true,
          from: { stopId: leg.from.id, scheduledDeparture: new Date(leg.start).toISOString() },
          to: {
            stopId: leg.to.id,
            scheduledArrival: arrival,
            arrival,
            arrivalTimestampReason: 'PREDICTED',
          },
        },
      ],
    })
  })
  return calls
}

test('an opted-in check prefers the official stop event without re-querying an already matched vehicle', async (t) => {
  const calls = fixture(t, async () => Response.json([direct]))
  assert.deepEqual(await refreshJourney(j, signal, true), [{ ...direct, origin: 'victoria' }])
  assert.deepEqual(calls, ['feed'])
  assert.deepEqual(await refreshJourney(j, signal, false), [
    { index: 0, checkedAt: now, status: 'updated', start: undefined, end: tram.end },
  ])
  assert.deepEqual(calls, ['feed', '58'])
  assert.deepEqual(await refreshJourney({ ...j, source: 'demo' }, signal, true), [])
  assert.deepEqual(calls, ['feed', '58'])
})
test('one mixed-trip refresh retains non-Victoria indices and ignores unrequested feed data', async (t) => {
  const calls = fixture(t, async () =>
    Response.json([direct, { ...direct, index: 2, status: 'cancelled', end: undefined }]),
  )
  const trip = { ...j, legs: [tram, { ...tram, mode: 'walk' as const }, bus] }
  const result = await refreshJourney(trip, signal, true)
  assert.deepEqual(calls, ['feed', '404'])
  assert.deepEqual(
    result.map((c) => [c.index, c.end, c.origin]),
    [
      [0, direct.end, 'victoria'],
      [2, bus.end, undefined],
    ],
  )
})
test('an unavailable non-Victoria leg cannot bury a direct cancellation', async (t) => {
  const closure = { index: 0, checkedAt: now - 10000, status: 'cancelled' }
  const calls = fixture(t, async () => Response.json([closure]), true)
  const result = await refreshJourney({ ...j, legs: [tram, bus] }, signal, true)
  assert.deepEqual(calls, ['feed', '404'])
  assert.deepEqual(result, [
    { ...closure, origin: 'victoria' },
    { index: 1, checkedAt: now, status: 'unknown' },
  ])
})
test('a stale or failed feed falls back only on explicit refresh and never claims a direct observation', async (t) => {
  let stale = true
  const calls = fixture(t, async () =>
    stale ? Response.json([{ ...direct, checkedAt: now - 91000 }]) : new Response(null, { status: 503 }),
  )
  for (const mode of [true, false]) {
    stale = mode
    const [c] = await refreshJourney(j, signal, true)
    assert.equal(c.origin, undefined)
    assert.equal(c.end, tram.end)
  }
  assert.deepEqual(calls, ['feed', '58', 'feed', '58'])
})
test('a manual refresh shares a matching foreground poll, with independent cancellation and no extra planning', async (t) => {
  let finish!: (r: Response) => void
  const pending = new Promise<Response>((resolve) => {
    finish = resolve
  })
  const calls = fixture(t, () => pending)
  const controller = new AbortController()
  const poll = readVictoria(j, watchPayload(j, now), controller.signal)
  const click = refreshJourney(j, signal, true)
  controller.abort()
  await assert.rejects(poll, { name: 'AbortError' })
  finish(Response.json([direct]))
  assert.deepEqual(await click, [{ ...direct, origin: 'victoria' }])
  assert.deepEqual(calls, ['feed'])
})
test('aborting a manual refresh does not trigger a journey-provider fallback', async (t) => {
  const calls = fixture(t, async () => Response.json([]))
  const controller = new AbortController()
  const click = refreshJourney(j, controller.signal, true)
  controller.abort()
  await assert.rejects(click, { name: 'AbortError' })
  assert.deepEqual(calls, ['feed'])
})

test('foreground readers receive the local delay on errors and cached hits, ignoring invalid hints', async (t) => {
  const replies = [
    new Response(null, { status: 503, headers: { 'Retry-After': '1' } }),
    new Response(null, { status: 503, headers: { 'Retry-After': '130' } }),
    Response.json([direct], { headers: { [pollAfterHeader]: '9' } }),
    ...['', '0', '-1', '1.5', 'NaN', '2147483648'].map(
      (value) => new Response(null, { status: 503, headers: { 'Retry-After': value } }),
    ),
  ]
  fixture(t, async () => replies.shift()!)
  const delays: number[] = []
  const read = () => readVictoria(j, watchPayload(j, now), signal, (ms) => delays.push(ms))
  await assert.rejects(read())
  await assert.rejects(read())
  assert.equal((await read())[0].status, 'updated')
  while (replies.length) await assert.rejects(read())
  assert.deepEqual(delays, [1000, 130000, 9000])
})
