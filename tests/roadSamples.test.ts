import test from 'node:test'
import assert from 'node:assert/strict'
import { landmarks } from '../src/places.ts'
import { demoResults } from '../src/demo.ts'

const [cross, campus] = landmarks
const { journey } = demoResults()[0]
const central = journey.legs[1].to

test('the three stored public road samples replay offline with original distances and geometry', async (t) => {
  const network = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Samples must be local')
  })
  const { roadSample } = await import('../src/roadSamples.ts')
  for (const [from, mode, metres, seconds, count, start, end] of [
    [cross, 'walk', 3001, 2485, 203, [144.95253, -37.818255], [144.963474, -37.8002]],
    [cross, 'car', 2984, 262, 221, [144.953565, -37.817959], [144.963477, -37.800339]],
    [central, 'walk', 1227, 1018, 98, [144.962579, -37.809895], [144.963474, -37.8002]],
  ] as const) {
    const route = roadSample(from, campus, mode)
    assert.equal(route.mode, mode)
    assert.deepEqual(route.from, from)
    assert.deepEqual(route.to, campus)
    assert.equal(route.duration, seconds)
    assert.equal(route.distance, metres)
    assert.equal(route.path.length, count)
    assert.deepEqual(route.path[0], start)
    assert.deepEqual(route.path.at(-1), end)
    assert.ok(route.path.every(([x, y]) => x > 144.94 && x < 144.98 && y < -37.79 && y > -37.83))
  }
  assert.equal(network.mock.callCount(), 0)
})

test('both station pins use the public Southern Cross sample without modifying stored trips', async () => {
  const { roadSample } = await import('../src/roadSamples.ts')
  const route = roadSample(journey.from, journey.to, 'car')
  assert.deepEqual(route.path, roadSample(cross, campus, 'car').path)
  assert.deepEqual(route.streets, ['Spencer Street', 'Peel Street', 'Grattan Street'])
  route.streets!.length = 0
  route.path[0][0] = 0
  route.from.name = 'changed'
  route.to.name = 'changed'
  assert.deepEqual(journey, demoResults()[0].journey)
  const again = roadSample(journey.from, journey.to, 'car')
  assert.equal(again.streets!.length, 3)
  assert.equal(again.path[0][0], 144.953565)
})

test('a missing direction, travel mode or nearby stop is never replaced with another sample', async () => {
  const { roadSample } = await import('../src/roadSamples.ts')
  assert.throws(() => roadSample(central, campus, 'car'), /步行/)
  assert.throws(() => roadSample(campus, cross, 'walk'), /样本/)
  assert.throws(() => roadSample(journey.legs[2].to, campus, 'walk'), /样本/)
  assert.throws(() => roadSample({ ...cross, lat: -37.871 }, campus, 'car'), /样本/)
  assert.throws(() => roadSample(cross, landmarks[2], 'car'), /样本/)
  assert.throws(() => roadSample(central, { ...campus, lon: 145.1 }, 'walk'), /样本/)
})
