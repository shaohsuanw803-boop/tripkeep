import 'fake-indexeddb/auto'
import { strict as assert } from 'node:assert'
import { test, beforeEach } from 'node:test'
import { openDB } from 'idb'
import * as store from '../src/store.ts'
import { databaseName } from '../src/scope.ts'
import { demoResults } from '../src/demo.ts'
import { defaultPreference } from '../src/ranking.ts'
import { roadSample } from '../src/roadSamples.ts'
import { landmarks } from '../src/places.ts'
import { headlineLookup, recentAddresses, type LookupDraft } from '../src/lookup.ts'

const stamp = Date.parse('2026-12-23T23:57:00+11:00')
const routes = demoResults()
const transit = { mode: 'transit' as const, routes, preference: defaultPreference, directBatch: false }
const road = (mode: 'car' | 'walk') => ({ mode, route: roadSample(landmarks[0], landmarks[1], mode) })
async function save(draft: LookupDraft = transit, at = stamp, detour?: string) {
  const id = await store.beginLookup()
  assert.ok(await store.saveLookup(id, draft, at, detour))
  return id
}
beforeEach(async () => {
  await store.clearTrips()
  await store.setCleanup('daily', [], stamp)
})

test('just previewing a batch survives a six-minute break across midnight without choosing a service', async () => {
  const id = await save()
  const lib = await store.library(stamp + 360000)
  assert.equal(lib.selected, undefined)
  assert.equal(lib.followed, undefined)
  assert.deepEqual(lib.history, [])
  assert.equal(lib.lookups.length, 1)
  assert.equal(headlineLookup(lib)?.id, id)
  const old = await store.loadLookup(id, stamp + 360000)
  assert.equal(old?.mode, 'transit')
  if (old?.mode === 'transit') {
    assert.equal(old.routes.length, routes.length)
    assert.deepEqual(
      old.routes.map((r) => [r.journey.id, r.journey.legs]),
      routes.map((r) => [r.journey.id, r.journey.legs]),
    )
  }
  assert.equal((await store.library(stamp + 7200001)).lookups.length, 0)
  assert.equal(await store.loadLookup(id, stamp + 7200001), undefined)
})
test('the latest saved search and a manually followed service stay independent', async () => {
  const j = routes[1].journey
  await store.remember(j, [], stamp)
  await store.follow(j.id)
  const id = await save(road('walk'), stamp + 1000)
  const lib = await store.library(stamp + 2000)
  assert.equal(headlineLookup(lib)?.id, id)
  assert.equal(lib.selected?.id, j.id)
  assert.equal(lib.followed, j.id)
  await store.hideLookup(id)
  const hidden = await store.library(stamp + 3000)
  assert.equal(hidden.lookups[0].dismissed, true)
  assert.equal(hidden.lookups.length, 1)
  const result = await store.loadLookup(id, stamp + 4000)
  assert.ok(result?.mode === 'walk')
  assert.deepEqual(result.route, road('walk').route)
  assert.equal(await store.selectExisting(j.id), true)
  assert.equal(headlineLookup(await store.library(stamp + 5000)), undefined)
})
test('a detour from a saved service is available in history, never the automatic recovery target', async () => {
  const j = routes[0].journey
  await store.remember(j, [], stamp)
  const id = await save(road('walk'), stamp + 10, j.id)
  const lib = await store.library(stamp + 500)
  assert.equal(lib.lookups[0]?.id, id)
  assert.equal(headlineLookup(lib), undefined)
  await store.forgetTrips([j.id])
  assert.equal((await store.library(stamp + 600)).lookups.length, 0)
  assert.equal(await store.loadLookup(id, stamp + 650), undefined)
})
test('promotion to a chosen trip is atomic and does not leave duplicate search history', async () => {
  const id = await save()
  const j = routes[1].journey
  await store.remember(j, [], stamp + 10, id)
  const lib = await store.library(stamp + 11)
  assert.equal(lib.history.length, 1)
  assert.equal(lib.lookups.length, 0)
  assert.equal(await store.loadLookup(id, stamp + 12), undefined)
  const next = await save(transit, stamp + 20)
  await store.selectExisting(j.id, next)
  assert.deepEqual((await store.library(stamp + 21)).lookups, [])
})
test('old, cancelled or empty results cannot replace a successful result or revive a cleared lookup', async () => {
  const older = await store.beginLookup()
  const latest = await save(road('car'))
  assert.equal(await store.saveLookup(older, transit, stamp + 3), false)
  assert.equal(
    await store.saveLookup(await store.beginLookup(), { ...transit, routes: [] }, stamp + 4),
    false,
  )
  assert.equal(headlineLookup(await store.library(stamp + 10))?.id, latest)
  const next = await store.beginLookup()
  await store.clearTrips()
  assert.equal(await store.saveLookup(next, transit, stamp + 11), false)
  assert.equal((await store.library(stamp + 12)).lookups.length, 0)
  assert.equal(await store.loadLookup(latest, stamp + 13), undefined)
})
test('duplicate endpoints are coalesced by mode, favorites, device coordinates and opposite endpoint are omitted from quick addresses', async () => {
  const old = await save(road('walk'))
  const id = await save(road('walk'), stamp + 1)
  await save(road('car'), stamp + 2)
  const lib = await store.library(stamp + 3)
  assert.equal(lib.lookups.length, 2)
  assert.equal(await store.loadLookup(old, stamp + 3), undefined)
  const list = recentAddresses(lib)
  assert.equal(list.length, 2)
  assert.equal(list[0].name, landmarks[1].name)
  assert.deepEqual(
    recentAddresses(
      { ...lib, favorites: [{ id: 'school', point: landmarks[1], label: '学校' }] },
      landmarks[0],
    ),
    [],
  )
  await store.forgetTrips([id])
  assert.equal((await store.library(stamp + 3)).lookups.length, 1)
  const item = road('walk')
  item.route.from = { ...item.route.from, name: '我的位置' }
  item.route.to = { ...item.route.to, name: '上次定位' }
  await store.clearTrips()
  await save(item, stamp + 4)
  assert.deepEqual(recentAddresses(await store.library(stamp + 5)), [])
})
test('manual retention protects the preview until confirmation and clear discards the data and address shortcuts', async () => {
  await store.setCleanup('manual', [], stamp)
  const id = await save()
  const later = stamp + 86_400_000
  assert.ok(await store.loadLookup(id, later))
  await assert.rejects(() => store.setCleanup('daily', [], later), store.RetentionConflict)
  await store.setCleanup('daily', [id], later)
  assert.deepEqual((await store.library(later)).lookups, [])
  assert.equal(await store.loadLookup(id, later), undefined)
})
test('no transcripts in snapshots, a damaged record is isolated from favorites and other searches', async () => {
  const draft = { ...transit, transcript: '去我的私人地址' }
  const id = await save(draft)
  const walk = await save(road('walk'), stamp + 1)
  const db = await openDB(databaseName, 1)
  const keys = await db.getAllKeys('state')
  const dataKey = keys.find((k) => String(k).endsWith(id))
  assert.ok(dataKey)
  const value = await db.get('state', dataKey)
  assert.equal(value.includes('去我的私人地址'), false)
  await db.put('state', '{"mode":"transit","routes":[null]}', dataKey)
  db.close()
  assert.equal(await store.loadLookup(id, stamp + 2), undefined)
  assert.deepEqual(
    (await store.library(stamp + 3)).lookups.map((l) => l.id),
    [walk],
  )
})
test('unselected previews have a bounded index and no hidden copies after deletion', async () => {
  for (let n = 0; n < 7; n++) {
    const item = road('walk')
    item.route.to = { ...item.route.to, lon: 144.91 + n * 0.002 }
    await save(item, stamp + n)
  }
  const lib = await store.library(stamp + 10)
  assert.equal(lib.lookups.length, 5)
  await store.forgetTrips(lib.lookups.map((l) => l.id))
  const db = await openDB(databaseName, 1)
  assert.ok(!(await db.getAll('state')).some((s) => String(s).includes('Southern Cross')))
  db.close()
})

test('the last multi-option list stays with its selected service, distinct from open searches', async () => {
  const id = await save()
  const selected = routes[0]
  await store.remember(selected.journey, selected.changes, stamp + 1, id)
  const lib = await store.library(stamp + 100)
  assert.equal(lib.lookups.length, 0)
  assert.ok(lib.companion)
  assert.equal(lib.companion.detour, selected.journey.id)
  assert.notEqual(lib.companion.id, id)
  assert.equal(await store.loadLookup(id, stamp + 101), undefined)
  const batch = await store.loadLookup(lib.companion.id, stamp + 102)
  assert.ok(batch?.mode === 'transit' && batch.routes.some((r) => r.journey.id === routes[1].journey.id))
  await store.forgetTrips([selected.journey.id])
  assert.equal((await store.library(stamp + 103)).companion, undefined)
  await assert.rejects(
    store.remember(routes[1].journey, routes[1].changes, stamp + 105, lib.companion.id),
    store.LookupGone,
  )
  assert.equal((await store.library(stamp + 106)).history.length, 0)
})
test('a newer selection replaces the one attached group, clearing also removes its stored geometry', async () => {
  const id = await save()
  await store.remember(routes[0].journey, [], stamp + 1, id)
  const group = (await store.library(stamp + 2)).companion
  assert.ok(group)
  const next = await save(transit, stamp + 4)
  await store.remember(routes[1].journey, [], stamp + 10, next)
  const group2 = (await store.library(stamp + 12)).companion
  assert.ok(group2)
  assert.notEqual(group.id, group2.id)
  assert.equal(await store.loadLookup(group.id, stamp + 14), undefined)
  await store.clearTrips()
  assert.equal(await store.loadLookup(group2.id, stamp + 15), undefined)
  const db = await openDB(databaseName, 1)
  assert.equal(
    (await db.getAllKeys('state')).some((k) => String(k).startsWith('lookup:')),
    false,
  )
  db.close()
})
test('a repeated live service can update observed evidence only while its selected original exists', async () => {
  const current = structuredClone(routes[1])
  const j = current.journey
  j.id = 'live-original'
  j.source = 'live'
  j.savedAt = stamp
  for (const leg of j.legs) {
    if (leg.mode === 'walk') continue
    leg.tripId = 'real-test'
    leg.from.id = 'A'
    leg.to.id = 'B'
  }
  const index = j.legs.findIndex((l) => l.mode !== 'walk')
  await store.remember(j, [{ index, status: 'cancelled', checkedAt: stamp }], stamp)
  const update = { ...j, savedAt: stamp + 1000, id: 'live-new-id' }
  const evidence = [{ index, status: 'updated' as const, checkedAt: stamp + 1000 }]
  const next = await store.remember(update, evidence, stamp + 1001, undefined, j.id)
  assert.equal(next.journey.id, j.id)
  assert.equal(next.changes[0].status, 'updated')
  await store.forgetTrips([j.id])
  await assert.rejects(store.remember(update, evidence, stamp + 2000, undefined, j.id), store.LookupGone)
  assert.equal((await store.library(stamp + 2010)).history.length, 0)
})

test('selecting a second service in the same group keeps the third available offline', async () => {
  const id = await save()
  const [one, two, three] = routes
  await store.remember(one.journey, one.changes, stamp + 1, id)
  const link = (await store.library(stamp + 2)).companion
  assert.ok(link)
  await store.remember(two.journey, two.changes, stamp + 3, link.id)
  const lib = await store.library(stamp + 4)
  assert.equal(lib.selected?.id, two.journey.id)
  assert.equal(lib.companion?.detour, two.journey.id)
  assert.equal(lib.companion?.id, link.id)
  const stored = await store.loadLookup(link.id, stamp + 5)
  assert.ok(stored?.mode === 'transit' && stored.routes.some((r) => r.journey.id === three.journey.id))
  const other = { ...three.journey, id: 'unrelated', to: landmarks[4] }
  await assert.rejects(store.remember(other, [], stamp + 6, link.id), store.LookupGone)
  assert.ok(await store.selectExisting(one.journey.id, link.id))
  assert.equal((await store.library(stamp + 7)).companion?.detour, one.journey.id)
  await store.forgetTrips([two.journey.id])
  assert.equal((await store.library(stamp + 8)).companion, undefined)
})

test('replanning keeps one distinct previous service set, ignoring order, forecasts and generated IDs', async () => {
  const first = await save(transit)
  const later = { ...transit, routes: [routes[1]] }
  const second = await save(later, stamp + 360000)
  const ids = async () => (await store.library(stamp + 400000)).lookups.map((r) => r.id)
  assert.deepEqual(
    await ids(),
    [second, first],
    'the passenger can still open the first batch after a replan',
  )
  const original = await store.loadLookup(first, stamp + 370000)
  assert.ok(original?.mode === 'transit')
  assert.deepEqual(
    original.routes.map((r) => r.journey.id),
    routes.map((r) => r.journey.id),
  )
  const sameServices = {
    ...transit,
    routes: routes
      .slice()
      .reverse()
      .map((r, n) => ({
        journey: { ...r.journey, id: 'new-' + n, savedAt: stamp + 379000 },
        changes: [],
      })),
  }
  const third = await save(sameServices, stamp + 380000)
  assert.deepEqual(await ids(), [third, second])
  assert.equal(await store.loadLookup(first, stamp + 380001), undefined)
  const duplicate = await save(transit, stamp + 390000)
  assert.deepEqual(await ids(), [duplicate, second])
  const fourth = await save({ ...transit, routes: [routes[0]] }, stamp + 395000)
  assert.deepEqual(await ids(), [fourth, duplicate])
  assert.equal(await store.loadLookup(second, stamp + 395001), undefined)
  await store.forgetTrips([duplicate])
  assert.deepEqual(await ids(), [fourth])
  await store.clearTrips()
  assert.deepEqual(await ids(), [])
})

test('a new forecast overwrites the same departure, but another departure on that line survives', async () => {
  const trip = routes[1]
  const first = await save({ ...transit, routes: [trip] })
  const index = trip.journey.legs.findIndex((leg) => leg.mode !== 'walk')
  const update = {
    index,
    checkedAt: stamp + 1000,
    status: 'updated' as const,
    end: trip.journey.legs[index].end + 60000,
  }
  const next = await save({ ...transit, routes: [{ ...trip, changes: [update] }] }, stamp + 1000)
  assert.equal(await store.loadLookup(first, stamp + 2000), undefined)
  const following = structuredClone(trip)
  following.journey.id = 'next-departure'
  for (const leg of following.journey.legs) {
    leg.start += 600000
    leg.end += 600000
  }
  const last = await save({ ...transit, routes: [following] }, stamp + 3000)
  assert.deepEqual(
    (await store.library(stamp + 4000)).lookups.map((row) => row.id),
    [last, next],
  )
  await store.hideLookup(last)
  const stillThere = await store.loadLookup(next, stamp + 5000)
  assert.ok(stillThere?.mode === 'transit')
  assert.deepEqual(stillThere.routes[0].changes, [update])
  assert.equal((await store.library(stamp + 3 * 3600000)).lookups.length, 0)
})

test('an earlier single-result search adds no duplicate entry for an already saved service', async () => {
  const saved = routes[0]
  await store.remember(saved.journey, saved.changes, stamp)
  const lone = await save({ ...transit, routes: [saved] }, stamp + 1000)
  const next = await save({ ...transit, routes: [routes[1]] }, stamp + 2000)
  const lib = await store.library(stamp + 3000)
  assert.deepEqual(
    lib.lookups.map((item) => item.id),
    [next],
  )
  assert.deepEqual(
    lib.history.map((item) => item.id),
    [saved.journey.id],
  )
  assert.equal(await store.loadLookup(lone, stamp + 4000), undefined)
  // An earlier batch that still offers another choice remains useful.
  const expanded = await save(transit, stamp + 5000)
  await save({ ...transit, routes: [routes[1]] }, stamp + 6000)
  assert.equal((await store.loadLookup(expanded, stamp + 7000))?.mode, 'transit')
})
