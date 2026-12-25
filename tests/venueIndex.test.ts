import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { distance } from '@turf/distance'
import { venueIndex, visibleVenues } from '../src/venueIndex.ts'
import { categories, hasKind, localOnlyTerm, type Venue } from '../src/venueData.ts'
import { plannerInput } from '../src/plannerInput.ts'

const rows = JSON.parse(
  gunzipSync(readFileSync(new URL('../src/data/melbourne-pois.bin', import.meta.url))).toString(),
) as Venue[]
const search = venueIndex(rows)
test('Packaged map and local search use the same valid public Melbourne venues', () => {
  assert.ok(rows.length > 50000)
  let last = -Infinity
  for (const [name, lat, lon, kind] of rows) {
    assert.ok(
      name.trim().length > 0 &&
        lat >= last &&
        lat >= -38.7 &&
        lat <= -37.2 &&
        lon >= 144 &&
        lon <= 146.2,
    )
    assert.ok(hasKind(kind))
    last = lat
  }
  assert.ok(Object.keys(categories).length > 40)
  const box = { west: 144.95, east: 144.97, south: -37.818, north: -37.805, zoom: 13 }
  const city = visibleVenues(rows, box)
  const close = visibleVenues(rows, { ...box, zoom: 16 })
  assert.ok(city.length > 2 && close.length > city.length)
  assert.equal(visibleVenues(rows, { ...box, zoom: 9 }).length, 0)
  const market = search('queen vic market')[0]
  assert.equal(market.point.name, 'Queen Victoria Market')
  assert.equal(market.venue, 'market')
  assert.equal(close.filter((v) => v[0] === market.point.name && v[3] === 'market').length, 1)
  assert.ok(
    city.some(
      ([n, lat, lon]) => n === market.point.name && lat === market.point.lat && lon === market.point.lon,
    ),
  )
})
test('Beaches are shore destinations, not street names. Locality terms select the correct beach.', () => {
  for (const q of ['bea', 'beach', 'Beaches', '海滩', '沙滩']) {
    const list = search(q)
    assert.ok(list.length >= 10 && list.every((v) => v.venue === 'beach' && v.group))
    assert.ok(list.slice(0, 8).some((v) => v.point.name === 'St Kilda Beach'))
    assert.ok(list.slice(0, 10).some((v) => v.point.name === 'Brighton Beach'))
  }
  assert.equal(search('Brighton Beach')[0].point.name, 'Brighton Beach')
  assert.equal(search('beach in st kilda')[0].point.name, 'St Kilda Beach')
  assert.equal(search('beach near me', { lat: -37.8713, lon: 144.83357 })[0].point.name, 'Altona Beach')
})
test('Petrol stations, branch addresses, common shorthand and other local categories', () => {
  for (const q of ['petrol', 'fuel', 'servo', 'gas station', 'petrol stations', '加油站']) {
    assert.ok(search(q).length > 10)
    assert.ok(search(q).every((v) => v.venue === 'fuel'))
  }
  for (const [query, kind] of [
    ['coffee', 'cafe'],
    ['café', 'cafe'],
    ['coffee Carlton', 'cafe'],
    ['超市', 'supermarket'],
    ['EV charging', 'charging'],
    ['chemist', 'pharmacy'],
  ]) {
    assert.equal(search(query)[0].venue, kind, query)
  }
  const options = search('Coles')
  assert.ok(options.length > 4 && options[0].point.detail)
  assert.ok(new Set(options.map((v) => v.point.detail)).size > 4)
  assert.match(search('woolies')[0].point.name, /woolworths/i)
  assert.match(search('7/11')[0].point.name, /7[- ]eleven/i)
  assert.match(search('maccas')[0].point.name, /mcdonald/i)
  assert.match(search('Woolworths Docklands')[0].point.detail ?? '', /Docklands/)
  assert.equal(localOnlyTerm('Victoria St/Melville Rd'), true)
  for (const q of ['7/11', '海滩', '附近的加油站', 'coffee near me']) {
    assert.ok(localOnlyTerm(q), q)
    assert.equal(plannerInput(q, [], 1, false).kind, 'help', q)
  }
  assert.equal(localOnlyTerm('from Home to School'), false)
  for (const q of ['    ', '@', '123', '100 High Street', 'a'.repeat(200)])
    assert.deepEqual(search(q), [])
})
test('Explicit nearby searches sort by true distance, including when the map moves', () => {
  for (const origin of [
    { lat: -37.809, lon: 144.961 },
    { lat: -37.87, lon: 145.02 },
  ]) {
    const distances = search('coffee near me', origin).map((m) =>
      distance([origin.lon, origin.lat], [m.point.lon, m.point.lat]),
    )
    assert.ok(distances.length > 10)
    assert.deepEqual(
      distances,
      [...distances].sort((a, b) => a - b),
    )
  }
})
