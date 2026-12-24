import type { Journey, Point } from './types.ts'

function samePoint(a: Point, b: Point): boolean {
  // Compare the selected coordinates, before API rounding or any display-name changes.
  return (
    Number.isFinite(a.lat) &&
    Number.isFinite(a.lon) &&
    a.lat === b.lat &&
    a.lon === b.lon &&
    (a.id === undefined || b.id === undefined || a.id === b.id)
  )
}

function sameId(a?: string, b?: string): boolean {
  // Keep the complete feed/service identifier opaque, including any date prefix.
  if (typeof a !== 'string' || a !== b) return false
  return !/^(unknown|null|undefined)?$/i.test(a.trim())
}

/**
 * Match a repeated live search to an immutable preview. Requiring the same leg
 * layout also keeps every index in a new Change[] valid on the saved journey.
 */
export function sameService(a: Journey, b: Journey): boolean {
  if (a.source !== 'live' || b.source !== 'live') return false
  if (!samePoint(a.from, b.from) || !samePoint(a.to, b.to)) return false
  if (a.legs.length !== b.legs.length) return false

  let hasRide = false
  for (const [index, leg] of a.legs.entries()) {
    const other = b.legs[index]
    if (leg.mode !== other.mode || !samePoint(leg.from, other.from) || !samePoint(leg.to, other.to))
      return false

    // The same footpath may start later if the rider waits or repeats a search.
    if (leg.mode === 'walk') {
      if (leg.distance !== other.distance) return false
      continue
    }
    hasRide = true
    if (
      !sameId(leg.tripId, other.tripId) ||
      !sameId(leg.from.id, other.from.id) ||
      !sameId(leg.to.id, other.to.id) ||
      !Number.isSafeInteger(leg.start) ||
      !Number.isSafeInteger(leg.end) ||
      leg.start > leg.end ||
      leg.start !== other.start ||
      leg.end !== other.end ||
      leg.route !== other.route ||
      leg.direction !== other.direction ||
      leg.platform !== other.platform ||
      leg.stops.length !== other.stops.length ||
      !leg.stops.every((stop, i) => samePoint(stop, other.stops[i]))
    )
      return false
  }
  return hasRide
}
