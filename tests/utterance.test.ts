import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFavorites, validateLabel } from '../src/favorites.ts'
import { plannerInput } from '../src/plannerInput.ts'
import { landmarks } from '../src/places.ts'
import { readShortcut } from '../src/shortcuts.ts'
import * as speech from '../src/utterance.ts'

const pins = ['家', '学校', '公司', 'Dr Lee', '小酒吧'].map((label, i) => ({
  id: String(i),
  label,
  point: landmarks[i],
}))
const read = (s: string) => plannerInput(s, pins, 1, false)

test('a nearby or previous bus is not a request for a saved route', () => {
  for (const s of [
    '上一班车',
    '上一班公交',
    '最近的车',
    '最近一班车',
    '最近一趟车',
    '最近的公交路线',
    '最近的线路',
    '前面的车',
    '上次查过',
    '之前查过',
    '上一趟',
    '前面那趟车',
    '最近的地铁',
    '能不能看一下最近一班车',
    '上次的公交路线不要恢复',
    '上次去学校的那班车在哪换乘',
    '刚才的行程还能赶上吗',
    '刚才那班车取消了吗',
    '上次路线\n继续',
    'openlasttrip',
  ]) {
    assert.equal(speech.recallMode(s), undefined, s)
    assert.notEqual(read(s).kind, 'resume', s)
  }
})

test('clear recall requests preserve the type of history requested', () => {
  for (const [s, mode] of [
    ['把上回那条路线找回来', 'latest'],
    ['接着看我上次查的行程', 'latest'],
    ['调出上一趟行程', 'latest'],
    ['能不能帮我看一下上次路线？', 'latest'],
    ['打开最近行程', 'latest'],
    ['刚才的查询结果', 'latest'],
    ['帮我把刚刚那班车调出来', 'service'],
    ['上次的原班次', 'service'],
    ['刚查的公交路线给我看看', 'transit'],
    ['打开上次步行路线', 'walk'],
    ['查看上次驾车路线', 'car'],
    ['show me my previous trip', 'latest'],
  ]) {
    assert.equal(speech.recallMode(s), mode, s)
    assert.equal(read(s).kind, 'resume', s)
    assert.equal(readShortcut(s, pins, 0).kind, 'help', s)
  }
})

test('do not read an old trip when the speaker refuses an action or asks to delete a reminder', () => {
  for (const s of [
    '不要恢复刚才的路线，换乘几次？',
    '别查上次路线有无换乘',
    '今天先别告诉我站台',
    '帮我删除换乘提醒',
    '取消刚才那个换乘提醒',
    '取消，刚才那班车几点走',
    '请关闭上次的换乘提醒',
    '别再给我发换乘提醒',
    '取消上次行程',
    '清空最近行程',
    '不要查换乘',
    'please delete my last trip',
    'do not show my last route',
    "don't open my previous trip",
  ]) {
    assert.equal(read(s).kind, 'help', s)
    assert.ok(speech.blocksTripAction(s), s)
  }
  for (const s of [
    '上次路线取消了吗',
    '刚才那班车取消了吗',
    '这趟车被取消了吗',
    '这班车是否取消',
    '我不想换乘',
    '不要换车',
    '能不能帮我看一下上次路线',
    'is my train cancelled?',
  ]) {
    assert.equal(speech.blocksTripAction(s), false, s)
  }
  assert.equal(read('刚才那班车取消了吗').kind, 'question')
})

test('a new command cannot hide an old nickname or corrupt the rest of the favorites', () => {
  for (const name of ['刚才的行程', '上次查询', '查看上次驾车路线', 'show my previous trip']) {
    const legacy = { ...pins[0], id: 'legacy', label: name }
    const data = JSON.stringify([...pins, legacy])
    const restored = decodeFavorites(data, true)
    assert.deepEqual(restored, [...pins, legacy])
    for (const index of [0, 1]) {
      assert.deepEqual(readShortcut(name, restored, index), { kind: 'place', place: legacy })
      assert.deepEqual(plannerInput(name, restored, index, false), { kind: 'place', place: legacy })
    }
    assert.throws(() => validateLabel(name))
  }
})

test('spoken modes, fillers and return trips keep both endpoints and names ending in particles', () => {
  for (const s of ['现在就帮我去公司吧', '去公司就行了'])
    assert.deepEqual(read(s), { kind: 'place', place: pins[2] }, s)
  assert.deepEqual(read('去小酒吧'), { kind: 'place', place: pins[4] })
  const car = read('去公司吧，我想自己开车')
  assert.ok(car.kind === 'choose' && car.mode === 'car' && car.choices[0].label === '公司')
  const walk = read('想从学校走回家')
  assert.ok(
    walk.kind === 'pair' &&
      walk.mode === 'walk' &&
      walk.origin.label === '学校' &&
      walk.destination.label === '家',
  )
  assert.equal(plannerInput('想从学校走回家', pins, 1, true).kind, 'help')
  for (const s of [
    '不要开车去学校',
    '不想走路去公司',
    '先去公司再去学校',
    '不是去学校去学校',
    '不去学校了',
    '开车去学校，少换车',
    'drive to school，少换乘',
  ]) {
    assert.equal(read(s).kind, 'help', s)
  }
})

test('soft requests keep transfers eligible, direct-only remains strict', () => {
  for (const s of [
    '从学校去公司，换乘最少',
    '去学校，尽量别换车',
    '去学校，换乘少一点',
    '去学校，最少换乘',
    '去学校，少换点车',
    '去学校，直达优先',
    '去学校，尽量直达',
    '去学校，最好别换乘',
  ]) {
    const p = read(s)
    assert.ok(p.kind === 'pair' || p.kind === 'choose', s)
    assert.equal(p.preference?.mode, 'fewer', s)
    assert.equal(p.direct, undefined, s)
  }
  for (const s of [
    '去学校，别换车',
    '去学校，只要直达车',
    '去学校，必须直达',
    '带我去学校，只坐直达',
    '去学校，不要换乘',
  ]) {
    const p = read(s)
    assert.ok(p.kind === 'choose' && p.direct === true && p.preference?.mode === 'direct', s)
  }
  assert.deepEqual(speech.extractPreference('我去学校，慢十分钟以内就别让我换车了').preference, {
    mode: 'fewer',
    tolerance: 10,
  })
  assert.equal(speech.extractPreference('我想换车').preference, undefined)
})

test('extra minutes are an allowance only, never a walk, wait, arrival deadline or delay', () => {
  for (const s of [
    '去学校，少换车，最多走十分钟',
    '去学校，少换车，多等5分钟',
    '去学校，少换车，晚12分钟可以',
    '去学校，只要直达，慢十分钟也可以',
    '去学校，换乘最少，慢15分钟左右',
    '去学校，少换车，晚十分钟也行，慢五分钟也行',
    '去学校，只能早到，不要直达',
  ]) {
    assert.equal(speech.extractPreference(s).preference, undefined, s)
  }
  for (const s of ['如果火车晚十分钟，还能换乘吗', '换乘时间还有五分钟吗', '走十分钟赶得上换乘吗']) {
    assert.deepEqual(speech.extractPreference(s), { request: s })
  }
})

test('preference parsing preserves Latin address boundaries and private-label filtering', () => {
  for (const [raw, term] of [
    ['去 Queen Victoria Market，少换乘', 'Queen Victoria Market'],
    ['去 State Library, Melbourne，直达优先', 'State Library, Melbourne'],
    ['去 Swanston St, Carlton，别换乘', 'Swanston St, Carlton'],
  ]) {
    const p = read(raw)
    assert.ok(p.kind === 'address', raw)
    assert.equal(p.term, term)
  }
  const library = read('去 State Library Victoria，直达优先')
  assert.ok(library.kind === 'choose' && library.choices[0].point.name === 'State Library Victoria')
  assert.equal(read('去 Dr Lee Clinic，少换车').kind, 'help')
  assert.equal(read('去学校，\n别换乘').kind, 'help')
  const long = '帮我'.repeat(160) + '上次路线'
  assert.equal(speech.recallMode(long), undefined)
  assert.equal(speech.extractPreference(long + '少换车').preference, undefined)
  assert.equal(read(long).kind, 'help')
})

test('an adjacent scheduled service or a requested future date is not evidence about the saved trip', () => {
  for (const s of [
    '上一班车几点走',
    '上一班公交车几点走',
    '最近的车几点到站',
    '最近一班公交什么时候到',
    '后天几点出门',
    '上次路线，明天几点出门',
    '最近一趟车几号站台',
    '不要把上次的路线恢复，几号站台',
    '我不想坐刚才那班车了，怎么换乘',
    '我不想要上次那班车了，延误多久',
  ]) {
    assert.ok(speech.blocksTripAction(s), s)
    assert.equal(read(s).kind, 'help', s)
  }
  for (const s of [
    '上次的车还有几站',
    '上一趟行程的换乘站在哪',
    '上次那趟车有没有取消',
    '上次那班车是不是取消了',
    '这班车是否取消',
    '如果这班车取消呢？',
    '现在还赶得上换乘吗',
    '请问这趟公交正常吗',
    '能不能帮我恢复上次查的路线',
  ]) {
    assert.equal(speech.blocksTripAction(s), false, s)
  }
})

test('declining a preference cannot select it or silently apply a stored default', () => {
  for (const s of [
    '我不想要直达',
    '不要给我推荐直达',
    '别选最快的',
    '不要最快',
    '不想要最快的',
    '我不要少换乘',
    '不要按我的偏好',
    '别再帮我选最早到的',
    '去学校，别选直达',
    '去公司，我不想少换车',
    '不按我的习惯',
    '不想要换乘最少的',
    '不要给我推荐少换乘',
    '别选尽量少换乘的',
    '我不需要直达的车',
    '我不要你选最快的',
  ]) {
    assert.ok(speech.blocksTripAction(s), s)
    assert.deepEqual(speech.extractPreference(s), { request: s }, s)
    assert.equal(read(s).kind, 'help', s)
  }
  for (const [s, mode] of [
    ['不想换乘', 'direct'],
    ['我不想要换车', 'direct'],
    ['去学校，不想换乘', 'direct'],
    ['我想要最快的', 'early'],
    ['不要换车', 'direct'],
    ['最好别让我换乘', 'fewer'],
    ['能不能给我推荐直达', 'direct'],
    ['我想少换乘', 'fewer'],
  ]) {
    assert.equal(speech.blocksTripAction(s), false, s)
    assert.equal(speech.extractPreference(s).preference?.mode, mode, s)
  }
  assert.deepEqual(speech.extractPreference('按我的偏好'), { request: '' })
})
