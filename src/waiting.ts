import { tr } from './language.ts'
import * as v from 'valibot'
import { ENTRY_MIN } from './risk.ts'
import { platformInfo } from './platform.ts'
import { FRESH_MS, isFresh, walkingPlan } from './utils.ts'
import { demoResults } from './demo.ts'
import { modes } from './api.ts'
import type { Change, Journey, Leg, Result, Point } from './types.ts'
import { waitingMatch, type WaitingRequest } from './waitingIntent.ts'
import { validVicRide } from './serviceIdentity.ts'
import { signNumber } from './stopNames.ts'

const minute = 60_000
const id = v.pipe(
  v.string(),
  v.nonEmpty(),
  v.maxLength(360),
  v.check((s) => s.trim() === s && !/^(?:null|unknown|undefined|-)$|[\p{Cc}\p{Cf}]/iu.test(s)),
)
const instant = v.pipe(v.string(), v.isoTimestamp(), v.transform(Date.parse), v.finite())
const opt = v.optional
const place = v.object({
  stopId: id,
  name: id,
  lat: v.pipe(v.number(), v.minValue(-90), v.maxValue(90)),
  lon: v.pipe(v.number(), v.minValue(-180), v.maxValue(180)),
  track: opt(v.string()),
  scheduledTrack: opt(v.string()),
  stopCode: opt(v.string()),
  cancelled: opt(v.boolean()),
  pickupType: opt(v.string()),
  dropoffType: opt(v.string()),
  alerts: opt(v.array(v.unknown())),
  scheduledDeparture: opt(instant),
  departure: opt(instant),
  departureTimestampReason: opt(v.string()),
  scheduledArrival: opt(instant),
  arrival: opt(instant),
  arrivalTimestampReason: opt(v.string()),
})
const event = v.object({
  tripId: id,
  mode: id,
  routeShortName: v.string(),
  routeLongName: opt(v.string()),
  headsign: id,
  realTime: v.boolean(),
  place,
  tripCancelled: v.literal(false),
  cancelled: v.literal(false),
  pickupDropoffType: v.literal('NORMAL'),
  nextStops: v.pipe(v.array(place), v.minLength(1), v.maxLength(500)),
  alerts: opt(v.array(v.unknown())),
  reservation: v.literal('NONE'),
  loopedCalendarSince: opt(v.never()),
})
type Event = v.InferOutput<typeof event>
type Stop = v.InferOutput<typeof place>
export type Board = { checkedAt: number; events: Event[]; official?: Map<string, Change> }
export type Alternative = {
  ride: Leg
  index: number
  originalId: string
  checkedAt: number
  departure?: number
  arrival?: number
  originalDeparture?: number
  originalArrival?: number
  ahead?: number
  walk?: number
  last: boolean
  generalNotice?: boolean
  verifiedAt?: number
  stopCountKnown?: boolean
}
export function readBoard(value: unknown, checkedAt: number): Board {
  const rows = v.safeParse(
    v.object({ stopTimes: v.pipe(v.array(v.unknown()), v.maxLength(900)) }),
    value,
  )
  if (!rows.success)
    throw new Error(
      tr('Stop information incomplete. Check the display.', '站牌数据不完整，请核对现场显示。'),
    )
  // A duplicated trip can be a circuit or a contradictory update. Neither is
  // evidence of which vehicle the passenger is looking at.
  const byId = new Map<string, Event | undefined>()
  for (const raw of rows.output.stopTimes) {
    const key = v.safeParse(v.object({ tripId: id }), raw)
    if (!key.success) continue
    const k = key.output.tripId
    const r = v.safeParse(event, raw)
    byId.set(k, byId.has(k) || !r.success ? undefined : r.output)
  }
  return { checkedAt, events: [...byId.values()].filter((r): r is Event => !!r) }
}
const quiet = (a?: unknown[]) =>
  !a?.length || a.every((x) => !!x && typeof x === 'object' && 'effect' in x && x.effect === 'NO_EFFECT')
const point = (s: Stop): Point => ({
  name: s.name,
  lat: s.lat,
  lon: s.lon,
  id: s.stopId,
  detail: s.stopCode,
})
function timestamp(real: boolean, actual?: number, scheduled?: number, reason?: string) {
  if (scheduled === undefined || !Number.isSafeInteger(scheduled)) return
  if (reason === 'PREDICTED')
    return real && actual !== undefined ? { value: actual, predicted: actual } : undefined
  if (reason === 'NO_RT_DATA' || reason === undefined || reason === 'PROPAGATED')
    return { value: scheduled, predicted: undefined }
  // OBSERVED departures are past events. INCONSISTENT_RT is never advice.
}
// MOTIS also attaches broad notices (e.g. holiday timetables) to stops.
// An active unspecified notice is information only. It cannot authorize
// a switch. Trip alerts and service restrictions still take precedence.
const alert = v.object({
  effect: v.string(),
  impactPeriod: opt(v.array(v.object({ start: opt(instant), end: opt(instant) }))),
})
function stationNotice(raw: unknown[] | undefined, from: number, to: number) {
  if (!raw?.length) return false
  let general = false
  for (const item of raw) {
    const row = v.safeParse(alert, item)
    if (!row.success) return 'blocked'
    const { effect, impactPeriod } = row.output
    if (effect === 'NO_EFFECT') continue
    if (impactPeriod?.some(({ start, end }) => (start ?? -Infinity) >= (end ?? Infinity)))
      return 'blocked'
    if (
      impactPeriod?.length &&
      !impactPeriod.some(({ start, end }) => (start ?? -Infinity) <= to && (end ?? Infinity) > from)
    )
      continue
    if (effect !== 'UNKNOWN_EFFECT') return 'blocked'
    general = true
  }
  return general
}
function eventOnLeg(r: Event, l: Leg, now: number, update?: Change) {
  const a = r.place
  if (
    !Object.hasOwn(modes, r.mode) ||
    modes[r.mode] !== l.mode ||
    a.stopId !== l.from.id ||
    !l.to.id ||
    l.to.id === l.from.id ||
    a.cancelled ||
    (a.pickupType !== undefined && a.pickupType !== 'NORMAL') ||
    !quiet(r.alerts) ||
    (signNumber(a.name, l.mode) &&
      signNumber(l.from.name, l.mode) &&
      signNumber(a.name, l.mode) !== signNumber(l.from.name, l.mode)) ||
    (a.stopCode && l.from.detail && a.stopCode !== l.from.detail)
  )
    return
  const track = a.track?.trim() || a.scheduledTrack?.trim()
  if ((l.platform || track) && l.platform !== track) return
  if (
    (track && a.scheduledTrack && track !== a.scheduledTrack) ||
    l.platformSource === 'unverified' ||
    (l.mode === 'train' && !track)
  )
    return
  const dest = r.nextStops.filter((s) => s.stopId === l.to.id)
  if (dest.length !== 1) return
  const b = dest[0]
  const via = r.nextStops.slice(0, r.nextStops.indexOf(b))
  if (
    b.cancelled ||
    b.dropoffType !== 'NORMAL' ||
    (signNumber(b.name, l.mode) &&
      signNumber(l.to.name, l.mode) &&
      signNumber(b.name, l.mode) !== signNumber(l.to.name, l.mode)) ||
    via.some((p) => p.stopId === a.stopId || !quiet(p.alerts))
  )
    return
  if (b.track && b.scheduledTrack && b.track !== b.scheduledTrack) return
  if (l.to.detail && b.stopCode && l.to.detail !== b.stopCode) return
  let start = timestamp(r.realTime, a.departure, a.scheduledDeparture, a.departureTimestampReason)
  let end = timestamp(r.realTime, b.arrival, b.scheduledArrival, b.arrivalTimestampReason)
  let verifiedAt: number | undefined
  if (update && now >= update.checkedAt && now - update.checkedAt <= FRESH_MS) {
    if (update.status !== 'updated') return
    if (update.start !== undefined && start) {
      start = { value: update.start, predicted: update.start }
      verifiedAt = update.checkedAt
    }
    if (update.end !== undefined && end) {
      end = { value: update.end, predicted: update.end }
      verifiedAt = update.checkedAt
    }
  }
  if (
    !start ||
    !end ||
    a.scheduledDeparture! >= b.scheduledArrival! ||
    start.value <= now ||
    start.value > now + 15 * minute ||
    (end.predicted !== undefined && end.predicted <= start.value) ||
    (start.predicted === undefined &&
      a.departure !== undefined &&
      a.departure < now &&
      a.departureTimestampReason === 'PROPAGATED')
  )
    return
  if (
    [a.stopId, b.stopId, r.tripId].some((field) => field.includes('au-vic-Transport-Victoria-')) &&
    !validVicRide({
      mode: l.mode,
      tripId: r.tripId,
      fromId: a.stopId,
      toId: b.stopId,
      start: a.scheduledDeparture!,
      end: b.scheduledArrival!,
    })
  )
    return
  const notices = [
    stationNotice(a.alerts, now, start.value),
    stationNotice(b.alerts, start.value, end.value),
  ]
  if (notices.includes('blocked')) return
  const generalNotice = notices.includes(true)
  const route = (r.routeShortName || r.routeLongName)?.trim()
  if (!route || !v.is(id, route)) return
  const stops = via
    .filter((s) => !s.cancelled && (s.dropoffType === 'NORMAL' || s.pickupType === 'NORMAL'))
    .map(point)
  const stopCountKnown = via.every(
    (s) =>
      s.cancelled ||
      s.dropoffType === 'NORMAL' ||
      s.pickupType === 'NORMAL' ||
      (s.pickupType === 'NOT_ALLOWED' && s.dropoffType === 'NOT_ALLOWED'),
  )
  const ride: Leg = {
    from: l.from,
    to: l.to,
    mode: l.mode,
    route,
    tripId: r.tripId,
    direction: r.headsign,
    start: a.scheduledDeparture!,
    end: b.scheduledArrival!,
    platform: track,
    platformSource: track ? 'scheduled' : undefined,
    distance: 0,
    stops,
    path: [l.from, ...stops, l.to].map((s) => [s.lon, s.lat]),
  }
  return {
    ride,
    departure: start.predicted,
    arrival: end.predicted,
    generalNotice,
    verifiedAt,
    stopCountKnown,
  }
}

// Compact, matching stop-board vehicles only. The official feed bridge
// validates the service day and both stop IDs before any network request.
function matchesRequest(ride: Leg, request: WaitingRequest) {
  return (
    (!request.line || ride.route.toUpperCase() === request.line) &&
    (!request.direction || directionKey(ride.direction) === directionKey(request.direction))
  )
}
export function boardRides(board: Board, station: Leg, now: number, request: WaitingRequest = {}) {
  if (request.unclear || !waitingMatch(station, request)) return []
  return board.events
    .flatMap((r) => {
      const possibility = eventOnLeg(r, station, now)
      return possibility && matchesRequest(possibility.ride, request) ? [possibility.ride] : []
    })
    .slice(0, 8)
}
const directionKey = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
export function chooseAtStop(
  j: Journey,
  index: number,
  changes: Change[],
  board: Board,
  now: number,
  request: WaitingRequest,
): Alternative | undefined {
  const l = j.legs[index]
  if (
    !l ||
    l.mode === 'walk' ||
    !l.tripId ||
    request.unclear ||
    !Number.isFinite(now) ||
    !Number.isFinite(board.checkedAt) ||
    board.checkedAt > now ||
    now - board.checkedAt > FRESH_MS
  )
    return
  if (!waitingMatch(l, request)) return
  const change = changes.find((c) => c.index === index)
  const p = platformInfo(l, change, now)
  if (p.changed || (p.lastKnown && p.lastKnown !== l.platform) || p.unverified) return
  const options = board.events.flatMap((r) => eventOnLeg(r, l, now, board.official?.get(r.tripId)) ?? [])
  const original = options.find(
    (a) =>
      a.ride.tripId === l.tripId &&
      a.ride.route === l.route &&
      a.ride.start === l.start &&
      a.ride.end === l.end,
  )
  const last = !j.legs.slice(index + 1).some((x) => x.mode !== 'walk')
  const eligible = options.filter(
    ({ ride }) => ride.tripId !== l.tripId && matchesRequest(ride, request),
  )
  // A route number alone is insufficient when different destination signs are in the board.
  if (
    request.line &&
    !request.direction &&
    new Set(eligible.map((v) => directionKey(v.ride.direction))).size > 1
  )
    return
  const boardable = (v: (typeof eligible)[number]) =>
    !v.generalNotice &&
    !!v.departure &&
    v.departure - now >= minute * ENTRY_MIN &&
    v.departure < (v.arrival ?? v.ride.end)
  const pick = eligible.sort(
    (a, b) =>
      Number(!boardable(a)) - Number(!boardable(b)) ||
      Number(!a.departure) - Number(!b.departure) ||
      (a.arrival ?? a.ride.end) - (b.arrival ?? b.ride.end) ||
      (a.departure ?? a.ride.start) - (b.departure ?? b.ride.start),
  )[0]
  if (!pick) return
  const current =
    original &&
    original.departure &&
    (!change || change.status === 'updated') &&
    (!change || change.checkedAt <= board.checkedAt)
      ? original
      : undefined
  const delta =
    last &&
    !pick.generalNotice &&
    !current?.generalNotice &&
    current?.arrival &&
    pick.arrival &&
    pick.departure
      ? Math.trunc((current.arrival - pick.arrival) / minute)
      : undefined
  return {
    ...pick,
    originalId: j.id,
    index,
    checkedAt: board.checkedAt,
    last,
    originalDeparture: current?.departure,
    originalArrival: current?.arrival,
    ahead: delta,
    walk: last ? walkingPlan(j).tail : undefined,
  }
}
// Only the last vehicle plus the original final walk can become a new trip.
// Do not invent a connection or resume walking from the passenger's old origin.
export function canSwitch(a: Alternative, now: number) {
  return (
    a.last &&
    !a.generalNotice &&
    (a.verifiedAt === undefined || (a.verifiedAt <= now && now - a.verifiedAt <= FRESH_MS)) &&
    a.departure !== undefined &&
    Number.isFinite(now) &&
    a.checkedAt <= now &&
    now - a.checkedAt <= FRESH_MS &&
    a.departure - now >= minute * ENTRY_MIN &&
    a.departure < (a.arrival ?? a.ride.end)
  )
}
export function asRemaining(
  j: Journey,
  index: number,
  a: Alternative,
  now = a.checkedAt,
): Result | undefined {
  const l = j.legs[index],
    r = a.ride
  if (
    !canSwitch(a, now) ||
    a.index !== index ||
    a.originalId !== j.id ||
    !a.last ||
    !l ||
    !a.departure ||
    l.from.id !== r.from.id ||
    l.to.id !== r.to.id ||
    j.legs.slice(index + 1).some((leg) => leg.mode !== 'walk') ||
    a.departure >= (a.arrival ?? r.end)
  )
    return
  const move = r.end - l.end
  const tail = j.legs.slice(index + 1).map((w) => ({ ...w, start: w.start + move, end: w.end + move }))
  const journey: Journey = {
    id: j.source === 'demo' ? 'demo-board-' + r.tripId : crypto.randomUUID(),
    source: j.source,
    from: l.from,
    to: j.to,
    savedAt: a.checkedAt,
    legs: [r, ...tail],
    timeBasis: 'schedule-v1',
    replaces: j.id,
  }
  return {
    journey,
    changes: [
      { index: 0, status: 'updated', checkedAt: a.checkedAt, start: a.departure, end: a.arrival },
    ],
  }
}
export function pastDeparture(c?: Change) {
  const item = c?.status === 'unknown' ? c.previous : c
  return item?.status === 'updated' && item.start !== undefined
    ? { start: item.start, checkedAt: item.checkedAt }
    : c?.lastDeparture
}
export function boardHint(j: Journey, changes: Change[], now: number) {
  const eligible = j.legs.flatMap((l, index) => {
    if (l.mode === 'walk' || !l.from.id || !l.to.id || !l.tripId) return []
    const c = changes.find((x) => x.index === index)
    const last = c?.status === 'unknown' ? c.previous : c
    const fresh = c && isFresh(c, now)
    const broken = fresh && (c.status === 'cancelled' || c.status === 'skipped')
    // A prior boarding is no longer the obvious wait once the transfer starts.
    if (j.legs.slice(index + 1).some((x) => x.mode !== 'walk') && now >= (last?.end ?? l.end)) return []
    const forecast = pastDeparture(c)
    const due = forecast?.start ?? l.start
    // A timetable alone proves nothing. A real, once-current prediction can expire
    // without any revised service message even when the original trip was on time.
    if (
      !broken &&
      (!forecast ||
        !Number.isFinite(forecast.checkedAt) ||
        forecast.checkedAt >= due ||
        now - forecast.checkedAt <= FRESH_MS)
    )
      return []
    if (!Number.isFinite(due) || now - due > 15 * minute || now < due + (broken ? -10 * minute : minute))
      return []
    return [index]
  })
  // Do not guess which of two nearby connections the rider is waiting for.
  return eligible.length === 1 ? eligible[0] : undefined
}

// Explicit, fixed scenario. 3 and 72 share Swanston #8 → University #1.
// The next 72 is NOT a substitute for the 58 at Collins/William #4.
export function exampleBoard(j: Journey, index: number, now: number): Board {
  const l = j.legs[index],
    other = demoResults()[2].journey.legs[3]
  const rows = []
  if (
    j.source === 'demo' &&
    l?.route === '3' &&
    l.from.id === other.from.id &&
    l.to.id === other.to.id
  ) {
    const iso = (ms: number) => new Date(ms).toISOString()
    const stop = (p: Point) => ({
      ...p,
      stopId: p.id,
      dropoffType: 'NORMAL',
      pickupType: 'NORMAL',
      cancelled: false,
    })
    for (const ride of [l, other]) {
      const delay = ride === l ? 15 * minute : 0
      rows.push({
        mode: 'TRAM',
        tripId: ride.tripId,
        routeShortName: ride.route,
        headsign: ride.direction,
        realTime: true,
        cancelled: false,
        tripCancelled: false,
        pickupDropoffType: 'NORMAL',
        reservation: 'NONE',
        place: {
          ...stop(ride.from),
          track: '8',
          scheduledTrack: '8',
          departureTimestampReason: 'PREDICTED',
          departure: iso(ride.start + delay),
          scheduledDeparture: iso(ride.start),
        },
        nextStops: [
          ...ride.stops.map((s, i) => ({ ...stop(s), stopId: 'example-' + i })),
          {
            ...stop(ride.to),
            arrivalTimestampReason: 'PREDICTED',
            arrival: iso(ride.end + delay),
            scheduledArrival: iso(ride.end),
          },
        ],
      })
    }
  }
  return readBoard({ stopTimes: rows }, now)
}

// The timetable lookup confirms the stop order. A fresh official departure
// may complete a missing timestamp, never override a cancellation or conflict.
export function confirmedBoarding(
  trip: Change | undefined,
  report: Change | undefined,
  required: boolean,
): Change | undefined {
  if (trip && trip.status !== 'updated') return trip
  if (!report) return required ? undefined : trip
  if (report.status !== 'updated') return report
  if (
    trip &&
    ((trip.start !== undefined && report.start !== undefined && trip.start !== report.start) ||
      (trip.end !== undefined && report.end !== undefined && trip.end !== report.end))
  )
    return
  return {
    ...trip,
    index: 0,
    status: 'updated',
    origin: 'victoria',
    checkedAt: Math.min(report.checkedAt, trip?.checkedAt ?? Infinity),
    start: report.start ?? trip?.start,
    end: report.end ?? trip?.end,
  }
}
