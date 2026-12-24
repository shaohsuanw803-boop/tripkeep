import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEMO_NOW as now, demoResults } from '../src/demo.ts'
import { answerTrip } from '../src/tripAnswers.ts'
import { plannerInput } from '../src/plannerInput.ts'

const [{ journey, changes }, direct] = demoResults()
test('campus self-correction understands natural fillers without sending either place', () => {
  for (const [spoken, desired] of [
    ['不是 Caulfield，我要去 Clayton', 'Clayton'],
    ['不是 Clayton，我想去 Caulfield', 'Caulfield'],
    ['不是 Clayton 我想要去 Caulfield', 'Caulfield'],
    ['去莫纳什的 Clayton 校区', 'Clayton'],
    ['去莫纳什大学的考菲尔德校区', 'Caulfield'],
    ['去 Monash 的 Caulfield 校区', 'Caulfield'],
  ]) {
    const entry = plannerInput(spoken, [], 1, false)
    assert.equal(entry.kind, 'choose', spoken)
    assert.equal(entry.choices.length, 1, spoken)
    assert.equal(entry.choices[0].point.name, 'Monash University · ' + desired, spoken)
  }
  for (const conflict of [
    '不是 Clayton，我要去 Clayton',
    '不是 Caulfield，我要去 Sydney Road',
    '不是 Clayton，我想去学校附近的咖啡馆',
    '不是 Caulfield，我要先去 Clayton 再去市区',
  ]) {
    assert.equal(plannerInput(conflict, [], 1, false).kind, 'help', conflict)
  }
})

test('a short follow-up walk is anchored to the discussed transfer, never the device position', () => {
  const first = answerTrip('在哪换乘？', journey, changes, now)
  for (const q of ['那我走过去呢？', '那走过去呢', '我能直接走过去吗', 'Can I walk instead?']) {
    const reply = answerTrip(q, journey, changes, now, { legIndex: first.legIndex })
    assert.equal(reply.action, 'walk', q)
    assert.equal(reply.legIndex, 1, q)
    assert.match(reply.title, /Melbourne Central/)
    assert.equal(answerTrip(q, direct.journey, [], now).action, undefined)
  }
  for (const q of ['那我走过去呢', '那走过去呢'])
    assert.equal(answerTrip(q, journey, changes, now).action, undefined)
  assert.equal(
    answerTrip('那我走过去到机场呢', journey, changes, now, { legIndex: 3 }).action,
    undefined,
  )
})

test('walking ends before the entry allowance ends, and a zero-minute connection stays tight', () => {
  const delayed = answerTrip('如果火车晚六分钟呢', journey, changes, now)
  assert.match(delayed.summary ?? '', /08:43.*08:44.*晚 4 分钟/)
  const tight = answerTrip('如果火车晚两分钟呢', journey, changes, now)
  assert.match(tight.title, /时间紧/)
  assert.doesNotMatch(tight.title, /赶上/)
})

test('a location before the walking verb is still an explicit destination', () => {
  for (const q of [
    '从换乘站去机场可以步行吗',
    '我到机场还要走多久',
    '下车后去机场需要步行多久',
    '从换乘站到机场能直接走吗',
    'Can I walk to the airport from the transfer stop?',
    'How long is the walk after getting off to the airport?',
  ]) {
    const answer = answerTrip(q, journey, changes, now, { legIndex: 3 })
    assert.equal(answer.basis, 'guide', q)
    assert.equal(answer.action, undefined, q)
  }
  for (const q of [
    '从换乘站去学校可以步行吗',
    '从换乘站到墨大能直接走吗',
    'Can I walk to the university from the transfer stop?',
  ])
    assert.equal(answerTrip(q, journey, changes, now).action, 'walk', q)
  assert.match(answerTrip('到学校还要走多久', journey, changes, now).title, /2 分钟/)
})
