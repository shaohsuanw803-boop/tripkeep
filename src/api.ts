import { tr } from './language.ts'
import polyline from '@mapbox/polyline'
import { platformName } from './platform.ts'
import type { Change, Journey, Leg, Mode, Point, Result } from './types.ts'

// Transitous publishes MOTIS 2. Keep global transit IDs opaque (including their date/feed prefix).
const endpoint = 'https://api.transitous.org/api/'
const bounds = { south: -38.7, north: -37.2, west: 144, east: 146.2 }
export const modes: Record<string, Mode> = {
  WALK: 'walk',
  TRAM: 'tram',
  BUS: 'bus',
  RAIL: 'train',
  SUBWAY: 'train',
  SUBURBAN: 'train',
  REGIONAL_RAIL: 'train',
  REGIONAL_FAST_RAIL: 'train',
  LONG_DISTANCE: 'train',
  NIGHT_RAIL: 'train',
  HIGHSPEED_RAIL: 'train',
}
type Match = Point & {
  type?: string
  houseNumber?: string
  street?: string
  zip?: string
  areas?: { name: string; adminLevel: number; default?: boolean; unique?: boolean }[]
}
type Alert = { effect?: string; impactPeriod?: { start?: string; end?: string }[] }
type Place = Point & {
  stopId?: string
  track?: string
  scheduledTrack?: string
  stopCode?: string
  cancelled?: boolean
  pickupType?: string
  dropoffType?: string
  departure?: string
  arrival?: string
  scheduledDeparture?: string
  scheduledArrival?: string
  departureTimestampReason?: string
  arrivalTimestampReason?: string
  alerts?: Alert[]
}
type Segment = {
  mode: string
  interlineWithPreviousLeg?: boolean
  from: Place
  to: Place
  tripId?: string
  cancelled?: boolean
  alerts?: Alert[]
  scheduledStartTime?: string
  scheduledEndTime?: string
  startTime: string
  endTime: string
  headsign?: string
  routeShortName?: string
  routeLongName?: string
  displayName?: string
  intermediateStops?: Place[]
  distance?: number
  realTime?: boolean
  legGeometry?: { points: string; precision: number }
}
type Itinerary = { legs: Segment[]; transfers?: number }

async function get<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  const url = new URL(path, endpoint)
  url.search = new URLSearchParams({ ...params, language: 'en' }).toString()
  const timeout = AbortSignal.timeout(16000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response: Response
  try {
    // Use the browser's real site origin for attribution, never the full referring URL.
    response = await fetch(url, {
      signal: combined,
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'strict-origin',
    })
    combined.throwIfAborted()
  } catch {
    signal?.throwIfAborted()
    throw new Error(
      timeout.aborted
        ? tr('Search timed out. Try again.', '查询超时，请稍后重试')
        : tr(
            'Can’t reach the transport service. Check your connection.',
            '无法连接交通服务，请检查网络',
          ),
    )
  }
  if (response.status === 429)
    throw new Error(tr('Too many searches. Try again shortly.', '查询太频繁，请稍后重试'))
  if (response.status === 422)
    throw new Error(
      params.directModes
        ? tr('No road matched. Try a nearby intersection.', '无法匹配道路，试试附近的路口')
        : tr('No match. Try a nearby stop.', '无法匹配，试试附近的站点'),
    )
  if (!response.ok)
    throw new Error(tr('Transport data is temporarily unavailable.', '交通服务暂不可用，请稍后重试'))
  try {
    const body = await response.json()
    combined.throwIfAborted()
    return body
  } catch {
    signal?.throwIfAborted()
    throw new Error(
      timeout.aborted
        ? tr('Search timed out. Try again.', '查询超时，请稍后重试')
        : tr('Couldn’t read transport data. Try again.', '未能读取交通数据，请重试'),
    )
  }
}

function label(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

// Date.parse coerces JSON arrays and objects to strings. Only provider timestamps
// may participate in a schedule, a live prediction or an alert period.
function timestamp(value: unknown) {
  return typeof value === 'string' ? Date.parse(value) : NaN
}

export function inRegion(p: Pick<Point, 'lat' | 'lon'>) {
  return (
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lon) &&
    p.lat >= bounds.south &&
    p.lat <= bounds.north &&
    p.lon >= bounds.west &&
    p.lon <= bounds.east
  )
}

export async function geocode(query: string, signal?: AbortSignal): Promise<Point[]> {
  const text = query.trim()
  if (!text) return []
  const hits = await get<Match[]>(
    'v1/geocode',
    {
      text,
      place: '-37.8136,144.9631',
      min: bounds.south + ',' + bounds.west,
      max: bounds.north + ',' + bounds.east,
    },
    signal,
  )
  if (!Array.isArray(hits))
    throw new Error(tr('Invalid location data. Try again.', '地点数据格式有误，请稍后重试'))
  const unique = new Map<string, Point>()
  for (const hit of hits) {
    if (!label(hit?.name) || !inRegion(hit)) continue
    const name =
      hit.type === 'ADDRESS' && label(hit.street) && label(hit.houseNumber)
        ? hit.houseNumber + ' ' + hit.street
        : hit.name
    const areas = Array.isArray(hit.areas) ? hit.areas.filter((a) => label(a?.name)) : []
    const suburb =
      areas.find((a) => a.adminLevel === 9)?.name ??
      areas.find((a) => a.default === true)?.name ??
      areas.find((a) => Number.isFinite(a.adminLevel) && a.adminLevel >= 6)?.name
    const detail = [
      hit.type === 'STOP' ? tr('Station', '车站') : '',
      suburb !== name && suburb,
      label(hit.zip),
    ]
      .filter(Boolean)
      .join(' · ')
    const key = name + '|' + hit.lat.toFixed(4) + '|' + hit.lon.toFixed(4)
    if (!unique.has(key))
      unique.set(key, { name, lat: hit.lat, lon: hit.lon, id: label(hit.id), detail })
  }
  // A provider can rank the entire block ahead of the requested house.
  // Promote exact labels only. Preserve provider order for all other results.
  const key = (s: string) => s.trim().toLocaleLowerCase('en-AU').replace(/\s+/g, ' ')
  const labelKey = key(text.split(',')[0])
  const score = (p: Point) => Number(key(p.name) === labelKey)
  return [...unique.values()].sort((a, b) => score(b) - score(a)).slice(0, 6)
}

function validPlace(p: Place, coordinate = false) {
  return (
    !!p &&
    (coordinate || !!label(p.name)) &&
    (p.cancelled === undefined || typeof p.cancelled === 'boolean') &&
    Number.isFinite(p.lat) &&
    Math.abs(p.lat) <= 90 &&
    Number.isFinite(p.lon) &&
    Math.abs(p.lon) <= 180
  )
}

function station(p: Place): Point {
  return { name: p.name, lat: p.lat, lon: p.lon, id: label(p.stopId), detail: label(p.stopCode) }
}

function geometry(raw: Segment, stops: Point[]): Leg['path'] {
  const g = raw.legGeometry
  if (
    typeof g?.points === 'string' &&
    Number.isInteger(g.precision) &&
    g.precision >= 5 &&
    g.precision <= 7
  ) {
    const points = polyline.decode(g.points, g.precision)
    if (points.length > 1 && points.every(([lat, lon]) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180))
      return points.map(([lat, lon]) => [lon, lat])
  }
  // Approximate station order only when the feed didn't supply detailed geometry.
  return [raw.from, ...stops, raw.to].map((p) => [p.lon, p.lat])
}

// Do not dismiss a malformed alert as evidence that a service is running.
// Keep looking for a definite closure even if another entry is unreadable.
function alertStatus(alerts: Alert[] | undefined, start: number, end: number) {
  if (alerts === undefined) return
  if (!Array.isArray(alerts)) return 'unknown'
  let uncertain = false
  for (const alert of alerts) {
    const periods = alert?.impactPeriod
    if (!label(alert?.effect) || (periods !== undefined && !Array.isArray(periods))) {
      uncertain = true
      continue
    }
    const closed = alert.effect === 'NO_SERVICE'
    const moved = alert.effect === 'STOP_MOVED'
    if (moved && !periods?.length) uncertain = true
    if (closed && !periods?.length) return 'closed'
    for (const period of periods ?? []) {
      if (!period || typeof period !== 'object' || Array.isArray(period)) {
        uncertain = true
        continue
      }
      const first = period.start === undefined ? -Infinity : timestamp(period.start)
      const last = period.end === undefined ? Infinity : timestamp(period.end)
      if (!(first < last)) uncertain = true
      else if (closed && first <= end && last > start) return 'closed'
      else if (moved && first <= end && last > start) uncertain = true
    }
  }
  if (uncertain) return 'unknown'
}

function disruption(segment: Segment, from: Place, to: Place, start: number, end: number) {
  const service = alertStatus(segment.alerts, start, end)
  if (segment.cancelled === true || service === 'closed') return 'cancelled'
  const pickup = alertStatus(from.alerts, start, start)
  const dropoff = alertStatus(to.alerts, end, end)
  if (
    from.cancelled === true ||
    to.cancelled === true ||
    from.pickupType === 'NOT_ALLOWED' ||
    to.dropoffType === 'NOT_ALLOWED' ||
    pickup === 'closed' ||
    dropoff === 'closed'
  )
    return 'skipped'
  if (
    [service, pickup, dropoff].includes('unknown') ||
    [segment.cancelled, segment.realTime, from.cancelled, to.cancelled].some(
      (value) => value !== undefined && typeof value !== 'boolean',
    ) ||
    [from.pickupType, to.dropoffType].some((value) => value !== undefined && value !== 'NORMAL')
  )
    return 'unknown'
}

// A true leg.realTime may describe just one endpoint. Do not present inferred delays
// (PROPAGATED), inconsistent data, or the moment of checking as a vehicle measurement.
function confirmed(reason?: string, value?: string) {
  if (reason !== undefined && !label(reason)) return NaN
  if (reason === 'PREDICTED' || reason === 'OBSERVED') return timestamp(value)
}

function change(index: number, segment: Segment, from: Place, to: Place, leg: Leg): Change | undefined {
  const checkedAt = Date.now()
  const status = disruption(segment, from, to, leg.start, leg.end)
  if (status) return { index, checkedAt, status }
  const start = confirmed(from.departureTimestampReason, from.departure)
  const end = confirmed(to.arrivalTimestampReason, to.arrival)
  if (segment.realTime === false) return
  if (
    Number.isNaN(start) ||
    Number.isNaN(end) ||
    (start !== undefined && end !== undefined && start > end)
  )
    return { index, checkedAt, status: 'unknown' }
  // A time prediction can be for a different endpoint. Compare boarding tracks
  // from the very same stop, and never infer a time from a changed platform.
  const scheduled = platformName(from.scheduledTrack)
  const track = platformName(from.track)
  const platform = scheduled && track && (scheduled !== track || start !== undefined) ? track : undefined
  if (start === undefined && end === undefined && !platform) return
  return {
    index,
    checkedAt,
    status: 'updated',
    start,
    end,
    ...(platform && { platform }),
    ...(scheduled &&
      (leg.platformSource === 'unverified' || !leg.platform) && { scheduledPlatform: scheduled }),
  }
}

// MOTIS positions walking legs against the routing times, including propagated
// delays. The snapshot uses scheduled vehicle times. Shift only contiguous walks
// attached to an observed routing boundary and preserve their original duration.
// Never move a train/bus, erase a transfer gap, or treat a derived time as live.
function scheduledWalks(legs: Leg[], raw: Segment[]) {
  for (let first = 0; first < legs.length;) {
    if (legs[first].mode !== 'walk') {
      first++
      continue
    }
    let after = first + 1
    while (after < legs.length && legs[after].mode === 'walk') after++
    const before = first - 1
    let offset = 0
    if (before >= 0 && legs[first].start === timestamp(raw[before].endTime))
      offset = legs[before].end - legs[first].start
    else if (
      before < 0 &&
      after < legs.length &&
      legs[after - 1].end === timestamp(raw[after].startTime)
    )
      offset = legs[after].start - legs[after - 1].end
    for (let n = first; n < after; n++) {
      legs[n].start += offset
      legs[n].end += offset
    }
    first = after
  }
}

function snapshot(
  itinerary: Itinerary,
  from: Point,
  to: Point,
  directOnly: boolean,
): Result | undefined {
  if (!Array.isArray(itinerary?.legs)) return
  const legs: Leg[] = []
  const changes: Change[] = []
  for (const [index, raw] of itinerary.legs.entries()) {
    if (typeof raw?.mode !== 'string' || !Object.hasOwn(modes, raw.mode)) return
    const mode = modes[raw.mode]
    const labels = [raw.routeShortName, raw.routeLongName, raw.displayName, raw.headsign, raw.tripId]
    if (labels.some((value) => value !== undefined && typeof value !== 'string')) return
    if (raw.distance !== undefined && (!Number.isFinite(raw.distance) || raw.distance < 0)) return
    // Coordinate doors are renamed from confirmed inputs below. Actual boarding,
    // alighting and intermediate stations must be usable before reaching the UI.
    if (
      !validPlace(raw.from, mode === 'walk' && index === 0) ||
      !validPlace(raw.to, mode === 'walk' && index === itinerary.legs.length - 1)
    )
      return
    const via = raw.intermediateStops ?? []
    if (!Array.isArray(via) || !via.every((p) => validPlace(p))) return
    const start = timestamp(raw.scheduledStartTime ?? raw.startTime)
    const end = timestamp(raw.scheduledEndTime ?? raw.endTime)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return
    const stops = via.filter((p) => !p.cancelled).map(station)
    const scheduled = platformName(raw.from.scheduledTrack)
    const platform = scheduled ?? platformName(raw.from.track)
    const leg: Leg = {
      mode,
      start,
      end,
      tripId: raw.tripId,
      stops,
      path: geometry(raw, stops),
      from: station(raw.from),
      to: station(raw.to),
      distance: raw.distance ?? 0,
      route: raw.routeShortName || raw.routeLongName || raw.displayName || '',
      direction: raw.headsign || '',
      ...(mode !== 'walk' &&
        platform && {
          platform,
          platformSource: scheduled ? 'scheduled' : 'unverified',
        }),
    }
    if (mode !== 'walk') {
      // MOTIS should join stay-seated legs. A split continuation cannot be counted as a transfer.
      if (raw.interlineWithPreviousLeg) return
      const update = change(index, raw, raw.from, raw.to, leg)
      if (update && update.status !== 'updated') return
      if (update && leg.tripId && leg.from.id && leg.to.id) changes.push(update)
    }
    legs.push(leg)
  }
  const rides = legs.filter((leg) => leg.mode !== 'walk').length
  if (!rides || (directOnly && rides !== 1)) return
  // Local filters reuse normal results. All modes must agree on the number of changes.
  if (itinerary.transfers !== undefined && itinerary.transfers !== rides - 1) return
  scheduledWalks(legs, itinerary.legs)
  // MOTIS calls coordinate endpoints START/END. Retain the address confirmed by the rider.
  if (legs[0].mode === 'walk') legs[0].from = { ...from }
  const last = legs[legs.length - 1]
  if (last.mode === 'walk') last.to = { ...to }
  // Local-network previews may be outside a secure context, where randomUUID is unavailable.
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  return {
    journey: { id, savedAt: Date.now(), source: 'live', timeBasis: 'schedule-v1', from, to, legs },
    changes,
  }
}

export function requestPlan<T>(
  from: Point,
  to: Point,
  params: Record<string, string>,
  signal?: AbortSignal,
) {
  if (!from || !to || !inRegion(from) || !inRegion(to))
    throw new Error(
      tr('Choose a start and destination in Greater Melbourne.', '请使用墨尔本及周边的起点和终点'),
    )
  const coordinate = (p: Point) => p.lat.toFixed(6) + ',' + p.lon.toFixed(6)
  return get<T>('v6/plan', { fromPlace: coordinate(from), toPlace: coordinate(to), ...params }, signal)
}

export async function plan(
  from: Point,
  to: Point,
  signal?: AbortSignal,
  directOnly = false,
  transitModes?: 'TRAM',
): Promise<Result[]> {
  const response = await requestPlan<{ itineraries: Itinerary[] }>(
    from,
    to,
    {
      transitModes: transitModes ?? 'RAIL,SUBURBAN,SUBWAY,REGIONAL_RAIL,TRAM,BUS',
      // directModes controls door-to-door travel without transit. Keep access/egress walks.
      directModes: '',
      joinInterlinedLegs: 'true',
      ...(directOnly ? { maxTransfers: '0' } : {}),
      timetableView: 'true',
      numItineraries: '4',
      maxItineraries: '6',
      detailedLegs: 'true',
      detailedTransfers: 'true',
    },
    signal,
  )
  if (!Array.isArray(response?.itineraries))
    throw new Error(tr('Invalid route data. Try again.', '路线数据格式有误，请稍后重试'))
  const results: { result: Result; arrival: number }[] = []
  for (const itinerary of response.itineraries) {
    const result = snapshot(itinerary, from, to, directOnly)
    if (!result) continue
    const arrival = timestamp(itinerary.legs.at(-1)!.endTime)
    if (Number.isFinite(arrival)) results.push({ result, arrival })
  }
  return results.sort((a, b) => a.arrival - b.arrival).map((r) => r.result)
}

function match(itinerary: Itinerary, leg: Leg, index: number): Change | undefined {
  const unknown: Change = { index, checkedAt: Date.now(), status: 'unknown' }
  if (!Array.isArray(itinerary?.legs) || !leg.from.id || !leg.to.id) return unknown
  const segments = itinerary.legs.filter(
    (s) => s?.tripId === leg.tripId && typeof s.mode === 'string' && modes[s.mode] === leg.mode,
  )
  if (segments.length !== 1) return unknown
  const segment = segments[0]
  // A trip response covers the entire service, not just the passenger's two stops.
  // Compare scheduled instants, not predicted ones; loop routes can visit a stop twice.
  const via = segment.intermediateStops ?? []
  if (!Array.isArray(via)) return unknown
  const stops = [segment.from, ...via, segment.to]
  const from = stops.filter(
    (p) => p?.stopId === leg.from.id && timestamp(p.scheduledDeparture ?? '') === leg.start,
  )
  const to = stops.filter(
    (p) => p?.stopId === leg.to.id && timestamp(p.scheduledArrival ?? '') === leg.end,
  )
  if (from.length !== 1 || to.length !== 1 || stops.indexOf(from[0]) >= stops.indexOf(to[0]))
    return unknown
  return change(index, segment, from[0], to[0], leg)
}

export async function refresh(journey: Journey, signal?: AbortSignal): Promise<Change[]> {
  if (journey.source !== 'live') return []
  // A single user action reads each distinct trip once. Never run a new directions query.
  const trips = new Map<string, Promise<Itinerary>>()
  const rides = journey.legs.flatMap((leg, index) => (leg.mode === 'walk' ? [] : [{ leg, index }]))
  const requests = rides.map(async ({ leg, index }): Promise<Change | undefined> => {
    if (!leg.tripId || !leg.from.id || !leg.to.id)
      return { index, status: 'unknown', checkedAt: Date.now() }
    const request =
      trips.get(leg.tripId) ??
      get<Itinerary>(
        'v6/trip',
        {
          tripId: leg.tripId,
          detailedLegs: 'false',
        },
        signal,
      )
    trips.set(leg.tripId, request)
    return match(await request, leg, index)
  })
  const responses = await Promise.allSettled(requests)
  signal?.throwIfAborted()
  const first = responses[0]
  if (first?.status === 'rejected' && responses.every((r) => r.status === 'rejected')) throw first.reason
  const changes: Change[] = []
  for (const [i, response] of responses.entries()) {
    if (response.status === 'rejected') {
      changes.push({ index: rides[i].index, status: 'unknown', checkedAt: Date.now() })
    } else if (response.value) changes.push(response.value)
  }
  return changes
}

// Confirm one station. Do not send the destination or position, expand
// to similarly named stops, or turn this into an automatic polling loop.
export async function stopBoard(stopId: string, signal: AbortSignal) {
  if (!stopId.trim() || stopId.length > 360 || stopId.startsWith('demo-'))
    throw new Error(tr('Check the stop sign before you board.', '请先核对站牌。'))
  const value = await get<unknown>(
    'v6/stoptimes',
    {
      // MOTIS 2.11's zero-radius spatial search can omit child platforms.
      // When radius is absent it includes this exact stop ID in addition to the root.
      stopId,
      exactRadius: 'true',
      arriveBy: 'false',
      fetchStops: 'true',
      window: '900',
      withAlerts: 'true',
      realtimeMode: 'REALTIME',
    },
    signal,
  )
  return { value, checkedAt: Date.now() }
}
