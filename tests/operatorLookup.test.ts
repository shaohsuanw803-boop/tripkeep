import test from 'node:test'
import assert from 'node:assert/strict'
import { storeFinder } from '../src/operatorLookup.ts'
import type { PublicVenue } from '../src/venueFacts.ts'

function venue(kind: PublicVenue['kind'], name: string): PublicVenue {
  return { kind, point: { name, lat: -37.81, lon: 144.96, detail: '123 Example Street' } }
}

test('shop links are generic HTTPS Australian directories with no coordinates, query, or address', () => {
  const examples: [PublicVenue['kind'], string, string][] = [
    ['fuel', '7-Eleven', 'www.7eleven.com.au'],
    ['fuel', 'Shell', 'www.shell.com.au'],
    ['fuel', 'bp', 'www.bp.com'],
    ['fuel', 'AMPOL', 'locations.ampol.com.au'],
    ['supermarket', 'IGA', 'www.iga.com.au'],
    ['pharmacy', ' Chemist   Warehouse ', 'www.chemistwarehouse.com.au'],
    ['convenience', 'Reddy Express', 'www.reddyexpress.com.au'],
    ['fastfood', 'Subway', 'www.subway.com'],
    ['bottle', 'BWS', 'bws.com.au'],
    ['bakery', 'Bakers Delight', 'www.bakersdelight.com.au'],
    ['bottle', 'Liquorland', 'www.liquorland.com.au'],
    ['fastfood', 'McDonald’s', 'www.mcdonalds.com'],
    ['supermarket', 'FoodWorks', 'www.foodworks.com.au'],
    ['supermarket', 'Coles Local', 'www.coles.com.au'],
    ['supermarket', 'ALDI', 'www.aldi.com.au'],
  ]
  for (const [kind, name, host] of examples) {
    const href = storeFinder(venue(kind, name))
    assert.ok(href, name)
    const url = new URL(href)
    assert.equal(url.origin, 'https://' + host)
    assert.equal(url.href, url.origin + url.pathname)
    assert.doesNotMatch(url.pathname, /example|37\.81|144\.96/i)
  }
})

test('an exact brand can identify a named branch without exposing branch details', () => {
  const iga = storeFinder(venue('supermarket', 'IGA'))
  assert.equal(storeFinder(venue('supermarket', 'Fitzroy IGA'), { osm: 'node/1', brand: 'IGA' }), iga)
  assert.equal(
    storeFinder(venue('convenience', 'Foodary'), { osm: 'node/2', brand: 'Ampol' }),
    'https://locations.ampol.com.au/en',
  )
  assert.equal(storeFinder(venue('convenience', 'Foodary')), undefined)
})

test('no guesses from approximate names, category mismatches or conflicting brand tags', () => {
  assert.equal(storeFinder(venue('fastfood', 'Subway Express')), undefined)
  assert.equal(storeFinder(venue('supermarket', 'Fitzroy IGA')), undefined)
  assert.equal(storeFinder(venue('cafe', 'Shell'), { osm: 'node/1', brand: 'Shell' }), undefined)
  assert.equal(
    storeFinder(venue('play', "McDonald's PlayPlace"), { osm: 'node/2', brand: "McDonald's" }),
    undefined,
  )
  assert.equal(
    storeFinder(venue('supermarket', 'ALDI'), { osm: 'node/3', brand: 'JB Hi-Fi' }),
    undefined,
  )
  assert.equal(
    storeFinder(venue('supermarket', 'Coles'), { osm: 'node/4', brand: 'FoodWorks' }),
    undefined,
  )
  assert.equal(storeFinder(venue('fuel', 'BPM'), { osm: 'node/5', brand: 'BP' }), undefined)
})

test('a usable venue website takes priority and rejected input never becomes the locator', () => {
  const site = venue('supermarket', 'Coles')
  assert.equal(storeFinder(site, { osm: 'node/1', website: 'https://www.coles.com.au/' }), undefined)
  assert.equal(
    storeFinder(site, { osm: 'node/2', website: 'javascript:void(0)' }),
    'https://www.coles.com.au/find-stores',
  )
})
