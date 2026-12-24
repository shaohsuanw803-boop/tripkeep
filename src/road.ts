import { tr } from './language.ts'
import { distance as geoDistance } from '@turf/distance'
import { length as pathLength } from '@turf/length'
import polyline from '@mapbox/polyline'
import { requestPlan } from './api.ts'
import { samePoint } from './shortcuts.ts'
import type { Point } from './types.ts'

export type RoadMode = 'car' | 'walk'
/** Temporary preview. Distance in metres, duration in seconds, path in [longitude, latitude]. */
export type RoadRoute = {
  mode: RoadMode
  from: Point
  to: Point
  path: [number, number][]
  distance: number
  duration: number
  streets?: string[]
}

type RoadLeg = {
  mode: string
  distance: number
  duration?: number
  cancelled?: boolean
  legGeometry: { points: string; precision: number; length?: number }
  steps?: { streetName: string; distance: number }[]
}
type Direct = { duration?: number; transfers?: number; legs: RoadLeg[] }
type Coordinate = RoadRoute['path'][number]
const maxSeconds = 10_800
const matchingMetres = 250 // MOTIS default street matching radius

// Distances shown to the traveller come from MOTIS. Turf is used for validation
// and to explain a road snapping to a point away from the requested marker.
const metres = (from: Coordinate, to: Coordinate) => geoDistance(from, to, { units: 'meters' })
export function accessGaps(route: RoadRoute) {
  return [
    { point: route.from, vertex: route.path[0], label: tr('Start', '起点') },
    { point: route.to, vertex: route.path.at(-1)!, label: tr('Destination', '终点') },
  ]
    .map((item) => ({
      ...item,
      metres: Math.round(metres([item.point.lon, item.point.lat], item.vertex)),
    }))
    .filter((item) => item.metres >= 25)
}

function decode(g: RoadLeg['legGeometry'], distance: number): Coordinate[] | undefined {
  if (!g || typeof g.points !== 'string' || ![5, 6].includes(g.precision)) return
  const points = polyline.decode(g.points, g.precision)
  if (points.length < 2 || (g.length !== undefined && points.length !== g.length)) return
  if (!points.every(([lat, lon]) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return
  // The decoder silently completes truncated coordinate pairs. Require the original encoding.
  if (polyline.encode(points, g.precision) !== g.points) return
  const path: Coordinate[] = []
  for (const [lat, lon] of points) {
    const last = path.at(-1)
    if (last && last[0] === lon && last[1] === lat) continue
    const vertex: Coordinate = [lon, lat]
    path.push(vertex)
  }
  // Reject grossly contradictory figures while allowing for snapping and segment rounding.
  if (path.length < 2) return
  // Both vertices are already snapped. Provider road length cannot be
  // materially shorter than the great-circle separation of those vertices.
  if (distance + 5 < 0.9 * metres(path[0], path.at(-1)!)) return
  const length = pathLength(
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path } },
    { units: 'meters' },
  )
  if (Math.abs(length - distance) > 2 * matchingMetres + length * 0.1) return
  return path
}

// Sum split sections, then list up to three long named streets in first-seen order.
function streets(legs: RoadLeg[]) {
  const lengths = new Map<string, number>()
  for (const leg of legs) {
    if (!Array.isArray(leg.steps)) continue
    for (const step of leg.steps) {
      if (typeof step?.streetName !== 'string' || !Number.isFinite(step.distance) || step.distance <= 0)
        continue
      const name = step.streetName.trim()
      if (/\p{L}/u.test(name)) lengths.set(name, (lengths.get(name) ?? 0) + step.distance)
    }
  }
  const top = [...lengths].sort((a, b) => b[1] - a[1]).slice(0, 3)
  return [...lengths.keys()].filter((name) => top.some(([street]) => name === street))
}

function preview(raw: Direct, from: Point, to: Point, mode: RoadMode): RoadRoute | undefined {
  if (!Array.isArray(raw?.legs) || !raw.legs.length) return
  if (raw.transfers !== undefined && raw.transfers !== 0) return
  const path: Coordinate[] = []
  let distance = 0
  let duration = 0
  for (const leg of raw.legs) {
    if (leg?.mode !== mode.toUpperCase() || leg.cancelled) return
    if (!Number.isFinite(leg.distance) || leg.distance <= 0) return
    // Street timings can be rounded to minutes in the timestamp fields. Use seconds instead.
    const seconds = leg.duration === undefined && raw.legs.length === 1 ? raw.duration : leg.duration
    if (seconds === undefined || !Number.isSafeInteger(seconds) || seconds <= 0) return
    duration += seconds
    distance += leg.distance
    const section = decode(leg.legGeometry, leg.distance)
    if (!section) return
    const last = path.at(-1)
    if (last && (last[0] !== section[0][0] || last[1] !== section[0][1])) return
    for (let i = last ? 1 : 0; i < section.length; i++) path.push(section[i])
  }
  if (duration > maxSeconds || (raw.duration !== undefined && duration !== raw.duration)) return
  // Never extend the decoded polyline to an off-road selection. Allow a metre for rounding.
  const origin: Coordinate = [from.lon, from.lat]
  const destination: Coordinate = [to.lon, to.lat]
  const first = path[0],
    last = path.at(-1)!
  const startGap = metres(origin, first),
    endGap = metres(destination, last)
  if (startGap > matchingMetres + 1 || endGap > matchingMetres + 1) return
  // For a short trip both endpoints may be inside the same matching radius.
  // Reject an inverted response instead of drawing the provider path backwards.
  if (startGap + endGap > metres(origin, last) + metres(destination, first) + 2) return
  const names = streets(raw.legs)
  return { mode, from, to, path, distance, duration, ...(names.length ? { streets: names } : {}) }
}

export async function roadPlan(
  from: Point,
  to: Point,
  mode: RoadMode,
  signal?: AbortSignal,
): Promise<RoadRoute> {
  signal?.throwIfAborted()
  if (mode !== 'walk' && mode !== 'car')
    throw new Error(tr('Choose walking or driving', '请选择步行或驾车方式'))
  if (![from, to].every((p) => typeof p?.name === 'string' && p.name.trim()))
    throw new Error(tr('Choose both locations first', '请先选好起点和终点'))
  if (samePoint(from, to))
    throw new Error(tr('Start and destination are too close', '起点和终点太近，请选择不同地点'))
  const origin = { ...from }
  const destination = { ...to }
  // A combined query would hide transit journeys slower than the direct result.
  const response = await requestPlan<{ direct: Direct[] }>(
    origin,
    destination,
    {
      transitModes: '',
      directModes: mode.toUpperCase(),
      maxDirectTime: String(maxSeconds),
      detailedLegs: 'true',
      detailedTransfers: 'true',
    },
    signal,
  )
  signal?.throwIfAborted()
  if (!Array.isArray(response?.direct))
    throw new Error(tr('Invalid road data. Try again later.', '道路数据格式有误，请稍后重试'))
  if (!response.direct.length) {
    const label = mode === 'walk' ? tr('walking', '步行') : tr('driving', '驾车')
    throw new Error(
      tr('No ', '没查到这条') +
        label +
        tr(
          ' route found. Try a nearby intersection or a shorter trip.',
          '路线，请试试附近的路口或较短的行程',
        ),
    )
  }
  for (const raw of response.direct) {
    const route = preview(raw, origin, destination, mode)
    if (route) return route
  }
  throw new Error(tr('Incomplete road data. Try again.', '道路数据不完整，请稍后重试'))
}
