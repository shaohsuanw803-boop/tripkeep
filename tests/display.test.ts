import { ambiguousPlaces, endpointLabels } from '../src/places.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { short, overnight, conflictingSchedule, parsePoint } from '../src/utils.ts'
import { demoResults } from '../src/demo.ts'

test('street numbers survive the short label used for history and map pins', () => {
  assert.equal(short('328 Swanston Street'), '328 Swanston Street')
  assert.equal(short('304-328 Swanston Street'), '304-328 Swanston Street')
  assert.equal(short('Melbourne Central Station'), 'Melbourne Central')
  assert.equal(parsePoint('-37.871, 145.230')?.lon, 145.23)
  assert.equal(parsePoint('-33.200, 151.123'), undefined)
})
test('show next-day arrival by Melbourne date and warn when timetable legs conflict', () => {
  const j = demoResults()[0].journey
  assert.equal(overnight(j), false)
  const offset = Date.parse('2026-03-03T23:48:00+11:00') - j.legs[0].start
  j.legs.forEach((l) => {
    l.start += offset
    l.end += offset
  })
  assert.equal(overnight(j), true)
  assert.equal(conflictingSchedule(j), false)
  j.legs[3].start = j.legs[2].end - 60000
  assert.equal(conflictingSchedule(j), true)
})
test('two different journeys to identical street names retain suburbs on both history and detail labels', () => {
  const from = { name: 'Southern Cross Station', lat: -37.81, lon: 144.95 }
  const kew = { name: '100 High Street', detail: 'Kew 3101', lat: -37.805, lon: 145.03 }
  const north = { ...kew, detail: 'Northcote 3070', lat: -37.77 }
  const names = ambiguousPlaces([
    { from, to: kew },
    { from, to: north },
  ])
  assert.deepEqual(endpointLabels(from, kew, names), ['Southern Cross', 'Kew 3101 · 100 High Street'])
  assert.equal(endpointLabels(from, north, names)[1], 'Northcote 3070 · 100 High Street')
  assert.equal(endpointLabels(from, north, ambiguousPlaces([{ from, to: north }]))[1], '100 High Street')
  assert.deepEqual(endpointLabels(kew, north), [
    'Kew 3101 · 100 High Street',
    'Northcote 3070 · 100 High Street',
  ])
})
