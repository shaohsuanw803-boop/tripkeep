import { distance } from '@turf/distance'
import type { MatchPlace } from './placeCatalogue.ts'
import type { Point } from './types.ts'
import { tr } from './language.ts'

export type SearchOrigin = {
  source: 'map' | 'location' | 'start' | 'destination'
  point: Pick<Point, 'lat' | 'lon'>
}
export const centre: SearchOrigin = { source: 'map', point: { lat: -37.81, lon: 144.96 } }

export function originFor(
  opposite: Point | undefined,
  field: number,
  map: SearchOrigin = centre,
): SearchOrigin {
  return opposite ? { source: field === 1 ? 'start' : 'destination', point: opposite } : map
}

const kmFrom = (base: SearchOrigin, p: Point) =>
  distance([base.point.lon, base.point.lat], [p.lon, p.lat])

// Reorder only the worker's short list. The worker never sees the rider's
// coordinates. The UI reserves exact names, postcodes and saved labels first.
export function byProximity(matches: MatchPlace[], base: SearchOrigin) {
  const ranked = matches
    .map((match) => ({ match, km: kmFrom(base, match.point) }))
    .sort((a, b) => a.km - b.km)
    .map((entry) => entry.match)
  const primary = ranked.filter((m) => m.kind === 'train' || m.kind === 'area')
  const stops = ranked.filter((m) => m.kind === 'bus' || m.kind === 'tram')
  return [...primary.slice(0, 3), ...stops, ...primary.slice(3)]
}

export function distanceFrom(base: SearchOrigin, p: Point) {
  const km = kmFrom(base, p)
  if (km < 0.01) return tr('Under 10 m', '不到 10 米')
  if (km < 1) return Math.min(999, Math.round(km * 1000)) + tr(' m', ' 米')
  return Number(km.toFixed(1)) + tr(' km', ' 公里')
}

export function relativeTo(origin: SearchOrigin) {
  switch (origin.source) {
    case 'start':
      return tr('Straight line from start', '距起点直线距离')
    case 'destination':
      return tr('Straight line from destination', '距终点直线距离')
    case 'location':
      return tr('Straight line from your location', '距当前位置直线距离')
    default:
      return tr('Straight line from map centre', '距地图中心直线距离')
  }
}
