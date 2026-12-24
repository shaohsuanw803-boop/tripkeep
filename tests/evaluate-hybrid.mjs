// Run with npm run eval:hybrid. No profile, microphone, paid API or network.
// Measures warm text acknowledgement (through routing the request to a handler),
// independently from speech, transport lookups, a provider response and rendering.
import { createHistogram, performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'
import { landmarks } from '../src/places.ts'
import { plannerInput } from '../src/plannerInput.ts'
import { goalFrom } from '../src/agent.ts'
import { cloudDraft, interpretDraft, shortCommand } from '../src/hybrid.ts'
import { waitingIntent } from '../src/waitingIntent.ts'
import { chooseAtStop, canSwitch, exampleBoard } from '../src/waiting.ts'
import { DEMO_NOW, demoResults } from '../src/demo.ts'

const pins = ['家', '学校', '公司'].map((label, i) => ({
  label,
  point: landmarks[i],
  id: 'public-' + i,
}))
const j = demoResults()[0].journey
const clock = DEMO_NOW + 26 * 60_000
const board = exampleBoard(j, 3, clock)
function run(raw) {
  const s = shortCommand(raw, pins)
  const waiting = waitingIntent(s)
  if (waiting) {
    const option = chooseAtStop(j, 3, [], board, clock, waiting)
    return option && canSwitch(option, clock) ? 'verified ' + option.ride.route : 'clarify'
  }
  const goal = goalFrom(s, pins)
  if (goal) return goal.type
  const cloud = cloudDraft(s, pins, true)
  if (cloud) return 'draft'
  const x = plannerInput(s, pins, 1, false)
  if (x.kind === 'choose') return 'choose ' + x.choices.length
  return x.kind
}
const local = [
  ['我要去学校', 'place'],
  ['我想去学校上课', 'place'],
  ['今天有课，我想坐车去学校', 'place'],
  ['我要去雪校', 'choose 1'],
  ['去 Monash', 'choose 2'],
  ['去 Monash 的 Clayton campus', 'choose 1'],
  ['去 Monash Caulfield 校区', 'choose 1'],
  ['去 Southern Cross 站', 'choose 1'],
  ['去 Melbourne Central 站', 'choose 1'],
  ['从 Southern Cross 去 Monash', 'choose 2'],
  ['从墨大 to Box Hill', 'pair'],
  ['把上次的 walking route 打开一下', 'resume'],
  ['回到上次行程', 'resume'],
  ['在哪下车', 'question'],
  ['还有直达的吗', 'recommend'],
  ['我还在等三路电车', 'verified 72'],
  ['Can I take tram 72 from stop 8 to Melbourne University?', 'verified 72'],
  ['七十二路可以上吗', 'verified 72'],
  ['Can I take number seventy two instead?', 'verified 72'],
]
const blocked = [
  'Can I take bus 72?',
  'Can I take tram 72 from stop 5 to Melbourne University?',
  '72 路到 Camberwell，我能搭吗？',
  '车头上写着 Camberwell，这辆 72 可以坐吗？',
  '我在7号站牌，72路能坐吗',
  '能坐九零五路吗',
  'Can I take 72 for Camberwell?',
  'Can I take number fifty eight instead?',
]
const denied = [
  '只用离线，我想看看学校路线',
  '去艺术之家，我想坐电车去',
  '从学校到 Clayton train station',
  '别传到网上，我想看学校路线',
  '我的名字叫王小明，帮我去学校',
  '送我去学校，张三住维多利亚路十号',
  '去 RMIT，不要把我家地址发出去',
  '我不在等车，现在上车了',
  '我想去学校或墨大',
  '去 123 Example Road',
]
const assisted = [
  ['让我看看怎么溜达去 Monash 上课', { intent: 'walk', from: '-', to: 'P0' }, '步行去Monash'],
  ['这趟车还得折腾几次才能下去呀', { intent: 'transfer', from: '-', to: '-' }, '在哪换乘？'],
  [
    '我在 Box Hill，想去 UniMelb Parkville，坐 public transport',
    { intent: 'go', from: 'P0', to: 'P1' },
    '从Box Hill去UniMelb Parkville',
  ],
]
for (const [text, expected] of local) assert.equal(run(text), expected, text)
for (const text of blocked) assert.equal(run(text), 'clarify', text)
for (const text of denied) assert.equal(cloudDraft(text, pins, true), undefined, text)
for (const [text, fixture, expected] of assisted) {
  const d = cloudDraft(text, pins, true)
  assert.ok(d, text)
  assert.equal(interpretDraft(d, fixture, pins)?.text, expected)
  assert.equal(interpretDraft(d, { ...fixture, eta: 8 }, pins), undefined)
}
console.log(
  'Handler and confirmation checks:',
  local.length,
  'local /',
  blocked.length,
  'no wrong switch /',
  denied.length,
  'no draft /',
  assisted.length,
  'synthetic model replies',
)
console.log(
  'Fixed examples, not field accuracy or a traffic distribution. Node',
  process.version,
  process.platform,
  process.arch,
)
for (const [label, items] of [
  ['local (including the cached demonstration board)', local],
  ['fallback draft only', assisted],
]) {
  const histogram = createHistogram()
  const measure = performance.timerify(run, { histogram })
  for (let k = 0; k < 3; k++) for (const [s] of items) run(s)
  for (let k = 0; k < 24; k++) for (const [s] of items) measure(s)
  const ms = (p) => (histogram.percentile(p) / 1e6).toFixed(2)
  console.log(label, histogram.count, 'calls. p50', ms(50), 'ms / p95', ms(95), 'ms')
}
