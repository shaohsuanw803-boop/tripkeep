import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { openDB } from 'idb'
import { aliasKey, validateLabel } from '../src/favorites.ts'
import { databaseName } from '../src/scope.ts'
import { demoResults } from '../src/demo.ts'
import { landmarks } from '../src/places.ts'
import * as repo from '../src/store.ts'

const other: typeof repo = await import(new URL('../src/store.ts?favorites-tab', import.meta.url).href)
const [station, campus] = landmarks
afterEach(async () => {
  await repo.clearTrips()
  await repo.forgetAverage()
  const db = await openDB(databaseName)
  await db.clear('state')
  db.close()
})

test('aliases match the complete normalized label and preserve readable custom names', () => {
  for (const [input, expected] of [
    [' ＨＯＭＥ ', '家'],
    ['SCHOOL', '学校'],
    ['w o r k', '公司'],
    [' 学　校 ', '学校'],
    [' Study  ＲＯＯＭ ', 'studyroom'],
  ])
    assert.equal(aliasKey(input), expected)
  assert.equal(validateLabel('  Study　 ＲＯＯＭ  '), 'Study ROOM')
  assert.notEqual(aliasKey('Home Office'), aliasKey('Home'))
  assert.notEqual(aliasKey('学校图书馆'), aliasKey('学校'))
  assert.notEqual(aliasKey('新公司'), aliasKey('公司'))
})

test('empty labels, location references and route commands cannot shadow a favorite', async () => {
  for (const label of [
    ' ',
    '\u200b',
    '我的位置',
    '上次定位',
    '当前位置',
    'my location',
    '上次路线',
    '继续上次路线',
    '找回上次路线',
    '回家',
    '我要去学校',
    '我 想 去 家',
    '从家到学校',
  ]) {
    assert.throws(() => validateLabel(label), /[\u4e00-\u9fff]/)
    await assert.rejects(repo.saveFavorite(label, station), /[\u4e00-\u9fff]/)
  }
  assert.deepEqual((await repo.library()).favorites, [])
})

test('only selected, named points in the routing area persist, with no GPS metadata', async () => {
  for (const data of [
    { name: '  ' },
    { name: '我的位置' },
    { name: '上次 定位' },
    { name: '当前位置' },
    { name: 'my location' },
    { lat: NaN },
    { lon: Infinity },
    { lat: 91 },
    { lat: 0, lon: 0 },
    { lat: -33.87, lon: 151.21 },
  ])
    await assert.rejects(repo.saveFavorite('家', { ...station, ...data }), /[\u4e00-\u9fff]/)
  const point = { ...station, detail: 'CBD', id: 'opaque/123', accuracy: 15, trace: [1, 2, 3] }
  const saved = repo.saveFavorite('My office', point)
  point.lat = 0
  const entry = await saved
  assert.deepEqual(entry.point, { ...station, detail: 'CBD', id: 'opaque/123' })
  const copy = structuredClone(entry)
  entry.point.name = 'new'
  assert.deepEqual((await other.library()).favorites, [copy])
})

test('simultaneous alias creation has exactly one winner, and a failed rename leaves both intact', async () => {
  const results = await Promise.allSettled([
    repo.saveFavorite('家', station),
    other.saveFavorite('Ｈｏｍｅ', campus),
  ])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const [home] = (await repo.library()).favorites
  const school = await other.saveFavorite('School', campus)
  await assert.rejects(repo.saveFavorite('HOME', campus, school), /已存在|已使用/)
  assert.deepEqual((await other.library()).favorites, [home, school])
  await assert.rejects(repo.saveFavorite('学 校', station), /已存在|已使用/)
})

test('stale edits and deletes fail for renamed or moved points, including delete and recreate', async () => {
  const first = await repo.saveFavorite('家', station)
  const moved = await other.saveFavorite('家', campus, first)
  assert.equal(moved.id, first.id)
  await assert.rejects(repo.deleteFavorite(first), /变化|修改/)
  await assert.rejects(repo.saveFavorite('公司', station, first), /变化|修改/)
  const renamed = await repo.saveFavorite('实验室', campus, moved)
  await assert.rejects(other.deleteFavorite(moved), /变化|修改/)
  await other.deleteFavorite(renamed)
  await assert.rejects(repo.saveFavorite('Office', campus, renamed), /变化|删除/)
  const recreated = await other.saveFavorite(renamed.label, campus)
  assert.notEqual(recreated.id, renamed.id)
  await assert.rejects(repo.deleteFavorite(renamed), /变化|删除/)
  assert.deepEqual((await other.library()).favorites, [recreated])
})

test('independent edits across tabs do not overwrite siblings or alter trip, reminder or pace state', async () => {
  const [a, b] = demoResults().map((r) => r.journey)
  await repo.remember(a)
  await repo.remember(b)
  await repo.selectExisting(a.id)
  await repo.follow(b.id)
  await repo.setAverage(1.4)
  const start = await repo.library()
  const first = await repo.saveFavorite('Work', station)
  const second = await repo.saveFavorite('学校', campus)
  const next = await Promise.all([
    repo.saveFavorite('公司', campus, first),
    other.saveFavorite('图书馆', station, second),
  ])
  assert.deepEqual(await other.library(), { ...start, favorites: next })
  await other.clearTrips()
  const live = await repo.library()
  assert.deepEqual(live.history, [])
  assert.deepEqual(live.favorites, next)
  assert.equal(await other.readAverage(), 1.4)
  const db = await openDB(databaseName)
  assert.equal(db.version, 1)
  assert.deepEqual(Array.from(db.objectStoreNames), ['metrics', 'plans', 'state'])
  db.close()
})

test('an invalid saved collection does not break trip recovery or get silently overwritten', async () => {
  const j = demoResults()[0].journey
  await repo.remember(j)
  const db = await openDB(databaseName)
  await db.put('state', '{broken', 'config-favorites')
  const lib = await repo.library()
  assert.deepEqual(lib.favorites, [])
  assert.deepEqual(lib.selected, j)
  await assert.rejects(repo.saveFavorite('家', campus), /收藏/)
  assert.equal(await db.get('state', 'config-favorites'), '{broken')
  db.close()
})

test('matching and creation share punctuation normalization and reserve negative and compound instructions', async () => {
  const a = await repo.saveFavorite('家！', station)
  assert.equal(a.label, '家')
  await assert.rejects(repo.saveFavorite('Home.', campus), /已存在/)
  for (const s of [
    '不要去学校',
    'From home to school',
    '带我回家',
    '明早去学校',
    '家 → 学校',
    'home to school',
    '请导航到学校',
  ]) {
    assert.throws(() => validateLabel(s), /指令/)
  }
})
