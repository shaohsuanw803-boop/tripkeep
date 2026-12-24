import assert from 'node:assert/strict'
import test from 'node:test'
import { readShortcut, suggestions } from '../src/shortcuts.ts'
import { landmarks } from '../src/places.ts'
const places = ['家', '学校', '咖啡 馆', '图书馆'].map((label, i) => ({
  id: String(i),
  label,
  point: landmarks[i],
}))
const read = (text: string, index = 1) => readShortcut(text, places, index)

test('short destination commands resolve only previously bound names', () => {
  for (const name of [
    '学校',
    '我要去学校',
    '请带我去学校',
    '导航到学校',
    '去学校。',
    'ＳＣＨＯＯＬ',
    'Take me to School',
  ])
    assert.deepEqual(read(name), { kind: 'place', place: places[1] })
  for (const name of ['回家', '我要回家', 'go home', 'Home', 'go home now', 'please go home'])
    assert.deepEqual(read(name), { kind: 'place', place: places[0] })
  assert.deepEqual(read('我要去咖啡馆'), { kind: 'place', place: places[2] })
  assert.deepEqual(read('学校', 0), { kind: 'place', place: places[1] })
  assert.equal(read('我要去学校', 0).kind, 'help')
})
test('two saved endpoints use the existing planner and never replace an existing origin', () => {
  for (const text of ['从家到学校', '从 家 去 学校', '从家出发到学校', 'from home to school']) {
    assert.deepEqual(read(text), { kind: 'pair', origin: places[0], destination: places[1] })
    assert.equal(readShortcut(text, places, 1, true).kind, 'help')
    assert.equal(read(text, 0).kind, 'help')
  }
  assert.deepEqual(read('从图书馆到咖啡馆'), { kind: 'pair', origin: places[3], destination: places[2] })
  assert.equal(read('从家到家').kind, 'help')
})
test('a return trip still requires two different saved places and an empty origin', () => {
  for (const phrase of ['从学校回家', '从学校回到家', '从学校出发回家']) {
    assert.deepEqual(read(phrase), { kind: 'pair', origin: places[1], destination: places[0] })
    assert.equal(readShortcut(phrase, places, 1, true).kind, 'help')
    assert.equal(read(phrase, 0).kind, 'help')
  }
})

test('unknown, negative, future or ambiguous commands are never sent for geocoding', () => {
  for (const t of [
    '不去学校',
    '明早八点去学校',
    '先去学校再回家',
    '从家到学校再去图书馆',
    '带我去学校附近',
    '我想去学校还是家',
    '学校附近',
    '不要继续上次路线',
    '我要去未绑定的诊所',
    '明天去学校',
    '从家到测试站',
    'go to school tomorrow',
    'go home tomorrow',
    'tomorrow go home',
    'school near home',
    'Home then Work',
    'home at 8am',
    'tonight go home',
    'school via city',
    "don't go home",
    'home via CBD',
    'go home at 9',
    'Work near school',
    '去学校再回家',
    'from home to school via CBD',
    '我在家，学校怎么走？',
  ]) {
    assert.equal(read(t).kind, 'help', t)
  }
  assert.deepEqual(readShortcut('我要去学校', [], 1), { kind: 'unbound', label: '学校' })
  assert.deepEqual(readShortcut('从家到学校', [places[0]], 1), { kind: 'unbound', label: '学校' })
})
test('choosing between saved labels never submits a private phrase as an address', () => {
  const list = [...places, { id: 'clinic', label: 'Dr Lee', point: landmarks[4] }]
  for (const word of [
    'home or school',
    'either home or school',
    'Dr Lee or work',
    'Home & School',
    'school / Home',
  ]) {
    assert.equal(readShortcut(word, list, 1).kind, 'help', word)
  }
  for (const address of [
    'Home and Community Care',
    'City School of Art',
    '4/28 Home Street',
    'School Road',
  ]) {
    assert.equal(readShortcut(address, list, 1).kind, 'address', address)
  }
})

test('addresses resembling aliases keep their normal geocoder path', () => {
  for (const t of [
    '100 Home Street',
    'School Road',
    'Home Street',
    '172 School Rd, Kew',
    'Schoolhouse Lane',
    'North Melbourne Primary School',
    'Melbourne High School',
    'Home Office',
    '18 Main Rd, Kew',
    '-37.81, 144.96',
  ])
    assert.equal(read(t).kind, 'address', t)
})
test('resuming is a distinct local action and never a destination search', () => {
  for (const t of ['继续上次路线', '找回上一次的行程', '打开最近行程', 'resume last route'])
    assert.deepEqual(read(t), { kind: 'resume' })
  assert.equal(read('继续上次路线', 0).kind, 'help')
})
test('suggestions prioritize home and school, deduplicate the opposite endpoint and keep other labels', () => {
  const first = [places[3], places[1], places[0], places[2]]
  assert.deepEqual(
    suggestions(first, landmarks[1]).map((f) => f.label),
    ['家', '图书馆', '咖啡 馆'],
  )
  assert.equal(first[0].label, '图书馆')
})

test('punctuation and multi-place queries with a private label never leave the local shortcut path', () => {
  const list = [...places, { id: 'clinic', label: 'Dr Lee', point: landmarks[4] }]
  for (const word of [
    'Dr Lee.',
    'Dr Lee?',
    'Dr Lee，',
    'Dr Lee please',
    'Dr Lee now',
    'Dr Lee？',
    'Dr Lee!',
  ]) {
    assert.equal(readShortcut(word, list, 1).kind, 'place', word)
  }
  assert.equal(readShortcut('Dr Lee Clinic', list, 1).kind, 'address')
  for (const word of [
    'Dr Lee → School',
    'Dr Lee to school',
    'Dr Lee via CBD',
    'not Dr Lee?',
    'Dr Lee tomorrow',
  ]) {
    assert.equal(readShortcut(word, list, 1).kind, 'help', word)
  }
})

test('time requests explain that only current departures are supported', () => {
  for (const text of [
    '明早八点去学校',
    '八点去学校',
    'go home tomorrow',
    'home at 8am',
    'from home to school at 08:30',
  ]) {
    const result = read(text)
    assert.equal(result.kind, 'help', text)
    if (result.kind === 'help') assert.match(result.message, /指定时间/)
  }
})
