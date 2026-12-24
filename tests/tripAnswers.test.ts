import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEMO_NOW as now, demoChanges, demoResults } from '../src/demo.ts'
import { answerTrip, looksLikeTripQuestion, type TripAnswer } from '../src/tripAnswers.ts'
import type { Change } from '../src/types.ts'

const minute = 60_000
const [{ journey, changes }, direct, connection] = demoResults()
const ask = (query: string, updates: Change[] = changes, when = now) =>
  answerTrip(query, journey, updates, when)
const copy = (answer: TripAnswer) =>
  [
    answer.title,
    answer.detail,
    ...(answer.lines ?? []).map(({ label, value }) => label + ' ' + value),
  ].join(' ')

test('all eight original-trip baseline questions stay local without capturing addresses or planning', () => {
  for (const q of [
    '刚才那班在哪换 3 路？',
    '我应该在哪一站下火车',
    '火车晚了六分钟，三路还赶得上吗？',
    '上次选的火车从几号站台走',
    '下车到学校还要走多久',
    'Where do I change to tram 3?',
    'Which platform for Mernda?',
    'Can I still catch tram 3?',
    '还有几站？',
    '车头不一样能上吗',
    'How late is my train?',
    'What if the train is six minutes late?',
    '现在实际晚了多久？',
    'How many stops left?',
    '从换乘站走到学校呢',
    'Do I need to change trains?',
  ])
    assert.equal(looksLikeTripQuestion(q), true, q)
  for (const q of [
    '从家到学校，别换乘',
    '我要步行去学校',
    '从家开车去学校',
    'walk to school',
    '学校',
    'Go home',
    '恢复上次路线',
    '打开上次那趟 58 路',
    'School Road',
    '100 Home Street',
    'Melbourne High School',
    'Southern Cross Station',
    '3 Tram Road',
    'Platform 28',
    '去火车站',
  ])
    assert.equal(looksLikeTripQuestion(q), false, q)
})

test('transfer instructions identify the requested boarding leg and both sides of the walk', () => {
  for (const q of [
    '刚才那班在哪换 3 路？',
    '哪里转三路',
    'Where do I change to tram 3?',
    '怎么换乘３路电车',
  ]) {
    const a = ask(q, [])
    assert.equal(a.legIndex, 3, q)
    assert.equal(a.basis, 'schedule')
    for (const term of [
      'Melbourne Central Station',
      'Swanston St #8',
      'Melbourne University',
      '3 路',
      '220 米',
    ]) {
      assert.ok(copy(a).includes(term), term)
    }
  }
  const a = answerTrip('在哪里换七十二路？', connection.journey, [], now)
  assert.match(copy(a), /Melbourne Central\/Lonsdale St/)
  assert.match(copy(a), /72 路/)
  assert.match(copy(answerTrip('要换车吗？', direct.journey, [], now)), /直达|不用换|无需换/)
})

test('platform, destination sign and alighting stop are original-trip facts, never vehicle identification', () => {
  for (const q of ['上次选的火车从几号站台走', 'Which platform for Mernda?', 'Mernda 几号站台']) {
    const a = ask(q)
    assert.equal(a.legIndex, 1, q)
    assert.match(copy(a), /9 号站台/)
    assert.match(copy(a), /Southern Cross Station/)
  }
  for (const q of ['我应该在哪一站下火车', 'Where do I get off the train?', '火车坐到哪站下']) {
    assert.match(copy(ask(q)), /Melbourne Central Station/, q)
  }
  const context = { legIndex: 3 }
  for (const q of ['车头写的方向不一样，能上吗？', 'Is this the right tram?', '三路往哪个方向？']) {
    const a = answerTrip(q, journey, changes, now, context)
    assert.match(copy(a), /Melbourne University/)
    assert.match(copy(a), /无法确认|不能确认|不能只凭/)
  }
  const missing = answerTrip('905 路几号站台', connection.journey, [], now)
  assert.match(copy(missing), /没有|未提供|未记录/)
  assert.doesNotMatch(copy(missing), /undefined|8 号站台/)
})

test('remaining stops cannot be inferred from the clock, but the saved stop order is available', () => {
  for (const q of ['3 路还有几站到？', 'How many stops left on tram 3?']) {
    const a = ask(q, [], now + 21 * minute)
    assert.equal(a.legIndex, 3)
    assert.match(copy(a), /无法确认|不知道|不能判断/)
    assert.match(copy(a), /RMIT University.*Queensberry.*Lincoln Square.*Melbourne University/)
    assert.doesNotMatch(copy(a), /还[有剩] ?\d/)
  }
})

test('last walk uses the saved route or the active pace, while a shortcut requires a separate preview', () => {
  for (const q of ['下车到学校还要走多久', '最后一段要步行多远？', 'How long is the final walk?']) {
    const a = ask(q)
    assert.match(copy(a), /150 米/)
    assert.match(copy(a), /2 分钟/)
    assert.equal(a.action, undefined)
  }
  assert.match(copy(answerTrip('下车后要走多久', journey, [], now, { pace: 1 })), /3 分钟/)
  for (const q of ['那我从换乘站走到学校呢？', 'Can I walk from the transfer stop instead?']) {
    const a = ask(q)
    assert.equal(a.action, 'walk', q)
    assert.equal(a.legIndex, 1)
    assert.match(copy(a), /Melbourne Central Station/)
    assert.match(copy(a), /The University of Melbourne/)
    assert.doesNotMatch(copy(a), /分钟/)
  }
  assert.equal(answerTrip('从换乘站开始走', direct.journey, [], now).action, undefined)
})

test('integer delays apply to the previous arrival once, never touching the stored trip or live updates', () => {
  const delayed = demoChanges(journey, 'delay')
  const before = structuredClone({ journey, delayed })
  for (const q of [
    '火车晚了六分钟，三路还赶得上吗？',
    '如果火车晚六分钟呢？',
    '上一班晚 6 分钟还能否赶上？',
    'What if the train is six minutes late?',
    'If my train is delayed by 6 min, can I make tram 3?',
    'Can I still catch the 3 if my train is 6 minutes late?',
    '火车晚６分钟，还能换到３路吗',
  ]) {
    const a = ask(q, delayed)
    assert.equal(a.basis, 'hypothetical', q)
    assert.equal(a.legIndex, 3)
    assert.match(a.title, /赶不上.*08:40.*3 路/)
    assert.match(copy(a), /假设.*6 分钟.*按时/)
    assert.match(copy(a), /08:43/)
    assert.match(copy(a), /另留 1 分钟/)
    assert.match(copy(a), /08:44/)
  }
  assert.deepEqual({ journey, delayed }, before)
  assert.match(copy(ask('如果火车晚十二分钟呢？')), /08:49/)
  assert.match(copy(ask('如果火车晚两分钟呢？')), /刚好是发车时间/)
  assert.doesNotMatch(copy(ask('如果火车晚1.5分钟呢？')), /假设.*5 分钟/)
})

test('each connection is assessed on the two relevant events, not the global boarding warning', () => {
  const a = ask('Can I still catch tram 3?')
  assert.equal(a.legIndex, 3)
  assert.equal(a.basis, 'live')
  assert.match(copy(a), /08:37.*08:38/)
  assert.match(copy(a), /距发车还有 2 分钟/)
  const delayed = demoChanges(journey, 'delay')
  assert.match(copy(ask('刚才那班晚了，三路还赶得上吗？', delayed)), /赶不上.*08:40/)
  const second = delayed[1]
  const later = { ...second, start: second.start! + 6 * minute }
  assert.doesNotMatch(copy(ask('赶得上3路吗？', [delayed[0], later])), /赶不上/)
  const planned = ask('还能赶上三路吗', [])
  assert.equal(planned.basis, 'schedule')
  assert.match(copy(planned), /原定|时刻表|计划/)
  assert.match(copy(answerTrip('能赶上3路吗', journey, [], now, { pace: 1 })), /08:38.*08:39/)
  const passed = ask('还能赶上3路吗', [], now + 19 * minute)
  assert.equal(passed.basis, 'unknown')
  assert.match(copy(passed), /发车时间已过|已过.*发车/)
  assert.doesNotMatch(copy(passed), /已经上车|你已到站/)
})

test('a live question only uses confirmed events on the requested ride', () => {
  const delayed = demoChanges(journey, 'delay')
  const a = ask('现在火车实际晚了多久？', delayed)
  assert.equal(a.basis, 'live')
  assert.equal(a.legIndex, 1)
  assert.match(copy(a), /晚.*6 分钟/)
  assert.doesNotMatch(copy(ask('三路准点吗？', delayed)), /晚.*6 分钟/)
  const arrivalOnly = { ...delayed[0], start: undefined }
  assert.match(copy(ask('火车晚点了吗？', [arrivalOnly])), /到站.*6 分钟/)
  assert.equal(ask('火车现在几点发车？', [arrivalOnly]).basis, 'unknown')
  assert.equal(ask('火车的发车时间？', []).basis, 'schedule')
  const schedule = ask('现在实际晚了多久？', [])
  assert.equal(schedule.action, 'refresh')
  assert.equal(schedule.basis, 'unknown')
  const stale = ask('现在实际晚了多久？', delayed, now + 90_001)
  assert.equal(stale.basis, 'unknown')
  assert.match(copy(stale), /过期/)
  assert.equal(stale.action, 'refresh')
  assert.equal(ask('火车晚点吗？', delayed, now + 90_000).basis, 'live')
  for (const update of [
    { ...delayed[0], checkedAt: now + 1 },
    { ...delayed[0], start: delayed[0].end! + minute },
    { ...delayed[0], status: 'unknown' as const, previous: delayed[0] },
  ]) {
    const a = ask('火车晚点了吗？', [update])
    assert.equal(a.basis, 'unknown')
    assert.equal(a.action, 'refresh')
    assert.doesNotMatch(copy(a), /晚.*6 分钟/)
  }
})

test('fresh disruptions preempt boarding advice and only stale connections need a refresh', () => {
  for (const scenario of ['cancel', 'skipped'] as const) {
    const updates = demoChanges(journey, scenario)
    const expected = scenario === 'cancel' ? /已取消/ : /不停靠|跳停/
    for (const q of ['火车怎么了', '我在哪换3路', '还能赶上三路吗', '如果火车晚6分钟呢']) {
      const a = ask(q, updates)
      assert.equal(a.basis, 'live', q)
      assert.match(copy(a), expected, q)
      assert.doesNotMatch(copy(a), /赶得上|赶不上/)
    }
    assert.equal(ask('3 路几点发车', updates).legIndex, 3)
    const stale = ask('能赶上三路吗', updates, now + 91_000)
    assert.equal(stale.action, 'refresh')
    assert.doesNotMatch(copy(stale), expected)
    assert.equal(ask('我在哪换3路', updates, now + 91_000).basis, 'schedule')
    assert.equal(ask('如果火车晚六分钟呢', updates, now + 91_000).basis, 'hypothetical')
    const older = { ...updates[0], checkedAt: now - 60_000 }
    assert.doesNotMatch(copy(ask('火车晚点吗？', [changes[0], older])), expected)
  }
})

test('unknown routes and repeated line numbers do not fall back to an unrelated service', () => {
  for (const q of [
    '在哪里换13路？',
    '在哪换3A路',
    '58路几号站台',
    'Where do I change to tram 33?',
    'Which platform for Sunbury?',
  ]) {
    const a = answerTrip(q, journey, [], now, { legIndex: 3 })
    assert.equal(a.legIndex, undefined, q)
    assert.equal(a.basis, 'guide')
  }
  const repeated = structuredClone(journey)
  Object.assign(repeated.legs[1], { route: '3', mode: 'tram' })
  const ambiguous = answerTrip('3路几号站台', repeated, [], now, { legIndex: 3 })
  assert.equal(ambiguous.basis, 'guide')
  assert.equal(ambiguous.legIndex, undefined)
  assert.match(copy(ambiguous), /Southern Cross.*Swanston St/)
  assert.equal(answerTrip('第二段3路几号站台？', repeated, [], now).legIndex, 3)
  assert.equal(answerTrip('3 路在 Southern Cross 几号站台？', repeated, [], now).legIndex, 1)
  assert.equal(answerTrip('那它在哪下车？', journey, [], now, { legIndex: 3 }).legIndex, 3)
  assert.equal(ask('能帮我订票吗？').basis, 'guide')
})

test('UI prompts, speech fragments and alighting take precedence over generic stop questions', () => {
  for (const q of [
    '在哪换乘？',
    '我要去哪里换车',
    '换 乘 来 得 及 吗',
    '换乘来得及吗？',
    '三 路 还 有 几 站',
    '如果火车晚 6 分钟呢？',
    '从换乘站走到终点呢？',
    '几号站台？',
    '下车后走多久？',
  ]) {
    assert.ok(looksLikeTripQuestion(q), q)
    assert.notEqual(ask(q).basis, 'guide', q)
  }
  for (const q of ['在哪下车？', '要在哪儿下', 'Which stop do I get off at?']) {
    const a = answerTrip(q, direct.journey, [], now)
    assert.equal(a.legIndex, 1, q)
    assert.match(copy(a), /Royal Melbourne Hospital/)
  }
  assert.match(copy(answerTrip('坐哪边？', direct.journey, [], now)), /West Coburg/)
  assert.match(copy(ask('Which stop do I get off tram 3 at?')), /Melbourne University\/Swanston St #1/)
  assert.match(copy(ask('下一站是什么？')), /没有乘车进度|无法确认/)
  assert.match(copy(ask('现在到哪站了？')), /没有乘车进度|无法确认/)
})

test('an unqualified real-life follow-up cannot inherit an assumed delay or hide its source', () => {
  const prior = ask('如果火车晚6分钟呢？')
  const delayed = answerTrip('现在实际晚了多久？', journey, demoChanges(journey, 'delay'), now, prior)
  assert.match(copy(delayed), /Mernda.*晚点 6 分钟.*3 路/)
  const normal = answerTrip('现在实际晚了多久？', journey, changes, now, prior)
  assert.doesNotMatch(copy(normal), /晚点 6 分钟/)
  const tram = answerTrip('那它晚点了吗？', journey, changes, now, prior)
  assert.equal(tram.legIndex, 3)
})

test('line identities can be supplied on either side of a transfer or a delay', () => {
  for (const q of [
    '火车换3路在哪转',
    '火车转电车要走多久',
    'How do I transfer from the train to the tram?',
    '从Mernda换到三路怎么走',
    'Where to transfer to 3?',
  ])
    assert.equal(ask(q).legIndex, 3, q)
  assert.equal(ask('火车晚了，三路还赶得上吗？').basis, 'live')
  for (const q of [
    'Where to transfer to 13?',
    'Can I catch train 13?',
    '火车换错了转到13路吗',
    '从905路转3路在哪换',
    '三路还是十三路在哪上车',
    'Which platform for Sunbury train?',
  ]) {
    assert.equal(ask(q).legIndex, undefined, q)
  }
  for (const q of [
    'Which platform for Mernda?',
    '前一班晚6分钟会怎样',
    '3路在什么地方上车',
    '3路什么时候来',
  ]) {
    assert.ok(looksLikeTripQuestion(q), q)
    assert.notEqual(ask(q).basis, 'guide', q)
  }
  for (const q of [
    'from home to school, no transfers',
    "I don't want to change trains",
    'Go to school without changing trains',
    'Avoid changing buses',
    '现在去学校，最好能换乘一次',
    'Running Creek Road',
    'Late Street',
    'Exchange Place',
  ]) {
    assert.equal(looksLikeTripQuestion(q), false, q)
  }
})

test('speech number boundaries cannot turn 26 or a decimal into an unrelated delay', () => {
  const twentySix = ask('What if my train is twenty six minutes late?')
  assert.match(copy(twentySix), /26 分钟/)
  assert.match(copy(twentySix), /09:03/)
  for (const q of [
    '如果火车晚1.5分钟呢',
    '如果火车晚六点五分钟呢',
    '如果火车晚了好几分钟呢',
    '如果晚一小时三分钟呢',
    'If my train is 1.5 minutes late, will I miss tram 3?',
  ]) {
    assert.equal(ask(q).basis, 'guide', q)
  }
})

test('a request for another departure or multiple independent delays cannot be answered by the original plan', () => {
  for (const q of [
    '下一班3路什么时候发车？',
    'When does the next tram arrive?',
    '那我等下一班呢？',
    '如果火车晚六分钟，电车也晚两分钟，能赶上吗',
    '我自己晚6分钟能赶上3路吗',
    "What if I'm six minutes late for tram 3?",
    '换乘时如果走慢了6分钟怎么办',
  ]) {
    assert.ok(looksLikeTripQuestion(q), q)
    assert.equal(ask(q).basis, 'guide', q)
  }
  assert.equal(looksLikeTripQuestion("Don't change trains"), false)
  const sign = ask('车头方向不同能上吗？')
  assert.match(copy(sign), /无法确认/)
  assert.match(copy(sign), /Melbourne University/)
  assert.equal(ask('Which platform do I change at?').legIndex, 3)
  assert.match(copy(ask('有几次换乘？')), /换乘 1 次/)
})

test('times are departure identifiers, not route numbers or platform numbers', () => {
  assert.equal(ask('Can I still catch the 8:40 tram?').legIndex, 3)
  assert.equal(ask('Can I still catch the 8:30 tram?').basis, 'guide')
  assert.equal(ask('原定08:45的3路在哪上车').basis, 'guide')
  assert.equal(ask('3 路从8号站牌上吗？').legIndex, 3)
  assert.equal(ask('3路上车站是哪').legIndex, 3)
  assert.equal(ask('原定08:30发车的火车几点到站？').legIndex, 1)
  assert.equal(ask('08:40的电车现在晚点了吗？', demoChanges(journey, 'delay')).legIndex, 3)
})

test('answers keep a personal pace, overnight stamps and retention separate from live evidence', () => {
  const night = structuredClone(journey)
  const hours = 15.3 * 60 * minute
  for (const l of night.legs) {
    l.start += hours
    l.end += hours
  }
  const a = answerTrip('如果火车晚6分钟呢', night, [], now + hours)
  assert.match(copy(a), /3月4日 00:01|次日 00:01/)
  assert.match(copy(a), /3月4日 00:02|次日 00:02/)
  const retained = answerTrip('3路还赶得上吗', journey, [], now + 27 * minute, {
    protectedUntil: now + 40 * minute,
  })
  assert.equal(retained.basis, 'unknown')
  assert.doesNotMatch(copy(retained), /09:01/)
  for (const pace of [0, 5, NaN, Infinity]) {
    assert.deepEqual(answerTrip('还能赶上三路吗', journey, [], now, { pace }), ask('还能赶上三路吗', []))
  }
})

test('a direct service is still subject to cancellation, and a missing arrival is not a live transfer', () => {
  const cancelled = answerTrip(
    '这趟要换车吗？',
    direct.journey,
    demoChanges(direct.journey, 'cancel'),
    now,
  )
  assert.match(copy(cancelled), /已取消/)
  const departureOnly = { ...changes[0], end: undefined }
  const partial = ask('三路还赶得上吗', [departureOnly, changes[1]])
  assert.notEqual(partial.basis, 'live')
  assert.match(copy(partial), /原定|刷新/)
  assert.equal(ask('火车实际到站晚了几分钟', [departureOnly]).basis, 'unknown')
  const all = [changes[0], { ...changes[1], checkedAt: now - 91000 }]
  assert.equal(ask('火车晚点吗', all).basis, 'live')
  assert.equal(ask('能赶上3路吗', all).action, 'refresh')
})

test('a short Vosk homophone for a transfer stays local without rewriting a general request to change something', () => {
  for (const q of ['在那换成', '在 那 换 成', '哪里换成？', '在哪换车', '请问在哪里换成三路']) {
    assert.ok(looksLikeTripQuestion(q), q)
    assert.deepEqual(ask(q), ask('在哪换乘？'), q)
  }
  assert.equal(ask('在哪换成十三路？').basis, 'guide')
  for (const q of [
    '在哪里换成美元',
    '在那换成学校',
    '把地址在那换成 3 路',
    '把家换成公司',
    '哪里换成衣',
  ]) {
    assert.equal(looksLikeTripQuestion(q), false, q)
  }
})

test('short spoken line numbers, named stations and transfer walks keep their roles', () => {
  for (const q of [
    '在哪换13？',
    '还能赶得上13吗',
    '13号电车在哪里上车',
    'Which platform for the Sunbury train?',
  ]) {
    assert.equal(ask(q).basis, 'guide', q)
  }
  for (const q of ['在哪换3？', '上次的三路在哪里换？', '三号电车在哪里上车']) {
    assert.equal(ask(q).legIndex, 3, q)
  }
  assert.equal(ask('如果上一班晚6分钟能赶上下一班吗？').basis, 'hypothetical')
  assert.equal(ask('Do I get off at Melbourne Central Station?').legIndex, 1)
  assert.equal(ask('Does the train stop at Melbourne Central?').basis, 'guide')
  assert.match(copy(ask('How long is the walk from the station?')), /150 米/)
  for (const q of ['换乘站要走多久？', 'How long to walk at the transfer?']) {
    const a = ask(q)
    assert.equal(a.action, undefined, q)
    assert.match(copy(a), /220 米/)
  }
})

test('a requested train name must match the selected service before using mode or conversation context', () => {
  for (const q of [
    'Sunbury 几号站台？',
    'Which platform does the Sunbury train leave from?',
    '请问 Sunbury 火车站台是几号？',
    'What platform is the Frankston line on?',
    'Cranbourne 方向是哪个站台？',
  ]) {
    const a = answerTrip(q, journey, changes, now, { legIndex: 1 })
    assert.equal(a.basis, 'guide', q)
    assert.equal(a.legIndex, undefined)
    assert.doesNotMatch(copy(a), /9 号站台/)
  }
  for (const q of [
    'Which platform does the Mernda train leave from?',
    'Which platform does my train leave from?',
    '火车在哪个站台？',
    'Mernda 几号站台？',
  ]) {
    assert.match(copy(ask(q)), /9 号站台/, q)
  }
})

test('a destination ETA includes the final walk and names only the saved endpoint', () => {
  for (const q of [
    '几点到',
    '几点到终点？',
    '几点到学校',
    '什么时候到目的地',
    'When will I get there?',
  ]) {
    const a = answerTrip(q, direct.journey, direct.changes, now)
    assert.match(a.title, /08:55/, q)
    assert.match(copy(a), /The University of Melbourne/)
    assert.match(copy(a), /步行.*11 分钟/)
    assert.doesNotMatch(copy(a), /到学校|到我家|到家/)
  }
  assert.match(copy(answerTrip('几点到学校？', direct.journey, [], now)), /原终点|原定终点/)
  const paced = answerTrip('几点到终点', direct.journey, direct.changes, now, { pace: 2 })
  assert.match(paced.title, /08:51/)
  assert.match(copy(paced), /步行.*7 分钟/)
  assert.match(answerTrip('几点到', journey, [], now, { legIndex: 1 }).title, /08:49/)
  assert.match(ask('火车几点到站？').title, /08:34/)
  assert.match(ask('3路几点到站？').title, /08:47/)
  assert.match(ask('几点到下车站').title, /08:47/)
  assert.match(ask('第一班几点到站').title, /08:34/)
})

test('a delayed ETA must respect missed connections and expiring trip evidence', () => {
  const late = demoChanges(direct.journey, 'delay')
  const a = answerTrip('几点到终点？', direct.journey, late, now)
  assert.equal(a.basis, 'live')
  assert.match(a.title, /09:01/)
  const miss = ask('几点到终点？', demoChanges(journey, 'delay'))
  assert.match(copy(miss), /换乘时间不足|赶不上|无法确认/)
  assert.doesNotMatch(copy(miss), /预计 08:49/)
  assert.equal(ask('几点到', changes, now + 91_000).action, 'refresh')
  assert.match(copy(ask('几点到终点', demoChanges(journey, 'cancel'))), /已取消/)
})

test('an unconfirmed origin cannot become the transfer stop or the current location', () => {
  for (const q of [
    '现在从家出发还来得及吗',
    '从公司出发还赶得上吗？',
    '从我这里出发来得及吗？',
    'Can I make it from home?',
    'Can I still catch my train if I leave home now?',
  ]) {
    const answer = answerTrip(q, journey, changes, now, { legIndex: 3 })
    assert.equal(answer.basis, 'guide', q)
    assert.match(copy(answer), /起点/)
    assert.match(copy(answer), /Southern Cross Station/)
    assert.doesNotMatch(copy(answer), /预计能赶上|刚好赶上|赶不上|在 Melbourne Central Station 下车/)
  }
  for (const q of [
    '能赶上第一班吗',
    '我现在从起点出发还来得及吗？',
    '现在出发赶得上吗？',
    'Can I catch the first train?',
  ]) {
    const a = answerTrip(q, journey, changes, now, { legIndex: 3 })
    assert.equal(a.legIndex, 1, q)
    assert.match(a.title, /08:30.*Mernda/)
    assert.match(copy(a), /若.*Southern Cross Station/)
    assert.match(copy(a), /步行 8 分钟/)
  }
  assert.equal(ask('换乘来得及吗？').legIndex, 3)
  assert.match(copy(ask('哪个方向')), /Mernda via City Loop.*Melbourne University/)
  assert.match(copy(ask('现在晚了多久', demoChanges(journey, 'delay'))), /Mernda.*晚点 6 分钟.*3 路/)
})

test('questions about a different day cannot silently reuse this departure', () => {
  for (const q of [
    '明天几点到终点？',
    '下周三几号站台？',
    'Which platform for Mernda tomorrow?',
    'Can I catch the first train next week?',
  ]) {
    const a = answerTrip(q, journey, changes, now, { legIndex: 3 })
    assert.equal(a.basis, 'guide', q)
    assert.doesNotMatch(copy(a), /9 号站台|08:30|08:40|08:49/)
  }
})

test('boarding uses a fresh platform only, with old snapshots and previous evidence labelled separately', () => {
  const updated = { ...changes[0], platform: '4' }
  const fresh = ask('Mernda 几号站台', [updated])
  assert.equal(fresh.basis, 'live')
  assert.match(fresh.title, /4 号站台/)
  assert.match(copy(fresh), /原定.*9 号站台/)
  for (const a of [
    ask('火车几号站台？', [updated], now + 91_000),
    ask('火车几号站台？', [{ index: 1, status: 'unknown', checkedAt: now, previous: updated }]),
  ]) {
    assert.equal(a.action, 'refresh')
    assert.match(copy(a), /上次.*4 号站台.*核实/)
    assert.doesNotMatch(a.title, /4 号站台/)
  }
  const old = structuredClone(journey)
  Object.assign(old.legs[1], { platformSource: 'unverified' })
  const a = answerTrip('火车几号站台？', old, [], now)
  assert.match(copy(a), /记录.*9 号站台.*核实/)
  assert.doesNotMatch(a.title, /9 号站台/)
  const tram = { ...changes[1], platform: '6' }
  const changed = ask('在哪换3路？', [changes[0], tram])
  assert.match(copy(changed), /6 号站牌/)
  assert.doesNotMatch(copy(changed), /8 号站牌.*换乘/)
  const cancelled = ask('火车几号站台？', [{ ...updated, status: 'cancelled' }])
  assert.match(copy(cancelled), /已取消/)
  assert.doesNotMatch(copy(cancelled), /4 号站台/)
})

test('platform-only changes and expired cancellation evidence do not establish live departure times', () => {
  const platform: Change = { index: 1, status: 'updated', platform: '4', checkedAt: now }
  assert.equal(ask('火车现在晚了多久', [platform]).basis, 'unknown')
  assert.equal(ask('火车几点发车', [platform]).basis, 'schedule')
  const failed: Change = {
    index: 1,
    status: 'unknown',
    checkedAt: now,
    previous: { index: 1, status: 'cancelled', checkedAt: now - 60_000 },
  }
  const result = ask('火车几号站台？', [failed])
  assert.equal(result.action, 'refresh')
  assert.doesNotMatch(copy(result), /9 号站台|已取消/)
})

test('unmatched names, a named location and a prior focus cannot silently switch the requested endpoint', () => {
  assert.equal(ask('Which platform does the Sunbury train leave from at Southern Cross?').basis, 'guide')
  assert.equal(ask('从起点出发还能赶上三路吗').basis, 'guide')
  assert.match(copy(ask('几点到 City Library?')), /原终点.*The University of Melbourne/)
  assert.match(ask('When will I get to school?').title, /08:49/)
  assert.match(
    ask('Which platform does the Mernda train leave from at Southern Cross?').title,
    /9 号站台/,
  )
})

test('an unrelated service cannot borrow a known station, and a bare boarding check needs a subject', () => {
  for (const q of [
    'Which platform does Sunbury leave from?',
    'Sunbury 在 Southern Cross 几号站台？',
    '桑伯里线几号站台？',
    '现在还来得及吗',
  ]) {
    assert.equal(ask(q).basis, 'guide', q)
    assert.doesNotMatch(copy(ask(q)), /9 号站台|预计能赶上/)
  }
  assert.match(ask('火车在 Southern Cross 几号站台？').title, /9 号站台/)
  assert.equal(answerTrip('现在还来得及吗', journey, changes, now, { legIndex: 1 }).legIndex, 1)
})

test('another day overrides a pending clarification, and the endpoint overrides a previous ride', () => {
  for (const q of [
    'Can I catch the next tram tomorrow?',
    '明天能赶上下一班吗？',
    '明 天 几 点 到 终 点',
  ]) {
    const a = ask(q)
    assert.equal(a.basis, 'guide')
    assert.doesNotMatch(copy(a), /08:\d\d/)
  }
  for (const q of ['它几点到终点？', '这班何时到目的地？', '那班车几点到终点？']) {
    assert.match(answerTrip(q, journey, changes, now, { legIndex: 1 }).title, /08:49/)
  }
})

test('a stop number or a platform fits on its own line, without a duplicate number', () => {
  const platform = ask('几号站台？')
  assert.equal(platform.title, '9 号站台')
  assert.match(platform.detail, /Southern Cross Station/)
  const transfer = ask('在哪换乘？')
  assert.doesNotMatch(transfer.detail, /#8.*8 号站牌/)
  assert.match(transfer.detail, /Swanston St #8/)
  assert.match(ask('如果火车晚六分钟呢？').summary ?? '', /08:44.*晚 4 分钟/)
})
test('spoken route names and minute counts survive number-library conversion', () => {
  assert.equal(
    answerTrip('九零五路在哪上车', connection.journey, [], now).legIndex,
    answerTrip('905路在哪上车', connection.journey, [], now).legIndex,
  )
  assert.equal(ask('如果火车晚二十一分钟呢？').basis, 'hypothetical')
  assert.deepEqual(ask('If my train is twenty-one minutes late'), ask('If my train is 21 minutes late'))
})

test('spoken service qualifiers cannot borrow a platform from another line', () => {
  for (const q of [
    'Which platform for the train to Sunbury?',
    'Where do I board the train to Sunbury?',
    'When does Sunbury leave?',
    'What time does the Sunbury service depart?',
    'Where do I board the Mernda train from Footscray?',
    'Which platform for the train to Sunbury at Southern Cross?',
    'Where do I board the train to Frankston?',
    'When does the train to Glen Waverley leave?',
  ]) {
    const a = answerTrip(q, journey, changes, now, { legIndex: 1 })
    assert.equal(a.basis, 'guide', q)
    assert.doesNotMatch(copy(a), /9 号站台/, q)
  }
  for (const q of [
    'Where do I board the train to Mernda?',
    'Which platform for the train to Mernda at Southern Cross?',
    'When does Mernda leave?',
    'Where do I board the train from Southern Cross?',
  ]) {
    assert.equal(ask(q).legIndex, 1, q)
  }
})

test('a wrong named destination cannot trigger a walk, an ETA or a fallback from recent context', () => {
  for (const q of [
    '从换乘站怎么走到机场',
    '从换乘站走到 City Library 呢？',
    'Can I walk from the transfer stop to the airport?',
    'How long is the final walk to Sydney Road?',
    '几点到机场',
    '什么时候到墨尔本机场？',
    '几点到我家？',
    '几点到 City Library?',
    'When will I get to the airport?',
    'When will I arrive at Town Hall?',
  ]) {
    const a = answerTrip(q, journey, changes, now, { legIndex: 1 })
    assert.equal(a.basis, 'guide', q)
    assert.equal(a.action, undefined, q)
    assert.doesNotMatch(copy(a), /08:\d\d/, q)
  }
  for (const q of [
    '从换乘站走到终点呢？',
    '从换乘站走到墨大',
    'Can I walk from the transfer stop to the University of Melbourne?',
  ]) {
    assert.equal(ask(q).action, 'walk', q)
  }
  assert.match(ask('几点到 Melbourne Central？').title, /08:34/)
  assert.match(ask('几点到 The University of Melbourne？').title, /08:49/)
  assert.match(ask('几点到墨大？').title, /08:49/)
  const elsewhere = { ...journey, to: { ...journey.to, name: 'City Library' } }
  assert.equal(answerTrip('几点到学校?', elsewhere, changes, now).basis, 'guide')
})

test('past observations are out of scope and direct trips have no transfer deadline', () => {
  for (const q of [
    '昨天火车晚点了吗？',
    '上周几号站台？',
    'Was my train late yesterday?',
    'Which platform last Monday?',
    'What time did the train leave last night?',
  ]) {
    const a = ask(q)
    assert.equal(a.basis, 'guide', q)
    assert.doesNotMatch(copy(a), /08:\d\d|9 号站台/, q)
  }
  for (const q of ['换乘来得及吗？', '换乘时间够吗？', 'Is there enough time to transfer?']) {
    assert.match(answerTrip(q, direct.journey, [], now).title, /直达|无需换乘/, q)
    assert.match(
      copy(answerTrip(q, direct.journey, demoChanges(direct.journey, 'cancel'), now)),
      /已取消/,
    )
  }
})
