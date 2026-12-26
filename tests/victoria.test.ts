import assert from 'node:assert/strict'
import test from 'node:test'
import bindings, { type transit_realtime as G } from 'gtfs-realtime-bindings'
import { createVictoria, parseRide } from '../server/victoria.ts'

const rt = bindings.transit_realtime
const now = Date.parse('2026-12-23T08:25:00+11:00')
const sec = now / 1000
const tram = 'au-vic-Transport-Victoria-metro-trams'
const train = 'au-vic-Transport-Victoria-metro-trains'
const bus = 'au-vic-Transport-Victoria-myki-buses'
const regional = 'au-vic-Transport-Victoria-regional-trains'
const base = 'https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime/v1/'
const ride = {
  index: 1,
  mode: 'tram',
  tripId: '20261223_08:00_' + tram + '__58_run',
  fromId: tram + '_stop_A',
  toId: tram + '_stop_B',
  start: now,
  end: now + 600_000,
}
const busLeg = {
  ...ride,
  index: 4,
  mode: 'bus',
  tripId: ride.tripId.replace(tram, bus),
  fromId: bus + '_a',
  toId: bus + '_b',
}
const trip = { tripId: '_58_run', startDate: '20261223', startTime: '08:00:00' }
const board = { stopId: 'stop_A', stopSequence: 9, departure: { time: sec + 120 } }
const alight = { stopId: 'stop_B', stopSequence: 16, arrival: { time: sec + 725 } }
const normal = {
  index: 1,
  status: 'updated',
  start: now + 120000,
  end: now + 725000,
  checkedAt: now - 9000,
}
const signal = new AbortController().signal
type Stop = G.TripUpdate.IStopTimeUpdate
function update(stops: Stop[] = [board, alight], fields: Partial<G.ITripUpdate> = {}): G.ITripUpdate {
  return { trip, timestamp: sec - 9, stopTimeUpdate: stops, ...fields }
}
function feed(updates: G.ITripUpdate[] = [update()], header: Partial<G.IFeedHeader> = {}) {
  const message = rt.FeedMessage.create({
    header: { gtfsRealtimeVersion: '2.0', timestamp: sec - 3, ...header },
    entity: updates.map((tripUpdate, i) => ({ id: String(i), tripUpdate })),
  })
  return new Response(Uint8Array.from(rt.FeedMessage.encode(message).finish()))
}
const read = (body = { rides: [ride] }, response = feed()) =>
  createVictoria(
    'fixture',
    async () => response,
    () => now,
  )(body, signal)
const getUpdates = (...rows: G.ITripUpdate[]) => read(undefined, feed(rows))
const unknown = [{ index: 1, status: 'unknown', checkedAt: now - 9000 }]

test('Victoria parses the exact dated feed tag, retaining all underscores in GTFS identifiers', () => {
  assert.deepEqual(parseRide(ride), {
    index: 1,
    mode: 'tram',
    feed: 'tram',
    tripId: '_58_run',
    fromId: 'stop_A',
    toId: 'stop_B',
    start: now,
    end: ride.end,
    startDate: '20261223',
    startTime: '08:00',
  })
  for (const input of [
    null,
    {},
    [],
    { ...ride, toId: ride.fromId },
    { ...ride, fromId: bus + '_stop_A' },
    { ...ride, mode: 'bus' },
    { ...ride, index: -1 },
    { ...ride, index: 1.1 },
    { ...ride, tripId: ride.tripId.replace('metro-trams', 'metro-trams-x') },
    { ...ride, tripId: ride.tripId.replace('08:00', '08:60') },
    { ...ride, tripId: ride.tripId.replace('20261223', '20260231') },
    { ...ride, tripId: ride.tripId.replace('20261223', '20261220') },
    { ...ride, tripId: ride.tripId + '\n' },
    { ...ride, start: NaN },
    { ...ride, end: now - 1 },
    { ...ride, fromId: tram + '_' },
    { ...ride, extra: true },
  ])
    assert.equal(parseRide(input), undefined)
})

test('Victoria sends only a fixed per-feed GET and a server header, even in a mixed client batch', async () => {
  const urls: string[] = []
  const send: typeof fetch = async (url, init) => {
    urls.push(String(url))
    assert.equal(init?.method, 'GET')
    assert.equal(new Headers(init?.headers).get('KeyID'), 'fixture')
    assert.equal(init?.body, undefined)
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.credentials, 'omit')
    assert.equal(init?.cache, 'no-store')
    return feed()
  }
  const request = createVictoria('fixture', send, () => now)
  const rides = [tram, train, bus, regional].map((name, index) => ({
    ...ride,
    index,
    mode: name === tram ? 'tram' : name === bus ? 'bus' : 'train',
    tripId: ride.tripId.replace(tram, name),
    fromId: name + '_stop_A',
    toId: name + '_stop_B',
  }))
  const result = await request(
    { rides: [...rides, { ...ride, index: 4, tripId: 'not-Victoria' }] },
    signal,
  )
  assert.deepEqual(
    result,
    rides.map(({ index }) => ({ ...normal, index })),
  )
  assert.deepEqual(
    urls.sort(),
    ['bus', 'metro', 'tram', 'vline'].map((x) => base + x + '/trip-updates'),
  )
})

test('Victoria rejects extra data, ambiguous indices, oversized batches and unsafe configuration before fetching', async () => {
  let calls = 0
  const send: typeof fetch = async () => {
    calls++
    return feed()
  }
  const request = createVictoria('fixture', send, () => now)
  for (const body of [
    null,
    {},
    [],
    { rides: [] },
    { rides: 'tram' },
    { rides: [ride, ride] },
    { rides: [ride], url: 'https://elsewhere.invalid/' },
    { rides: [ride, { ...ride, key: 'x' }] },
    { rides: Array.from({ length: 9 }, (_, i) => ({ ...ride, index: i })) },
  ])
    await assert.rejects(request(body, signal))
  for (const key of ['', 'bad\nkey'])
    await assert.rejects(async () => createVictoria(key, send, () => now)({ rides: [ride] }, signal))
  assert.deepEqual(await request({ rides: [{ ...ride, tripId: 'demo' }] }, signal), [])
  assert.equal(calls, 0)
})

test('Victoria accepts service-day times over 24h and filters a same-number vehicle on a different day', async () => {
  const late = { ...ride, tripId: ride.tripId.replace('20261223_08', '20261222_32') }
  assert.equal(parseRide(late)?.startTime, '32:00')
  assert.deepEqual(
    await read(
      { rides: [late] },
      feed([
        update(),
        update(undefined, { trip: { ...trip, startDate: '20261222', startTime: '32:00:00' } }),
      ]),
    ),
    [normal],
  )
  for (const extra of [
    { startDate: '20261222' },
    { startDate: undefined },
    { startTime: '07:00:00' },
    { startTime: '08:00:87' },
    { tripId: '58_run' },
    { scheduleRelationship: 1 },
    { scheduleRelationship: 6 },
  ])
    assert.deepEqual(await getUpdates(update(undefined, { trip: { ...trip, ...extra } })), [])
  assert.deepEqual(await getUpdates(update(undefined, { trip: { ...trip, startTime: undefined } })), [
    normal,
  ])
  assert.deepEqual(await getUpdates(update(), update()), unknown)
})

test('Victoria uses source times, never extends a snapshot on cache reads, and handles absent entity timestamps', async () => {
  let time = now,
    calls = 0
  const request = createVictoria(
    'fixture',
    async () => {
      calls++
      return feed([update(undefined, { timestamp: sec - 85 })])
    },
    () => time,
  )
  const load = () => request({ rides: [ride] }, signal)
  assert.deepEqual(await load(), [{ ...normal, checkedAt: now - 85000 }])
  time += 5001
  assert.deepEqual(await load(), [])
  assert.equal(calls, 1)
  assert.deepEqual(await getUpdates(update(undefined, { timestamp: undefined })), [
    { ...normal, checkedAt: now - 3000 },
  ])
  for (const timestamp of [sec - 91, sec + 2, 0]) {
    assert.deepEqual(await getUpdates(update(undefined, { timestamp })), [])
    assert.deepEqual(await read(undefined, feed(undefined, { timestamp })), [])
  }
  assert.deepEqual(await read(undefined, feed(undefined, { timestamp: undefined })), [])
})

test('Victoria reports the boarding prediction independently when the tram feed stops before the destination', async () => {
  assert.deepEqual(await getUpdates(update([board])), [
    { index: 1, status: 'updated', checkedAt: now - 9000, start: now + 120000 },
  ])
  assert.deepEqual(await getUpdates(update([alight])), [
    { index: 1, status: 'updated', checkedAt: now - 9000, end: now + 725000 },
  ])
  assert.deepEqual(
    await getUpdates(
      update([
        { ...board, stopSequence: undefined },
        { ...alight, stopSequence: undefined },
      ]),
    ),
    [normal],
  )
  assert.deepEqual(
    await getUpdates(update([{ ...board, departure: { time: sec + 120, delay: 0 } }, alight])),
    [normal],
  )
  assert.deepEqual(await getUpdates(update([{ ...board, departure: { delay: 120 } }, alight])), [normal])
  assert.deepEqual(
    await getUpdates(
      update([
        { ...board, stopId: undefined },
        { ...alight, stopId: undefined },
      ]),
    ),
    [],
  )
  assert.deepEqual(await getUpdates(update([], { delay: 60 })), [])
})

test('Victoria does not mistake service cancellation, skipped board/alight, changed stops or no data for an ETA', async () => {
  assert.deepEqual(await getUpdates(update([], { trip: { ...trip, scheduleRelationship: 3 } })), [
    { index: 1, status: 'cancelled', checkedAt: now - 9000 },
  ])
  for (const stops of [
    [{ ...board, scheduleRelationship: 1 }, alight],
    [board, { ...alight, scheduleRelationship: 1 }],
    [{ ...board, stopTimeProperties: { pickupType: 1 } }, alight],
    [board, { ...alight, stopTimeProperties: { dropOffType: 1 } }],
  ])
    assert.deepEqual(await getUpdates(update(stops)), [
      { index: 1, status: 'skipped', checkedAt: now - 9000 },
    ])
  for (const stops of [
    [{ ...board, stopTimeProperties: { assignedStopId: 'other' } }, alight],
    [board, { ...alight, stopTimeProperties: { assignedStopId: 'other' } }],
    [{ ...board, scheduleRelationship: 2, departure: undefined }, alight],
    [board, { ...alight, scheduleRelationship: 2 }],
    [{ ...board, stopTimeProperties: { pickupType: 2 } }, alight],
  ])
    assert.deepEqual(await getUpdates(update(stops)), unknown)
})

test('Victoria refuses loop ambiguity, reversed stop sequences, and impossible or inconsistent timestamp pairs', async () => {
  for (const stops of [
    [board, board, alight],
    [board, alight, { ...alight, stopSequence: 18 }],
    [alight, board],
    [board, { ...alight, stopSequence: 8 }],
    [board, { ...alight, stopSequence: 9 }],
    [board, { ...alight, arrival: { time: sec + 40 } }],
    [board, { ...alight, arrival: { time: sec + 864000 } }],
    [board, { ...alight, arrival: { time: sec + 120 } }],
    [board, { ...alight, arrival: { time: sec + 23000 } }],
    [{ ...board, arrival: { time: sec + 121 } }, alight],
    [{ ...board, departure: { time: 0 } }, alight],
    [{ ...board, departure: { time: sec + 100, scheduledTime: sec + 999 } }, alight],
  ])
    assert.deepEqual(await getUpdates(update(stops)), unknown)
})

test('Victoria coalesces a feed request, independently filters each passenger and limits reads for 60s', async () => {
  let time = now,
    calls = 0
  const request = createVictoria(
    'fixture',
    async () => {
      calls++
      return feed()
    },
    () => time,
  )
  const none = { ...ride, tripId: ride.tripId + '-extra' }
  const query = (r = ride) => request({ rides: [r] }, signal)
  assert.deepEqual(await Promise.all([query(), query(none), query()]), [[normal], [], [normal]])
  time += 59999
  assert.deepEqual(await query(), [normal])
  assert.equal(calls, 1)
  time++
  assert.deepEqual(await query(), [normal])
  assert.equal(calls, 2)
})

test('Victoria cancels only the abandoning consumer, and stops the upstream fetch when everyone leaves', async () => {
  let resolve!: (v: Response) => void, upstream: AbortSignal | undefined
  const request = createVictoria(
    'fixture',
    async (_, init) => {
      upstream = init?.signal ?? undefined
      return new Promise<Response>((r) => {
        resolve = r
      })
    },
    () => now,
  )
  const first = new AbortController()
  const user = request({ rides: [ride] }, first.signal)
  const other = request({ rides: [ride] }, signal)
  first.abort()
  await assert.rejects(user)
  assert.equal(upstream?.aborted, false)
  resolve(feed())
  assert.deepEqual(await other, [normal])
  const end = new AbortController()
  const last = createVictoria(
    'fixture',
    async (_, init) => {
      upstream = init?.signal ?? undefined
      return new Promise<Response>((r) => {
        resolve = r
      })
    },
    () => now,
  )({ rides: [ride] }, end.signal)
  end.abort()
  await assert.rejects(last)
  assert.equal(upstream?.aborted, true)
  resolve(feed())
  const preAborted = createVictoria(
    'fixture',
    async () => {
      throw new Error('must not run')
    },
    () => now,
  )
  await assert.rejects(preAborted({ rides: [ride] }, end.signal))
})

test('Victoria backs off on rate limits and authentication errors, without implicit retries or leaking details', async () => {
  for (const status of [401, 403, 429]) {
    let calls = 0,
      t = now
    const request = createVictoria(
      'fixture',
      async () => {
        calls++
        return new Response('provider-private', { status, headers: { 'Retry-After': '130' } })
      },
      () => t,
    )
    const failed = () =>
      assert.rejects(
        request({ rides: [ride] }, signal),
        (e: Error) => !e.message.includes('provider-private') && !e.message.includes('fixture'),
      )
    await failed()
    t += 120000
    await failed()
    assert.equal(calls, 1)
    t += 900000
    await failed()
    assert.equal(calls, 2)
  }
})

test('Victoria rejects damaged Protobuf and unsupported deltas, while preserving healthy independent modes', async () => {
  for (const resp of [
    new Response('bad protobuf'),
    feed(undefined, { incrementality: 1 }),
    new Response('xx', { headers: { 'content-length': '99999999' } }),
  ]) {
    await assert.rejects(read(undefined, resp))
  }
  const request = createVictoria(
    'fixture',
    async (url) => {
      if (String(url).includes('/bus/')) throw new Error('private')
      return feed()
    },
    () => now,
  )
  const second = {
    ...ride,
    index: 4,
    mode: 'bus',
    tripId: ride.tripId.replace(tram, bus),
    fromId: bus + '_a',
    toId: bus + '_b',
  }
  assert.deepEqual(await request({ rides: [ride, second] }, signal), [normal])
})

test('Victoria treats Melbourne daylight saving and midnight as GTFS service-day instants', () => {
  const spring = Date.parse('2026-10-04T01:00:00+10:00')
  const autumn = Date.parse('2026-04-05T02:00:00+10:00')
  for (const [date, start] of [
    ['20261004', spring],
    ['20260405', autumn],
  ] as const) {
    const input = { ...ride, tripId: date + '_02:00_' + tram + '_abc', start, end: start + 300000 }
    assert.equal(parseRide(input)?.startDate, date)
    assert.equal(parseRide({ ...input, start: start - 600000 }), undefined)
  }
  const start = Date.parse('2026-12-24T01:30:00+11:00')
  assert.equal(
    parseRide({ ...ride, tripId: '20261223_25:10_' + tram + '_train', start, end: start + 300000 })
      ?.startTime,
    '25:10',
  )
})
test('Victoria never infers the second stop or masks a stale or conflicting report', async () => {
  const partial = [{ index: 1, status: 'updated', start: now + 120000, checkedAt: now - 9000 }]
  assert.deepEqual(
    await getUpdates(update([board, { stopId: 'stop_B', stopSequence: 15, scheduleRelationship: 2 }])),
    partial,
  )
  assert.deepEqual(
    await getUpdates(
      update([board, { stopId: 'elsewhere', stopSequence: 15, arrival: { time: sec + 123 } }]),
    ),
    partial,
  )
  assert.deepEqual(
    await getUpdates(
      update([board, { stopSequence: 15, stopTimeProperties: { assignedStopId: 'moved' } }]),
    ),
    unknown,
  )
  assert.deepEqual(await getUpdates(update(), update([board], { timestamp: sec - 12 })), [
    { ...unknown[0], checkedAt: now - 12000 },
  ])
  assert.deepEqual(await getUpdates(update(), update([board], { timestamp: sec - 120 })), [])
  assert.deepEqual(await getUpdates(update([board], { timestamp: sec - 2 })), [])
})
test('Victoria allows a replacement attempt only after Retry-After has elapsed, and strips transport errors', async () => {
  let count = 0,
    time = now
  const request = createVictoria(
    'fixture',
    async () => {
      if (++count === 1)
        return new Response('', {
          status: 429,
          headers: { 'retry-after': new Date(now + 3 * minute).toUTCString() },
        })
      throw new Error('secret-provider-detail')
    },
    () => time,
  )
  const minute = 60000
  const attempt = () =>
    assert.rejects(request({ rides: [ride] }, signal), (e: Error) => e.message === '实时车况暂时不可用')
  await attempt()
  time += 3 * minute - 1
  await attempt()
  assert.equal(count, 1)
  time++
  await attempt()
  assert.equal(count, 2)
})

test('Victoria returns distinct trips within a single authenticated feed in passenger order', async () => {
  const extra = { ...ride, index: 3, tripId: ride.tripId.replace('__58_run', '_next_58') }
  const modified = { ...ride, index: 5, tripId: ride.tripId.replace('__58_run', '_added') }
  const changed = update(undefined, { trip: { ...trip, tripId: 'next_58', scheduleRelationship: 3 } })
  const added = update(undefined, { trip: { ...trip, tripId: 'added', scheduleRelationship: 1 } })
  let calls = 0
  const request = createVictoria(
    'fixture',
    async () => {
      calls++
      return feed([changed, added, update()])
    },
    () => now,
  )
  assert.deepEqual(await request({ rides: [ride, modified, extra] }, signal), [
    normal,
    { index: 3, status: 'cancelled', checkedAt: normal.checkedAt },
  ])
  assert.equal(calls, 1)
})

test('a cancelled Tram 58 reader returning at 59s needs only the remaining second', async () => {
  let time = now
  const attempts: number[] = []
  const watch = createVictoria(
    'fixture',
    async (_, init) => {
      attempts.push(time - now)
      if (attempts.length > 1) return feed()
      return new Promise<Response>((_, reject) => {
        const s = init!.signal!
        s.addEventListener('abort', () => reject(s.reason), { once: true })
      })
    },
    () => time,
  )
  const body = { rides: [ride] }
  const reader = new AbortController()
  const pending = watch(body, reader.signal)
  time += 100
  reader.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  time = now + 59000
  await assert.rejects(watch(body, signal), { retryAfter: 1 })
  time = now + 59999
  await assert.rejects(watch(body, signal), { retryAfter: 1 })
  assert.deepEqual(attempts, [0])
  time++
  assert.deepEqual(await watch(body, signal), [normal])
  assert.deepEqual(attempts, [0, 60000])
})

test('each feed keeps its own limit, and a healthy mode can refresh during a longer outage', async () => {
  let time = now
  const requests: string[] = []
  const watch = createVictoria(
    'fixture',
    async (url) => {
      const blocked = String(url).includes('/bus/')
      requests.push(blocked ? 'bus' : 'tram')
      if (!blocked) return feed()
      return new Response(null, { status: 429, headers: { 'Retry-After': '130' } })
    },
    () => time,
  )
  const delays: number[] = []
  const readBoth = () => watch({ rides: [ride, busLeg] }, signal, (seconds) => delays.push(seconds))
  await assert.rejects(watch({ rides: [busLeg] }, signal), { retryAfter: 130 })
  time += 1000
  assert.deepEqual(await readBoth(), [normal])
  time += 59000
  assert.deepEqual(await readBoth(), [normal])
  time += 1000
  await readBoth()
  time += 60000
  await readBoth()
  assert.deepEqual(delays, [60, 1, 60, 9])
  assert.deepEqual(requests, ['bus', 'tram', 'tram', 'tram'])
  time += 9000
  await readBoth()
  assert.deepEqual(requests.slice(-1), ['bus'])
})

test('a slow bus cannot hide a cancellation another rider has already fetched', async () => {
  let time = now
  const calls: number[] = []
  let release!: (value: Response) => void
  const waiting = new Promise<Response>((resolve) => {
    release = resolve
  })
  const watch = createVictoria(
    'fixture',
    async (url) => {
      calls.push(time - now)
      if (String(url).includes('/bus/')) return waiting
      if (time === now) return feed()
      const cancelled = update([], {
        trip: { ...trip, scheduleRelationship: rt.TripDescriptor.ScheduleRelationship.CANCELED },
        timestamp: sec + 58,
      })
      return feed([cancelled], { timestamp: sec + 59 })
    },
    () => time,
  )
  const tramOnly = { rides: [ride] }
  assert.deepEqual(await watch(tramOnly, signal), [normal])
  time += 59000
  const delays: number[] = []
  const both = watch({ rides: [ride, busLeg] }, signal, (delay) => delays.push(delay))
  time += 1000
  const latest = await watch(tramOnly, signal)
  assert.equal(latest[0].status, 'cancelled')
  time += 1000
  release(feed([]))
  assert.deepEqual(await both, latest)
  assert.deepEqual(delays, [58])
  assert.deepEqual(calls, [0, 59000, 60000])
})
