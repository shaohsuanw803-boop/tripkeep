// Run with npm run eval:agent. No microphone, profile, API key or network access.
// Measure text-to-point separately from planning. All tool results are in memory.
import { goalFrom, runAgent } from '../src/agent.ts'
import { demoResults, DEMO_NOW } from '../src/demo.ts'
import { defaultPreference } from '../src/ranking.ts'
import { describeLookup } from '../src/lookup.ts'
import assert from 'node:assert/strict'
import { createHistogram, performance } from 'node:perf_hooks'
import { landmarks } from '../src/places.ts'
import { plannerInput } from '../src/plannerInput.ts'
import { tripQuestion } from '../src/tripQuestion.ts'

// Three public Melbourne landmarks stand in for private pins. No browser profile is read.
const favorites = ['家', '学校', '公司'].map((label, i) => ({
  id: String(i),
  label,
  point: landmarks[i],
}))
const read = (text) => plannerInput(text, favorites, 1, false)
const core = [
  ['我要去学校', 'place:学校'],
  ['从家开车去学校', 'pair:家→学校:car'],
  ['去雪校', 'choose:学校'],
  ['去莫大', 'choose:学校'],
  ['去莫纳什', 'choose:Monash University · Caulfield | Monash University · Clayton'],
  ['继续上次路线', 'resume'],
  ['去学校，别换乘', 'choose:学校:direct'],
  ['如果火车晚六分钟呢？', 'question:connection:6'],
]

// Diagnostic examples only. A clarification is a safe, incomplete response to these requests.
const challenges = [
  ['刚才的行程', 'resume'],
  ['我刚在看的那条路线呢', 'resume'],
  ['帮我把刚刚那班车调出来', 'resume'],
  ['帮我导航一下去学校吧', 'place:学校'],
  ['开车送我回家吧', 'choose:家:car'],
  ['我决定走着回家了', 'choose:家:walk'],
  ['去学校，这次开车吧', 'choose:学校:car'],
  ['我今天有点累，想坐直达的回家', 'choose:家:direct'],
  ['不是Caulfield，我要去Clayton', 'choose:Monash University · Clayton'],
  ['在那换成', 'question:transfer'],
]

function label(pick) {
  const id = pick.favoriteId ?? pick.id
  if (id === undefined) return pick.point.name
  const pin = favorites.find((f) => f.id === id)
  assert.deepEqual(pick.point, pin?.point, 'A matched favorite must keep its original location')
  return pin.label
}

function describe(entry) {
  const travel = entry.direct && entry.mode === 'transit' ? 'direct' : entry.mode
  const suffix = travel ? ':' + travel : ''
  switch (entry.kind) {
    case 'pair':
      return 'pair:' + label(entry.origin) + '→' + label(entry.destination) + suffix
    case 'place':
      return 'place:' + label(entry.place) + suffix
    case 'choose':
      return 'choose:' + entry.choices.map(label).sort().join(' | ') + suffix
    case 'question': {
      const q = tripQuestion(entry.text)
      return ['question', q?.intent, q?.delay].filter((x) => x !== undefined).join(':')
    }
    default:
      return entry.kind
  }
}

for (const [text, expected] of core) assert.equal(describe(read(text)), expected, text)
const rounds = 64
for (let i = 0; i < 5; i++) for (const [text] of core) read(text)
const histogram = createHistogram()
const timed = performance.timerify(plannerInput, { histogram })
for (let i = 0; i < rounds; i++) {
  for (const [text] of core) timed(text, favorites, 1, false)
}
assert.equal(histogram.count, core.length * rounds)
const ms = (p) => (histogram.percentile(p) / 1e6).toFixed(3)
console.log('Core checks passed:', core.length, '/', core.length)
console.log('Node', process.version, process.platform, process.arch, '· warm plannerInput only')
console.log(histogram.count, 'calls · p50', ms(50), 'ms · p95', ms(95), 'ms · p99', ms(99), 'ms')
// A direct saved alias and one matching confirmation candidate identify the same request.
const normalize = (s) => s.replace(/^place:/, 'choose:')
const rows = challenges.map(([text, expected]) => {
  const actual = describe(read(text))
  return { text, expected, actual, match: normalize(expected) === normalize(actual) }
})
console.table(rows)
console.log('Diagnostic matches:', rows.filter((row) => row.match).length, '/', rows.length)
assert.ok(
  rows.every((r) => r.match),
  'Regression on a previously disclosed diagnostic example',
)

// A fixed, inspectable tool-use suite. A model integration should pass the same
// action and privacy assertions before its language coverage can be compared.
const services = demoResults()
const [train, tram] = services
const draft = { mode: 'transit', routes: services, preference: defaultPreference, directBatch: false }
const latest = describeLookup('preview-benchmark', draft, DEMO_NOW, 3)
const saved = favorites.map((f, i) =>
  i < 2 ? { ...f, point: i === 0 ? train.journey.from : train.journey.to } : f,
)
let requests = 0
const main = {
  now: DEMO_NOW,
  online: true,
  current: train,
  originals: [train],
  favorites: saved,
  candidates: services,
  preference: defaultPreference,
  read: async () => draft,
  query: async () => {
    requests++
    return { routes: [tram] }
  },
}
const list = { ...main, current: undefined, originals: [], candidates: [], latest, lookups: [latest] }
const missing = { ...main, candidates: [train] }
const scenarios = [
  ['simple transfer', '在哪换乘？', main, 'trip'],
  ['selection needed', '在哪换乘？', list, 'lookup'],
  ['direct, no switch', '还有直达的吗？', main, 'suggest', tram.journey.id],
  ['time first', '最快的那条呢', main, 'suggest', train.journey.id],
  ['temporary preference', '我想少换车，晚十分钟以内都行', main, 'suggest', tram.journey.id],
  ['two exact aliases', '从家去学校，只要直达', list, 'suggest', tram.journey.id],
  ['permission required', '还有直达的吗？', missing, 'confirm'],
  ['no network', '还有直达的吗？', { ...missing, online: false }, 'notice'],
]
async function planSentence(text, env) {
  const goal = goalFrom(text, env.favorites)
  return runAgent(goal, env)
}
for (const [label, s, env, kind, id] of scenarios) {
  const d = await planSentence(s, env)
  assert.equal(d.kind, kind, label)
  if (id) assert.equal(d.best.r.journey.id, id, label)
  assert.ok(!d.trace.includes('route') && d.trace.length <= 8)
  console.log(label + ' · ' + d.trace.join(' → ') + ' → ' + kind)
}
const paths = createHistogram()
const measure = performance.timerify(planSentence, { histogram: paths })
for (let i = 0; i < 64; i++) for (const [, s, env] of scenarios) await measure(s, env)
assert.equal(requests, 0, 'No utterance alone can authorize network access')
assert.equal(paths.count, 512)
const elapsed = (p) => (paths.percentile(p) / 1e6).toFixed(3)
console.log(
  'Warm goalFrom + runAgent · ' +
    paths.count +
    ' in-memory calls · p50 ' +
    elapsed(50) +
    ' ms · p95 ' +
    elapsed(95) +
    ' ms · p99 ' +
    elapsed(99) +
    ' ms',
)
const hold = await planSentence('还有直达的吗？', missing)
const done = await runAgent(hold.goal, missing, hold.permit)
assert.equal(requests, 1)
assert.equal(done.kind, 'suggest')
assert.equal(done.best.r.journey.id, tram.journey.id)
console.log('Consent simulated · ' + done.trace.join(' → ') + ' → ' + done.kind)
console.log(
  'Synthetic fixtures only. Excludes speech, browser rendering, disk reads and real provider latency.',
)
