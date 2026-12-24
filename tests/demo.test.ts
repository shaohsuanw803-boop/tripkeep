import test from 'node:test'
import assert from 'node:assert/strict'
import { DEMO_NOW, demoChanges, demoResults } from '../src/demo.ts'
import { assess } from '../src/risk.ts'

const minute = 60_000

test('offline choices form three continuous, distinct, time-ordered itineraries', () => {
  const results = demoResults()
  assert.equal(results.length, 3)
  assert.equal(new Set(results.map((r) => r.journey.id)).size, 3)
  assert.deepEqual(
    results.map(({ journey }) => journey.legs.filter((l) => l.mode !== 'walk').map((l) => l.mode)),
    [['train', 'tram'], ['tram'], ['bus', 'tram']],
  )

  for (const { journey, changes } of results) {
    assert.equal(journey.source, 'demo')
    assert.equal(journey.from.name, 'Southern Cross Station')
    assert.equal(journey.to.name, 'The University of Melbourne')
    let previous = journey.from
    let time = DEMO_NOW
    for (const [index, leg] of journey.legs.entries()) {
      assert.deepEqual(leg.from, previous)
      assert.ok(leg.start >= time && leg.end > leg.start)
      assert.deepEqual(leg.path[0], [leg.from.lon, leg.from.lat])
      assert.deepEqual(leg.path.at(-1), [leg.to.lon, leg.to.lat])
      assert.ok(leg.path.length > 2)
      for (const [lon, lat] of leg.path) {
        assert.ok(lon > 144.94 && lon < 144.98 && lat > -37.83 && lat < -37.79)
      }
      const update = changes.find((c) => c.index === index)
      if (leg.mode === 'walk') {
        assert.equal(update, undefined)
      } else {
        assert.match(leg.tripId!, /^demo-/)
        assert.deepEqual(update, {
          index,
          status: 'updated',
          start: leg.start,
          end: leg.end,
          checkedAt: DEMO_NOW,
        })
      }
      previous = leg.to
      time = leg.end
    }
    assert.deepEqual(previous, journey.to)
  }
})

test('at 08:21 an eight-minute walk leaves one minute before the 08:30 service', () => {
  const { journey, changes } = demoResults()[0]
  assert.equal(DEMO_NOW, Date.parse('2026-03-03T08:21:00+11:00'))
  assert.equal(journey.legs[0].distance, 600)
  assert.equal(journey.legs[1].start - DEMO_NOW, 9 * minute)
  const first = assess(journey, changes, DEMO_NOW)
  assert.equal(first.legIndex, 1)
  assert.equal(first.walkMin, 8)
  assert.equal(first.level, 'tight')
  assert.equal(assess(journey, changes, DEMO_NOW, 1).level, 'miss')
})

test('a six-minute railway delay threatens the tram without rewriting either service', () => {
  const { journey, changes } = demoResults()[0]
  const original = structuredClone(journey)
  const delayed = demoChanges(journey, 'delay')
  assert.equal(delayed[0].end, original.legs[1].end + 6 * minute)
  assert.deepEqual(delayed[1], changes[1])
  const connection = assess(journey, delayed, DEMO_NOW)
  assert.equal(connection.level, 'miss')
  assert.equal(connection.legIndex, 3)
  assert.deepEqual(journey, original)
})

test('cancelled and skipped services have no misleading ETA, and replays are isolated', () => {
  const results = demoResults()
  for (const { journey, changes } of results) {
    for (const scenario of ['cancel', 'skipped'] as const) {
      const [first, ...connections] = demoChanges(journey, scenario)
      assert.deepEqual(first, {
        index: 1,
        status: scenario === 'cancel' ? 'cancelled' : 'skipped',
        checkedAt: DEMO_NOW,
      })
      assert.deepEqual(connections, changes.slice(1))
    }
    assert.deepEqual(demoChanges(journey, 'normal'), changes)
  }
  results[0].journey.from.name = 'edited'
  assert.equal(results[1].journey.from.name, 'Southern Cross Station')
  assert.equal(demoResults()[0].journey.from.name, 'Southern Cross Station')
})
