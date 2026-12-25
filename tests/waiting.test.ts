import test from 'node:test'
import assert from 'node:assert/strict'
import { demoResults, DEMO_NOW } from '../src/demo.ts'
import {
  boardRides,
  readBoard,
  chooseAtStop,
  asRemaining,
  boardHint,
  exampleBoard,
} from '../src/waiting.ts'
import { waitingIntent, waitingLegs } from '../src/waitingIntent.ts'
import { face } from '../src/stopNames.ts'
import { stopBoard } from '../src/api.ts'
import { reportsFor, spokenUpdate, reportFor, freshObservations, watchPayload } from '../src/live.ts'

const min = 60_000
const t = DEMO_NOW + 26 * min
const stamp = (n: number) => new Date(t + n * min).toISOString()
const [mernda, direct] = demoResults()
const j = structuredClone(mernda.journey)
j.source = 'live'
const leg = j.legs[3]
leg.from.id = 'group_8'
leg.to.id = 'group_1'
leg.platformSource = 'scheduled'
leg.tripId = 'orig'
const place = (n: number, id: string) => ({
  stopId: id,
  name: id,
  lat: -37.81,
  lon: 144.96,
  track: '8',
  scheduledTrack: '8',
  pickupType: 'NORMAL',
  dropoffType: 'NORMAL',
  cancelled: false,
  scheduledArrival: stamp(n),
  arrival: stamp(n),
  arrivalTimestampReason: 'PREDICTED',
  scheduledDeparture: stamp(n),
  departure: stamp(n),
  departureTimestampReason: 'PREDICTED',
})
function row() {
  return {
    mode: 'TRAM',
    tripId: 'new',
    routeShortName: '72',
    headsign: 'Melbourne University',
    realTime: true,
    tripCancelled: false,
    cancelled: false,
    pickupDropoffType: 'NORMAL',
    reservation: 'NONE',
    place: place(2, 'group_8'),
    nextStops: [place(4, 'group_7'), place(9, 'group_1')],
  }
}
function old() {
  const x = row()
  x.tripId = 'orig'
  x.routeShortName = '3'
  x.place.departure = stamp(8)
  x.place.scheduledDeparture = stamp(-7)
  x.nextStops = [place(15, 'group_1')]
  x.nextStops[0].scheduledArrival = stamp(0)
  return x
}
function check(data: unknown[], line?: string) {
  return chooseAtStop(j, 3, [], readBoard({ stopTimes: data }, t), t, { line })
}
test('ask for one exact station only on a direct user action', async () => {
  const previous = globalThis.fetch
  let n = 0
  try {
    globalThis.fetch = async (input, options) => {
      ++n
      const url = new URL(String(input))
      assert.equal(url.pathname, '/api/v6/stoptimes')
      assert.equal(url.searchParams.get('stopId'), 'group_8')
      assert.equal(url.searchParams.has('radius'), false)
      assert.equal(url.searchParams.get('exactRadius'), 'true')
      assert.equal(url.searchParams.get('fetchStops'), 'true')
      assert.equal(url.searchParams.get('withAlerts'), 'true')
      assert.equal(url.searchParams.has('center'), false)
      assert.ok(!url.toString().includes('group_1'))
      assert.equal(options?.credentials, 'omit')
      return Response.json({ stopTimes: [row()] })
    }
    await stopBoard('group_8', new AbortController().signal)
    assert.equal(n, 1)
  } finally {
    globalThis.fetch = previous
  }
})
test('same stop and later alighting are mandatory; compare only destination predictions', () => {
  const a = check([row(), old()])
  assert.equal(a?.ride.route, '72')
  assert.equal(a?.ahead, 6)
  assert.equal(a?.departure, t + 2 * min)
  assert.equal(a?.arrival, t + 9 * min)
  assert.equal(a?.originalDeparture, t + 8 * min)
  const replacement = asRemaining(j, 3, a!)
  assert.equal(replacement?.journey.from.id, 'group_8')
  assert.equal(replacement?.journey.legs.length, 2)
  assert.equal(replacement?.journey.legs[0].stops[0].id, 'group_7')
  assert.equal(replacement?.journey.legs[1].start, t + 9 * min)
  assert.equal(replacement?.journey.legs[1].end, t + 11 * min)
  assert.equal(j.legs[3].route, '3')
  assert.equal(check([row()])?.ahead, undefined)
  assert.equal(check([row(), old()], '1'), undefined)
  assert.equal(check([row(), old()], '72')?.ahead, 6)
})
test('reject wrong stop, direction, moved or missed platform, cancellation, stale source and past departures', () => {
  for (const r of [
    { ...row(), place: place(2, 'opposite') },
    { ...row(), place: { ...row().place, track: '9' } },
    { ...row(), tripCancelled: true },
    { ...row(), cancelled: true },
    { ...row(), reservation: 'COMPULSORY' },
    { ...row(), headsign: '' },
    { ...row(), tripId: '' },
    { ...row(), pickupDropoffType: 'NOT_ALLOWED' },
    { ...row(), nextStops: [place(3, 'short_turn')] },
    { ...row(), nextStops: [place(3, 'group_1'), place(6, 'group_1')] },
    { ...row(), nextStops: [place(4, 'group_8'), place(6, 'group_1')] },
    { ...row(), nextStops: [{ ...place(4, 'group_1'), dropoffType: 'NOT_ALLOWED' }] },
    { ...row(), nextStops: [{ ...place(4, 'group_1'), cancelled: true }] },
    { ...row(), nextStops: undefined },
    { ...row(), place: { ...row().place, pickupType: 'NOT_ALLOWED' } },
    { ...row(), place: { ...row().place, alerts: [{ effect: 'STOP_MOVED' }] } },
    { ...row(), alerts: [{ effect: 'DETOUR' }] },
    { ...row(), place: place(-1, 'group_8') },
    { ...row(), place: { ...row().place, departureTimestampReason: 'OBSERVED' } },
    { ...row(), place: { ...row().place, departureTimestampReason: 'INCONSISTENT_RT' } },
    { ...row(), nextStops: [place(1, 'group_1')] },
    { ...row(), loopedCalendarSince: stamp(-22) },
    { ...row(), place: { ...row().place, cancelled: true } },
    { ...row(), mode: 'BUS' },
    null,
    {},
    [],
  ])
    assert.equal(check([r]), undefined, JSON.stringify(r))
  const board = readBoard({ stopTimes: [row()] }, t)
  assert.equal(chooseAtStop(j, 3, [], board, t + 91_000, {}), undefined)
  assert.equal(chooseAtStop(j, 3, [], board, t - 1, {}), undefined)
  assert.equal(chooseAtStop(j, 3, [], board, t, { direction: 'Camberwell' }), undefined)
  assert.equal(
    chooseAtStop(j, 3, [{ index: 3, checkedAt: t, status: 'updated', platform: 'B' }], board, t, {}),
    undefined,
  )
  assert.equal(check([row(), { ...row(), cancelled: true }]), undefined)
})
test('timetable, missing arrival and inferred times cannot become live predictions or a gain', () => {
  const r = row()
  r.nextStops[1].arrivalTimestampReason = 'PROPAGATED'
  const a = check([r, old()])
  assert.ok(a)
  assert.equal(a.arrival, undefined)
  assert.equal(a.ahead, undefined)
  assert.equal(a.departure, t + 2 * min)
  r.place.departureTimestampReason = 'NO_RT_DATA'
  r.realTime = false
  const b = check([r])
  assert.ok(b)
  assert.equal(b.departure, undefined)
  assert.equal(b.ahead, undefined)
})
test('simulated 3 and 72 overlap in the second leg only. Never send a rider at William St to Swanston St', () => {
  const a = exampleBoard(mernda.journey, 3, t)
  const suggestion = chooseAtStop(mernda.journey, 3, [], a, t, { line: '72' })
  assert.equal(suggestion?.ride.route, '72')
  assert.equal(suggestion?.ahead, 6)
  assert.equal(
    chooseAtStop(direct.journey, 1, [], exampleBoard(direct.journey, 1, t), t, { line: '72' }),
    undefined,
  )
  assert.equal(chooseAtStop(mernda.journey, 1, [], a, t, {}), undefined)
  assert.equal(asRemaining(mernda.journey, 1, suggestion!), undefined)
})
test('locally handle fast questions including Chinese spoken digits, never confuse a stop number or a negation', () => {
  for (const [s, n] of [
    ['能坐72路吗', '72'],
    ['来了一辆七十二路，可以上吗', '72'],
    ['Can I take tram 72 instead?', '72'],
    ['在8号站牌，72路也能坐吗', '72'],
    ['刚来了一号车，能上吗', '1'],
    ['我在等3路，来了72路，可以坐吗', '72'],
  ] as const)
    assert.equal(waitingIntent(s)?.line, n, s)
  for (const s of ['58路还没来', '我在等五十八路', '58 一直没到', 'still waiting for the 58'])
    assert.equal(waitingIntent(s)?.waitingFor, '58', s)
  for (const s of [
    '别查其他车',
    '3路在哪上车',
    '下车后要走多久',
    '有没有直达的',
    '我已经上车了',
    '如果火车晚六分钟呢',
    '这趟要多久',
  ])
    assert.equal(waitingIntent(s), undefined, s)
  assert.deepEqual(waitingLegs(j, { waitingFor: '3' }), [3])
  assert.deepEqual(waitingLegs(j, { waitingFor: '58' }), [])
})
test('automatic prompt needs a past time or a disruption, no more than one eligible segment', () => {
  assert.equal(boardHint(j, [], leg.start - min), undefined)
  assert.equal(boardHint(j, [], leg.start + min), undefined)
  const onTime = {
    status: 'updated' as const,
    index: 3,
    start: leg.start,
    checkedAt: leg.start - 2 * min,
  }
  assert.equal(boardHint(j, [onTime], leg.start), undefined)
  assert.equal(boardHint(j, [onTime], leg.start + min), 3)
  assert.equal(boardHint(j, [{ ...onTime, checkedAt: leg.start + min }], leg.start + min), undefined)
  const delayed = {
    status: 'updated' as const,
    index: 3,
    start: leg.start + 6 * min,
    checkedAt: leg.start - min,
  }
  assert.equal(boardHint(j, [delayed], delayed.start), undefined)
  assert.equal(boardHint(j, [delayed], delayed.start + min), 3)
  assert.equal(boardHint(j, [{ ...delayed, checkedAt: delayed.start }], delayed.start + min), undefined)
  assert.equal(
    boardHint(
      j,
      [{ ...delayed, start: leg.start - 2 * min, checkedAt: leg.start - 5 * min }],
      leg.start - min,
    ),
    3,
  )
  assert.equal(boardHint(j, [], leg.start + 25 * min), undefined)
  assert.equal(
    boardHint(j, [{ status: 'updated', index: 3, start: t + 3 * min, checkedAt: t }], t),
    undefined,
  )
  assert.equal(
    boardHint(
      j,
      [{ status: 'cancelled', index: 3, checkedAt: leg.start - 5 * min }],
      leg.start - 5 * min,
    ),
    3,
  )
})
test('only followed scheduled rides are eligible for a realtime update and text is factual', () => {
  assert.deepEqual(watchPayload(mernda.journey, t).rides, [])
  const matched = structuredClone(j)
  const tag = 'au-vic-Transport-Victoria-metro-trams_'
  matched.legs[3].tripId = '20260303_08:22_' + tag + 'orig'
  matched.legs[3].from.id = tag + '8'
  matched.legs[3].to.id = tag + '1'
  assert.equal(watchPayload(matched, t).rides.length, 1)
  matched.legs[3].tripId = '20230303_08:22_' + tag + 'orig'
  assert.equal(watchPayload(matched, t).rides.length, 0)
  const obs = {
    index: 3,
    status: 'updated' as const,
    checkedAt: leg.start - min,
    start: leg.start + 6 * min,
  }
  assert.match(reportFor(j, [obs], leg.start - min)?.text ?? '', /3 路.*08:46.*晚 6 分钟/)
  assert.match(
    reportFor(
      j,
      [{ ...obs, checkedAt: leg.start - 6 * min, start: leg.start - 3 * min }],
      leg.start - 6 * min,
    )?.text ?? '',
    /提前 3 分钟/,
  )
  assert.equal(reportFor(j, [obs], t), undefined)
  assert.equal(reportFor(j, [{ ...obs, start: leg.start }], leg.start - min), undefined)
  assert.equal(freshObservations(j, [obs], t).length, 0)
  for (const c of [
    { ...obs, index: 2 },
    { ...obs, index: 22 },
    { ...obs, index: 3.1 },
    { ...obs, start: NaN },
    { ...obs, status: 'no' },
    { ...obs, checkedAt: leg.start + min },
  ])
    assert.equal(freshObservations(j, [c], leg.start - min).length, 0)
})

test('directions, negation and spoken route digits never silently point to the wrong tram', () => {
  const x = mernda.journey
  const data = exampleBoard(x, 3, t)
  for (const s of [
    '马路对面的72路能坐吗',
    '我在另一个站牌，能坐72吗',
    '不在8号站，我在隔壁，能坐72吗？',
    'Can I take this tram?',
    '我在南十字星站，72路能上吗',
    '我在弗林德斯站，72 路能坐吗',
    '72 路公交能坐吗',
    'Can I take tram 72 from stop 5 to Melbourne University?',
    '我在7号站牌，72路能坐吗',
    'Can I take bus 72?',
    '能坐 72 路公交车吗',
    '车头上写着 Camberwell，这辆 72 可以坐吗？',
    '72 路到 Camberwell，我能搭吗？',
    'Can I take 72 for Camberwell?',
    '车头是Camberwell，我可以坐72路吗',
    '72 路 Camberwell 这辆能上吗',
    '刚来了辆 72 去 Camberwell，可以上吗？',
    '72能上吗，方向是Camberwell？',
    '这辆不是72路，能坐吗',
    'Can I take number fifty eight instead?',
    'Can I get on the 72 to Camberwell?',
    'Monash Clayton 还有别的车吗',
    '我不在等车，现在上车了',
    '我还在等红绿灯，往哪个方向走？',
    '刚来了一辆 five eight，往 South Yarra，能搭吗？',
  ]) {
    const req = waitingIntent(s)
    assert.equal(req && chooseAtStop(x, 3, [], data, t, req), undefined, s)
  }
  for (const s of [
    '车头写的是Melbourne University，72路能上吗',
    'Can I take tram 72 from stop 8 to Melbourne University?',
    '八号站牌还在等，七十二路可以搭吗',
    'Can I take number seventy two instead?',
    'Can I take seven two instead?',
    '来了一辆七二路，能坐吗',
    '72路能上吗，方向是Melbourne University？',
  ]) {
    const req = waitingIntent(s)
    assert.equal(req && chooseAtStop(x, 3, [], data, t, req)?.ride.route, '72', s)
  }
  assert.deepEqual(waitingIntent('我等的58路一直没来，能坐19路吗'), { waitingFor: '58', line: '19' })
  assert.equal(waitingIntent('我在等五八路')?.waitingFor, '58')
  assert.equal(waitingIntent('能坐九零五路吗')?.line, '905')
})
test('insufficient boarding time and conflicting pickup policies cannot offer a switch', () => {
  for (const type of ['MUST_PHONE', 'COORDINATE_WITH_DRIVER', 'NOT_ALLOWED', 'UNKNOWN']) {
    const r = row()
    r.place.pickupType = type
    assert.equal(check([r]), undefined, type)
  }
  const soon = row()
  soon.place.departure = stamp(0.3)
  const a = check([soon])
  assert.ok(a)
  assert.equal(asRemaining(j, 3, a), undefined)
  const b = check([row()])!
  assert.equal(asRemaining(j, 3, b, t + min + 10), undefined)
  assert.ok(asRemaining(j, 3, b, t))
})

test('an actionable departure wins over a tram leaving in seconds and reservation data is required', () => {
  const near = row()
  near.routeShortName = '6'
  near.tripId = '6-quick'
  near.place.departure = stamp(0.25)
  near.nextStops[1].arrival = stamp(8)
  assert.equal(check([near, row()])?.ride.route, '72')
  assert.equal(check([near, row()], '6')?.ride.route, '6')
  assert.equal(check([{ ...row(), reservation: undefined }]), undefined)
})

test('a quiet boarding time never masks a significant arrival forecast or its correction', () => {
  const now = leg.start - min
  const data = { index: 3, checkedAt: now, status: 'updated' as const }
  for (const start of [undefined, leg.start, leg.start + min]) {
    for (const shift of [-2, -1, 2, 6]) {
      const c = { ...data, start, end: leg.end + shift * min }
      const report = reportFor(j, [c], now)
      assert.equal(report?.shift, shift)
      assert.equal(report?.key, j.id + ':3:arrival')
      assert.match(report!.text, /到下车站/)
      assert.doesNotMatch(report!.text, /发车/)
    }
    const quiet = { ...data, start, end: leg.end }
    const events = reportsFor(j, [quiet], now)
    assert.equal(reportFor(j, [quiet], now), undefined)
    const recovery = events.find((r) => r.key.endsWith(':arrival'))
    assert.ok(recovery?.correctionOnly)
    assert.equal(spokenUpdate(recovery), undefined)
    assert.match(spokenUpdate(recovery, 6) ?? '', /到下车站.*早 6 分钟/)
  }
  const same = { ...data, start: leg.start + 5 * min, end: leg.end + 5 * min }
  const delayed = reportsFor(j, [same], now)
  assert.equal(delayed.length, 1)
  assert.ok(delayed[0].key.endsWith(':departure'))
  const later = leg.start + 6 * min
  assert.equal(reportFor(j, [{ ...same, checkedAt: later }], later), undefined)
  assert.equal(reportFor(j, [{ ...same, checkedAt: later, end: leg.end + 8 * min }], later)?.shift, 8)
})

test('quiet return to schedule is only spoken to correct a prior notice', () => {
  const observed = { index: 3, status: 'updated' as const, checkedAt: leg.start - min, start: leg.start }
  const quiet = reportsFor(j, [observed], leg.start - min)[0]
  assert.equal(reportFor(j, [observed], leg.start - min), undefined)
  assert.equal(spokenUpdate(quiet), undefined)
  assert.equal(spokenUpdate(quiet, 6), '3 路 改回 08:40 发车，比上次预报早 6 分钟')
  assert.match(
    spokenUpdate(reportsFor(j, [{ ...observed, start: leg.start + min }], leg.start - min)[0], 6) ?? '',
    /08:41.*早 5 分钟/,
  )
  assert.equal(reportsFor(j, [{ ...observed, checkedAt: leg.start + min }], leg.start + min).length, 0)
})

test('a printed stop number can be a prefix in Melbourne, a separate platform must never contradict it', () => {
  const sample = structuredClone(j),
    l = sample.legs[3]
  l.from.name = '8-Melbourne Central Station/Swanston St'
  l.from.detail = '19689'
  l.platform = undefined
  assert.deepEqual(waitingLegs(sample, { waitingFor: '3', stop: '8' }), [3])
  assert.deepEqual(waitingLegs(sample, { waitingFor: '3', stop: '19689' }), [])
  assert.deepEqual(waitingLegs(sample, { waitingFor: '3', stop: '7' }), [])
  l.platform = '7'
  assert.deepEqual(waitingLegs(sample, { waitingFor: '3', stop: '8' }), [])
})
test('an active general station notice gives a reference only, no computed gain or switch', () => {
  const r = row()
  const a = check([
    {
      ...r,
      place: {
        ...r.place,
        alerts: [
          {
            effect: 'UNKNOWN_EFFECT',
            headerText: 'Planned Disruption',
            impactPeriod: [{ start: stamp(-5), end: stamp(60) }],
          },
        ],
      },
    },
    old(),
  ])
  assert.ok(a)
  assert.equal(a.ahead, undefined)
  assert.equal(asRemaining(j, 3, a), undefined)
  const blocked = check([
    {
      ...r,
      alerts: [{ effect: 'UNKNOWN_EFFECT', impactPeriod: [{ start: stamp(-5), end: stamp(60) }] }],
    },
  ])
  assert.equal(blocked, undefined)
})
test('a future station notice cannot suppress a ride while active closure or malformed alerts do', () => {
  const r = row()
  const notice = (effect: string, start: string, end: string) =>
    check([{ ...r, place: { ...r.place, alerts: [{ effect, impactPeriod: [{ start, end }] }] } }])
  assert.ok(notice('UNKNOWN_EFFECT', stamp(75), stamp(80)))
  assert.equal(notice('NO_SERVICE', stamp(-5), stamp(30)), undefined)
  assert.equal(notice('UNKNOWN_EFFECT', 'malformed', stamp(30)), undefined)
})
test('skip non-serving intermediate stops and never expose a time comparison for a propagated departure', () => {
  const r = row()
  r.place.departureTimestampReason = 'PROPAGATED'
  r.nextStops.unshift({ ...place(3, 'skipped'), cancelled: true })
  const option = check([r, old()])
  assert.ok(option)
  assert.equal(option.ride.stops.length, 1)
  assert.equal(option.departure, undefined)
  assert.equal(option.ahead, undefined)
  assert.equal(asRemaining(j, 3, option), undefined)
})

test('overlay verified Victoria times on the matching board trip only, retaining a final alight and ignoring stale or partial contradictions', () => {
  const r = row()
  r.place.departureTimestampReason = 'PROPAGATED'
  r.nextStops[1].arrivalTimestampReason = 'PROPAGATED'
  const raw = readBoard({ stopTimes: [r] }, t)
  const official = {
    index: 0,
    checkedAt: t,
    status: 'updated' as const,
    start: t + 3 * min,
    end: t + 10 * min,
  }
  const apply = (c: typeof official) =>
    chooseAtStop(j, 3, [], { ...raw, official: new Map([['new', c]]) }, t, {})
  assert.equal(apply(official)?.departure, t + 3 * min)
  assert.equal(apply(official)?.arrival, t + 10 * min)
  assert.equal(apply({ ...official, checkedAt: t - 100000 })?.departure, undefined)
  assert.equal(apply({ ...official, start: t - 60_000 }), undefined)
  assert.equal(apply({ ...official, start: t + 11 * min }), undefined)
  assert.equal(
    chooseAtStop(
      j,
      3,
      [],
      { ...raw, official: new Map([['new', { ...official, status: 'cancelled' }]]) },
      t,
      {},
    ),
    undefined,
  )
  assert.equal(
    chooseAtStop(j, 3, [], { ...raw, official: new Map([['different', official]]) }, t, {})?.departure,
    undefined,
  )
})

test('use the same short station labels for real and demonstration data without losing a street pair', () => {
  const actual = structuredClone(leg)
  actual.from.name = '8-Melbourne Central Station/Swanston St'
  actual.to.name = '1-Melbourne University/Swanston St'
  for (const l of [leg, actual]) {
    assert.equal(face(l, 'from').title, 'Melbourne Central')
    assert.equal(face(l, 'from').number, '8 号站牌')
    assert.equal(face(l, 'to').title, 'Melbourne University')
    assert.equal(face(l, 'to').number, '1 号站牌')
  }
  assert.equal(face(direct.journey.legs[1], 'from').title, 'Collins St/William St')
})

test('request official data for the named line and direction only, before the eight-vehicle limit', () => {
  const others = Array.from({ length: 9 }, (_, i) => ({
    ...row(),
    routeShortName: '6',
    tripId: 'other' + i,
  }))
  const board = readBoard({ stopTimes: [...others, row(), old()] }, t)
  assert.deepEqual(boardRides(board, leg, t, { line: '72', direction: 'Camberwell' }), [])
  assert.equal(
    boardRides(board, leg, t, { line: '72', direction: 'Melbourne University' })[0]?.tripId,
    'new',
  )
  assert.equal(boardRides(board, leg, t, {}).length, 8)
})
