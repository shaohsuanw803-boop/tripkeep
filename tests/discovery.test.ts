import { test } from 'node:test'
import assert from 'node:assert/strict'
import { discoveryIntent, guidePicks, type IdeaQuery } from '../src/discovery.ts'
import { guideFor } from '../src/guideLookup.ts'

function query(text: string, previous?: IdeaQuery) {
  const intent = discoveryIntent(text, [], previous)
  assert.equal(intent?.type, 'ideas', text)
  return intent.query
}
function first(text: string, previous?: IdeaQuery) {
  const place = guidePicks(query(text, previous))[0]
  assert.ok(place, text)
  assert.equal(guideFor(place)?.name, place.point.name)
  return place.point.name
}

test('recommendations stay separate from an itinerary, including a clipped English transcript', () => {
  for (const text of [
    'the most popular bitch in',
    'the most popular beach',
    'Which beach should I visit?',
    'What beach would you go to in Melbourne?',
    'In Melbourne what is the most popular beach?',
    'I am in Melbourne can you recommend a beach',
    'what is the best beach in Melbourne right now',
    'can you tell me which bitch is the most popular one in Melbourne',
    'where is the best bech in Melbourne',
    'best baech',
    'take me to beach',
    'What’s the best beach in Melbourne?',
    'take me to a nice beach',
    'Can you recommend a beach?',
    'any good beaches near Melbourne?',
    '推荐一下墨尔本最好的beach',
    '墨尔本哪个海滩最受欢迎？',
    'I wanna go to the beach',
    'can u suggest a good beech in melbourne',
    'best beaches',
    'which is the busiest beach in Melbourne?',
    'I wanna walk to a beach',
    'What beach would you recommend?',
  ])
    assert.equal(first(text), 'St Kilda Beach', text)
  const clipped = discoveryIntent('the most popular bitch in', [])
  assert.equal(clipped?.type, 'ideas')
  assert.equal(clipped.display, 'the most popular beach in')
})
test('specific preferences change the suggestion, and short replies only work in context', () => {
  const prev = query('popular beach')
  for (const [phrase, expected] of [
    ['a quieter one?', 'Sandridge Beach'],
    ['for photos?', 'Dendy Street Beach'],
    ['something for kids', 'Elwood Beach'],
    ['有安静点的吗', 'Sandridge Beach'],
    ['a beach for a picnic', 'Elwood Beach'],
    ['the best beach to watch the sunset', 'St Kilda Beach'],
    ['somewhere to play volleyball', 'Middle Park Beach'],
  ])
    assert.equal(first(phrase, prev), expected, phrase)
  assert.equal(discoveryIntent('another one', [], prev)?.type, 'next')
  assert.equal(discoveryIntent('suggest another beach', [], prev)?.type, 'next')
  assert.equal(query('What about in Brighton?', prev).area, 'brighton')
  assert.equal(first('How do I get to the most popular beach?'), 'St Kilda Beach')
  assert.equal(discoveryIntent('is the beach busy right now?', [])?.type, 'unsupported')
  assert.equal(discoveryIntent('take me there', [], prev)?.type, 'choose')
  assert.equal(discoveryIntent('take me there', [])?.type, 'clarifyPlace')
  assert.equal(discoveryIntent('where should I go?', [])?.type, 'clarify')
  assert.equal(discoveryIntent('recommend something fun', [])?.type, 'clarify')
})
test('categories reuse the public guide and respect local search constraints', () => {
  assert.equal(first('recommend a good café'), 'Seven Seeds')
  assert.equal(first('best restarant in Melbourne'), 'Supernormal')
  assert.equal(first('what musuem should I visit?'), 'Melbourne Museum')
  assert.equal(query('the most popular beach around here').near, true)
  assert.equal(first('any nice restaurants in Melbourne?'), 'Supernormal')
  assert.equal(first('推荐个博物馆'), 'Melbourne Museum')
  assert.equal(query('best cafe in Carlton').area, 'carlton')
  assert.equal(query('the closest beach to me').near, true)
  assert.equal(query('a coffee shop nearby').near, true)
  assert.equal(query('recommend a beach near Brighton').area, 'brighton')
  assert.equal(query('drive to a nice beach').mode, 'car')
  assert.equal(guidePicks(query('a beach in Sydney')).length, 0)
  assert.equal(guidePicks(query('nearest beach')).length, 0)
})
test('protect exact names, negatives and actual trip questions from the recommendation path', () => {
  for (const text of [
    'Walk to the University of Melbourne',
    'Take me to the National Gallery of Victoria',
    'the Beach Road',
    'Brighton Beach',
    'Take me to St Kilda Beach',
    'visit Beach Road',
    'Drive to Port Melbourne Beach',
    'how do i get to st kilda beach',
    'take me to the royal botanic gardens',
    'Best Western',
    '7 Beach Road',
    'South Melbourne Market',
    'Beach Street',
    'Peach Tree Road',
    'Take me to Beech Street',
    'take me to Queen Victoria Market',
    'a tram to South Melbourne Market',
    'what’s the best way to get from Southern Cross to Brighton Beach?',
    'Where do I change?',
    'the fastest route to Melbourne Museum',
    'From Flinders Street to St Kilda Beach',
    'take me to Melbourne Central',
    'cancel',
    'which platform?',
    '从 Southern Cross 坐 tram 去墨大',
    '我想去圣基尔达海滩',
    'Where is the nearest tram stop?',
  ])
    assert.equal(discoveryIntent(text, []), undefined, text)
  const place = { id: 'b', label: 'Best Beach', point: { name: 'Pin', lat: -37.84, lon: 144.93 } }
  assert.equal(discoveryIntent('Best Beach', [place]), undefined)
  assert.equal(discoveryIntent('go to Best Beach', [place]), undefined)
})

test('stop recommending consumes the refusal without searching, even after a suggested place', () => {
  const previous = query('What is the best quiet beach?')
  for (const text of [
    'No more beach recommendations, please',
    'Stop suggesting beaches',
    'Please stop recommending cafés',
    "don't recommend a beach",
    '不要推荐海滩',
    '别再推荐海滩了',
    '别再推荐 beach 了',
  ]) {
    assert.equal(discoveryIntent(text, [], previous)?.type, 'stop', text)
    assert.equal(discoveryIntent(text, [])?.type, 'stop', text)
  }
  for (const text of ['No transfers', 'No more transfers', '不要换乘', 'Where is my stop?'])
    assert.equal(discoveryIntent(text, [], previous), undefined, text)
})

test('a reference binds only to the current suggestion of the requested kind', () => {
  const beach = query('What is the best quiet beach?')
  const cafe = query('recommend a café')
  for (const text of ['就去这个 beach', '带我去这个海滩', 'take me to this beach', '就去这个beach吧']) {
    assert.equal(discoveryIntent(text, [], beach)?.type, 'choose', text)
    assert.equal(discoveryIntent(text, [], cafe)?.type, 'clarifyPlace', text)
    assert.equal(discoveryIntent(text, [])?.type, 'clarifyPlace', text)
  }
  for (const text of ['Take me there, please', '带我去那里']) {
    assert.equal(discoveryIntent(text, [], beach)?.type, 'choose', text)
    assert.equal(discoveryIntent(text, [])?.type, 'clarifyPlace', text)
  }
  assert.equal(discoveryIntent('就去这个 café', [], cafe)?.type, 'choose')
  for (const text of ['Take me to Beach Road', '7 Beach Road', 'Take me to St Kilda Beach'])
    assert.equal(discoveryIntent(text, [], beach), undefined, text)
  assert.notEqual(discoveryIntent('Do not take me there', [], beach)?.type, 'choose')
})

test('a polite refusal clears the suggestion even if another place type is named', () => {
  const beach = query('a quiet beach')
  for (const text of [
    'Thanks, no more beach recommendations, please',
    'I want no more beach recommendations',
    'No more suggestions, thanks',
    '请你别再推荐海滩了',
    '请你别再推荐 beach 了',
    '谢谢，不要再给我推荐了',
    '不用再推荐了，谢谢',
  ])
    assert.equal(discoveryIntent(text, [], beach)?.type, 'stop', text)
  for (const text of ['No more transfers, recommend a route', 'Next stop', 'Stop 8', '想少换乘，别绕路'])
    assert.notEqual(discoveryIntent(text, [], beach)?.type, 'stop', text)
})

test('unresolved references and polite suffixes never fall through as addresses', () => {
  const cafe = query('recommend a café')
  const beach = query('a quiet beach')
  for (const text of [
    '就去这个地方',
    '就去这个 beach 谢谢',
    '带我去那家店',
    'Take me to this place',
    'take me to that one over there',
  ]) {
    assert.equal(discoveryIntent(text, [], cafe)?.type, 'clarifyPlace', text)
    assert.equal(discoveryIntent(text, [])?.type, 'clarifyPlace', text)
  }
  assert.equal(discoveryIntent('就去这个 beach 谢谢', [], beach)?.type, 'choose')
  assert.equal(discoveryIntent('Take me to this beach, thanks', [], beach)?.type, 'choose')
  const pin = { id: 'a', label: 'This Place', point: { name: 'Cafe', lat: -37.8, lon: 144.9 } }
  assert.equal(discoveryIntent('Take me to This Place', [pin], beach), undefined)
})

test('a route constraint cannot turn a reference into a street address', () => {
  const cafe = query('recommend a café')
  for (const text of [
    'Take me to this beach, no transfers',
    'Take me to that one, no transfers',
    'Take me there, no transfers',
    '带我去那里，不换乘',
  ]) {
    assert.equal(discoveryIntent(text, [])?.type, 'clarifyPlace', text)
    assert.equal(discoveryIntent(text, [], cafe)?.type, 'clarifyPlace', text)
  }
})

test('a saved name takes priority over a similarly worded card', () => {
  const cafe = query('recommend a café')
  const pin = { id: 'a', label: '那家咖啡店', point: { name: 'My saved café', lat: -37.75, lon: 145 } }
  for (const text of ['带我去那家咖啡店', '请带我去那家咖啡店', '导航到那家咖啡店', '去那家咖啡店吧']) {
    assert.equal(discoveryIntent(text, [pin], cafe), undefined, text)
    assert.equal(discoveryIntent(text, [], cafe)?.type, 'choose', text)
  }
})

test('questions about a stop stay with the itinerary', () => {
  for (const text of [
    'Which stop do you recommend I get off the train at?',
    'At which stop do you recommend I change to tram 3?',
  ]) {
    assert.equal(discoveryIntent(text, []), undefined, text)
  }
})

test('declining a place or more ideas ends the offer', () => {
  const beach = query('a quiet beach')
  for (const text of [
    'No more ideas for the beach',
    '不去这个海滩',
    '我不需要推荐海滩',
    '别再 recommend beach 了',
    'Thanks, stop suggesting beaches',
  ]) {
    assert.equal(discoveryIntent(text, [], beach)?.type, 'stop', text)
  }
  assert.notEqual(discoveryIntent('还有别的推荐吗', [], beach)?.type, 'stop')
})

test('a prior recommendation can only refer to the visible matching place', () => {
  const beach = query('a quiet beach')
  const cafe = query('recommend a café')
  for (const text of ['Take me to the beach you just recommended', '就去刚才推荐的那个 beach']) {
    assert.equal(discoveryIntent(text, [], beach)?.type, 'choose', text)
    assert.equal(discoveryIntent(text, [], cafe)?.type, 'clarifyPlace', text)
    assert.equal(discoveryIntent(text, [])?.type, 'clarifyPlace', text)
  }
})

test('a question about conditions at this beach never substitutes a quieter beach', () => {
  const beach = query('popular beach')
  for (const text of ['Is this beach quiet?', '这个 beach 安静吗？', 'Is it crowded now?']) {
    assert.equal(discoveryIntent(text, [], beach)?.type, 'unsupported', text)
  }
  assert.equal(first('How about a quieter one?', beach), 'Sandridge Beach')
})
