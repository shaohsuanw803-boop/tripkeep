import test from 'node:test'
import assert from 'node:assert/strict'
import { demoResults } from '../src/demo.ts'
import type { CaptureLookup, LookupDraft } from '../src/lookup.ts'
import { defaultPreference } from '../src/ranking.ts'
import { searchTransit, type TransitBatch } from '../src/transitSearch.ts'

function setup() {
  const controller = new AbortController()
  const [primary, alternative] = demoResults()
  const { from, to } = primary.journey
  const request = {
    from,
    to,
    base: primary.journey,
    signal: controller.signal,
    direct: false,
    preference: defaultPreference,
  }
  const events: string[] = []
  const saved: LookupDraft[] = []
  const capture: CaptureLookup = (detour) => {
    events.push('reserve ' + (detour ?? 'new'))
    return async (draft, signal) => {
      assert.equal(signal, controller.signal)
      saved.push(draft)
      events.push('save')
      return 'preview-new'
    }
  }
  const prior: TransitBatch = {
    results: [primary],
    extra: null,
    directOnly: false,
    lookupId: 'preview-old',
    savedAt: 10,
    replayedAt: 10,
  }
  return { request, controller, capture, primary, alternative, prior, saved, events }
}

test('the live search reserves before routing, then saves one snapshot with the applied preference', async () => {
  const { request, primary, capture, events, saved } = setup()
  const batch = await searchTransit(
    { ...request, direct: true, tramOnly: true },
    capture,
    async (a, b, signal, direct, mode) => {
      events.push('route')
      assert.equal(a, request.from)
      assert.equal(b, request.to)
      assert.equal(signal, request.signal)
      assert.equal(direct, true)
      assert.equal(mode, 'TRAM')
      return [primary]
    },
  )
  assert.deepEqual(events, ['reserve ' + primary.journey.id, 'route', 'save'])
  assert.deepEqual(saved, [
    {
      mode: 'transit',
      routes: [primary],
      directBatch: true,
      preference: { ...request.preference, mode: 'direct' },
    },
  ])
  assert.equal(batch?.lookupId, 'preview-new')
  assert.equal(batch?.directOnly, true)
  assert.ok(batch?.savedAt)
})

test('a supplementary search keeps the original options and replaces the identity only on success', async () => {
  const { request, primary, alternative, capture, saved, prior } = setup()
  const direct = { ...request, direct: true, supplement: prior }
  const empty = await searchTransit(direct, capture, async () => [])
  assert.deepEqual(empty, { ...prior, extra: [] })
  assert.equal(saved.length, 0)
  const expanded = await searchTransit(direct, capture, async () => [alternative])
  assert.equal(expanded?.directOnly, false)
  assert.equal(expanded?.lookupId, 'preview-new')
  assert.equal(expanded?.replayedAt, undefined)
  assert.deepEqual(expanded?.results, [primary])
  assert.deepEqual(expanded?.extra, [alternative])
  assert.deepEqual(saved, [
    {
      mode: 'transit',
      routes: [primary, alternative],
      preference: request.preference,
      directBatch: false,
    },
  ])
  assert.equal(prior.lookupId, 'preview-old')
})

test('an empty normal query never inherits a previous history ID or a detour for different stops', async () => {
  const { request, capture, events } = setup()
  const batch = await searchTransit(
    { ...request, from: request.to, to: request.from },
    capture,
    async () => [],
  )
  assert.deepEqual(events, ['reserve new'])
  assert.deepEqual(batch, { results: [], directOnly: false, extra: null })
})

test('cancelling during a response or a history write never displays an obsolete list', async () => {
  for (const stage of ['before', 'response', 'saving']) {
    const { request, controller, capture, primary, events } = setup()
    if (stage === 'before') controller.abort()
    const result = await searchTransit(
      request,
      (id) => {
        const record = capture(id)
        return async (...args) => {
          const saved = await record(...args)
          if (stage === 'saving') controller.abort()
          return saved
        }
      },
      async () => {
        events.push('route')
        if (stage === 'response') controller.abort()
        return [primary]
      },
    )
    assert.equal(result, undefined)
    assert.equal(events.includes('save'), stage === 'saving')
    assert.equal(events.includes('route'), stage !== 'before')
  }
})

test('invalid stops never trigger a request or reserve a slot in history', async () => {
  const { request, events, capture } = setup()
  await assert.rejects(
    searchTransit({ ...request, to: request.from }, capture, async () => {
      events.push('unexpected')
      return []
    }),
  )
  assert.deepEqual(events, [])
})
