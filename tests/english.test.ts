import test from 'node:test'
import assert from 'node:assert/strict'
import { goalFrom } from '../src/agent.ts'
import { waitingIntent } from '../src/waitingIntent.ts'
import { extractPreference, recallMode } from '../src/utterance.ts'
import { cloudDraft } from '../src/hybrid.ts'
import { tripQuestion } from '../src/tripQuestion.ts'

test('the English trip prompts open the expected local tools', () => {
  for (const [phrase, intent] of [
    ['Where do I change?', 'transfer'],
    ['How many changes?', 'transfers'],
    ['Can I make my connection?', 'connection'],
    ['Where do I board the second service?', 'board'],
    ['Which direction?', 'direction'],
    ['How late is it now?', 'status'],
    ['Can I walk from the transfer stop?', 'walk'],
    ['What if the train is 6 minutes late?', 'connection'],
    ['How long is the final walk?', 'lastWalk'],
    ['Which platform?', 'board'],
    ['Where do I get off?', 'alight'],
  ]) {
    assert.equal(tripQuestion(phrase)?.intent, intent, phrase)
    assert.equal(waitingIntent(phrase), undefined, phrase)
  }
})
test('English waiting prompts and contractions preserve the tram being waited for', () => {
  for (const q of [
    'I’m still waiting',
    "I'm still waiting",
    'Still waiting',
    'I am still waiting for tram 3',
    "I'm still waiting for tram 3",
  ]) {
    const result = waitingIntent(q)
    assert.ok(result && !result.unclear, q)
    if (q.endsWith('3')) assert.equal(result.waitingFor, '3')
  }
  assert.equal(waitingIntent("I'm not waiting for tram 3"), undefined)
  assert.equal(waitingIntent('I’m still waiting at another stop')?.unclear, true)
})
test('English preferences open local options without changing or re-querying a trip', () => {
  for (const [q, mode] of [
    ['Is there a direct service?', 'direct'],
    ['Any direct routes?', 'direct'],
    ['Direct only', 'direct'],
    ['Show direct routes', 'direct'],
    ['No transfers', 'direct'],
    ['Fewer changes', 'fewer'],
    ['Fewer transfers please', 'fewer'],
    ['Earliest arrival', 'early'],
    ['Show the fastest route', 'early'],
  ]) {
    assert.deepEqual(goalFrom(q, []), { type: 'recommend', preference: { mode } }, q)
    assert.equal(cloudDraft(q, [], true), undefined)
  }
  for (const q of [
    'Do not show direct routes',
    'No changes to my trip',
    'Direct Road',
    'A direct bus to Box Hill tomorrow',
    'Show the fastest route to my home',
    'Home and work',
  ]) {
    assert.equal(extractPreference(q).preference, undefined, q)
    assert.notEqual(goalFrom(q, [])?.type, 'recommend', q)
  }
})
test('English recall can name a previous mode without overriding the current one', () => {
  assert.equal(recallMode('Resume my last trip'), 'latest')
  assert.equal(recallMode('Show my last walking route'), 'walk')
  assert.equal(recallMode('Open my previous driving route'), 'car')
  assert.equal(recallMode('Open my last public transport trip'), 'transit')
  assert.equal(recallMode('Do not open my last driving route'), undefined)
  assert.equal(recallMode('Show my last stop on the bus'), undefined)
})
