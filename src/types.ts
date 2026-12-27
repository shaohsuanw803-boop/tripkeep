export type Point = { name: string; lat: number; lon: number; id?: string; detail?: string }
export type Mode = 'walk' | 'tram' | 'bus' | 'train'
/** Times are epoch milliseconds. path contains [longitude, latitude]. */
export type Leg = {
  mode: Mode
  from: Point
  to: Point
  start: number
  end: number
  route: string
  direction: string
  tripId?: string
  distance: number
  path: [number, number][]
  stops: Point[]
  /** Scheduled boarding platform, or a display-only record if the source is unverified. */
  platform?: string
  platformSource?: 'scheduled' | 'unverified'
}
export type Journey = {
  id: string
  from: Point
  to: Point
  legs: Leg[]
  savedAt: number
  source: 'demo' | 'live'
  timeBasis?: 'schedule-v1'
  /** A separately saved onward trip keeps a local return link only. */
  replaces?: string
}
export type Observation = {
  index: number
  status: 'updated' | 'cancelled' | 'skipped' | 'unknown'
  start?: number
  end?: number
  /** A dated boarding-platform report is independent of time forecasts. */
  platform?: string
  scheduledPlatform?: string
  checkedAt: number
}
export type Change = Observation & {
  /** Dated evidence is used only to ask whether a rider is still waiting, never as a forecast. */
  lastDeparture?: { start: number; checkedAt: number }
  origin?: 'victoria'
  previous?: Observation
  /** A later time prediction without a track must not refresh an earlier track's timestamp. */
  lastPlatform?: { platform: string; checkedAt: number; scheduledPlatform?: string }
}
export type Result = {
  journey: Journey
  changes: Change[]
  /** A completed refresh may yield timetable only. Separate from the original snapshot. */
  checkedAt?: number
}
