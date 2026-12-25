import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Journey, Change, Result } from '../src/types.ts'
import { lastWarning, preserveEvidence } from '../src/observations.ts'
import { choicesWithEvidence } from '../src/candidates.ts'
import { assess, alertKey } from '../src/risk.ts'
import { boardingCopy } from '../src/boarding.ts'
import {
  option,
  rank,
  defaultPreference,
  destinationEstimate,
  arrivalBreakdown,
} from '../src/ranking.ts'
import { tripState } from '../src/retention.ts'

const m = 60_000
const stamp = Date.parse('2026-09-16T08:00:00+10:00')
function trip(id = 'original', savedAt = stamp): Journey {
  const from = { name: 'Queen Street', lat: -37.82, lon: 144.96, id: 'stop:a' }
  const to = { name: 'University', lat: -37.81, lon: 144.95, id: 'stop:b' }
  return {
    id,
    source: 'live',
    from,
    to,
    savedAt,
    legs: [
      {
        from,
        to,
        start: stamp + 8 * m,
        end: stamp + 32 * m,
        mode: 'tram',
        route: '58',
        direction: 'West Coburg',
        tripId: '20260916:58:0808',
        distance: 0,
        path: [],
        stops: [],
      },
    ],
  }
}
const cancel: Change = { index: 0, status: 'cancelled', checkedAt: stamp }
const update = (at = stamp, delay = 0): Change => ({
  index: 0,
  status: 'updated',
  start: stamp + (8 + delay) * m,
  end: stamp + (32 + delay) * m,
  checkedAt: at,
})
const result = (j: Journey, c: Change[]): Result => ({ journey: j, changes: c })

test('Tram 58 shows a fresh one-minute arrival change without a false disruption after the estimate disappears', () => {
  const j = trip()
  const minor = { ...update(stamp, 1), start: undefined }
  assert.equal(destinationEstimate(result(j, [minor]), stamp), j.legs[0].end + m)
  assert.deepEqual(preserveEvidence(j, [minor], [], stamp + 4 * m), [])
  assert.equal(lastWarning(j, [minor], stamp + 4 * m), undefined)
  for (const event of [
    update(stamp, -1),
    update(stamp, 2),
    { ...minor, end: j.legs[0].end + 5 * m, start: j.legs[0].start + m },
    cancel,
  ]) {
    const changes = preserveEvidence(j, [event], [], stamp + 4 * m)
    assert.ok(changes[0]?.previous)
    assert.ok(lastWarning(j, changes, stamp + 4 * m))
  }
})

test('a failed refresh retains a dated cancellation without a new alert, ETA or recommendation', () => {
  const j = trip()
  const failed = preserveEvidence(
    j,
    [cancel],
    [{ index: 0, status: 'unknown', checkedAt: stamp + m }],
    stamp + m,
  )
  const again = preserveEvidence(j, failed, [], stamp + m * 2)
  assert.equal(again[0].status, 'unknown')
  assert.equal(again[0].previous?.checkedAt, stamp)
  assert.equal(again[0].previous?.status, 'cancelled')
  assert.match(lastWarning(j, again, stamp + 2 * m) ?? '', /08:00.*电车 58 已取消.*待核实/)
  assert.equal(destinationEstimate(result(j, again), stamp + 2 * m), undefined)
  assert.equal(alertKey(j, assess(j, again, stamp + 2 * m)), null)
  assert.equal(rank([result(j, again)], defaultPreference, stamp + 2 * m).best, undefined)
  assert.equal(JSON.stringify(again).match(/previous/g)?.length, 1)
  const fresh = preserveEvidence(j, again, [update(stamp + 3 * m)], stamp + 3 * m)
  assert.equal(lastWarning(j, fresh, stamp + 3 * m), undefined)
  assert.equal(option(result(j, fresh), stamp + 3 * m).warning, '')
})
test('expired, unconfirmed and future observations cannot imply current service or boardability', () => {
  const j = trip()
  for (const seen of [cancel, { ...cancel, status: 'skipped' as const }, update(stamp, 6)]) {
    assert.equal(lastWarning(j, [seen], stamp + m), undefined)
    assert.ok(lastWarning(j, [seen], stamp + 90001))
    assert.equal(lastWarning(j, [seen], stamp - 1), undefined)
    assert.equal(assess(j, [seen], stamp + 90001).level, 'unknown')
  }
  assert.equal(lastWarning(j, [update()], stamp + 10 * m), undefined)
  assert.equal(lastWarning(j, [{ ...cancel, status: 'unknown' }], stamp), undefined)
})
test('stale evidence is scoped to one leg and never eclipses a fresh change on a different leg', () => {
  const j = trip()
  j.legs.push({ ...j.legs[0], route: '11', tripId: '11', start: stamp + 40 * m, end: stamp + 55 * m })
  const skipped: Change = { index: 1, status: 'skipped', checkedAt: stamp + m }
  const changes = preserveEvidence(j, [update(stamp, 6)], [skipped], stamp + m)
  assert.match(lastWarning(j, changes, stamp + m) ?? '', /58 发车晚点 6 分钟/)
  assert.equal(assess(j, changes, stamp + m).level, 'skipped')
  assert.equal(changes[1].index, 1)
})
test('on a departed service, state a conditional alighting time from a fresh arrival only', () => {
  const j = trip()
  const now = stamp + 18 * m
  const c = update(now, 6)
  const a = assess(j, [c], now)
  assert.equal(a.finalRideArrival, stamp + 38 * m)
  assert.deepEqual(boardingCopy(j, a), {
    headline: '若已上车，预计 08:38 到达下车站',
    stop: 'University',
  })
  assert.equal(a.margin, null)
  assert.equal(alertKey(j, a), null)
  assert.equal(assess(j, [c], now + 90001).finalRideArrival, undefined)
  assert.equal(assess(j, [{ ...c, end: undefined }], now).finalRideArrival, undefined)
  assert.equal(assess(j, [], now).finalRideArrival, undefined)
  assert.equal(assess(j, [{ ...c, status: 'cancelled' }], now).finalRideArrival, undefined)
  assert.equal(rank([result(j, [c])], defaultPreference, now).best, undefined)
})
test('a second direct-only search replaces 91-second-old data while preserving the timetable', () => {
  const t = stamp + 91000
  const first = result(trip(), [update(stamp, 5)])
  const frozen = structuredClone(first)
  const extra = result(trip('next', t), [update(t, 1)])
  const merged = choicesWithEvidence([first], [extra], [])
  assert.equal(merged.length, 1)
  assert.deepEqual(merged[0].changes, extra.changes)
  assert.equal(merged[0].journey.id, 'next')
  assert.deepEqual(merged[0].journey.legs, first.journey.legs)
  assert.deepEqual(first, frozen)
  assert.ok(rank(merged, { mode: 'direct', tolerance: 0 }, t).best)
})
test('a schedule-only repeat cannot silently recommend a known cancelled service', () => {
  const now = stamp + 2 * m
  const history = [result(trip(), [cancel])]
  const next = result(trip('new', now), [])
  const [match] = choicesWithEvidence([next], null, history)
  assert.equal(match.changes[0].status, 'unknown')
  assert.equal(match.changes[0].checkedAt, now)
  assert.equal(match.changes[0].previous?.checkedAt, stamp)
  assert.equal(rank([match], defaultPreference, now).best, undefined)
  const other = structuredClone(next)
  other.journey.legs[0].tripId += ':next'
  assert.ok(rank(choicesWithEvidence([other], null, history), defaultPreference, now).best)
})
test('a later manual stop cancellation wins over an older result still visible for selection', () => {
  const history = [result(trip(), [{ ...cancel, checkedAt: stamp + 2 * m }])]
  const pending = result(trip('pending', stamp + m), [update(stamp + m)])
  const [next] = choicesWithEvidence([pending], null, history)
  assert.equal(option(next, stamp + 2 * m).warning, '班次已取消')
})
test('a retained delay can protect an overnight arrival but does not become a live prediction', () => {
  const j = trip()
  const prev = tripState(j, stamp, undefined, [update(stamp, 12)])
  const unknown = tripState(j, stamp + m, prev, [])
  assert.equal(unknown.lastArrival, stamp + 44 * m)
  assert.equal(destinationEstimate(result(j, unknown.changes), stamp + m), undefined)
  assert.equal(
    assess(j, unknown.changes, stamp + 34 * m, undefined, unknown.lastArrival).level,
    'unknown',
  )
  assert.equal(assess(j, unknown.changes, stamp + 45 * m, undefined, unknown.lastArrival).level, 'ended')
})
test('0.2 routed walking timestamps are not counted twice when the original service is checked again', () => {
  const old = trip()
  const first = old.legs[0]
  old.legs.push({
    ...first,
    mode: 'walk',
    tripId: undefined,
    route: '',
    start: first.end + 6 * m,
    end: first.end + 11 * m,
    distance: 375,
  })
  const frozen = structuredClone(old)
  assert.equal(destinationEstimate(result(old, [update(stamp, 6)]), stamp), first.end + 11 * m)
  assert.equal(destinationEstimate(result(old, [update(stamp, -2)]), stamp), first.end + 3 * m)
  assert.deepEqual(old, frozen)
})
test('the same service cancelled in another tab disappears from the quick alternative and comparison', () => {
  const alternative = result(trip('random', stamp + m), [update(stamp + m)])
  const history = [result(trip(), [{ ...cancel, checkedAt: stamp + 2 * m }])]
  const footer = choicesWithEvidence([alternative], null, history)
  const modal = choicesWithEvidence(footer, null, history)
  for (const group of [footer, modal]) {
    const order = rank(group, defaultPreference, stamp + 2 * m)
    assert.equal(order.best, undefined)
    assert.equal(order.warnings[0]?.warning, '班次已取消')
  }
})

test('legacy delay shrinking by one minute is still five minutes late when pace is enabled', () => {
  const j = trip(),
    ride = j.legs[0]
  j.legs.push({ ...ride, mode: 'walk', start: ride.end + 6 * m, end: ride.end + 11 * m, distance: 375 })
  const item = result(j, [update(stamp, 5)])
  assert.equal(arrivalBreakdown(item, stamp, 1), '电车晚到 5 分钟，下车后步行多用 2 分钟。')
})
