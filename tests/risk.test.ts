import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { assess, alertKey, startPace } from '../src/risk.ts'
import { rank, defaultPreference } from '../src/ranking.ts'
import { evaluateBatch } from '../src/agent.ts'
import type { Change, Journey, Leg } from '../src/types.ts'

const minute = 60_000
const now = Date.UTC(2026, 11, 1, 21)
const at = (offset: number) => now + offset * minute
const point = { name: 'Test stop', lat: -37.9, lon: 145 }

function leg(mode: Leg['mode'], start: number, end: number, distance = 0): Leg {
  return {
    mode,
    start: at(start),
    end: at(end),
    distance,
    from: point,
    to: point,
    route: mode,
    direction: 'Test',
    path: [],
    stops: [],
  }
}

function example(): Journey {
  return {
    id: 'synthetic',
    from: point,
    to: point,
    source: 'demo',
    savedAt: now,
    legs: [
      leg('walk', 0, 8, 600),
      leg('train', 9, 24),
      leg('walk', 24, 28, 300),
      leg('bus', 31, 42),
      leg('walk', 42, 46, 300),
    ],
  }
}

test('9 minutes to departure = 8 walking + 1 for entry, with no spare minute', () => {
  const journey = example()
  const first = assess(journey, [], now)
  assert.equal(first.level, 'tight')
  assert.equal(first.walkMin, 8)
  assert.equal(first.legIndex, 1)
  assert.equal(first.margin, 0)
  assert.equal(assess(journey, [], now + 1_000).level, 'miss')
  assert.equal(assess(journey, [], at(-2)).level, 'tight')
  assert.equal(assess(journey, [], at(-3), 1.25).level, 'tight') // transfer has 2 minutes
  assert.equal(assess(journey, [], now, 1).margin, -2)
  assert.equal(assess(journey, [], now, 2).level, 'ok')
  for (const invalid of [0, -1, NaN, Infinity, 10]) {
    assert.deepEqual(assess(journey, [], now, invalid), first)
  }
})

test('combine adjacent walks before rounding and never count scheduled waiting as walking', () => {
  const journey = example()
  journey.legs.splice(0, 1, leg('walk', 0, 2, 100), leg('walk', 4, 8, 500))
  const result = assess(journey, [], now)
  assert.equal(result.walkMin, 8)
  assert.equal(result.margin, 0)
  assert.equal(result.legIndex, 2)
})

test('late first arrival threatens the transfer, late bus restores the connection without mutating the card', () => {
  const journey = example()
  const original = structuredClone(journey)
  const late: Change = { index: 1, status: 'updated', end: at(29), checkedAt: now }
  const result = assess(journey, [late], now)
  assert.equal(result.level, 'miss')
  assert.equal(result.margin, -3)
  assert.equal(result.legIndex, 3)
  assert.equal(result.walkMin, 4)
  const bus: Change = { index: 3, status: 'updated', start: at(36), checkedAt: now }
  const restored = assess(journey, [late, bus], now)
  assert.equal(restored.legIndex, 1)
  assert.equal(restored.margin, 0)
  assert.deepEqual(journey, original)
})

test('a departure later than the scheduled arrival cannot support a transfer', () => {
  const journey = { ...example(), legs: [leg('train', 30, 34), leg('tram', 40, 55)] }
  const late: Change = { index: 0, status: 'updated', start: at(40), checkedAt: now }
  const result = assess(journey, [late], now)
  assert.equal(result.level, 'unknown')
  assert.equal(result.margin, null)
  assert.equal(result.legIndex, 0)
  assert.match(result.reason, /时刻|时间/)
  assert.equal(alertKey(journey, result), null)
  assert.equal(late.end, undefined)
  assert.equal(journey.legs[0].end, at(34))

  // Once an arrival is provided, the missed connection can be assessed.
  assert.equal(assess(journey, [{ ...late, end: at(44) }], now).level, 'miss')
  const cancellation: Change = { index: 1, status: 'cancelled', checkedAt: now }
  assert.equal(assess(journey, [late, cancellation], now).level, 'cancelled')
})

test('arrival-only conflicts are not treated as a completed ride or a usable connection', () => {
  const journey = { ...example(), legs: [leg('train', 30, 34)] }
  const early: Change = { index: 0, status: 'updated', end: at(25), checkedAt: now }
  const result = assess(journey, [early], now)
  assert.equal(result.level, 'unknown')
  assert.match(result.reason, /时刻|时间/)
  assert.equal(assess(journey, [{ ...early, end: at(33) }], now).level, 'ok')
})

test('passing departure does not assert boarding, even on the final service', () => {
  const journey = example()
  assert.match(assess(journey, [], at(10)).reason, /^若/)
  const transfer = assess(journey, [], at(27))
  assert.equal(transfer.margin, -1)
  assert.match(transfer.reason, /若现在从换乘站/)
  const passed = assess(journey, [], at(33))
  assert.equal(passed.level, 'unknown')
  assert.match(passed.reason, /发车时间已过/)
  assert.equal(alertKey(journey, passed), null)
  assert.equal(assess(journey, [], at(46)).level, 'ended')
  const later = assess(
    journey,
    [{ index: 3, status: 'updated', end: at(50), checkedAt: at(46) }],
    at(46),
  )
  assert.equal(later.level, 'unknown')
})

test('fresh cancellations and skipped stops take precedence over low margins and missing data', () => {
  const journey = example()
  const skipped: Change = { index: 1, status: 'skipped', checkedAt: now }
  const cancel: Change = { index: 3, status: 'cancelled', checkedAt: now }
  assert.equal(assess(journey, [skipped, cancel], now).level, 'cancelled')
  const result = assess(journey, [skipped, { ...cancel, status: 'unknown' }], now)
  assert.equal(result.level, 'skipped')
  assert.equal(result.margin, null)
  assert.equal(result.legIndex, 1)
})

test('stale, future and unknown updates suppress time-sensitive alerts, newest update wins', () => {
  const journey = example()
  const cancel: Change = { index: 3, status: 'cancelled', checkedAt: now - 90_000 }
  assert.equal(assess(journey, [cancel], now).level, 'cancelled')
  for (const change of [
    { ...cancel, checkedAt: now - 90_001 },
    { ...cancel, checkedAt: now + 1 },
    { ...cancel, status: 'unknown' as const, checkedAt: now },
  ]) {
    const result = assess(journey, [change], now)
    assert.equal(result.level, 'unknown')
    assert.equal(alertKey(journey, result), null)
  }
  const latest: Change = { index: 3, status: 'updated', checkedAt: now, start: at(32) }
  assert.equal(assess(journey, [latest, cancel], now).level, 'tight')
})

test('keys are stable for each journey, leg and severity, never for ok or ended', () => {
  const journey = example()
  const tight = assess(journey, [], now)
  const key = alertKey(journey, tight)
  assert.ok(key)
  assert.equal(alertKey(journey, assess(journey, [], at(-1))), key)
  assert.notEqual(alertKey(journey, assess(journey, [], at(1))), key)
  assert.notEqual(alertKey(journey, assess(journey, [], at(10))), key)
  assert.notEqual(alertKey({ ...journey, id: 'another' }, tight), key)
  for (const level of ['miss', 'cancelled', 'skipped'] as const) {
    assert.ok(alertKey(journey, { ...tight, level }))
  }
  assert.equal(alertKey(journey, assess(journey, [], now, 2)), null)
  assert.equal(alertKey(journey, assess(journey, [], at(46))), null)
})

/** Browser stand-in: no real permission, location request or elapsed time. */
function sampler(t: TestContext) {
  const page = Object.assign(new EventTarget(), { hidden: false })
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const previousGeo = Object.getOwnPropertyDescriptor(navigator, 'geolocation')
  const cleared: number[] = []
  const speeds: number[] = []
  const errors: string[] = []
  let success: PositionCallback
  let failure: PositionErrorCallback
  const geo = {
    watchPosition(ok: PositionCallback, error: PositionErrorCallback) {
      success = ok
      failure = error
      return 0
    },
    clearWatch(id: number) {
      cleared.push(id)
    },
  }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page })
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geo })
  const stop = startPace(
    (speed) => speeds.push(speed),
    (message) => errors.push(message),
  )
  t.after(() => {
    stop()
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else Reflect.deleteProperty(globalThis, 'document')
    if (previousGeo) Object.defineProperty(navigator, 'geolocation', previousGeo)
    else Reflect.deleteProperty(navigator, 'geolocation')
  })

  function fix(seconds: number, metres: number, speed: number | null = null, accuracy = 3) {
    success({
      coords: { latitude: -37 + metres / 111_195, longitude: 145, accuracy, speed },
      timestamp: now + seconds * 1000,
    } as GeolocationPosition)
  }
  return {
    page,
    fix,
    stop,
    cleared,
    speeds,
    errors,
    reject: (code: number) => failure({ code } as GeolocationPositionError),
  }
}

test('three credible intervals yield one average, release GPS and ignore late callbacks', (t) => {
  const s = sampler(t)
  for (let i = 0; i < 5; i++) s.fix(i * 10, i * 12.5)
  s.reject(1)
  s.stop()
  assert.deepEqual(s.speeds, [1.25])
  assert.deepEqual(s.cleared, [0])
  assert.deepEqual(s.errors, [])
})

test('reject stops, noisy fixes, jumps and vehicle speed, then allow manual stop', (t) => {
  const s = sampler(t)
  for (let i = 0; i < 4; i++) s.fix(i * 8, i * 10, 0)
  for (let i = 4; i < 8; i++) s.fix(i * 8, i * 10, null, 50)
  for (let i = 8; i < 12; i++) s.fix(i * 8, i * 10, 9)
  s.fix(96, 0)
  s.fix(104, 200)
  s.stop()
  s.stop()
  for (let i = 0; i < 4; i++) s.fix(i * 10 + 110, i * 12)
  assert.deepEqual(s.speeds, [])
  assert.deepEqual(s.errors, [])
  assert.deepEqual(s.cleared, [0])
})

test('hiding the page aborts sampling and never resumes without a new call', (t) => {
  const s = sampler(t)
  s.fix(0, 0)
  s.page.hidden = true
  s.page.dispatchEvent(new Event('visibilitychange'))
  s.page.hidden = false
  for (let i = 0; i < 5; i++) s.fix(i * 10, i * 12)
  assert.match(s.errors[0]!, /前台/)
  assert.deepEqual(s.speeds, [])
  assert.deepEqual(s.cleared, [0])
})

test('permission rejection is terminal, even if a later location arrives', (t) => {
  const s = sampler(t)
  s.reject(1)
  s.reject(3)
  s.fix(0, 0)
  assert.equal(s.errors.length, 1)
  assert.match(s.errors[0]!, /权限/)
  assert.deepEqual(s.cleared, [0])
})

test('a 90-second deadline also covers a continuous stream of unusable coordinates', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = sampler(t)
  for (let i = 0; i < 9; i++) {
    s.fix(i * 10, i % 2)
    t.mock.timers.tick(10_000)
  }
  assert.match(s.errors[0]!, /足够/)
  assert.deepEqual(s.speeds, [])
  assert.deepEqual(s.cleared, [0])
})

test('a focused boarding check uses the same walking and entry rules without selecting a different ride', () => {
  const j = example()
  assert.equal(assess(j, [], now).legIndex, 1)
  const transfer = assess(j, [], now, undefined, undefined, 3)
  assert.equal(transfer.legIndex, 3)
  assert.equal(transfer.margin, 2)
  assert.equal(transfer.boarding?.base, at(24))
  assert.equal(transfer.boarding?.readyAt, at(29))
  const late: Change = { index: 1, status: 'updated', end: at(30), checkedAt: now }
  assert.equal(assess(j, [late], now).legIndex, 3)
  assert.equal(assess(j, [late], now, undefined, undefined, 1).margin, 0)
  const passed = assess(j, [], at(10), undefined, undefined, 1)
  assert.equal(passed.level, 'unknown')
  assert.equal(passed.legIndex, 1)
  assert.equal(passed.boarding, undefined)
})

test('an impossible transfer stays out of both shortlists across the connecting departure', () => {
  const delayed: Journey = {
    ...example(),
    id: 'change',
    source: 'live',
    legs: [leg('tram', -8, -5), leg('bus', 0, 10)],
  }
  const first: Change = { index: 0, status: 'updated', start: at(4), end: at(7), checkedAt: at(-1) }
  const direct = { ...delayed, id: 'direct', legs: [leg('tram', 10, 22)] }
  const routes = [
    { journey: delayed, changes: [first] },
    { journey: direct, changes: [] },
  ]
  for (const clock of [now - 1000, now, now + 1000]) {
    const view = rank(routes, defaultPreference, clock)
    assert.deepEqual(
      view.ordered.map((o) => o.r.journey.id),
      ['direct'],
      String(clock - now),
    )
    assert.equal(view.warnings[0].r.journey.id, 'change')
    const assistant = evaluateBatch({ routes }, defaultPreference, {
      now: clock,
      preference: defaultPreference,
      favorites: [],
      online: false,
      read: async () => undefined,
    })
    assert.equal(assistant?.best.r.journey.id, 'direct')
    assert.equal(assess(delayed, [first], clock).level, 'miss')
    assert.equal(assess(delayed, [first], clock, undefined, undefined, 0).legIndex, 0)
  }
  // A new prediction can make the transfer possible again.
  const recovery: Change = { index: 1, status: 'updated', start: at(10), end: at(20), checkedAt: now }
  assert.equal(
    rank([{ journey: delayed, changes: [first, recovery] }], defaultPreference, now).best?.r.journey.id,
    'change',
  )
})

test('a missed connection stays impossible after the late inbound arrives, even with a third leg', () => {
  const trip: Journey = {
    ...example(),
    source: 'live',
    legs: [leg('tram', -10, -4), leg('bus', 0, 7), leg('tram', 15, 25)],
  }
  const updates: Change[] = [
    { index: 0, status: 'updated', checkedAt: now - 5000, end: at(1) },
    { index: 2, status: 'updated', checkedAt: now - 5000, end: at(30) },
  ]
  for (const instant of [at(1) - 1, at(1), at(1) + 1]) {
    const check = assess(trip, updates, instant)
    assert.equal(check.level, 'miss', String(instant - now))
    assert.equal(check.legIndex, 1)
    assert.equal(check.finalRideArrival, undefined)
  }
  const feasible: Change = { index: 1, status: 'updated', checkedAt: at(1), start: at(5), end: at(10) }
  assert.equal(assess(trip, [...updates, feasible], at(1)).level, 'ok')
  assert.equal(assess(trip, [], at(1)).legIndex, 2, 'an ordinary completed connection can drop out')
})

test('a transfer still requires its entry minute when the departure time passes', () => {
  const trip: Journey = {
    ...example(),
    source: 'live',
    legs: [leg('tram', -10, -4), leg('bus', 0, 7), leg('tram', 15, 25)],
  }
  const checks: Change[] = [{ index: 0, status: 'updated', end: now - 30000, checkedAt: at(-1) }]
  for (const atTime of [at(-1), now - 1, now, now + 1]) {
    const r = assess(trip, checks, atTime)
    assert.equal(r.level, 'miss')
    assert.equal(r.legIndex, 1)
    assert.equal(r.boarding?.entryMin, 1)
  }
  assert.equal(assess(trip, [{ ...checks[0], end: at(-1) }], now).legIndex, 2)
})
