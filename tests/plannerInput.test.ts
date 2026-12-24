import assert from 'node:assert/strict'
import test from 'node:test'
import { plannerInput, plannerDraftText, favoriteLookup } from '../src/plannerInput.ts'
import { landmarks } from '../src/places.ts'
import type { Favorite } from '../src/favorites.ts'

const favorites: Favorite[] = ['家', '学校', 'Dr Lee'].map((label, i) => ({
  id: String(i),
  label,
  point: landmarks[i],
}))
const read = (raw: string, index = 1, originSet = false) =>
  plannerInput(raw, favorites, index, originSet)

test('demo hand-off keeps editable addresses while dropping questions and unconfirmed dictation', () => {
  for (const text of [
    '100 High Street',
    'Caulfield Station',
    'Monash University · Clayton',
    'no matching place',
  ]) {
    assert.equal(plannerDraftText(text, false, favorites), text)
    assert.equal(plannerDraftText(text, true, favorites), '')
  }
  for (const text of [
    'Which platform for Mernda',
    '下车到学校走多久',
    'Dr Lee?',
    'How long to school',
    'Can you help me',
    'No where is street',
  ])
    assert.equal(plannerDraftText(text, false, favorites), '', text)
})

test('old exact shortcuts and typed coordinates retain their distinct local actions', () => {
  assert.equal(read('').kind, 'empty')
  assert.equal(read('继续上次路线').kind, 'resume')
  assert.equal(read('Dr Lee?').kind, 'place')
  assert.equal(read('我要去学校').kind, 'place')
  assert.equal(read('从家到学校').kind, 'pair')
  assert.equal(read('从家到家').kind, 'help')
  assert.equal(read('从学校到家', 1, true).kind, 'help')
  assert.equal(read('-37.8002, 144.9635').kind, 'point')
  assert.deepEqual(plannerInput('去学校', [], 1, false), { kind: 'unbound', label: '学校' })
})

test('an exact local match never silently substitutes a public candidate or destination for an origin', () => {
  const alias = { id: 'typo', label: '莫大', point: landmarks[3] }
  const entry = plannerInput('去莫大', [...favorites, alias], 1, false, ['1'])
  assert.equal(entry.kind, 'place')
  if (entry.kind === 'place') assert.equal(entry.place.id, alias.id)
  for (const cmd of [
    '去学校',
    '去莫大',
    '开车去学校',
    '从家开车去学校',
    'from home to school',
    'walk to school',
  ])
    assert.equal(read(cmd, 0).kind, 'help', cmd)
  assert.equal(read('图书管', 0).kind, 'choose')
  assert.equal(read('walk from home to school', 1, true).kind, 'help')
  assert.equal(read('从家开车去莫纳什', 1, true).kind, 'help')
})

test('questions, conflicting instructions, and private labels cannot become geocoder terms', () => {
  for (const raw of ['Which platform for Mernda?', '刚才那班在哪换 3 路？', '火车晚六分钟呢？'])
    assert.equal(read(raw).kind, 'question', raw)
  for (const raw of [
    'home or school',
    'Dr Lee to School',
    'Dr Lee → School',
    'Dr Lee or work',
    'go home tomorrow',
    '学校附近',
    '不去学校',
    '先去学校再回家',
    '明早去学校',
    'Can you get me there?',
    'take me from home to 120 Test Street',
    'home & work',
    'from home to 100 High Street',
    'home via city',
    '不是学校去学校',
    'what is the closest school',
    '别去图书馆',
  ])
    assert.equal(read(raw).kind, 'help', raw)
})

test('provider preview contains just one address term and keeps the requested mode', () => {
  for (const s of [
    'School Road',
    '100 Home Street',
    'no matching place',
    '100 High Street',
    '10 Tram Road, Doncaster',
  ]) {
    const entry = read(s, 0)
    assert.equal(entry.kind, 'address', s)
    if (entry.kind === 'address') assert.equal(entry.term, s)
  }
  for (const s of ['walk to 100 High Street', '步行去 100 High Street']) {
    const entry = read(s)
    assert.equal(entry.kind, 'address', s)
    if (entry.kind === 'address') {
      assert.equal(entry.term, '100 High Street')
      assert.equal(entry.mode, 'walk')
    }
  }
})

test('single candidate, ambiguous campuses and explicit corrections are still pending selections', () => {
  for (const [s, n, pin] of [
    ['去莫大', 1, 'Melbourne'],
    ['去莫纳什', 2, 'Caulfield'],
    ['不是 Clayton，去 Caulfield', 1, 'Caulfield'],
  ] as const) {
    const result = read(s)
    assert.equal(result.kind, 'choose', s)
    if (result.kind === 'choose') {
      assert.equal(result.choices.length, n)
      assert.ok(result.choices[0].point.name.includes(pin))
    }
  }
})

test('paired choices retain the other endpoint, mode and explicit no-transfer request', () => {
  for (const [s, mode, first, last] of [
    ['从家开车去学校', 'car', '家', '学校'],
    ['从学校走路回家', 'walk', '学校', '家'],
    ['从家到学校，别换乘', 'transit', '家', '学校'],
  ]) {
    const result = read(s)
    assert.equal(result.kind, 'pair', s)
    if (result.kind === 'pair') {
      assert.equal(result.origin.label, first)
      assert.equal(result.destination.label, last)
      assert.equal(result.mode, mode)
      assert.equal(result.direct, mode === 'transit' ? true : undefined)
    }
  }
  const one = read('从家开车去莫纳什')
  assert.equal(one.kind, 'choose')
  if (one.kind === 'choose') {
    assert.equal(one.start?.label, '家')
    assert.equal(one.choices.length, 2)
    assert.equal(one.mode, 'car')
  }
  const start = read('从莫纳什走路回家')
  assert.equal(start.kind, 'choose')
  if (start.kind === 'choose') {
    assert.equal(start.choosingOrigin, true)
    const selected = plannerInput('从莫纳什走路回家', favorites, 1, false, [], start.choices[1])
    assert.equal(selected.kind, 'pair')
    if (selected.kind === 'pair') {
      assert.match(selected.origin.point.name, /Clayton/)
      assert.equal(selected.destination.label, '家')
      assert.equal(selected.mode, 'walk')
    }
  }
})

const sensitive = [
  'Dr Lee / 123 Swanston St',
  'Dr Lee, Carlton',
  'DR LEE, Carlton',
  'Dr. Lee in Carlton',
  'D r L e e, Carlton',
  'Dr-Lee, Carlton',
  'Ｄｒ　Ｌｅｅ，Ｃａｒｌｔｏｎ',
  'Dr\u200bLee Carlton',
  '123 High Street, Dr Lee',
  'Dr Lee & City Library',
  'Dr Lee Clinic',
  'walk to Dr Lee, Carlton',
  'Home, Carlton',
  'H O M E, Carlton',
  'S.C.H.O.O.L., Kew',
  'DrLee123 Swanston Street',
  'school / 123 Main Street',
  'work and 100 Main Road',
  'Home - Carlton',
  '100 High Street / 44 Swanston St',
  '100 High Street, 44 Swanston St',
  '100 High Street and 44 Swanston St',
  '100 High Street & 44 Swanston St',
  '100 High Street 44 Swanston St',
  'High Street, Swanston Road',
  'High Street 33 Swanston Rd',
  'Main St-Swanston Rd',
  'High Street Swanston Road',
  'Find a cafe',
  'Show directions for the library',
  'Parkville / Carlton',
  'Elizabeth St | Spencer St',
  'Southern Cross Station, Flinders Street Station',
  'Can we get there',
  'Any delays tonight',
  'Which platform for Mernda?',
  '去学校附近的医院',
]

const publicTerms = [
  '100 High Street',
  '123 Swanston St, Carlton VIC 3053',
  'Home Street',
  '100 School Road',
  'No Name Lane',
  'no matching place',
  '4/28 Home Street',
  'Unit 5, 100 High Street, Kew',
  '5B/16 Queen Street',
  '12-14 Main Road, Footscray VIC 3011',
  '100 St Kilda Road',
  '123 Chapel St, St Kilda VIC 3182',
  'Unit 8/101-113 George Street, Kew VIC 3101',
  'Dr Leeman Street',
  '99 St Georges Road, Fitzroy North VIC 3068',
  'Melbourne High School',
  'Home and Community Care',
  'Queen Victoria Market',
  'State Library, Melbourne',
  'Drummond Street',
  'Leeds Avenue',
]

test('no partial private aliases, mixed addresses or questions can reach the planner preview', () => {
  for (const value of sensitive)
    for (const index of [0, 1]) assert.notEqual(read(value, index).kind, 'address', value)
  for (const value of publicTerms) {
    const entry = read(value)
    assert.equal(entry.kind, 'address', value)
    if (entry.kind === 'address') assert.equal(entry.term, value)
  }
})

test('the favorites editor offers the same safe terms only, including the unsaved label', () => {
  for (const value of [
    ...sensitive,
    'Dr Lee',
    'home',
    'where can I board',
    'walk to school',
    '从家去学校',
  ])
    assert.notEqual(favoriteLookup(value, favorites, 'New label').kind, 'address', value)
  for (const value of publicTerms) {
    const entry = favoriteLookup(value, favorites, 'New label')
    assert.equal(entry.kind, 'address', value)
    if (entry.kind === 'address') assert.equal(entry.term, value)
  }
  for (const value of [
    'Project Orchid, Melbourne',
    'Project-Orchid Office',
    'ProjectOrchid / Test Street',
  ])
    assert.notEqual(favoriteLookup(value, [], 'Project Orchid').kind, 'address', value)
  assert.equal(favoriteLookup('-37.8002, 144.9635', favorites, 'Home').kind, 'point')
  assert.equal(favoriteLookup('Southern Cross Station', favorites, 'New label').kind, 'choose')
})
