// MOTIS tag_lookup.cc reserves the first three underscores in trip IDs,
// and just the first one in stop IDs. The remainder is the original GTFS ID.
// Keep this parser independent of both the browser and the protobuf transport.
export type VicFeed = 'tram' | 'metro' | 'bus' | 'vline'
type VicRide = {
  mode: string
  tripId: string
  fromId: string
  toId: string
  start: number
  end: number
}

// Source names from public-transport/transitous/feeds/au-vic.json.
const sources = new Map<string, { mode: 'tram' | 'train' | 'bus'; feed: VicFeed }>([
  ['au-vic-Transport-Victoria-metro-trams', { mode: 'tram', feed: 'tram' }],
  ['au-vic-Transport-Victoria-metro-trains', { mode: 'train', feed: 'metro' }],
  ['au-vic-Transport-Victoria-myki-buses', { mode: 'bus', feed: 'bus' }],
  ['au-vic-Transport-Victoria-regional-trains', { mode: 'train', feed: 'vline' }],
])
const minute = 60_000
const melbourneHour = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Melbourne',
  hour: '2-digit',
  hourCycle: 'h23',
})

function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 512 &&
    !/[\s\p{Cc}\p{Cf}]|^(?:null|unknown|undefined|-)$/iu.test(value)
  )
}

// GTFS service time is elapsed time from local noon minus twelve hours.
// 02:00 UTC in Victoria is local noon or 13:00 on that date, after any DST
// transition. Keep extended hours (e.g. 25:10) on their original service day.
function serviceInstant(date: string, time: string) {
  const utc = Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6))
  if (new Date(utc).toISOString().slice(0, 10).replaceAll('-', '') !== date) return
  const offset = Number(melbourneHour.format(utc + 120 * minute)) - 2
  return utc + ((+time.slice(0, 2) - offset) * 60 + +time.slice(3)) * minute
}

export function decodeVicRide(ride: Record<string, unknown>) {
  if (!ride || typeof ride !== 'object' || Array.isArray(ride)) return
  const { mode, tripId, fromId, toId, start, end } = ride
  if (
    typeof start !== 'number' ||
    typeof end !== 'number' ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start <= 0 ||
    end <= start ||
    !identifier(tripId) ||
    !identifier(fromId) ||
    !identifier(toId) ||
    fromId === toId
  )
    return
  const match = /^(\d{8})_(\d{2}:[0-5]\d)_([^_]+)_(.+)$/u.exec(tripId)
  if (!match) return
  const [, startDate, startTime, tag, id] = match
  const source = sources.get(tag)
  if (!source || mode !== source.mode || !identifier(id)) return
  const prefix = tag + '_'
  if (!fromId.startsWith(prefix) || !toId.startsWith(prefix)) return
  const from = fromId.slice(prefix.length)
  const to = toId.slice(prefix.length)
  if (!identifier(from) || !identifier(to)) return
  const first = serviceInstant(startDate, startTime)
  // A boarding may be downstream of the trip's first stop. Reject service-day
  // collisions and retain the one-minute tolerance of the routing timetable.
  if (first === undefined || start < first - minute || end > first + 1440 * minute) return
  return {
    mode: source.mode,
    feed: source.feed,
    tripId: id,
    fromId: from,
    toId: to,
    start,
    end,
    startDate,
    startTime,
  }
}

/** Pass scheduled boarding and alighting instants in Unix milliseconds. */
export function validVicRide(ride: VicRide): boolean {
  return decodeVicRide(ride) !== undefined
}
