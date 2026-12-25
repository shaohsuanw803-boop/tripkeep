import { displayName } from './language.ts'
import { short } from './utils.ts'
import type { Point, Journey } from './types.ts'
export const landmarks: Point[] = [
  { name: 'Southern Cross Station', lat: -37.81825, lon: 144.95254 },
  { name: 'The University of Melbourne', lat: -37.8002, lon: 144.9635 },
  { name: 'Flinders Street Station', lat: -37.81824, lon: 144.96719 },
  { name: 'Melbourne Museum', lat: -37.8033, lon: 144.9717 },
  { name: 'Caulfield Station', lat: -37.8774, lon: 145.0424 },
  { name: 'Monash University · Clayton', lat: -37.9105, lon: 145.134 },
]

export const historyPoint = (point?: Point) =>
  point?.name === '我的位置' ? { ...point, name: '上次定位' } : point
export function locationLabel(value: string) {
  return displayName(value === '我的位置' ? '上次定位' : value)
}

// Keeping "Station" here distinguishes a named station from its street.
// Spoken questions can still match the shorter local name.
export function endpointName(name: string) {
  return /\b(?:Street|Road|Avenue|Lane|Parade|Drive|St|Rd) Station$/i.test(name)
    ? displayName(name)
    : short(name)
}
const compact = (p: Point) => endpointName(locationLabel(p.name))
// Only add an area when the same display name occurs in more than one locality.
export function ambiguousPlaces(history: Pick<Journey, 'from' | 'to'>[]) {
  const details = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const j of history)
    for (const p of [j.from, j.to]) {
      const name = compact(p)
      const area = p.detail ?? ''
      if (details.has(name) && details.get(name) !== area) ambiguous.add(name)
      else details.set(name, area)
    }
  return ambiguous
}

// Leading locality labels keep two identical street names distinct even on narrow screens.
export function endpointLabels(from: Point, to: Point, ambiguous?: ReadonlySet<string>) {
  const points = [from, to]
  const names = points.map(compact)
  const same = names[0] === names[1]
  return points.map((p, i) => {
    if (p.detail && ((same && from.detail !== to.detail) || ambiguous?.has(names[i])))
      return p.detail + ' · ' + names[i]
    return same ? locationLabel(p.name) : names[i]
  })
}

// Two identical labels from a geocoder still need an explicit, distinguishable choice.
export function distinguishPlaces(found: Point[]) {
  return found.map((p) =>
    found.some((q) => q !== p && p.name === q.name && p.detail === q.detail)
      ? {
          ...p,
          detail: [p.detail, p.lat.toFixed(5) + ', ' + p.lon.toFixed(5)].filter(Boolean).join(' · '),
        }
      : p,
  )
}
