import assert from 'node:assert/strict'
import test from 'node:test'

// Run the app in its default English locale without using or modifying a browser profile.
Object.defineProperty(globalThis, 'document', { value: { documentElement: {} }, configurable: true })
const { answerTrip } = await import('../src/tripAnswers.ts')
const { demoResults, demoChanges, DEMO_NOW } = await import('../src/demo.ts')
const { tripQuestion } = await import('../src/tripQuestion.ts')
const { geocode } = await import('../src/api.ts')
const { duration, walks } = await import('../src/utils.ts')
const { goalFrom } = await import('../src/agent.ts')
const j = demoResults().find(
  (x) => x.journey.legs.filter((l) => l.mode !== 'walk').length === 2,
)!.journey

test('riders get useful English replies to everyday journey questions', () => {
  const checks = [
    ['How long does it take?', 'duration', duration(j) + ' min'],
    ['How long is my trip?', 'duration', duration(j) + ' min'],
    ['How much walking is there?', 'walking', walks(j) + ' min'],
    ['How do I get there?', 'overview', j.to.name],
    ['What is my ETA?', 'arrival', '08:'],
    ['Do I need to change trains?', 'transfers', '1 change'],
    ['What tram should I take?', 'board', ''],
    ['Where should I transfer?', 'transfer', 'Melbourne Central'],
    ['What time do I get there?', 'arrival', '08:'],
    ['Where do I get off?', 'alight', ''],
    ['How many stops?', 'stops', ''],
    ['还有几站？', 'stops', ''],
  ]
  for (const [question, intent, includes] of checks) {
    assert.equal(tripQuestion(question)?.intent, intent, question)
    assert.equal(goalFrom(question, [])?.type, 'question', question)
    const answer = answerTrip(question, j, demoChanges(j, 'normal'), DEMO_NOW)
    const text = JSON.stringify(answer)
    assert.doesNotMatch(text, /\p{Script=Han}/u, question)
    assert.ok(text.includes(includes), question + ' ' + text)
  }
})

test('exact street addresses take priority over broad ranges without dropping alternatives', async (t) => {
  const match = (num: string) => ({
    type: 'ADDRESS',
    name: num + ' Swanston Street',
    street: 'Swanston Street',
    houseNumber: num,
    lat: -37.81,
    lon: 144.96,
  })
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json([match('304-328'), match('331'), match('328')]),
  )
  const r = await geocode('328 Swanston Street, Melbourne VIC 3000')
  assert.deepEqual(
    r.map((a) => a.name),
    ['328 Swanston Street', '304-328 Swanston Street', '331 Swanston Street'],
  )
})
test('the cat can draft unfamiliar Melbourne endpoints in either order without making a request', async (t) => {
  const { routeRequest } = await import('../src/routeRequest.ts')
  const req = t.mock.method(globalThis, 'fetch', () => {
    throw Error('unexpected network access')
  })
  for (const raw of [
    'How do I get from 328 Swanston Street to 180 St Kilda Road?',
    'Take me to 180 St Kilda Road from 328 Swanston Street',
    '328 Swanston Street to 180 St Kilda Road',
    'from 328 Swanston Street to 180 St Kilda Road',
    '从 328 Swanston Street 去 180 St Kilda Road',
  ]) {
    const route = routeRequest(raw, [])
    assert.equal(route?.from, '328 Swanston Street', raw)
    assert.equal(route?.to, '180 St Kilda Road', raw)
  }
  assert.equal(
    routeRequest('How can I get to Chadstone Shopping Centre?', [])?.to,
    'Chadstone Shopping Centre',
  )
  assert.equal(routeRequest('Can you take me to the airport?', [])?.to, 'Melbourne Airport')
  assert.equal(routeRequest('Walk from Flagstaff Gardens to Queen Victoria Market', [])?.mode, 'walk')
  assert.equal(routeRequest('Drive to Richmond Town Hall from Fitzroy Gardens', [])?.mode, 'car')
  assert.equal(routeRequest('How do I get from home to Queen Victoria Market?', [])?.from, 'home')
  assert.equal(req.mock.callCount(), 0)
})
test('a new route never swallows a trip question, disavowal, ambiguous command, or unsafe term', async () => {
  const { routeRequest } = await import('../src/routeRequest.ts')
  for (const raw of [
    'Where do I get off?',
    'What time do I get to Box Hill?',
    'How long does it take?',
    'How do I get there?',
    'Can I walk from the transfer stop?',
    'Where do I change?',
    'Is the train to Box Hill on time?',
    'Which direction?',
    'Is my train late?',
    'Do not take me to Melbourne Airport',
    'From A to B to C',
    'from A to B or C',
    'Can you get me to Box Hill tomorrow?',
    'Show my last trip',
    'How do I get to work via A?',
    'From A\nto B',
    'How do I get to A; B?',
    'How do I get to my secret address?',
    'What is the weather in Melbourne?',
    'Can I still catch my bus?',
  ])
    assert.equal(routeRequest(raw, []), undefined, raw)
})

test('English stays in the editor and in confirmed cloud commands', async () => {
  const { interpretDraft, shortCommand } = await import('../src/hybrid.ts')
  const { routeRequest } = await import('../src/routeRequest.ts')
  for (const phrase of [
    'Take me to the airport',
    'Can you take me to the library?',
    'I want to go from Footscray to the airport',
  ]) {
    assert.doesNotMatch(shortCommand(phrase, []), /\p{Script=Han}/u)
  }
  for (const intent of [
    'transfer',
    'arrival',
    'board',
    'platform',
    'alight',
    'direction',
    'waiting',
    'early',
    'fewer',
    'direct',
    'resume',
  ]) {
    const result = interpretDraft(
      { phrase: 'My trip', slots: [], trip: true },
      { intent, from: '-', to: '-' },
      [],
    )
    assert.ok(result)
    assert.equal(result.text, result.name)
    assert.doesNotMatch(result.text, /\p{Script=Han}/u)
    assert.ok(intent === 'waiting' || goalFrom(result.text, []), intent)
  }
  const request = routeRequest('How can I get to Melbourne Airport from my current location?', [])
  assert.equal(request?.to, 'Melbourne Airport')
  assert.equal(request?.from, undefined)
  assert.equal(routeRequest('Walk to Carlton by car', []), undefined)
})
test('planned stops are distinct from live progress and provider numbers are readable', async () => {
  const { stopLabel } = await import('../src/stopNames.ts')
  assert.equal(stopLabel('14-Arts Precinct/St Kilda Rd', 'tram'), 'Arts Precinct/St Kilda Rd · Stop 14')
  assert.equal(stopLabel('14-Arts Precinct', 'bus'), '14-Arts Precinct')
  const direct = demoResults().find(
    (r) => r.journey.legs.filter((l) => l.mode !== 'walk').length === 1,
  )!.journey
  const leg = direct.legs.find((l) => l.mode !== 'walk')!
  assert.ok(
    answerTrip('How many stops?', direct, [], DEMO_NOW).title.startsWith(leg.stops.length + 1 + ' stop'),
  )
  assert.match(answerTrip('How many stops are left?', direct, [], DEMO_NOW).title, /unknown/i)
})

test('English answers present a remembered GPS destination in English', () => {
  for (const [name, label] of [
    ['我的位置', 'My location'],
    ['上次定位', 'Previous location'],
  ]) {
    const trip = { ...j, to: { ...j.to, name } }
    for (const question of ['What is my ETA?', 'How do I get there?']) {
      const answer = JSON.stringify(answerTrip(question, trip, demoChanges(j, 'normal'), DEMO_NOW))
      assert.ok(answer.includes(label), answer)
      assert.doesNotMatch(answer, /\p{Script=Han}/u)
    }
  }
})

test('even the first arrival can have a long scheduled transfer', async () => {
  const { tripLength, longConnection, time, transport } = await import('../src/utils.ts')
  const trip = structuredClone(j)
  const [first, next] = transport(trip)
  const offset = first.end + 385 * 60_000 - next.start
  for (const leg of trip.legs.slice(trip.legs.indexOf(next))) {
    leg.start += offset
    leg.end += offset
  }
  assert.equal(tripLength(433), '7 h 13 min')
  assert.equal(tripLength(60), '1 h')
  assert.equal(tripLength(14), '14 min')
  assert.equal(longConnection(undefined, first), '')
  assert.equal(longConnection(first, { ...next, start: first.end + 59 * 60_000 }), '')
  assert.equal(longConnection(first, next), '6 h 25 min between services')
  const answer = answerTrip('Where do I change?', trip, [], DEMO_NOW)
  assert.ok(answer.detail.includes('Scheduled · 6 h 25 min between services'), answer.detail)
  assert.ok(answer.detail.includes(time(next.start)))
  assert.doesNotMatch(answer.detail, /wait for|\p{Script=Han}/u)
})

test('a trip with two changes names both interchange stops and respects cancellations', async () => {
  const { transport } = await import('../src/utils.ts')
  const trip = structuredClone(j)
  const [first, second] = transport(trip)
  const last = {
    ...structuredClone(second),
    mode: 'bus' as const,
    route: '903',
    from: { ...second.to, name: 'Bay A' },
    to: { ...trip.to, name: 'Chadstone Shopping Centre' },
    start: second.end + 600000,
    end: second.end + 1200000,
  }
  trip.legs = trip.legs.slice(0, trip.legs.indexOf(second) + 1).concat(last)
  trip.to = last.to
  const answer = answerTrip('Where do I change?', trip, [], DEMO_NOW)
  assert.equal(answer.basis, 'schedule')
  assert.match(answer.title, /2 changes/)
  assert.ok(answer.detail.includes(first.to.name))
  assert.match(answer.detail, /Bus 903/)
  assert.equal(answer.lines?.length, 2)
  assert.ok(answer.lines?.[1].value.includes('Bay A'))
  assert.match(answerTrip('Where do I get off?', trip, [], DEMO_NOW).title, /Chadstone/)
  const stopped = answerTrip(
    'Where do I change?',
    trip,
    [{ index: trip.legs.length - 1, status: 'cancelled', checkedAt: DEMO_NOW }],
    DEMO_NOW,
  )
  assert.match(stopped.title, /903 cancelled/)
  assert.equal(stopped.basis, 'live')
})
