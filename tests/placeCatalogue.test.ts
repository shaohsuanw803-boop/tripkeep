import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCatalogue, searchKey, type CatalogueRow } from '../src/placeCatalogue.ts'
import { originFor, distanceFrom, centre, byProximity } from '../src/searchOrigin.ts'
import { tr } from '../src/language.ts'

const source = JSON.parse(
  readFileSync(new URL('../src/data/melbourne-places.json', import.meta.url), 'utf8'),
) as CatalogueRow[]
const find = createCatalogue(source)
test('Melbourne suggestions include stops and locality centres within the routing area', () => {
  const kinds = new Set()
  for (const [name, lat, lon, kind, code] of source) {
    kinds.add(kind)
    assert.ok(name.trim() && lat >= -38.7 && lat <= -37.2 && lon >= 144 && lon <= 146.2)
    if (kind === 'area') assert.match(code ?? '', /^3\d{3}$/)
  }
  assert.deepEqual([...kinds].sort(), ['area', 'bus', 'train', 'tram'])
})
test('Docklands ranks first for typed prefixes, a postcode and misspellings', () => {
  for (const q of ['dock', 'DOCKLANDS', '  3008  ', 'dogland', 'dckland']) {
    const matches = find(q)
    assert.equal(matches[0].point.name, 'Docklands', q)
    assert.equal(matches[0].kind, 'area')
    assert.equal(matches[0].point.detail, 'VIC 3008')
    assert.equal(matches[0].corrected, ['dogland', 'dckland'].includes(q))
    const names = matches.map((m) => m.kind + searchKey(m.point.name).replaceAll(' ', ''))
    assert.equal(new Set(names).size, names.length)
  }
})
test('Spoken spaces may split a suburb or join a station, but never change street numbers', () => {
  for (const [phrase, name] of [
    ['south bank', 'Southbank'],
    ['Dock lands', 'Docklands'],
    ['Park Ville', 'Parkville'],
    ['southyarra', 'South Yarra'],
    ['FootscrayStation', 'Footscray Station'],
  ]) {
    const [first] = find(phrase)
    assert.equal(first?.point.name, name, phrase)
    assert.equal(first.exact, true, phrase)
    assert.equal(first.corrected, false, phrase)
  }
  for (const phrase of [
    '13 South Bank',
    'South Bank Rd',
    'bank near South',
    'South / Bank',
    'South Bank ATM',
  ]) {
    assert.ok(!find(phrase).some((m) => m.exact && m.point.name === 'Southbank'), phrase)
  }
})
test('Queries use complete words, street aliases and literal house numbers', () => {
  assert.deepEqual(find('__proto__'), find('proto'))
  assert.equal(find('Box Hill')[0].point.name, 'Box Hill')
  assert.equal(find('Footscray Station')[0].kind, 'train')
  assert.deepEqual(find('Swanston Street'), find('Swanston St'))
  for (const q of ['  ', '1', '!', 'x'.repeat(128), '328 Swanston St', '12 Park Rd', 'zzyzzzzzqq'])
    assert.deepEqual(find(q), [], q)
})
test('Partial suburbs and shared street names surface nearby stops', () => {
  assert.equal(byProximity(find('Do'), centre)[0].point.name, 'Docklands')
  assert.ok(!find('High St').some((m) => m.point.name === 'Highett Station'))
  const street = find('Swanston Street')
  const city = byProximity(street, centre)[0]
  assert.ok(city.point.lon > 144.9 && city.point.lat > -37.86)
  const further = street.find((m) => m.point.lat < -38)
  assert.ok(further)
  assert.equal(byProximity(street, { source: 'start', point: further.point })[0], further)
  assert.ok(!source.some(([name]) => name.includes('...')))
})
test('The distance reference uses the other endpoint before an existing location or map centre', () => {
  const here = { source: 'location' as const, point: { lat: -37.8, lon: 144.97 } }
  const p = { name: 'A', lat: -37.81, lon: 144.96 }
  assert.equal(originFor(undefined, 1).source, 'map')
  assert.equal(originFor(undefined, 0, here), here)
  assert.deepEqual(originFor(p, 1, here), { source: 'start', point: p })
  assert.deepEqual(originFor(p, 0, here), { source: 'destination', point: p })
  assert.equal(distanceFrom(centre, p), tr('Under 10 m', '不到 10 米'))
  assert.equal(distanceFrom(centre, { ...p, lat: -37.811 }), tr('111 m', '111 米'))
  assert.equal(distanceFrom(centre, { ...p, lat: -37.82 }), tr('1.1 km', '1.1 公里'))
})
