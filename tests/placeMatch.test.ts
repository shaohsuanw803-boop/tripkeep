import assert from 'node:assert/strict'
import test from 'node:test'
import { interpretPlace } from '../src/placeMatch.ts'
import type { Favorite } from '../src/favorites.ts'

const saved = (label: string, name = label, index = 0, detail?: string): Favorite => ({
  id: 'id-' + label,
  label,
  point: { name, lat: -37.82 + index * 0.001, lon: 144.95, detail },
})
const home = saved('家', 'Fixture Lane')
const school = saved('学校', 'The University of Melbourne', 1, 'Parkville')
const usual = [home, school, saved('公司', 'City Office', 2), saved('Dr Lee', 'Clinic', 3)]
const read = (text: string) => interpretPlace(text, usual)
const campuses = [
  saved('艺术课', 'Monash University, Caulfield Campus', 4),
  saved('实验楼', 'Monash University', 5, 'Clayton VIC 3800'),
]
const recent = [campuses[1].id]

test('all original names and eight simulated mishearings produce the intended saved candidate', () => {
  const fixture = ['墨大', '莫纳什', '南十字星', '博士山', '图书馆'].map((label, i) =>
    saved(label, label, i),
  )
  const guesses = [
    ['墨大', '莫大'],
    ['莫纳什', '墨纳什', '莫那什'],
    ['南十字星', '南十字兴', '南十字新'],
    ['博士山', '博世山'],
    ['图书馆', '图书管', '吐书管'],
  ]
  for (const [i, names] of guesses.entries())
    for (const word of names) {
      const result = interpretPlace('去' + word, fixture)
      assert.equal(result.kind, 'local', word)
      assert.equal(result.candidates[0]?.favoriteId, fixture[i].id, word)
      assert.ok(result.candidates[0].reason, word)
    }
})

test('phonetics and spelling work with arbitrary favorites, including two misheard syllables', () => {
  for (const [label, heard] of [
    ['实验室', '食验市'],
    ['咖啡馆', '咖非管'],
    ['文心书店', '文兴书店'],
    ['Westfield', 'Westfeild'],
    ['Fairfield Hall', 'Fairfeld Hall'],
  ]) {
    const f = saved(label, 'Example building')
    const result = interpretPlace('去' + heard, [f])
    assert.equal(result.candidates[0]?.favoriteId, f.id, heard)
    assert.match(result.candidates[0].reason, /读音|拼写/)
  }
  assert.equal(interpretPlace('去甲', [home]).kind, 'clarify')
  assert.equal(interpretPlace('去实验室3', [saved('实验室2')]).candidates.length, 0)
})

test('exact personal spelling wins over homophones even with recent choices enabled', () => {
  const exact = saved('莫大', 'Fixture Café', 7)
  const result = interpretPlace('去莫大', [school, exact], [school.id])
  assert.deepEqual(
    result.candidates.map((c) => c.favoriteId),
    [exact.id],
  )
  assert.equal(read('去莫大').candidates[0].favoriteId, school.id)
  assert.equal(read('去墨大 Parkvile 校区').candidates[0].favoriteId, school.id)
  assert.equal(read('University of Melbourne').candidates[0].favoriteId, school.id)
})

test('a new user can check public bilingual suggestions without favorites', () => {
  for (const [text, expected] of [
    ['去莫大', /University of Melbourne/],
    ['去博世山', /Box Hill Station/],
    ['去吐书管', /State Library Victoria/],
    ['去南十字新', /Southern Cross Station/],
    ['去墨尔本博物馆', /Melbourne Museum/],
    ['Caulfield Station', /^Caulfield Station$/],
    ['去莫纳什 Clayton 校区', /Monash.*Clayton/],
    ['Monash University Caulfield Campus', /Monash.*Caulfield/],
  ] as const) {
    const result = interpretPlace(text, [])
    assert.equal(result.kind, 'local', text)
    assert.equal(result.candidates.length, 1, text)
    assert.match(result.candidates[0].point.name, expected, text)
    assert.equal(result.candidates[0].favoriteId, undefined)
  }
  for (const text of ['去学校', 'go home', 'walk to school', 'work'])
    assert.equal(interpretPlace(text, []).kind, 'clarify', text)
})

test('campus disambiguation keeps both choices and recency only breaks genuine ties', () => {
  const cold = interpretPlace('去莫纳什校区', [])
  assert.equal(cold.candidates.length, 2)
  assert.match(cold.candidates[0].point.name, /Caulfield/)
  assert.match(cold.candidates[1].point.name, /Clayton/)
  for (const text of ['去莫纳什', '去莫那什', 'Monash University', '莫纳什大学校区']) {
    const original = interpretPlace(text, campuses)
    const ranked = interpretPlace(text, campuses, recent)
    const ids = campuses.map((f) => f.id)
    assert.deepEqual(
      original.candidates.map((c) => c.favoriteId),
      ids,
      text,
    )
    assert.deepEqual(
      ranked.candidates.map((c) => c.favoriteId),
      [...ids].reverse(),
      text,
    )
    assert.deepEqual(interpretPlace(text, campuses, ['deleted']), original)
    assert.deepEqual(interpretPlace(text, campuses), original)
  }
})

test('an explicit or corrected campus excludes the old campus and nearby station', () => {
  for (const text of [
    '今天去莫纳什 Caulfield',
    '去莫纳什大学 Caulfield 校区',
    '不是Clayton去Caulfield',
    '不是 Clayton，去 Caulfield',
    '不是 Clayton，是 Caulfield',
    '不是莫纳什 Clayton，改去 Caulfield',
    '去 Caulfield，不是 Clayton',
    '不去 Clayton，是去 Caulfield',
    'Not Clayton, go to Caulfield',
    'Monash Caulfield',
    '去考菲尔德校区',
  ]) {
    const result = interpretPlace(text, campuses, recent)
    assert.deepEqual(
      result.candidates.map((c) => c.favoriteId),
      [campuses[0].id],
      text,
    )
  }
  const wrong = saved('Caulfield', 'Monash University · Clayton')
  assert.equal(interpretPlace('去Caulfield', [wrong], [wrong.id]).candidates[0]?.favoriteId, undefined)
  for (const text of ['不是Clayton去Clayton', '不去学校', '不是学校去学校', '去墨大 Burnley 校区'])
    assert.equal(read(text).kind, 'clarify', text)
})

test('a broad nickname does not reassign a specific public place to another saved pin', () => {
  for (const [label, actual, request, official] of [
    ['图书馆', 'Local community library', 'State Library Victoria', 'State Library Victoria'],
    ['博士山', 'Neighbourhood shops', 'Box Hill Station', 'Box Hill Station'],
    ['墨大', 'Burnley Campus', 'University of Melbourne Parkville', 'The University of Melbourne'],
    ['Caulfield', 'Clayton Station', 'Caulfield', 'Monash University · Caulfield'],
  ]) {
    const other = saved(label, actual)
    const match = interpretPlace(request, [other], [other.id])
    assert.deepEqual(
      match.candidates.map((c) => c.point.name),
      [official],
      request,
    )
  }
  const local = saved('图书馆', 'Local community library')
  assert.equal(interpretPlace('去图书管', [local]).candidates[0].favoriteId, local.id)
  const branches = [saved('莫纳什 Caulfield', 'Fixture A'), saved('莫纳什 Clayton', 'Fixture B', 1)]
  assert.deepEqual(
    interpretPlace('去莫纳什', branches).candidates.map((c) => c.favoriteId),
    branches.map((f) => f.id),
  )
})

test('numbers, building letters and other campus details are hard constraints', () => {
  for (const text of ['Monash University A', 'Caulfield Station B', 'Southern Cross station C']) {
    const intent = interpretPlace(text, [])
    assert.equal(intent.kind, 'address', text)
    assert.equal(intent.destination, text)
  }
  const room = saved('Room 12', 'Studio Twelve')
  for (const text of ['Room 1-2', 'Room 1 2', 'Room 1,2', 'Room 13']) {
    assert.equal(interpretPlace(text, [room], [room.id]).candidates.length, 0, text)
  }
  assert.equal(interpretPlace('Room 12', [room]).candidates[0].favoriteId, room.id)
  const burnley = saved('园艺课', 'The University of Melbourne', 1, 'Burnley VIC 3121')
  const result = interpretPlace('墨大 Parkville 校区', [burnley], [burnley.id])
  assert.equal(result.candidates.length, 1)
  assert.equal(result.candidates[0].favoriteId, undefined)
  assert.equal(result.candidates[0].point.detail, 'Parkville')
})

test('origin, direction, travel mode and direct transit survive bilingual instructions', () => {
  for (const [text, from, to, mode, direct] of [
    ['从家到学校', home, school],
    ['从学校回家', school, home],
    ['从学校出发回到家', school, home],
    ['from home to school', home, school],
    ['从家开车去学校', home, school, 'car'],
    ['开车从家去学校', home, school, 'car'],
    ['从家到学校，坐公交', home, school, 'transit'],
    ['从家到学校坐公交，不要换乘', home, school, 'transit', true],
    ['从家到学校，步行', home, school, 'walk'],
    ['从学校走路回家', school, home, 'walk'],
    ['从家出发，坐公交去学校', home, school, 'transit'],
    ['从家到学校，别换乘', home, school, 'transit', true],
    ['从家到学校，不要换车', home, school, 'transit', true],
    ['Drive from home to school', home, school, 'car'],
    ['from home to school by car', home, school, 'car'],
    ['walk home from school', school, home, 'walk'],
    ['walk from school back home', school, home, 'walk'],
    ['from home to school, no transfers', home, school, 'transit', true],
  ] as const) {
    const result = read(text)
    assert.equal(result.kind, 'local', text)
    assert.equal(result.fromCandidates?.[0]?.favoriteId, from.id, text)
    assert.equal(result.candidates[0]?.favoriteId, to.id, text)
    assert.equal(result.mode, mode, text)
    assert.equal(result.direct, direct, text)
  }
})

test('single destinations preserve the existing origin and do not invent a travel mode', () => {
  for (const [text, to, mode] of [
    ['我要去学校', school],
    ['请带我去学校。', school],
    ['回家', home],
    ['go home', home],
    ['我想开车回家', home, 'car'],
    ['我要步行去学校', school, 'walk'],
    ['我想坐公交去学校', school, 'transit'],
    ['walk to school', school, 'walk'],
    ['walk back home', home, 'walk'],
    ['去学校，开车', school, 'car'],
    ['Please drive to school', school, 'car'],
    ['go home by public transport', home, 'transit'],
  ] as const) {
    const result = read(text)
    assert.equal(result.kind, 'local', text)
    assert.equal(result.fromCandidates, undefined, text)
    assert.equal(result.candidates[0]?.favoriteId, to.id, text)
    assert.equal(result.mode, mode, text)
  }
  assert.equal(read('从家步行去莫纳什').candidates.length, 2)
})

test('numbered addresses, street names and other English places survive unchanged', () => {
  for (const text of [
    '100 Home Street',
    'School Road',
    '4/28 Home Street',
    '172 School Rd, Kew',
    'Home Office',
    'Melbourne High School',
    'City School of Art',
    'Home and Community Care',
    'Clayton Road',
    'Monash Drive',
    '10 Tram Road, Doncaster',
    '7 Bus Street',
    'Today Lane',
    'Will Street',
    '3 Train Rd',
    '123 Tram Road',
    '120 Monash University Road',
    '8-10 Parkville St.',
    '12 Box Hill Station',
    'Caulfield South',
    'Flinders Street',
    '18 Main Rd, Kew',
    '-37.81, 144.96',
  ]) {
    const result = read(text)
    assert.equal(result.kind, 'address', text)
    assert.equal(result.destination, text, text)
    assert.deepEqual(result.candidates, [], text)
  }
  const address = read('walk to 100 Home Street')
  assert.equal(address.kind, 'address')
  assert.equal(address.destination, '100 Home Street')
  assert.equal(address.mode, 'walk')
})

test('questions and unsupported instructions never become provider queries', () => {
  for (const text of [
    '刚才那班在哪换 3 路？',
    '我应该在哪一站下火车',
    '火车晚了六分钟，三路还赶得上吗？',
    '上次选的火车从几号站台走',
    '下车到学校还要走多久',
    'Where do I change to tram 3?',
    'Which platform for Mernda?',
    'Can I still catch tram 3?',
    'What time is my train',
    'How long to school',
    'Is the tram delayed',
    'Tell me where to get off',
    'Which platform for Mernda',
    'home or school',
    'Dr Lee or work',
    'go to School and Home',
    'walk to home & work',
    '58',
    'Line 58',
    'Going home',
    'Help us get home',
    'Gonna make it',
    "You're there yet",
    'Is this the last one',
    'Any delays',
    'Next departure',
    'Mernda running',
    'ETA to Southern Cross',
    'trip time',
    'drive to school and work',
    'You think the service is still running',
    'Home & School',
    'school / Home',
    'home via CBD',
    'school near home',
    'from home to school at 08:30',
    'walk to school tomorrow',
    'Do not drive to school',
    '从家到家',
    '从家开车去陌生地点',
    'from home to 44 New Street',
    '从家去学校再去公司',
    '不要去学校',
    '明早八点去学校',
    '去墨大旁边的医院',
    '去图书馆还是去墨大',
    '不去博士山',
    '不是学校，去学校旁边的药房',
    '去家附近新开的咖啡馆',
    '去58路',
    '开车步行去学校',
    '去学校，明早九点',
    'School at next week',
    '去学校，直达优先',
    '我想步行去学校，别换乘',
    'resume last route',
    '继续上次路线',
  ]) {
    const result = read(text)
    assert.equal(result.kind, 'clarify', text)
    assert.ok(result.message, text)
    assert.deepEqual(result.candidates, [], text)
  }
})
