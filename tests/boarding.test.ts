import { arrivalBreakdown } from '../src/ranking.ts'
import { walkingExplanation } from '../src/utils.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { demoResults, demoChanges, DEMO_NOW } from '../src/demo.ts'
import { assess } from '../src/risk.ts'
import { boardingCopy, firstDeparture } from '../src/boarding.ts'
import { destinationEstimate } from '../src/ranking.ts'
import { time, overnight } from '../src/utils.ts'

test('time to reach the platform and time of departure are explicit, never confused with destination ETA', () => {
  const [train, tram] = demoResults()
  const j = tram.journey,
    changes = demoChanges(j, 'delay')
  const copy = boardingCopy(j, assess(j, changes, DEMO_NOW))
  assert.equal(copy.headline, '')
  assert.equal(copy.timing, '预计 08:29 到站台 · 08:38 发车')
  assert.match(copy.detail!, /08:21.*7 分钟.*1 分钟/)
  assert.equal(time(destinationEstimate({ journey: j, changes }, DEMO_NOW)!), '09:01')
  assert.equal(time(j.legs.at(-1)!.end), '08:55')
  assert.equal(destinationEstimate({ journey: j, changes }, DEMO_NOW + 90_001), undefined)
  const tight = boardingCopy(train.journey, assess(train.journey, train.changes, DEMO_NOW))
  assert.equal(tight.headline, '上车时间紧')
  assert.equal(tight.service, '按起点估算 · 08:30 发车')
  assert.equal(tight.timing, '8 分钟走 600 米 · 参考步速 4.5 公里/小时')
  assert.equal(tight.referenceKph, 4.5)
  assert.match(tight.detail!, /08:21.*1 分钟/)
})
test('missed connection references the second vehicle and shows both times', () => {
  const j = demoResults()[0].journey
  const copy = boardingCopy(j, assess(j, demoChanges(j, 'delay'), DEMO_NOW))
  assert.equal(copy.headline, '换乘时间不足')
  assert.equal(copy.service, '3 路电车')
  assert.equal(copy.referenceKph, undefined)
  assert.equal(copy.timing, '预计 08:44 到站台 · 08:40 发车')
  assert.match(copy.detail!, /08:40 下车/)
})
test('a late final arrival can cross midnight even if the original did not', () => {
  const r = demoResults()[1],
    j = r.journey
  const offset = Date.parse('2026-03-03T23:59:00+11:00') - j.legs.at(-1)!.end
  for (const leg of j.legs) {
    leg.start += offset
    leg.end += offset
  }
  const changes = demoChanges(j, 'delay').map((c) => ({ ...c, checkedAt: DEMO_NOW + offset }))
  const updated = destinationEstimate({ journey: j, changes }, DEMO_NOW + offset)
  assert.equal(time(updated!), '00:05')
  assert.equal(overnight(j), false)
  assert.equal(overnight(j, updated), true)
})
test('when provider and default walking times differ show both and label the basis used for boarding', () => {
  const j = demoResults()[1].journey
  j.legs[0].distance = 750
  const { shown, estimate } = walkingExplanation(j)
  assert.equal(shown.steps[0], 7)
  assert.equal(estimate?.steps[0], 10)
  assert.equal(assess(j, [], DEMO_NOW).walkMin, estimate?.steps[0])
  assert.equal(walkingExplanation(j, 1).estimate, undefined)
  assert.equal(walkingExplanation(j, 1).shown.steps[0], 13)
})
test('separate the vehicle delay from extra egress at the authorized walking speed', () => {
  const r = demoResults()[1]
  assert.equal(arrivalBreakdown(r, DEMO_NOW), undefined)
  assert.equal(arrivalBreakdown(r, DEMO_NOW, 1), '按本趟步速，下车后步行多用 3 分钟。')
  r.changes = demoChanges(r.journey, 'delay')
  assert.equal(arrivalBreakdown(r, DEMO_NOW, 1), '电车晚到 6 分钟，下车后步行多用 3 分钟。')
  assert.equal(arrivalBreakdown(r, DEMO_NOW + 90_001, 1), undefined)
})
test('a departure uses the vehicle clock in every view, drops stale data and keeps both dates overnight', () => {
  const j = structuredClone(demoResults()[1].journey)
  const delay = demoChanges(j, 'delay')
  assert.equal(firstDeparture(j, delay, DEMO_NOW).original, '原定 08:32 发车')
  assert.equal(firstDeparture(j, delay, DEMO_NOW).forecast, '预计 08:38 发车')
  assert.equal(firstDeparture(j, delay, DEMO_NOW + 91_000).forecast, undefined)
  const i = j.legs.findIndex((l) => l.mode !== 'walk')
  const l = j.legs[i]
  l.start = Date.parse('2026-12-31T23:59:00+11:00')
  l.end = l.start + 15 * 60_000
  const predicted = l.start + 2 * 60_000
  const update = { index: i, status: 'updated' as const, checkedAt: l.start - 30_000, start: predicted }
  const key = firstDeparture(j, [update], l.start - 1000)
  assert.equal(key.original, '原定 23:59 发车')
  assert.equal(key.forecast, '预计 1月1日 00:01 发车')
  assert.equal(
    firstDeparture(j, [{ ...update, start: l.end + 60_000 }], l.start - 1000).forecast,
    undefined,
  )
})
test('a rate is only given for measured route distances and adequate time, never extrapolated on failed updates', () => {
  const j = structuredClone(demoResults()[0].journey)
  const read = (at = DEMO_NOW, pace?: number) => boardingCopy(j, assess(j, [], at, pace))
  assert.equal(read(DEMO_NOW, 1).referenceKph, undefined)
  assert.equal(read(DEMO_NOW, 1).headline, '上车时间不足')
  assert.equal(read(DEMO_NOW + 60_000).referenceKph, undefined)
  assert.equal(read(DEMO_NOW + 8 * 60_000).referenceKph, undefined)
  const c = demoChanges(j, 'delay')
  assert.equal(boardingCopy(j, assess(j, c, DEMO_NOW + 91_000)).referenceKph, undefined)
  j.legs[0].distance = 0
  assert.equal(read().referenceKph, undefined)
  j.legs[0].distance = Number.NaN
  assert.equal(read().referenceKph, undefined)
})
test('the time budget adds consecutive walks, excludes the final walk and uses one entry allowance', () => {
  const j = structuredClone(demoResults()[0].journey)
  const walk = j.legs[0]
  const end = walk.end
  walk.distance = 300
  walk.end = (walk.end + walk.start) / 2
  j.legs.splice(1, 0, { ...walk, start: walk.end, end, distance: 300 })
  const copy = boardingCopy(j, assess(j, [], DEMO_NOW))
  assert.equal(copy.referenceKph, 4.5)
  assert.match(copy.timing!, /8 分钟走 600 米/)
  j.legs[1].distance = 0
  assert.equal(boardingCopy(j, assess(j, [], DEMO_NOW)).referenceKph, undefined)
})
test('a tight transfer uses only the walk between vehicles and names the next service', () => {
  const j = structuredClone(demoResults()[0].journey)
  j.legs[0].distance = 150
  const ride = j.legs.find((l) => l.mode !== 'walk')!
  const second = j.legs.filter((l) => l.mode !== 'walk')[1]
  const i = j.legs.indexOf(second)
  j.legs[i - 1].distance = 300
  second.start = ride.end + 5 * 60_000
  const a = assess(j, [], DEMO_NOW)
  assert.equal(a.boarding?.transfer, true)
  const copy = boardingCopy(j, a)
  assert.equal(copy.headline, '换乘时间紧')
  assert.match(copy.service!, /3 路电车.*发车/)
  assert.match(copy.timing!, /4 分钟走 300 米/)
  assert.equal(copy.referenceKph, 4.5)
})
test('unavailable, cancelled and skipped services never give walking speed instructions', () => {
  const j = demoResults()[0].journey
  for (const status of ['unknown', 'skipped', 'cancelled'] as const) {
    const a = assess(j, [{ status, index: 1, checkedAt: DEMO_NOW }], DEMO_NOW)
    const copy = boardingCopy(j, a)
    assert.equal(copy.referenceKph, undefined)
    assert.doesNotMatch(copy.headline, /可能|刚好|开走/)
  }
})
