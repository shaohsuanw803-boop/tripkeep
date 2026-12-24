import test from 'node:test'
import assert from 'node:assert/strict'
import { DEMO_NOW as now, demoResults, demoChanges } from '../src/demo.ts'
import { defaultPreference, rank, parsePreference, option } from '../src/ranking.ts'
import type { Result } from '../src/types.ts'
const minute = 60_000
const pref = defaultPreference,
  direct = { ...pref, mode: 'direct' as const },
  early = { ...pref, mode: 'early' as const }
function shift(input: Result, ms: number) {
  const r = structuredClone(input)
  for (const leg of r.journey.legs) {
    leg.start += ms
    leg.end += ms
  }
  r.changes = []
  return r
}
test('fewer changes trades 6 min for one less boarding and 5 extra walking minutes without mutating the batch', () => {
  const data = demoResults(),
    before = structuredClone(data)
  const view = rank(data, pref, now)
  assert.equal(view.best?.r.journey.id, 'demo-58')
  assert.equal(view.fastest?.r.journey.id, 'demo-Mernda')
  assert.equal(view.best!.arrival - view.fastest!.arrival, 6 * minute)
  assert.equal(view.best!.transfers - view.fastest!.transfers, -1)
  assert.equal(view.best!.walk - view.fastest!.walk, 5)
  assert.equal(view.best!.firstService.original, '08:32 发车')
  assert.equal(view.fastest!.firstService.original, '08:30 发车')
  assert.equal(rank(data, early, now).best?.r.journey.id, 'demo-Mernda')
  assert.equal(rank(data, { ...pref, tolerance: 5 }, now).best?.r.journey.id, 'demo-Mernda')
  assert.deepEqual(data, before)
})
test('a limit is inclusive by instant, even one second more changes the choice', () => {
  const [fast, tram] = demoResults()
  for (const ms of [4 * minute, 4 * minute + 1000]) {
    const result = rank([fast, shift(tram, ms)], pref, now)
    assert.equal(result.best?.transfers, ms === 4 * minute ? 0 : 1)
  }
})
test('earliest arrival wins over shortest ride, crossing midnight does not change the elapsed difference', () => {
  const [fast, tram] = demoResults()
  const offset = (15 * 60 + 8) * minute
  const a = shift(fast, offset),
    b = shift(tram, offset)
  b.journey.legs[0].start += 7 * minute
  assert.equal(rank([b, a], early, now + offset).best?.r.journey.id, a.journey.id)
  assert.equal(rank([b, a], pref, now + offset).best?.transfers, 0)
})
test('hard direct filter does not silently relax, even when all candidates require a change', () => {
  const [a, b, c] = demoResults()
  assert.deepEqual(
    rank([a, b, c], direct, now).ordered.map((x) => x.r.journey.id),
    ['demo-58'],
  )
  assert.equal(rank([a, c], direct, now).best, undefined)
  assert.equal(rank([], pref, now).ordered.length, 0)
  const walk = structuredClone(b)
  walk.journey.legs = walk.journey.legs.filter((l) => l.mode === 'walk')
  walk.changes = []
  assert.equal(rank([walk], direct, now).best, undefined)
})
test('never recommend canceled, skipped, stale, ambiguous or already departed services', () => {
  const [a, b] = demoResults()
  for (const scenario of ['cancel', 'skipped'] as const) {
    const tram = { ...b, changes: demoChanges(b.journey, scenario) }
    const result = rank([tram, a], pref, now)
    assert.equal(result.best?.r.journey.id, a.journey.id)
    assert.equal(result.warnings.length, 1)
    assert.equal(rank([tram, a], direct, now).best, undefined)
  }
  assert.equal(rank([b], pref, now + 90_001).best, undefined)
  assert.equal(rank([{ ...b, changes: [] }], pref, now + 12 * minute).best, undefined)
  assert.equal(
    rank([{ ...b, changes: [{ index: 1, checkedAt: now, status: 'unknown' }] }], pref, now).best,
    undefined,
  )
})
test('fresh final-leg delay changes the ranking, a missed transfer moves out of the recommended list', () => {
  const [a, b] = demoResults()
  b.changes = demoChanges(b.journey, 'delay')
  assert.equal(option(b, now).arrival, b.journey.legs.at(-1)!.end + 6 * minute)
  assert.equal(rank([a, b], pref, now).best?.r.journey.id, a.journey.id)
  a.changes = demoChanges(a.journey, 'delay')
  assert.equal(rank([a, b], pref, now).best?.r.journey.id, b.journey.id)
  assert.match(rank([a, b], pref, now).warnings[0].warning, /换乘/)
})
test('a tie goes to fewer transfers, then shorter walking time', () => {
  const [a, b] = demoResults()
  const earlier = shift(b, -6 * minute)
  earlier.journey.legs[0].distance = 225
  const walk = structuredClone(earlier)
  walk.journey.legs.at(-1)!.start += 2 * minute
  walk.journey.id = 'other'
  assert.equal(rank([a, earlier, walk], early, now).best?.r.journey.id, 'other')
})
test('ignore unsupported values rather than trusting data on disk', () => {
  for (const p of [
    null,
    {},
    'aaa',
    { mode: 'evil', tolerance: 10 },
    { mode: 'direct', tolerance: -1 },
    { mode: '__proto__', tolerance: 5 },
  ])
    assert.deepEqual(parsePreference(p), pref)
  assert.deepEqual(parsePreference(direct), direct)
})
test('an unreachable first vehicle remains visible for inspection, never the suggested route', () => {
  const [a, b] = demoResults()
  b.journey.legs[0].distance = 990
  const results = rank([a, b], pref, now)
  assert.equal(results.best?.r.journey.id, a.journey.id)
  assert.equal(results.warnings[0].warning, '上车时间不足')
  assert.equal(rank([a, b], direct, now).best, undefined)
})
test('consent is keyed to one trip and changes both walking and destination times without changing the stored plan', () => {
  const results = demoResults()
  const initial = structuredClone(results)
  const active = rank(results, pref, now, { id: results[1].journey.id, pace: 1 })
  const tram = active.all.find((x) => x.transfers === 0)!
  assert.equal(tram.walk, 23)
  assert.equal(tram.arrival, now + 37 * minute)
  assert.equal(active.all.find((x) => x.r.journey.id === 'demo-Mernda')?.walk, 13)
  const after = rank(results, pref, now)
  assert.equal(after.direct?.walk, 18)
  assert.equal(after.direct?.arrival, now + 34 * minute)
  assert.deepEqual(results, initial)
  results[1].changes = demoChanges(results[1].journey, 'delay')
  const delayed = rank(results, pref, now, { id: 'demo-58', pace: 1 })
  assert.equal(delayed.direct?.arrival, now + 43 * minute)
})
