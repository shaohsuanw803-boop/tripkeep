import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import polyline from '@mapbox/polyline'
import { roadPlan } from '../src/road.ts'

// Self-contained MOTIS fixtures. Never send automated requests to the shared service.
const from = { name: '家', lat: -37.81929, lon: 144.95451, id: 'private-id' }
const to = { name: '学校', lat: -37.8002, lon: 144.9635, detail: 'private-note' }
const path: [number, number][] = [
  [from.lon, from.lat],
  [144.95547, -37.81435],
  [144.9626, -37.80994],
  [to.lon, to.lat],
]

function geometry(line: [number, number][]) {
  return {
    points: polyline.encode(
      line.map(([lon, lat]) => [lat, lon]),
      6,
    ),
    precision: 6,
    length: line.length,
  }
}

const walk = {
  mode: 'WALK',
  from: { ...from, name: 'START' },
  to: { ...to, name: 'END' },
  duration: 2180,
  distance: 2810.5,
  legGeometry: geometry(path),
}
const direct = { legs: [walk], transfers: 0, duration: walk.duration }

function intercept(t: TestContext, respond: () => unknown) {
  return t.mock.method(globalThis, 'fetch', async (_url: URL, _init: RequestInit) => {
    const data = respond()
    return data instanceof Response ? data : Response.json(data)
  })
}

test('a shared planning timeout during body download remains a timeout', async (t) => {
  const timeout = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
  intercept(t, () => {
    const response = Response.json({ itineraries: [] })
    t.mock.method(response, 'json', async () => {
      timeout.abort()
      throw new TypeError('body fetch interrupted')
    })
    return response
  })
  await assert.rejects(roadPlan(from, to, 'walk'), /超时/)
})

test('a walking preview requests only WALK, keeps personal labels local and reads direct[]', async (t) => {
  const network = intercept(t, () => ({ itineraries: [], direct: [direct] }))
  const route = await roadPlan(from, to, 'walk')
  assert.equal(network.mock.callCount(), 1)
  const [url, init] = network.mock.calls[0].arguments
  assert.ok(url instanceof URL && init)
  assert.equal(url.origin + url.pathname, 'https://api.transitous.org/api/v6/plan')
  assert.equal(init.credentials, 'omit')
  assert.equal(init.referrerPolicy, 'strict-origin')
  assert.equal(init.cache, 'no-store')
  const query = url.searchParams
  assert.equal(query.get('fromPlace'), '-37.819290,144.954510')
  assert.equal(query.get('toPlace'), '-37.800200,144.963500')
  assert.equal(query.get('transitModes'), '')
  assert.equal(query.get('directModes'), 'WALK')
  assert.equal(query.get('detailedLegs'), 'true')
  assert.ok(Number(query.get('maxDirectTime')) >= direct.duration)
  assert.doesNotMatch(decodeURIComponent(url.search), /家|学校|private|maxTransfers|pedestrianSpeed/)
  assert.deepEqual(route, { from, to, path, mode: 'walk', duration: 2180, distance: 2810.5 })
})

test('CAR uses routed endpoints and seconds, and lists the longest named streets in travel order', async (t) => {
  const snapped: typeof path = [[144.9551, -37.8189], ...path.slice(1)]
  const car = {
    ...walk,
    mode: 'CAR',
    duration: 262,
    distance: 2984,
    legGeometry: geometry([snapped[0], snapped[1], ...snapped.slice(1)]),
    steps: [
      { streetName: '', distance: 87 },
      { streetName: ' Spencer Street ', distance: 400 },
      { streetName: 'Spencer Street', distance: 444 },
      { streetName: 'Dudley Street', distance: 524 },
      { streetName: '32;55', distance: 2 },
      { streetName: 'Peel Street', distance: 864 },
      { streetName: 'Elizabeth Street', distance: 124 },
      { streetName: 'Grattan Street', distance: 539 },
    ],
  }
  const timed = {
    ...direct,
    duration: 262,
    startTime: '2026-12-22T11:11:00Z',
    endTime: '2026-12-22T11:15:00Z',
    legs: [car],
  }
  const network = intercept(t, () => ({ direct: [direct, timed] }))
  const result = await roadPlan(from, to, 'car')
  assert.equal(network.mock.callCount(), 1)
  const [url] = network.mock.calls[0].arguments
  assert.ok(url instanceof URL)
  assert.equal(url.searchParams.get('directModes'), 'CAR')
  assert.equal(url.searchParams.get('transitModes'), '')
  assert.deepEqual(result, {
    from,
    to,
    path: snapped,
    mode: 'car',
    duration: 262,
    distance: 2984,
    streets: ['Spencer Street', 'Peel Street', 'Grattan Street'],
  })
})

test('only complete, connected segments of the chosen mode can form the result', async (t) => {
  const first = { ...walk, legGeometry: geometry(path.slice(0, 2)), duration: 420, distance: 600 }
  const last = { ...walk, legGeometry: geometry(path.slice(1)), duration: 1760, distance: 2210.5 }
  const invalid = [
    { ...direct, legs: [first, { ...last, mode: 'BUS' }] },
    { ...direct, legs: [first, { ...last, legGeometry: geometry(path.slice(2)) }] },
    { ...direct, legs: [first, { ...last, cancelled: true }] },
    { ...direct, transfers: 1 },
  ]
  const network = intercept(t, () => ({ direct: [...invalid, { legs: [first, last] }] }))
  assert.deepEqual(await roadPlan(from, to, 'walk'), {
    from,
    to,
    path,
    mode: 'walk',
    duration: 2180,
    distance: 2810.5,
  })
  assert.equal(network.mock.callCount(), 1)
})

test('empty direct results never fall back to itineraries, another mode or another provider', async (t) => {
  const network = intercept(t, () => ({ direct: [], itineraries: [direct] }))
  await assert.rejects(roadPlan(from, to, 'walk'), /没查到.*步行/)
  await assert.rejects(roadPlan(from, to, 'car'), /没查到.*驾车/)
  assert.equal(network.mock.callCount(), 2)
})

test('rejects missing, inconsistent or corrupt route data without synthesising a straight line', async (t) => {
  const invalidLegs = [
    null,
    { mode: 'CAR' },
    { distance: 0 },
    { distance: -1 },
    { distance: 1e25 },
    { distance: 1 },
    { distance: '2810' },
    { distance: undefined },
    { cancelled: true },
    { duration: 0 },
    { duration: direct.duration + 500 },
    { legGeometry: undefined },
    { legGeometry: { points: '', precision: 6 } },
    { legGeometry: { ...walk.legGeometry, precision: 99 } },
    { legGeometry: { ...walk.legGeometry, length: 2 } },
    { legGeometry: { precision: 6, points: walk.legGeometry.points + '?' } },
    { legGeometry: geometry([path[0], path[0]]) },
    { legGeometry: geometry([path[0], [144.96, 91], path[3]]) },
    { legGeometry: geometry([path[0], [145.85, -37.62], path[3]]) },
    { legGeometry: geometry(path.toReversed()) },
  ]
  const invalid = [
    null,
    { itineraries: [direct] },
    { direct: 'WALK' },
    { direct: [null, {}, { legs: [] }] },
    { direct: [{ ...direct, duration: -1 }] },
    { direct: [{ ...direct, duration: '2180' }] },
    { direct: [{ ...direct, duration: null }] },
    { direct: [{ ...direct, transfers: 1 }] },
    ...invalidLegs.map((leg) => ({
      direct: [{ ...direct, legs: [leg && { ...walk, ...leg }] }],
    })),
  ]
  let payload: unknown
  const network = intercept(t, () => payload)
  for (const [index, body] of invalid.entries()) {
    payload = body
    await assert.rejects(roadPlan(from, to, 'walk'), /数据/, 'bad response ' + index)
  }
  assert.equal(network.mock.callCount(), invalid.length)
})

test('missing, out-of-area, identical or cancelled choices stay local', async (t) => {
  const network = intercept(t, () => ({}))
  await assert.rejects(roadPlan(from, { ...to, lon: 151.2 }, 'walk'), /墨尔本/)
  await assert.rejects(roadPlan({ ...from, lat: NaN }, to, 'car'), /墨尔本/)
  await assert.rejects(roadPlan(from, { ...to, name: '  ' }, 'walk'), /起点.*终点/)
  await assert.rejects(roadPlan(from, { ...from, name: '另一个名字' }, 'car'), /太近|相同/)
  await assert.rejects(roadPlan(from, to, 'bike' as 'car'), /方式/)
  await assert.rejects(roadPlan(from, to, 'walk', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(network.mock.callCount(), 0)
})

test('a late response cannot turn a cancelled preview into a success', async (t) => {
  const controller = new AbortController()
  intercept(t, () => {
    controller.abort()
    return { direct: [direct] }
  })
  await assert.rejects(roadPlan(from, to, 'walk', controller.signal), { name: 'AbortError' })
})

test('network, body, throttling and matching failures are actionable without retries', async (t) => {
  let response: Response | undefined
  const network = intercept(t, () => {
    if (!response) throw new TypeError('disconnected')
    return response
  })
  await assert.rejects(roadPlan(from, to, 'car'), /网络/)
  response = new Response('not json')
  await assert.rejects(roadPlan(from, to, 'walk'), /数据/)
  response = new Response(null, { status: 429 })
  await assert.rejects(roadPlan(from, to, 'walk'), /太频繁/)
  response = new Response(null, { status: 422 })
  await assert.rejects(roadPlan(from, to, 'car'), /道路/)
  response = new Response(null, { status: 503 })
  await assert.rejects(roadPlan(from, to, 'car'), /暂不可用/)
  assert.equal(network.mock.callCount(), 5)
})

test('a late HTTP error cannot replace a cancellation either', async (t) => {
  const controller = new AbortController()
  intercept(t, () => {
    controller.abort()
    return new Response(null, { status: 429 })
  })
  await assert.rejects(roadPlan(from, to, 'car', controller.signal), { name: 'AbortError' })
})

test('a tie among short streets cannot hide the longest street', async (t) => {
  const steps = [
    { streetName: 'First', distance: 50 },
    { streetName: 'Second', distance: 50 },
    { streetName: 'Third', distance: 50 },
    { streetName: 'Longest', distance: 1900 },
    { streetName: '32;55', distance: 700 },
    { streetName: null, distance: 60 },
  ]
  intercept(t, () => ({ direct: [{ ...direct, legs: [{ ...walk, steps }] }] }))
  const route = await roadPlan(from, to, 'walk')
  assert.deepEqual(route.streets, ['First', 'Second', 'Longest'])
})

test('the response retains the actual confirmed endpoints if inputs change while awaiting the service', async (t) => {
  const origin = { ...from }
  const destination = { ...to }
  intercept(t, () => ({ direct: [direct] }))
  const requested = roadPlan(origin, destination, 'walk')
  origin.lat += 0.1
  destination.name = 'Changed'
  const route = await requested
  assert.deepEqual(route.from, from)
  assert.deepEqual(route.to, to)
})

test('a 111 m trip rejects reversed geometry even within the street matching radius', async (t) => {
  const a = { name: 'A', lat: -37.8, lon: 145.06 }
  const b = { name: 'B', lat: -37.801, lon: 145.06 }
  const line: typeof path = [
    [b.lon, b.lat],
    [a.lon, a.lat],
  ]
  intercept(t, () => ({
    direct: [{ legs: [{ mode: 'WALK', legGeometry: geometry(line), distance: 111, duration: 90 }] }],
  }))
  await assert.rejects(roadPlan(a, b, 'walk'), /数据/)
  const right = await roadPlan(b, a, 'walk')
  assert.deepEqual(right.path, line)
})

test('a short walk cannot report one metre when its road vertices span several blocks', async (t) => {
  const a = { name: 'Campus south', lat: -37.8, lon: 145.06 }
  const b = { name: 'Campus north', lat: -37.804, lon: 145.06 }
  const leg = {
    mode: 'WALK',
    legGeometry: geometry([
      [a.lon, a.lat],
      [b.lon, b.lat],
    ]),
    distance: 1,
    duration: 300,
  }
  intercept(t, () => ({ direct: [{ legs: [leg] }] }))
  await assert.rejects(roadPlan(a, b, 'walk'), /数据/)
  leg.distance = 447
  assert.equal((await roadPlan(a, b, 'walk')).distance, 447)
})
