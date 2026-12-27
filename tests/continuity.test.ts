import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { openDB } from 'idb'
import { evaluateBatch, runAgent } from '../src/agent.ts'
import { choicesWithEvidence } from '../src/candidates.ts'
import { DEMO_NOW as t, demoResults } from '../src/demo.ts'
import type { LookupDraft } from '../src/lookup.ts'
import { defaultPreference as preference, rank } from '../src/ranking.ts'
import { databaseName } from '../src/scope.ts'
import * as store from '../src/store.ts'
import type { Journey, Result } from '../src/types.ts'
import { asRemaining, chooseAtStop, exampleBoard } from '../src/waiting.ts'

const from = { id: 'vic:A', name: 'A', lat: -37.9, lon: 145 }
const to = { id: 'vic:B', name: 'B', lat: -37.91, lon: 145.02 }
const service: Journey = {
  id: 'original',
  source: 'live',
  savedAt: t,
  from,
  to,
  legs: [
    {
      from,
      to,
      mode: 'bus',
      route: '900',
      tripId: 'bus-1',
      direction: 'B',
      start: t + 540000,
      end: t + 1200000,
      distance: 1800,
      stops: [],
      path: [],
    },
  ],
}
const second: Journey = {
  ...service,
  id: 'second',
  legs: service.legs.map((leg) => ({
    ...leg,
    tripId: 'bus-2',
    start: leg.start + 900000,
    end: leg.end + 900000,
  })),
}
const draft = (...routes: Result[]): LookupDraft => ({
  mode: 'transit',
  preference,
  directBatch: false,
  routes,
})
const query = async (at: number, ...routes: Result[]) => {
  const id = await store.beginLookup()
  assert.equal(await store.saveLookup(id, draft(...routes), at), true)
  return id
}
const schedule = (journey: Journey): Result => ({ journey, changes: [] })
beforeEach(async () => {
  await store.clearTrips()
})

test('starting another search that never completes does not discard a successful preview', async () => {
  const a = await store.beginLookup()
  const b = await store.beginLookup()
  assert.ok(await store.saveLookup(a, draft(schedule(service)), t))
  assert.equal((await store.library(t + 1)).lookups[0]?.id, a)
  assert.ok(await store.saveLookup(b, draft(schedule(second)), t + 2))
  assert.deepEqual(
    (await store.library(t + 3)).lookups.map((r) => r.id),
    [b, a],
  )
  assert.equal(await store.saveLookup(a, draft(schedule(service)), t + 4), false)
  const next = await store.beginLookup()
  await store.clearTrips()
  const after = await store.beginLookup()
  assert.notEqual(after, next)
  assert.equal(await store.saveLookup(next, draft(schedule(second)), t + 5), false)
})

test('an unreadable follow pointer does not prevent enabling alerts on a healthy trip', async () => {
  await store.remember(service, [], t)
  await store.remember(second, [], t)
  assert.ok(await store.follow(service.id))
  const db = await openDB(databaseName, 1)
  await db.put('state', '{"pinned":', 'trip-' + service.id)
  const lib = await store.library(t + 1)
  assert.equal(lib.unreadable, 1)
  assert.equal(lib.followed, undefined)
  assert.ok(await store.follow(second.id, lib.followed ?? null))
  assert.equal((await store.library(t + 2)).followed, second.id)
  assert.equal(await store.follow(service.id, second.id), false)
  assert.equal(await store.selectExisting(service.id), false)
  assert.equal(await db.get('state', 'trip-' + service.id), '{"pinned":')
  db.close()
})

test('a malformed saved match cannot swallow the only healthy preview on selection', async () => {
  await store.remember(service, [], t)
  const next = { ...service, id: 'new', savedAt: t + 1000 }
  const id = await query(t + 1000, schedule(next))
  const db = await openDB(databaseName, 1)
  const key = 'trip-' + service.id
  const m = JSON.parse(await db.get('state', key))
  m.changes = [{ index: 1, status: 'unknown', checkedAt: t + 2000 }]
  const damaged = JSON.stringify(m)
  await db.put('state', damaged, key)
  const selected = await store.remember(next, [], t + 4000, id)
  const lib = await store.library(t + 5000)
  assert.equal(lib.selected?.id, next.id)
  assert.equal(selected.journey.id, next.id)
  assert.equal(lib.unreadable, 1)
  assert.equal(await db.get('state', key), damaged)
  db.close()
})

test('reusing a previously saved alternative keeps a return path and the original follow choice', async () => {
  const demo = demoResults()[0].journey,
    now = t + 26 * 60000
  const original: Journey = { ...demo, source: 'live', id: 'original' }
  const alt = chooseAtStop(original, 3, [], exampleBoard(demo, 3, now), now, {})
  assert.ok(alt)
  const picked = asRemaining(original, 3, alt, now)
  assert.ok(picked)
  await store.remember(
    { ...picked.journey, id: 'old-72', replaces: undefined, savedAt: now - 60000 },
    [],
    now - 60000,
  )
  await store.remember(original, [], now - 1000)
  await store.follow(original.id)
  const selected = await store.remember(picked.journey, picked.changes, now)
  const lib = await store.library(now + 1)
  assert.equal(selected.journey.id, 'old-72')
  assert.equal(lib.history.length, 2)
  assert.equal(lib.followed, original.id)
  assert.equal(selected.journey.replaces, original.id)
  assert.equal(lib.selected?.replaces, original.id)
})

test('an offline direct request finds an earlier eligible set and consumes only that set', async () => {
  const [connecting, direct] = demoResults().map(({ journey }) =>
    schedule({ ...journey, source: 'live' }),
  )
  const earlier = await query(t, direct)
  const latest = await query(t + 1, connecting)
  const { lookups } = await store.library(t + 2)
  const read = (id: string) => store.loadLookup(id, t + 2)
  const choice = await runAgent(
    { type: 'recommend', preference: { mode: 'direct', tolerance: 10 } },
    { now: t + 2, online: false, favorites: [], latest: lookups[0], lookups, read, preference },
  )
  assert.equal(choice.kind, 'suggest')
  assert.equal(choice.best.r.journey.id, direct.journey.id)
  assert.equal(choice.batch.lookupId, earlier)
  await store.remember(choice.best.r.journey, choice.best.r.changes, t + 3, choice.batch.lookupId)
  assert.deepEqual(
    (await store.library(t + 4)).lookups.map((x) => x.id),
    [latest],
  )
})

test('reopening an earlier set retains its stops but respects a newer timetable-only preview', async () => {
  const older: Result = {
    journey: service,
    changes: [{ index: 0, status: 'updated', checkedAt: t, end: service.legs[0].end + 600000 }],
  }
  const first = await query(t, older)
  const later = { ...service, id: 'later', savedAt: t + 10000 }
  await query(t + 10000, schedule(later), schedule(second))
  const now = t + 20000
  const lib = await store.library(now)
  assert.equal(lib.lookups.length, 2)
  const originals = store.originalResults(lib)
  const batch = await store.loadLookup(first, now)
  assert.ok(batch?.mode === 'transit')
  const list = rank(choicesWithEvidence(batch.routes, null, originals), preference, now).best
  const card = evaluateBatch(batch, preference, {
    now,
    originals,
    online: false,
    preference,
    favorites: [],
    read: store.loadLookup,
  })?.best
  assert.ok(list && card)
  assert.equal(list.r.journey.id, service.id)
  assert.equal(list.predicted, false)
  assert.equal(card.predicted, false)
  // An already open tab might still submit the older estimate.
  const chosen = await store.remember(older.journey, older.changes, now, first)
  assert.deepEqual(chosen.changes, [])
  assert.equal((await store.library(now + 1)).meta[chosen.journey.id].checkedAt, later.savedAt)
})

test('switching 3 → 72 → 3 → 72 returns to the followed itinerary without a cycle', async () => {
  const demo = demoResults()[0].journey,
    now = t + 26 * 60000
  const original: Journey = { ...demo, source: 'live', id: 'original' }
  await store.remember(original, [], now - 1000)
  await store.follow(original.id)
  let current = original
  for (const [offset, index] of [
    [0, 3],
    [1000, 0],
    [2000, 0],
  ]) {
    const at = now + offset
    const alt = chooseAtStop(current, index, [], exampleBoard(demo, 3, at), at, {})
    assert.ok(alt)
    const result = asRemaining(current, index, alt, at)
    assert.ok(result)
    current = (await store.remember(result.journey, result.changes, at)).journey
  }
  const lib = await store.library(now + 2100)
  assert.equal(lib.history.length, 3)
  assert.equal(lib.followed, original.id)
  assert.equal(lib.selected?.replaces, original.id)
  assert.equal(lib.history.find((r) => r.id === original.id)?.replaces, undefined)
})

const delayed: Result = {
  journey: service,
  changes: [{ index: 0, status: 'updated', end: service.legs[0].end + 600000, checkedAt: t }],
}
const refreshed = schedule({ ...service, id: 'rechecked', savedAt: t + 5000 })

test('a still-open preview and a fresh read agree after the other tab withdraws an estimate', async () => {
  const first = await query(t, delayed)
  const open = await store.loadLookup(first, t + 1)
  assert.ok(open?.mode === 'transit')
  await query(t + 5000, refreshed, schedule(second))
  const now = t + 6000,
    originals = store.originalResults(await store.library(now))
  const reopened = await store.loadLookup(first, now)
  assert.ok(reopened?.mode === 'transit')
  for (const batch of [reopened, open]) {
    const best = rank(choicesWithEvidence(batch.routes, null, originals), preference, now).best
    assert.equal(best?.predicted, false)
    assert.equal(best?.arrival, service.legs[0].end)
  }
  const prompt = await runAgent(
    { type: 'recommend' },
    {
      now,
      preference,
      favorites: [],
      online: false,
      originals,
      read: (id) => store.loadLookup(id, now),
    },
  )
  assert.equal(prompt.kind, 'notice', 'unselected previews do not become a selected trip')
})

test('a direct supplement cannot revive a superseded estimate from its base', async () => {
  await query(t, delayed)
  await query(t + 5000, refreshed, schedule(second))
  const third = await query(t + 6000, delayed, schedule({ ...second, id: 'return', savedAt: t + 6000 }))
  const loaded = await store.loadLookup(third, t + 7000)
  assert.ok(loaded?.mode === 'transit')
  const chosen = rank(loaded.routes, preference, t + 7000).best
  assert.ok(chosen)
  assert.equal(chosen.r.journey.id, service.id)
  assert.equal(chosen.predicted, false)
  const selected = await store.remember(delayed.journey, delayed.changes, t + 8000, third)
  assert.deepEqual(selected.changes, [])
})

test('a timetable alone cannot clear a fresh cancellation in either set', async () => {
  const closed: Result = { journey: service, changes: [{ index: 0, status: 'cancelled', checkedAt: t }] }
  const first = await query(t, closed)
  const latest = await query(t + 5000, refreshed, schedule(second))
  for (const id of [first, latest]) {
    const batch = await store.loadLookup(id, t + 6000)
    assert.ok(batch?.mode === 'transit')
    const best = rank(batch.routes, preference, t + 6000).best
    assert.equal(best?.r.journey.id, id === latest ? second.id : undefined)
  }
  const restored = await query(t + 7000, {
    journey: { ...service, id: 'running', savedAt: t + 7000 },
    changes: [{ index: 0, status: 'updated', checkedAt: t + 7000, start: service.legs[0].start }],
  })
  const batch = await store.loadLookup(restored, t + 8000)
  assert.ok(batch?.mode === 'transit')
  assert.equal(rank(batch.routes, preference, t + 8000).best?.r.journey.id, 'running')
})
