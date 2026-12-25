import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { guides } from '../src/placeGuides.ts'
import { guideFor } from '../src/guideLookup.ts'
import { venueIndex } from '../src/venueIndex.ts'
import { describeVenue, landmarkVenue, type Venue } from '../src/venueData.ts'
import {
  hoursList,
  listedPhone,
  osmLink,
  venueKey,
  website,
  type PublicVenue,
  type DetailPack,
} from '../src/venueFacts.ts'
import { placeProfile, placeReply, placeTopic } from '../src/placeAgent.ts'
import { readConditions, isOldWeather, weatherCell, weatherClient } from '../src/placeWeather.ts'

const unzip = (name: string) =>
  JSON.parse(
    gunzipSync(readFileSync(new URL('../src/data/' + name + '.bin', import.meta.url))).toString(),
  )
const rows: Venue[] = unzip('melbourne-pois')
const details: DetailPack = unzip('melbourne-details')
const all = rows.map((row) => ({ point: describeVenue(row), kind: row[3] }))
const entry = (p: PublicVenue) => details.rows[venueKey(p.kind, p.point)]
const restaurant = all.find((v) => v.point.name === 'Supernormal')!
const zoo = all.find((v) => v.point.name === 'Melbourne Zoological Gardens')!
const beach = all.find((v) => v.point.name === 'St Kilda Beach')!
test('each public point resolves to one exact source, even at a shared name or address', () => {
  assert.equal(details.version, 1)
  assert.equal(Object.keys(details.rows).length, rows.length)
  assert.equal(new Set(all.map((v) => entry(v).osm)).size, rows.length)
  assert.ok(all.every((v) => osmLink(entry(v))))
  const found = all.filter((v) => guideFor(v)).map((v) => guideFor(v)!)
  assert.equal(new Set(found).size, guides.length)
  assert.ok(guides.length >= 47)
  for (const g of found) {
    for (const l of [g.website, g.source, g.menu, g.tickets, g.booking].filter(Boolean)) {
      assert.ok(website(l), g.name)
    }
    if (g.dishes?.length) assert.ok(g.menu)
  }
})
test('only the correct store pin gets the checked floor, website and phone', () => {
  const shops = all.filter((v) => guideFor(v)?.store)
  assert.equal(shops.length, 6)
  for (const place of shops) {
    const p = placeProfile(place, entry(place))
    assert.ok(p.site && p.phone && p.street)
    assert.equal(p.finder, undefined)
    assert.equal(placeTopic('Which floor is it on?', place), 'visit')
    assert.equal(placeTopic('门店在几楼', place), 'visit')
    assert.equal(placeTopic('How much is it?', place), 'prices')
    assert.equal(placeReply('prices', p).url, p.site)
    assert.equal(placeReply('hours', p).url, p.site)
    assert.ok(!placeReply('prices', p).note.includes('menu'))
    assert.equal(p.out, false)
  }
  const muji = shops.find((s) => s.point.name === 'Muji')!
  const profile = placeProfile(muji, entry(muji))
  assert.match(placeReply('visit', profile).note, /Level 2|2 层/)
  assert.match(profile.site!, /emporiummelbourne\.com\.au\/stores\/muji/)
  assert.match(profile.address, /Lonsdale/)
  assert.equal(guideFor({ ...muji, point: { ...muji.point, lon: muji.point.lon + 0.01 } }), undefined)
  const station = all.find((v) => v.kind === 'fuel' && placeProfile(v, entry(v)).finder)!
  const p = placeProfile(station, entry(station))
  assert.ok(!p.site && p.finder)
  assert.equal(placeReply('hours', p).url, p.finder)
  assert.match(placeReply('hours', p).label!, /^(Store finder|门店查询)$/)
})
test('former shortcuts are explicitly matched to the public museum and library, never the charger', () => {
  const museum = landmarkVenue({ name: 'Melbourne Museum', lat: -37.8033, lon: 144.9717 })!
  const slv = landmarkVenue({ name: 'State Library Victoria', lat: -37.809806, lon: 144.965 })!
  assert.ok(entry(museum).osm && entry(slv).osm)
  assert.ok(placeProfile(museum, entry(museum)).tickets)
  const other = all.find((v) => v.kind === 'charging' && v.point.name === museum.point.name)!
  assert.ok(other)
  assert.equal(guideFor(other), undefined)
  assert.equal(landmarkVenue({ ...other.point, name: 'Melbourne Museum' }), undefined)
  assert.equal(guideFor({ kind: 'museum', point: { ...museum.point, lat: -37.8 } }), undefined)
})
test('category words in proper names and identical chain names preserve the actual branch', () => {
  const search = venueIndex(rows)
  assert.equal(search('Luna Park')[0].point.name, 'Luna Park')
  assert.equal(search('Melbourne Zoo')[0].point.name, zoo.point.name)
  const lune = search('Lune')[0]
  assert.ok(lune.point.detail?.includes('Street'))
  for (const [q, menu] of [
    ['Lune Fitzroy', 'fitzroy-menu'],
    ['Lune 161 Collins', 'on-russell-menu'],
    ['Lune Lonsdale', 'on-lonsdale-menu'],
  ]) {
    const hit = search(q)[0]
    assert.ok(guideFor({ point: hit.point, kind: hit.venue! })?.menu?.includes(menu), q)
  }
  const branch = all.find((v) => v.point.name === 'Lune' && v.point.detail === 'Melbourne')!
  assert.equal(placeProfile(branch, entry(branch)).g, undefined)
  const stores = all.filter(
    (v) => v.point.name === '7-Eleven' && v.point.detail === 'Melbourne' && v.kind === 'convenience',
  )
  assert.ok(stores.length > 1)
  assert.notEqual(placeProfile(stores[0]).onMap, placeProfile(stores[1]).onMap)
  assert.ok(placeProfile(stores[0]).location.includes(stores[0].point.lat.toFixed(5)))
})
test('outbound website, phone and weekly hour fields are conservative', () => {
  for (const raw of [
    'http://example.org',
    'javascript:alert(1)',
    'https://localhost/',
    'https://127.0.0.1',
    'https://[::1]/',
    'https://a:b@example.org/',
    'https://x.example.org:25/',
    'https://example.org/https%3A%2F%2Fexample.net',
    'https://t.invalid',
    'data:text/html,anything',
  ])
    assert.equal(website(raw), undefined, raw)
  assert.equal(website('https://museumsvictoria.com.au/'), 'https://museumsvictoria.com.au/')
  assert.equal(listedPhone('+61 3 8341 7777')?.href, 'tel:+61383417777')
  assert.equal(listedPhone('1300 000 001')?.href, 'tel:1300000001')
  assert.equal(listedPhone('000'), undefined)
  assert.equal(listedPhone('0123,x'), undefined)
  assert.deepEqual(hoursList('Mo-Fr 09:00-17:00; PH off', true), [
    'Mon–Fri 09:00–17:00',
    'Public holidays Closed',
  ])
  assert.deepEqual(hoursList('Mo-Su sunrise-sunset', true), [])
  assert.deepEqual(hoursList('Sa 28:00-30:00', true), [])
  assert.ok(placeProfile(zoo, entry(zoo)).hours.length)
})
test('food, visit and ticket answers link to evidence and never claim stock or invent menus', () => {
  const p = placeProfile(restaurant, entry(restaurant))
  assert.match(placeReply('food', p).examples?.[0][0] ?? '', /lobster roll/i)
  assert.equal(placeReply('food', p).url, p.g?.menu)
  const p2 = placeProfile(
    { point: { name: 'Cafe', lon: 144.96, lat: -37.81 }, kind: 'restaurant' },
    { osm: 'node/5', cuisine: 'italian' },
  )
  assert.ok(p2.idea)
  assert.equal(placeReply('food', p2).examples, undefined)
  assert.equal(placeReply('tickets', p2).url, p2.check)
  assert.equal(placeReply('tickets', placeProfile(zoo)).url, guideFor(zoo)?.tickets)
  assert.equal(placeReply('visit', placeProfile(beach)).url, guideFor(beach)?.source)
  assert.equal(placeReply('diet', p).examples, undefined)
})
test('bilingual place questions distinguish booking, allergy, weather and a future time', () => {
  for (const [topic, words] of Object.entries({
    booking: ['Can I book a table by the window?', '订座', 'reserve a table'],
    food: ['What should I get here?', 'What do you recommend?', '推荐什么菜', '今晚 dinner 吃什么'],
    location: ['How do I get there?', '地址在哪'],
    hours: ['what time do you close?', '今天营业吗'],
    diet: [
      'no dairy please',
      'Is there a dish without shellfish?',
      'I can’t eat meat',
      '我不吃肉，有推荐吗？',
      '过敏怎么办',
    ],
    weather: ['Wind speed here', '现在会下雨吗', 'Do I need an umbrella?'],
    future: [
      'Will it rain at 7 pm?',
      'Will it rain at 6pm?',
      'Sunday weather?',
      '下礼拜三天气如何',
      '明天天气如何',
    ],
  }))
    for (const q of words) assert.equal(placeTopic(q, restaurant), topic, q)
  assert.equal(placeTopic('Is it free?', zoo), 'tickets')
  assert.equal(placeTopic('When is sunset?', beach), 'sun')
  assert.equal(placeTopic('今天几点日出', beach), 'sun')
  assert.equal(placeTopic('Sunset tomorrow', beach), 'future')
  assert.equal(placeTopic('How much is dinner?', restaurant), 'prices')
  assert.equal(placeReply('prices', placeProfile(restaurant)).url, guideFor(restaurant)?.menu)
  assert.equal(placeTopic('门票在哪里订', zoo), 'tickets')
  assert.equal(placeTopic('Is there a step-free entrance?', zoo), 'access')
  assert.equal(placeTopic('Where is the booking page?', restaurant), 'booking')
  assert.equal(placeTopic('What can I see there?', beach), 'visit')
  assert.equal(placeTopic('x'.repeat(250), zoo), 'help')
})

const min = 60000
const start = Date.parse('2026-12-25T06:00:00Z')
function payload(at = start) {
  return {
    current_units: {
      time: 'unixtime',
      temperature_2m: '°C',
      wind_speed_10m: 'km/h',
      precipitation: 'mm',
    },
    current: {
      time: at / 1000,
      temperature_2m: 19.2,
      weather_code: 0,
      wind_speed_10m: 24.2,
      precipitation: 0,
    },
  }
}
test('weather uses rounded public coordinates, no referrer and no persistent requests', async () => {
  let now = start,
    reads = 0
  const get = weatherClient(
    async (url, options) => {
      reads++
      assert.equal(options?.referrerPolicy, 'no-referrer')
      assert.equal(options?.credentials, 'omit')
      assert.equal(options?.cache, 'no-store')
      assert.equal(options?.redirect, 'error')
      assert.equal(new URL(String(url)).searchParams.get('latitude'), '-37.87')
      assert.ok(!String(url).includes('Kilda'))
      return Response.json(payload(now))
    },
    () => now,
  )
  assert.throws(() => weatherCell({ lat: 30, lon: 144.9 }))
  const results = await Promise.all([get(beach.point), get({ ...beach.point, lat: -37.86812 })])
  assert.deepEqual(results[0], results[1])
  assert.equal(reads, 1)
  now += 14 * min
  await get(beach.point)
  assert.equal(reads, 1)
  now += min
  await get(beach.point)
  assert.equal(reads, 2)
})
test('weather honours a shared rate limit, marks old readings and discards them after one hour', async () => {
  let now = start,
    reads = 0
  const get = weatherClient(
    async () =>
      ++reads === 1
        ? Response.json(payload())
        : new Response(null, { status: 429, headers: { 'Retry-After': '600' } }),
    () => now,
  )
  const cached = await get(beach.point)
  assert.equal(cached.stale, false)
  now += 16 * min
  assert.equal((await get(beach.point)).stale, true)
  await assert.rejects(get(zoo.point))
  assert.equal(reads, 2)
  now += 14 * min
  assert.equal(isOldWeather(cached.value, now), true)
  assert.equal((await get(beach.point)).stale, true)
  now += 30 * min
  await assert.rejects(get(beach.point))
  assert.throws(() => readConditions(payload(start - 31 * min), start))
  assert.throws(() => readConditions(payload(start + 6 * min), start))
  assert.throws(() => readConditions({ ...payload(), current_units: {} }, start))
})

test('today’s exact local sunrise and sunset are optional and never reused for a different Melbourne date', () => {
  const live = {
    ...payload(),
    daily_units: { sunrise: 'unixtime', sunset: 'unixtime' },
    daily: { sunrise: [1798138572], sunset: [1798191807] },
  }
  assert.equal(readConditions(live, start).sunset, 1798191807000)
  assert.equal(
    readConditions({ ...live, daily: { sunrise: live.daily.sunrise, sunset: [1798138511] } }, start)
      .sunset,
    undefined,
  )
  assert.equal(
    readConditions({ ...live, daily: { sunrise: [1798138572], sunset: [1798191807 + 86400] } }, start)
      .sunset,
    undefined,
  )
})
