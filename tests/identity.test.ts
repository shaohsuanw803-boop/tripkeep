import assert from 'node:assert/strict'
import test from 'node:test'
import { sameService } from '../src/identity.ts'
import type { Journey, Leg, Point } from '../src/types.ts'

const minute = 60_000
const midnight = Date.parse('2026-12-22T00:00:00+11:00')
const point = (name: string, lon: number, id?: string): Point => ({ name, lat: -37.82, lon, id })

// Synthetic two-ride trip over Melbourne midnight, with a walk at each end.
function preview(): Journey {
  const origin = point('Home', 144.9)
  const a = point('A', 144.91, 'stop:A')
  const b = point('B', 144.92, 'stop:B')
  const c = point('C', 144.93, 'stop:C')
  const d = point('D', 144.94, 'stop:D')
  const destination = point('Library', 144.95)
  const leg = (from: Point, to: Point, start: number, end: number): Leg => ({
    from,
    to,
    mode: 'walk',
    start: midnight + start * minute,
    end: midnight + end * minute,
    route: '',
    direction: '',
    distance: 300,
    path: [],
    stops: [],
  })
  return {
    id: 'first-preview',
    savedAt: midnight - 25 * minute,
    source: 'live',
    from: origin,
    to: destination,
    legs: [
      leg(origin, a, -24, -20),
      {
        ...leg(a, b, -17, -6),
        mode: 'train',
        route: 'City Loop',
        direction: 'East',
        tripId: '20261221_23:43_feed:train/17',
        stops: [point('A1', 144.914, 'stop:A1'), point('A2', 144.918, 'stop:A2')],
      },
      leg(b, c, -5, -1),
      {
        ...leg(c, d, 4, 11),
        mode: 'bus',
        route: '900',
        direction: 'Stud Park SC',
        tripId: '20261222_00:04_feed:bus/900',
      },
      leg(d, destination, 11, 15),
    ],
  }
}

test('a later search and shifted walks or waiting do not change the service or either input', () => {
  const a = preview()
  const b = preview()
  b.id = 'another-preview'
  b.savedAt += 2 * minute
  b.legs[0].start += minute
  b.legs[2].start += minute
  b.legs[2].end += minute
  b.from.name = 'Previous location'
  const before = structuredClone([a, b])
  assert.ok(sameService(a, b))
  assert.ok(sameService(b, a))
  assert.deepEqual([a, b], before)
})

test('a single direct transit leg with unambiguous stop IDs can match', () => {
  const a = preview()
  a.legs = [a.legs[1]]
  a.from = a.legs[0].from
  a.to = a.legs[0].to
  assert.ok(sameService(a, structuredClone(a)))
})

test('the same local ID cannot make demos or walking-only trips match', () => {
  const a = preview()
  const demo = { ...a, source: 'demo' as const }
  assert.equal(sameService(demo, a), false)
  assert.equal(sameService(a, demo), false)
  assert.equal(sameService(demo, demo), false)
  for (const legs of [[], a.legs.filter((leg) => leg.mode === 'walk')]) {
    const noRide = { ...a, legs }
    assert.equal(sameService(noRide, structuredClone(noRide)), false)
  }
})

test('exact door coordinates and boarding points matter even when names match', () => {
  const a = preview()
  for (const endpoint of ['from', 'to'] as const) {
    const b = preview()
    b[endpoint] = { ...b[endpoint], lon: b[endpoint].lon + 0.0000001 }
    assert.equal(sameService(a, b), false)
    const c = preview()
    c.legs[3][endpoint] = { ...c.legs[3][endpoint], id: 'different-stop' }
    assert.equal(sameService(a, c), false)
  }
  a.from.lat = Infinity
  assert.equal(sameService(a, structuredClone(a)), false)
})

test('missing or placeholder IDs never match, even when absent on both', () => {
  for (const index of [1, 3]) {
    for (const value of [undefined, '', '   ', 'unknown']) {
      const a = preview()
      a.legs[index].tripId = value
      assert.equal(sameService(a, structuredClone(a)), false)
    }
    for (const endpoint of ['from', 'to'] as const) {
      const a = preview()
      delete a.legs[index][endpoint].id
      assert.equal(sameService(a, structuredClone(a)), false)
    }
  }
})

test('a route or trip suffix cannot hide direction, mode, platform, schedule or day changes', () => {
  const a = preview()
  for (const index of [1, 3]) {
    const ride = a.legs[index]
    const variants: Partial<Leg>[] = [
      { tripId: 'other-feed:' + ride.tripId },
      { mode: 'tram' },
      { route: '900X' },
      { direction: 'West' },
      { platform: '2' },
      { start: ride.start + 1 },
      { end: ride.end + 1 },
      { start: ride.start + 1440 * minute, end: ride.end + 1440 * minute },
      { from: ride.to, to: ride.from },
    ]
    for (const patch of variants) {
      const b = preview()
      Object.assign(b.legs[index], patch)
      assert.equal(sameService(a, b), false, JSON.stringify(patch))
    }
  }
  a.legs[3].end = Infinity
  assert.equal(sameService(a, structuredClone(a)), false)
})

test('preserve transfer order, stop order and leg indexes used by station updates', () => {
  const a = preview()
  const reversed = preview()
  reversed.legs[1] = a.legs[3]
  reversed.legs[3] = a.legs[1]
  assert.equal(sameService(a, reversed), false)
  const stops = preview()
  stops.legs[1].stops.reverse()
  assert.equal(sameService(a, stops), false)
  const split = preview()
  split.legs.splice(2, 0, structuredClone(split.legs[2]))
  assert.equal(sameService(a, split), false)
  const changedPath = preview()
  changedPath.legs[2].distance += 150
  assert.equal(sameService(a, changedPath), false)
})
