import bindings, { type transit_realtime as G } from 'gtfs-realtime-bindings'
import type { Change } from '../src/types.ts'
import { decodeVicRide, type VicFeed as Feed } from '../src/serviceIdentity.ts'

const fields = ['index', 'mode', 'tripId', 'fromId', 'toId', 'start', 'end']
const base = 'https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime/v1/'
const minute = 60_000
const sourceAge = 90_000
const maxBytes = 8 * 1024 * 1024
const { FeedMessage, FeedHeader, TripDescriptor, TripUpdate } = bindings.transit_realtime
const trips = TripDescriptor.ScheduleRelationship
const stops = TripUpdate.StopTimeUpdate.ScheduleRelationship
const { NONE, REGULAR } = TripUpdate.StopTimeUpdate.StopTimeProperties.DropOffPickupType

function record(value: unknown, allowed: string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return (
    (proto === null || proto === Object.prototype) &&
    Reflect.ownKeys(value).every(
      (k) =>
        typeof k === 'string' &&
        allowed.includes(k) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, k)!, 'value'),
    )
  )
}

export function parseRide(input: unknown) {
  if (!record(input, fields)) return
  const { index } = input
  if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index > 255) return
  const ride = decodeVicRide(input)
  if (ride) return { index, ...ride }
}

type Ride = NonNullable<ReturnType<typeof parseRide>>
type Stop = G.TripUpdate.IStopTimeUpdate
type Event = G.TripUpdate.IStopTimeEvent

function batch(body: unknown) {
  if (
    !record(body, ['rides']) ||
    !Array.isArray(body.rides) ||
    !body.rides.length ||
    body.rides.length > 8
  )
    throw new Error('无效的车次请求')
  const rides: Ride[] = []
  for (const candidate of body.rides) {
    // An unsupported feed must not defeat a valid leg in the same journey.
    if (!record(candidate, fields)) throw new Error('无效的车次请求')
    const ride = parseRide(candidate)
    if (!ride) continue
    if (rides.some((r) => r.index === ride.index)) throw new Error('无效的车次请求')
    rides.push(ride)
  }
  return rides
}

function sameInstance(trip: G.ITripDescriptor, ride: Ride) {
  if (trip.tripId !== ride.tripId || trip.startDate !== ride.startDate) return false
  if (!Object.hasOwn(trip, 'startTime')) return true
  const time = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/u.exec(trip.startTime ?? '')
  return !!time && ride.startTime === time[1].padStart(2, '0') + ':' + time[2]
}

// Fields on protobufjs prototypes have default values even when not supplied.
// Read provided instants only. Never treat a missing timestamp as a new update.
function epoch(value: unknown) {
  const seconds = Number(value)
  return seconds > 0 && Number.isSafeInteger(seconds) && Number.isSafeInteger(seconds * 1000)
    ? seconds * 1000
    : NaN
}
function fresh(at: number, now: number) {
  return at <= now && now - at <= sourceAge
}

function estimate(event: Event | undefined | null, planned: number) {
  if (!event) return
  if (
    Object.hasOwn(event, 'scheduledTime') &&
    !(Math.abs(epoch(event.scheduledTime) - planned) < minute)
  )
    return NaN
  const instant = Object.hasOwn(event, 'time')
    ? epoch(event.time)
    : Object.hasOwn(event, 'delay')
      ? planned + Number(event.delay) * 1000
      : NaN
  // Match the six-hour plausibility guard used by the browser.
  return Math.abs(instant - planned) <= 6 * 60 * minute ? instant : NaN
}

function reversed(row: Stop | undefined) {
  return !!(
    row?.arrival &&
    row.departure &&
    Object.hasOwn(row.arrival, 'time') &&
    Object.hasOwn(row.departure, 'time') &&
    !(epoch(row.arrival.time) <= epoch(row.departure.time))
  )
}

function readStops(ride: Ride, updates: Stop[], checkedAt: number): Change | undefined {
  const { index, fromId, toId } = ride
  const unknown: Change = { index, checkedAt, status: 'unknown' }
  let from: Stop | undefined,
    to: Stop | undefined,
    sequence = -1
  for (const row of updates) {
    if (Object.hasOwn(row, 'stopSequence')) {
      const next = row.stopSequence
      if (next == null || next <= sequence) return unknown
      sequence = next
    }
    const replacement = row.stopTimeProperties?.assignedStopId
    if (
      replacement &&
      replacement !== row.stopId &&
      (!row.stopId || [row.stopId, replacement].some((id) => id === fromId || id === toId))
    )
      return unknown
    if (row.stopId === fromId) {
      if (from || to) return unknown
      from = row
    }
    if (row.stopId === toId) {
      if (to) return unknown
      to = row
    }
  }
  if (!from && !to) return
  const pickup = from?.stopTimeProperties?.pickupType ?? REGULAR
  const dropoff = to?.stopTimeProperties?.dropOffType ?? REGULAR
  if (
    from?.scheduleRelationship === stops.SKIPPED ||
    to?.scheduleRelationship === stops.SKIPPED ||
    pickup === NONE ||
    dropoff === NONE
  )
    return { index, checkedAt, status: 'skipped' }
  if (pickup !== REGULAR || dropoff !== REGULAR || reversed(from) || reversed(to)) return unknown
  if (from && from.scheduleRelationship !== stops.SCHEDULED) return unknown
  if (to && to.scheduleRelationship !== stops.SCHEDULED) {
    if (to.scheduleRelationship !== stops.NO_DATA || to.arrival || to.departure) return unknown
    to = undefined
  }
  // Tram updates often cover just the next few stops. Never propagate a
  // departure delay to a missing alighting event or infer a vehicle location.
  const start = estimate(from?.departure, ride.start)
  const end = estimate(to?.arrival, ride.end)
  if (
    Number.isNaN(start) ||
    Number.isNaN(end) ||
    (start !== undefined && end !== undefined && start >= end)
  )
    return unknown
  if (start === undefined && end === undefined) return unknown
  return {
    index,
    checkedAt,
    status: 'updated',
    ...(start !== undefined && { start }),
    ...(end !== undefined && { end }),
  }
}

function observation(ride: Ride, msg: G.FeedMessage, now: number): Change | undefined {
  const at = epoch(msg.header.timestamp)
  if (!fresh(at, now)) return
  let item: G.ITripUpdate | undefined
  let checkedAt = at
  let ambiguous = false
  for (const entity of msg.entity) {
    const update = entity.tripUpdate
    if (!update?.trip || entity.isDeleted || !sameInstance(update.trip, ride)) continue
    const observed = Object.hasOwn(update, 'timestamp') ? epoch(update.timestamp) : at
    if (!fresh(observed, now) || observed > at) return
    if (item) ambiguous = true
    checkedAt = Math.min(checkedAt, observed)
    item = update
  }
  if (!item) return
  if (ambiguous) return { index: ride.index, checkedAt, status: 'unknown' }
  if (item.trip.scheduleRelationship === trips.CANCELED)
    return { index: ride.index, checkedAt, status: 'cancelled' }
  if (item.trip.scheduleRelationship !== trips.SCHEDULED || item.trip.modifiedTrip) return
  return readStops(ride, item.stopTimeUpdate ?? [], checkedAt)
}

export class VictoriaUnavailable extends Error {
  readonly retryAfter?: number
  constructor(retryAfter?: number) {
    super('实时车况暂时不可用')
    this.retryAfter = retryAfter
  }
}

export type VictoriaWatch = (
  body: unknown,
  signal: AbortSignal,
  onPollAfter?: (seconds: number) => void,
) => Promise<Change[]>

async function decode(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader()
  if (!reader) throw new VictoriaUnavailable()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    if (Number(response.headers.get('content-length')) > maxBytes) throw new VictoriaUnavailable()
    while (true) {
      const chunk = await reader.read()
      signal.throwIfAborted()
      if (chunk.done) break
      size += chunk.value.length
      if (size > maxBytes) throw new VictoriaUnavailable()
      parts.push(chunk.value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  const msg = FeedMessage.decode(Buffer.concat(parts, size))
  if (
    msg.header.gtfsRealtimeVersion !== '2.0' ||
    msg.header.incrementality !== FeedHeader.Incrementality.FULL_DATASET
  )
    throw new VictoriaUnavailable()
  return msg
}

type Entry = {
  controller: AbortController
  readers: number
  pending: boolean
  next: number
  promise?: Promise<G.FeedMessage>
  snapshot?: G.FeedMessage
}

// One short-lived, shared snapshot per mode. No passenger data, query string,
// credentials from the caller, vehicle positions or route-planner requests.
export function createVictoria(key: string, send: typeof fetch = fetch, clock: () => number = Date.now) {
  if (typeof key !== 'string' || !/^[!-~]{1,512}$/u.test(key)) throw new Error('实时车况配置无效')
  const cache = new Map<Feed, Entry>()

  async function load(feed: Feed, entry: Entry) {
    const signal = AbortSignal.any([AbortSignal.timeout(10_000), entry.controller.signal])
    try {
      const response = await send(base + feed + '/trip-updates', {
        method: 'GET',
        headers: { KeyID: key },
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal,
      })
      signal.throwIfAborted()
      if (!response.ok) {
        const now = clock()
        const after = response.headers.get('Retry-After')?.trim()
        const retry = after && (/^\d+$/u.test(after) ? now + Number(after) * 1000 : Date.parse(after))
        const authDenied = response.status === 401 || response.status === 403
        const wait = authDenied ? 15 : response.status === 429 ? 2 : 1
        entry.next = Math.max(
          entry.next,
          now + wait * minute,
          retry && Number.isSafeInteger(retry) ? retry : 0,
        )
        await response.body?.cancel().catch(() => {})
        throw new VictoriaUnavailable()
      }
      entry.snapshot = await decode(response, signal)
      return entry.snapshot
    } catch {
      throw new VictoriaUnavailable()
    } finally {
      entry.pending = false
    }
  }
  async function read(feed: Feed, signal: AbortSignal) {
    const now = clock()
    let entry = cache.get(feed)
    if (!entry || (!entry.pending && now >= entry.next)) {
      entry = { controller: new AbortController(), readers: 0, pending: true, next: now + minute }
      cache.set(feed, entry)
    }
    const payload = (entry.promise ??= load(feed, entry))
    entry.readers++
    let abort!: () => void
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(new VictoriaUnavailable())
      signal.addEventListener('abort', abort, { once: true })
    })
    try {
      return await Promise.race([payload, cancelled])
    } finally {
      signal.removeEventListener('abort', abort)
      if (--entry.readers === 0 && entry.pending) entry.controller.abort()
    }
  }
  const watch: VictoriaWatch = async (body, signal, onPollAfter) => {
    signal.throwIfAborted()
    const rides = batch(body)
    const sources = [...new Set(rides.map((r) => r.feed))]
    if (!sources.length) return []
    await Promise.allSettled(sources.map((feed) => read(feed, signal)))
    signal.throwIfAborted()
    const now = clock()
    // Another reader can refresh one feed while we wait on a slower mode.
    // Take both the data and the retry time from the same generation of each feed.
    const entries = sources.map((feed) => cache.get(feed)!)
    const next = Math.min(...entries.map((entry) => (entry.pending ? now : entry.next)))
    const seconds = Math.max(1, Math.ceil((next - now) / 1000))
    if (!entries.some((entry) => entry.snapshot)) throw new VictoriaUnavailable(seconds)
    onPollAfter?.(seconds)
    const changes: Change[] = []
    for (const ride of rides) {
      const { snapshot } = entries[sources.indexOf(ride.feed)]
      if (!snapshot) continue
      const change = observation(ride, snapshot, now)
      if (change) changes.push(change)
    }
    return changes
  }
  // Reuse this feed on the first journey check. Only an aggregate and a clock
  // leave the server. An old feed can confirm access but cannot confirm a tram.
  async function probe(signal: AbortSignal) {
    signal.throwIfAborted()
    const msg = await read('tram', signal)
    const at = epoch(msg.header.timestamp)
    if (!Number.isFinite(at) || at <= 0) throw new VictoriaUnavailable()
    const count = msg.entity.filter((e) => !e.isDeleted && e.tripUpdate?.trip?.tripId).length
    return { at, count, fresh: fresh(at, clock()) }
  }
  return Object.assign(watch, { probe })
}
