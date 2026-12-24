import test from 'node:test'
import assert from 'node:assert/strict'
import { demoResults, DEMO_NOW, demoChanges } from '../src/demo.ts'
import { plannerInput } from '../src/plannerInput.ts'
import { defaultPreference } from '../src/ranking.ts'
import { describeLookup, type LookupDraft } from '../src/lookup.ts'
import { roadSample } from '../src/roadSamples.ts'
import { landmarks } from '../src/places.ts'
import { goalFrom, runAgent, type Environment } from '../src/agent.ts'
import { extractPreference } from '../src/utterance.ts'

const routes = demoResults()
const [train, tram] = routes
const favorites = [
  { id: 'a', point: tram.journey.from, label: '家' },
  { id: 'b', point: tram.journey.to, label: '学校' },
]
const read = (s: string) => plannerInput(s, favorites, 1, false)
test('spoken shortcuts accept informal wording while keeping exact, negative and ambiguous names separate', () => {
  for (const s of [
    '继续上次路线',
    '刚才的行程',
    '我刚在看的那条路线呢',
    '帮我把刚刚那班车调出来',
    '查看上次公交方案',
    '上次查询',
    '帮我找回刚才的路线',
    '接着看刚刚查的路线',
    '查看上次驾车路线',
    '上次的步行路线',
    '打开刚才的路线图',
  ])
    assert.equal(read(s).kind, 'resume', s)
  for (const s of [
    '不要打开上次路线',
    '别找回刚才的行程',
    '上次的路线删掉',
    '上次查询改成明天',
    '上次在哪换乘',
  ])
    assert.notEqual(read(s).kind, 'resume', s)
  for (const [s, name, mode] of [
    ['开车送我回家吧', '家', 'car'],
    ['我决定走着回家了', '家', 'walk'],
    ['去学校，这次开车吧', '学校', 'car'],
    ['我今天有点累，想坐直达的回家', '家', 'transit'],
  ]) {
    const p = read(s)
    assert.ok(p.kind === 'choose', s)
    assert.equal(p.choices[0]?.label, name, s)
    assert.equal(p.mode, mode, s)
  }
  assert.ok(['place', 'choose'].includes(read('帮我导航一下去学校吧').kind))
})
test('one-time soft preferences allow transfers, explicit direct is stricter and does not overwrite saved settings', () => {
  assert.deepEqual(extractPreference('去学校，尽量不换车，晚十分钟以内都行').preference, {
    mode: 'fewer',
    tolerance: 10,
  })
  assert.equal(extractPreference('我希望直达，慢五分钟也能接受').preference?.tolerance, 5)
  assert.equal(extractPreference('去学校，别换乘').preference?.mode, 'direct')
  assert.equal(extractPreference('去学校，尽量别换车').preference?.mode, 'fewer')
  assert.equal(extractPreference('如果火车晚六分钟呢？').preference, undefined)
  assert.equal(extractPreference('下车还要走十分钟吗').preference, undefined)
  assert.equal(extractPreference('我只坐直达，但我想换车').preference, undefined)
  assert.equal(defaultPreference.mode, 'fewer')
})
test('a saved preference command and a cancellation question are distinct goals', () => {
  assert.equal(goalFrom('按我的偏好帮我选一个', favorites)?.type, 'recommend')
  assert.equal(goalFrom('上次那趟车有没有取消', favorites)?.type, 'question')
})
const batch = { mode: 'transit' as const, preference: defaultPreference, routes, directBatch: false }
const pending = describeLookup('preview-one', batch, DEMO_NOW, 5)
const env = (over: Partial<Environment> = {}): Environment => ({
  now: DEMO_NOW,
  current: train,
  preference: defaultPreference,
  favorites,
  candidates: routes,
  read: async () => batch,
  online: true,
  ...over,
})
const run = (s: string, over?: Partial<Environment>) => {
  const goal = goalFrom(s, favorites)
  assert.ok(goal, s)
  return runAgent(goal, env(over))
}
test('a local preference goal uses the current candidates, suggests tram 58 and never mutates the saved service', async () => {
  const copy = structuredClone(routes)
  const r = await run('我想少换车，晚十分钟以内都行')
  assert.ok(r.kind === 'suggest')
  assert.equal(r.best.r.journey.id, tram.journey.id)
  assert.deepEqual(routes, copy)
  assert.ok(r.trace.includes('rank'))
  assert.ok(!r.trace.includes('route'))
  const faster = await run('最快的那条呢')
  assert.ok(faster.kind === 'suggest')
  assert.equal(faster.best.r.journey.id, train.journey.id)
})
test('the same request follows different plans with a saved selection, candidate list, road or no evidence', async () => {
  const text = '在哪换乘？'
  const original = await run(text)
  assert.equal(original.kind, 'trip')
  const list = await run(text, { current: undefined, latest: pending })
  assert.equal(list.kind, 'lookup')
  if (list.kind === 'lookup') assert.equal(list.question, text)
  const walk: LookupDraft = { mode: 'walk', route: roadSample(landmarks[0], landmarks[1], 'walk') }
  const road = describeLookup('preview-route', walk, DEMO_NOW, 6)
  const none = await run(text, { current: undefined, latest: road, read: async () => walk })
  assert.ok(none.kind === 'notice' && none.message.includes('步行'))
  assert.ok((await run(text, { current: undefined, latest: undefined })).kind === 'notice')
  assert.notDeepEqual(original.trace, list.trace)
})
test('an earlier destination or mode must not be answered with an unrelated trip', async () => {
  assert.equal((await run('接着看刚才去学校的那趟，在哪换乘？')).kind, 'trip')
  const elsewhere = { ...train, journey: { ...train.journey, to: landmarks[2] } }
  assert.equal((await run('接着看刚才去学校的那趟，在哪换乘？', { current: elsewhere })).kind, 'notice')
  assert.equal((await run('查看上次驾车路线')).kind, 'notice')
  assert.equal(
    (await run('继续上次路线', { current: undefined, latest: pending, read: async () => undefined }))
      .kind,
    'notice',
  )
})
test('a direct-only goal needs explicit network permission after local evidence fails', async () => {
  let requests = 0
  const missing = {
    candidates: [train],
    query: async () => {
      requests++
      return { routes: [tram] }
    },
  }
  const r = await run('还有直达的吗？', missing)
  assert.equal(requests, 0)
  assert.ok(r.kind === 'confirm')
  const done = await runAgent(r.goal, env(missing), r.permit)
  assert.equal(requests, 1)
  assert.ok(done.kind === 'suggest')
  assert.equal(done.best.r.journey.id, tram.journey.id)
  assert.ok(done.trace.includes('route'))
  assert.ok(done.trace.length <= 8)
  const off = await run('还有直达的吗？', { ...missing, online: false })
  assert.equal(off.kind, 'notice')
  const mismatch = await runAgent(
    r.goal,
    env({ ...missing, current: { ...train, journey: { ...train.journey, from: landmarks[4] } } }),
    r.permit,
  )
  assert.notEqual(mismatch.kind, 'suggest')
  assert.equal(requests, 1)
})
test('a cancelled direct tram cannot be proposed; a failed provider is not retried', async () => {
  let calls = 0
  const cancelled = { ...tram, changes: demoChanges(tram.journey, 'cancel') }
  const options = {
    candidates: [train, cancelled],
    query: async () => {
      calls++
      throw new Error('Unavailable')
    },
  }
  const hold = await run('我不想换乘', options)
  assert.ok(hold.kind === 'confirm')
  const reply = await runAgent(hold.goal, env(options), hold.permit)
  assert.equal(calls, 1)
  assert.equal(reply.kind, 'notice')
  assert.equal(reply.trace.filter((t) => t === 'route').length, 1)
})
test('do not turn ambiguous, destructive or unsupported commands into a planning goal', () => {
  for (const s of [
    '不要打开刚才的路线',
    '删除我的记录',
    '先去学校再回家',
    '不要查直达',
    '明天几点出门',
    '从家开车去学校',
    '去学校，别换乘',
    '今天不去学校，想去加油站',
    '换成明天的票',
    '直达或开车都行',
  ])
    assert.equal(
      goalFrom(s, favorites)?.type === 'recommend' || goalFrom(s, favorites)?.type === 'resume',
      false,
      s,
    )
})

test('negative commands, vague timetable requests and literal names must not load a trip', () => {
  for (const s of [
    '不要查换乘',
    '取消换乘提醒',
    '不要恢复刚才的路线，换乘几次？',
    '帮我删除换乘提醒',
    '最近一班车',
    '上一班公交',
    '从学校去公司，换乘最少',
    '我去学校，慢十分钟以内就别让我换车了',
    '我想去学校，换乘几次？',
  ])
    assert.equal(goalFrom(s, favorites), undefined, s)
  const oldLabel = { id: 'old', point: landmarks[4], label: '上次查询' }
  assert.equal(goalFrom('上次查询', [oldLabel]), undefined)
  assert.equal(goalFrom('刚才那班车取消了吗？', favorites)?.type, 'question')
})
test('a specific favorite pair uses a matching snapshot before any external tool', async () => {
  const text = '从家去学校，尽量不换车，晚十分钟以内都行'
  const r = await run(text, {
    current: undefined,
    candidates: [],
    lookups: [pending],
    query: async () => {
      throw Error('no')
    },
  })
  assert.ok(r.kind === 'suggest')
  assert.equal(r.best.r.journey.id, tram.journey.id)
  assert.equal(r.batch.lookupId, pending.id)
  assert.ok(r.trace.includes('read-query'))
  assert.ok(!r.trace.includes('route'))
  assert.equal(r.preference.mode, 'fewer')
  assert.equal(r.preference.tolerance, 10)
})
test('missing local evidence still offers a single confirmed query, rechecking both favorite points', async () => {
  const text = '从家去学校，只要直达'
  let calls = 0
  const missing = {
    current: undefined,
    candidates: [],
    lookups: [],
    query: async () => {
      calls++
      return { routes: [tram] }
    },
  }
  const r = await run(text, missing)
  assert.ok(r.kind === 'confirm')
  assert.equal(calls, 0)
  const moved = [{ ...favorites[0], point: landmarks[3] }, favorites[1]]
  const denied = await runAgent(r.goal, env({ ...missing, favorites: moved }), r.permit)
  assert.notEqual(denied.kind, 'suggest')
  assert.equal(calls, 0)
  const gone = await runAgent(r.goal, env({ ...missing, favorites: [] }), r.permit)
  assert.equal(gone.kind, 'notice')
  const done = await runAgent(r.goal, env(missing), r.permit)
  assert.ok(done.kind === 'suggest')
  assert.equal(calls, 1)
  assert.ok(done.trace.length <= 8)
})
test('a road preview is not itself a transit service; a specific prior bus search respects recency', async () => {
  const walk: LookupDraft = { mode: 'walk', route: roadSample(landmarks[0], landmarks[1], 'walk') }
  const road = describeLookup('preview-route', walk, DEMO_NOW, 6)
  const modes = await run('查看上次公交方案', {
    current: undefined,
    latest: road,
    lookups: [road, pending],
  })
  assert.ok(modes.kind === 'lookup' && modes.row.id === pending.id)
  const prompt = await run('还有直达的吗？', {
    current: undefined,
    candidates: [],
    latest: road,
    lookups: [road],
    query: async () => ({ routes: [] }),
  })
  assert.ok(prompt.kind === 'confirm')
  const old = await run('帮我把刚刚那班车调出来', { current: train, latest: pending })
  assert.ok(old.kind === 'lookup' && old.row.id === pending.id)
})
test('an interrupted read and an unrelated replay cannot produce an action', async () => {
  const ctl = new AbortController()
  const aborted = await run('继续上次路线', {
    latest: pending,
    signal: ctl.signal,
    read: async () => {
      ctl.abort()
      return batch
    },
  })
  assert.equal(aborted.kind, 'notice')
  const changed = { ...pending, from: landmarks[3] }
  assert.equal((await run('继续上次路线', { latest: changed })).kind, 'notice')
})

import { answerTrip } from '../src/tripAnswers.ts'
test('trip answers respect the named destination, even from a route-specific input field', async () => {
  for (const q of [
    '去机场那班车在哪换乘',
    '去机场的车在哪换乘',
    '去机场那趟要换乘几次',
    '去机场在哪换乘',
  ]) {
    assert.equal(answerTrip(q, train.journey, train.changes, DEMO_NOW).basis, 'guide', q)
  }
  for (const q of ['去机场那班车在哪换乘', '去机场的车在哪换乘']) {
    assert.equal((await run(q)).kind, 'notice', q)
  }
})
test('recommendations use the same current-journey pace grant as the route list', async () => {
  const trusted = { id: train.journey.id, pace: 1 }
  const result = await run('最快的那条呢', { authorized: trusted })
  assert.ok(result.kind === 'suggest')
  assert.equal(result.best.r.journey.id, tram.journey.id)
  assert.equal(result.best.personal, false)
  const without = await run('最快的那条呢')
  assert.ok(without.kind === 'suggest')
  assert.equal(without.best.r.journey.id, train.journey.id)
})
test('never recommend a cancelled demo from the original query; never resurrect a removed suggestion', async () => {
  const cancelled = { ...tram, changes: demoChanges(tram.journey, 'cancel') }
  const invalid = await run('只看直达', { latest: pending, originals: [cancelled] })
  assert.equal(invalid.kind, 'notice')
  const choice = await run('只看直达', { originals: [train, tram], candidates: [] })
  assert.ok(choice.kind === 'suggest')
  assert.equal(choice.savedId, tram.journey.id)
})
test('combine local options before ranking even when a slower transfer is already available', async () => {
  const r = await run('按我的偏好帮我选一个', {
    candidates: [train],
    originals: [train],
    lookups: [pending],
  })
  assert.ok(r.kind === 'suggest')
  assert.equal(r.best.r.journey.id, tram.journey.id)
  assert.equal(r.batch.routes.filter((x) => x.journey.id === train.journey.id).length, 1)
  assert.ok(r.trace.includes('read-query'))
})
test('a plan with all three local sources can still use one authorized route and evaluate it', async () => {
  const train2 = { ...train, journey: { ...train.journey, id: 'alternative' } }
  const local = { ...batch, routes: [train2] }
  let calls = 0
  const params = {
    candidates: [train],
    originals: [train, train2],
    lookups: [pending],
    read: async () => local,
    query: async () => {
      calls++
      return { routes: [tram] }
    },
  }
  const hold = await run('只要直达', params)
  assert.ok(hold.kind === 'confirm')
  const found = await runAgent(hold.goal, env(params), hold.permit)
  assert.equal(calls, 1)
  assert.ok(found.kind === 'suggest')
  assert.equal(found.trace.at(-1), 'rank')
  assert.equal(found.best.r.journey.id, tram.journey.id)
})
test('specific transit recall compares the original order with prior queries, across road modes', async () => {
  const walk: LookupDraft = { mode: 'walk', route: roadSample(landmarks[0], landmarks[1], 'walk') }
  const road = describeLookup('preview-route', walk, DEMO_NOW, 9)
  const data = { current: train, latest: road, lookups: [road, pending] }
  assert.equal((await run('查看上次公交方案', { ...data, currentViewOrder: 8 })).kind, 'trip')
  assert.equal((await run('查看上次公交方案', { ...data, currentViewOrder: 4 })).kind, 'lookup')
})

test('a repeated live service with a different response ID still uses the selected pace grant', async () => {
  const [first, second] = structuredClone(routes)
  for (const [i, row] of [first, second].entries()) {
    row.journey.source = 'live'
    row.journey.id = 'live-' + i
    for (const [index, l] of row.journey.legs.entries()) {
      if (l.mode === 'walk') continue
      l.tripId = i + '-' + index
      l.from.id = 'from-' + index
      l.to.id = 'to-' + index
    }
  }
  const fresh = structuredClone(first)
  fresh.journey.id += '-new'
  fresh.journey.savedAt += 1000
  const r = await run('最快的那条呢', {
    current: first,
    originals: [first],
    candidates: [first, second],
    lookups: [pending],
    authorized: { id: first.journey.id, pace: 1 },
    read: async () => ({ ...batch, routes: [fresh] }),
  })
  assert.ok(r.kind === 'suggest')
  assert.equal(r.best.r.journey.id, second.journey.id)
})
test('an explicit new destination cannot borrow the transfer details from the current trip', async () => {
  for (const q of [
    '到机场要换乘几次',
    '回家在哪换乘',
    '去机场，在哪换乘',
    '去机场在哪换车',
    '去机场需要换车吗',
  ]) {
    assert.equal(answerTrip(q, train.journey, train.changes, DEMO_NOW).basis, 'guide', q)
  }
  assert.equal((await run('去墨大的那趟在哪换乘')).kind, 'trip')
  assert.equal(goalFrom('能帮我查一下有没有不用换乘的吗', favorites)?.type, 'recommend')
})

test('a route target applies to stops, boarding, departure, platform and service status as well as transfers', () => {
  for (const q of [
    '去机场在几号站台上车',
    '去机场，几点发车',
    '到机场在哪下车',
    '到机场的车取消了吗',
    '去机场的车从哪发车',
    '去机场还有几站',
    '回家几点走',
    'What platform for the train to the airport?',
    'When does the bus to the airport leave?',
  ]) {
    assert.equal(answerTrip(q, train.journey, train.changes, DEMO_NOW).basis, 'guide', q)
  }
  for (const q of [
    '几点到',
    '在哪换乘',
    '到哪换乘',
    '去墨大，在哪换乘',
    '火车几号站台',
    '几点到 Melbourne Central？',
  ]) {
    assert.notEqual(answerTrip(q, train.journey, train.changes, DEMO_NOW).basis, 'guide', q)
  }
})
