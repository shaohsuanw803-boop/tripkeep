import test from 'node:test'
import assert from 'node:assert/strict'
import { catDestination } from '../src/catDestination.ts'
import { plannerInput } from '../src/plannerInput.ts'
import { routeRequest } from '../src/routeRequest.ts'
import { type Favorite } from '../src/favorites.ts'
import { englishTravel } from '../src/travelEnglish.ts'
import { cloudDraft } from '../src/hybrid.ts'

const raw = 'i wanna go to flinderstreeeet'
const candidate = (q: string, pins: Favorite[] = []) => {
  const v = catDestination(q, pins)
  return v && 'candidate' in v ? v.candidate : undefined
}
test('casual speech, merged words and key repeats lead to a local confirmation, with a street alternative', () => {
  for (const q of [
    raw,
    'flinderstreeeet',
    'I wanna go to Flinders Street',
    'I want to go to Flinders St.',
    'Can you please take me to Flinders Street?',
    'i am heading to flindersstreet',
    'i need to get to flinders street please',
    'go to flindres street',
  ]) {
    const c = candidate(q)
    assert.equal(c?.point.name, 'Flinders Street Station', q)
    assert.equal(c?.street, 'Flinders Street', q)
  }
  assert.equal(plannerInput(raw, [], 1, false).kind, 'choose')
  assert.equal(routeRequest(raw, [])?.to, 'flinderstreeeet')
  assert.equal(cloudDraft(raw, [], false), undefined)
  assert.equal(candidate('I wanna go to the Melbourne Museum')?.point.name, 'Melbourne Museum')
  assert.equal(
    candidate('take me to Southern Cross Railway Station')?.point.name,
    'Southern Cross Station',
  )
  assert.equal(candidate('go to melbournemusem')?.point.name, 'Melbourne Museum')
})
test('explicit stations, named places, travel modes and addresses stay distinct', () => {
  for (const q of [
    'Flinders St Station',
    'to Flinders Street Station',
    'I want to go to Flinders Street train station',
    'Flinders Station',
  ]) {
    assert.equal(candidate(q)?.point.name, 'Flinders Street Station', q)
    assert.equal(candidate(q)?.street, undefined, q)
  }
  for (const term of [
    '241 Flinders Street',
    'Flinders Lane',
    'Flinders University',
    '101 Flinders St, Melbourne',
    'Flinders Street & Swanston St',
    'Flinders St/Melbourne',
    'Flinders',
  ]) {
    assert.equal(candidate('go to ' + term), undefined, term)
  }
  assert.deepEqual(catDestination('i wanna go to 241 Flinders Street', []), {
    term: '241 Flinders Street',
    mode: undefined,
  })
  assert.equal(catDestination('I wanna walk to flinderstreeeet', [])?.mode, 'walk')
  assert.equal(catDestination('I would like to drive to Southern Cross', [])?.mode, 'car')
  assert.equal(catDestination('I wanna go to dogland', [])?.mode, undefined)
  assert.equal(candidate('southerncrooooss')?.point.name, 'Southern Cross Station')
})
test('saved names take priority and negatives, transfers and questions never become one destination', () => {
  const home = { id: 'h', label: '家', point: { name: 'Sample home', lat: -37.8, lon: 144.923 } }
  const school = { id: 's', label: '学校', point: { name: 'Example school', lat: -37.81, lon: 144.929 } }
  const custom = { ...home, id: 'c', label: 'Flinders Street' }
  const pins = [home, school, custom]
  for (const q of ['home', 'take me home', 'i wanna go home', 'I wanna go to my home']) {
    assert.equal(candidate(q, pins)?.favoriteId, 'h', q)
  }
  assert.equal(candidate('I wanna go to school', pins)?.favoriteId, 's')
  assert.equal(candidate('go to Flinders Street', pins)?.favoriteId, 'c')
  assert.equal(englishTravel(raw, [{ ...home, label: raw }]), raw)
  for (const q of [
    "Don't go to Flinders Street",
    'do not take me to Flinders street',
    'Go to Flinders Street or Southern Cross',
    'I wanna go to RMIT',
    'from Southern Cross to Flinders Street Station',
    'When does the 58 arrive?',
    'I wanna go to Flinders Street tomorrow',
    'go to Flinders\nStreet',
    'I wanna go to the station after work',
  ]) {
    assert.equal(catDestination(q, pins), undefined, q)
  }
})
