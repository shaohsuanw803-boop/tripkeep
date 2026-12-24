import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shortCommand, cloudDraft, interpretDraft } from '../src/hybrid.ts'
import { plannerInput } from '../src/plannerInput.ts'
import { cloudConfig, infer } from '../server/intent.ts'

const read = (message: string) => plannerInput(shortCommand(message, []), [], 1, false)
test('mixed ASR mode words and English instructions stay fast and local', () => {
  for (const [q, mode] of [
    ['我想walk去Melbourne Central', 'walk'],
    ['我想 walk 去 Melbourne Central', 'walk'],
    ['I want to walk to Melbourne Central', 'walk'],
    ['Drive to Monash Clayton', 'car'],
    ['请drive到Box Hill', 'car'],
    ['I would like to go to Flinders Street Station', 'transit'],
  ]) {
    const v = read(q)
    assert.equal(v.kind, 'choose', q)
    if (v.kind === 'choose') {
      assert.equal(v.mode ?? 'transit', mode, q)
      assert.equal(v.choices.length, 1, q)
    }
    assert.equal(cloudDraft(q, [], false), undefined, q)
  }
  assert.equal(read('我不想walk去Melbourne Central').kind, 'help')
  assert.equal(read('Drive Inn Road').kind, 'address')
})
test('campus and station qualifiers are preserved; ambiguous RMIT remains a choice', () => {
  const city = read('去 RMIT City 校区')
  assert.equal(city.kind, 'choose')
  if (city.kind === 'choose') {
    assert.equal(city.choices.length, 1)
    assert.match(city.choices[0].point.name, /RMIT.*City/)
  }
  const both = read('从 Box Hill 到 RMIT')
  assert.equal(both.kind, 'choose')
  if (both.kind === 'choose') {
    assert.equal(both.start?.point.name, 'Box Hill Station')
    assert.ok(both.choices.length >= 3)
  }
  assert.notEqual(read('Go to City').kind, 'choose')
  assert.notEqual(read('Go to Brunswick').kind, 'choose')
  const mixed = read('从墨大to Box Hill')
  assert.equal(mixed.kind, 'pair')
})
test('a masked request can use a single local correction, never an unknown city or personal address', () => {
  const d = cloudDraft('从 Southerm Cross 坐 tram 去墨大', [], false)
  assert.ok(d)
  assert.match(d.phrase, /P0.*P1/)
  assert.doesNotMatch(d.phrase, /Cross|Southerm|墨大/i)
  const go = { intent: 'go', from: 'P0', to: 'P1' }
  const p = interpretDraft(d, go, [])
  assert.ok(p)
  const entry = read(p.text)
  assert.equal(entry.kind, 'pair')
  if (entry.kind === 'pair') assert.equal(entry.origin.point.name, 'Southern Cross Station')
  assert.equal(interpretDraft(d, { ...go, from: 'P1', to: 'P0' }, []), undefined)
  assert.equal(cloudDraft('从 Unlisted Place 坐 tram 去墨大', [], false), undefined)
  assert.equal(cloudDraft('从 23 Southerm Cross 坐 tram 去墨大', [], false), undefined)
  assert.equal(cloudDraft('从 Southerm Cross Road 坐 tram 去墨大', [], false), undefined)
})
test(
  'slow answers above the former cut-off are accepted once, late or cancelled requests stay silent',
  { timeout: 6000 },
  async () => {
    const config = cloudConfig({ TRIPKEEP_AI_PROVIDER: 'qianwen-cn', TRIPKEEP_AI_KEY: 'fixture' })!
    let count = 0
    const result = { intent: 'go', from: 'P0', to: 'P1' }
    const delayed = async () => {
      count++
      await new Promise((r) => setTimeout(r, 2350))
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }],
      })
    }
    assert.deepEqual(
      await infer(config, '从 P0 坐 tram 去P1', new AbortController().signal, delayed),
      result,
    )
    assert.equal(count, 1)
    assert.equal(await infer(config, '从 P0 坐 tram 去P1', AbortSignal.abort(), delayed), undefined)
    assert.equal(count, 1)
  },
)
