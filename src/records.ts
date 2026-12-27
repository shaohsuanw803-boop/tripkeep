import * as v from 'valibot'
import type { Journey } from './types.ts'
import { belongsHere } from './scope.ts'

export const text = v.string()
export const number = v.pipe(v.number(), v.finite())
export const epoch = v.pipe(number, v.minValue(0), v.maxValue(8.64e15))
const latitude = v.pipe(number, v.minValue(-90), v.maxValue(90))
const longitude = v.pipe(number, v.minValue(-180), v.maxValue(180))
export const point = v.object({
  name: text,
  lat: latitude,
  lon: longitude,
  id: v.optional(text),
  detail: v.optional(text),
})
export const path = v.array(v.tuple([longitude, latitude]))
const leg = v.object({
  from: point,
  to: point,
  mode: v.picklist(['walk', 'bus', 'train', 'tram']),
  start: epoch,
  end: epoch,
  distance: number,
  route: text,
  direction: text,
  tripId: v.optional(text),
  platform: v.optional(text),
  platformSource: v.optional(v.picklist(['scheduled', 'unverified'])),
  stops: v.array(point),
  path,
})
const observation = {
  index: v.pipe(number, v.integer(), v.minValue(0)),
  status: v.picklist(['updated', 'cancelled', 'skipped', 'unknown']),
  start: v.optional(epoch),
  end: v.optional(epoch),
  checkedAt: epoch,
  platform: v.optional(text),
  scheduledPlatform: v.optional(text),
}
export const change = v.object({
  ...observation,
  previous: v.optional(v.object(observation)),
  lastPlatform: v.optional(v.object({ platform: text, checkedAt: epoch })),
})

export const journey = v.object({
  id: text,
  source: v.picklist(['demo', 'live']),
  from: point,
  to: point,
  savedAt: epoch,
  timeBasis: v.optional(v.literal('schedule-v1')),
  legs: v.pipe(v.array(leg), v.nonEmpty()),
})

// Check existing records without converting a stored plan into the more
// restrictive preview shape. Legacy platform flags and return links survive.
const stored = v.object({
  ...journey.entries,
  replaces: v.optional(text),
})
export function readablePlan(value: unknown, key: string): value is Journey {
  return (
    v.is(stored, value) &&
    !!key &&
    key === value.id &&
    belongsHere(value) &&
    value.legs.some((l) => l.mode !== 'walk')
  )
}

const changes = v.array(
  v.object({
    ...change.entries,
    origin: v.optional(v.literal('victoria')),
    lastDeparture: v.optional(v.object({ start: epoch, checkedAt: epoch })),
  }),
)
export function validChanges(raw: unknown) {
  return v.is(changes, raw)
}
