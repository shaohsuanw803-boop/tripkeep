import { tr } from './language.ts'
import * as v from 'valibot'
import type { Library } from './store.ts'
import { text, number, epoch, point, path, journey, change } from './records.ts'
import { belongsHere } from './scope.ts'
import { samePoint } from './shortcuts.ts'
import { shouldClean, tripState, type Cleanup } from './retention.ts'
import { tolerances, type Preference } from './ranking.ts'
import type { RoadMode, RoadRoute } from './road.ts'
import type { Point, Result } from './types.ts'
import { day, time } from './utils.ts'

// Store only confirmed routing results. v.object drops fields outside this list
// (including utterances, typed aliases, query strings and personal walking speed).
const result = v.pipe(
  v.object({
    journey,
    checkedAt: v.optional(epoch),
    changes: v.array(change),
  }),
  v.check(
    ({ journey: j, changes }) =>
      belongsHere(j) &&
      j.legs.some((l) => l.mode !== 'walk') &&
      changes.every((c) => c.index < j.legs.length),
  ),
)
const roadMode = v.picklist(['car', 'walk'])
const transit = v.object({
  mode: v.literal('transit'),
  routes: v.pipe(v.array(result), v.nonEmpty()),
  preference: v.object({
    mode: v.picklist(['direct', 'early', 'fewer']),
    tolerance: v.picklist(tolerances),
  }),
  directBatch: v.boolean(),
})
const road = v.pipe(
  v.object({
    mode: roadMode,
    route: v.object({
      mode: roadMode,
      from: point,
      to: point,
      distance: v.pipe(number, v.gtValue(0)),
      duration: v.pipe(number, v.gtValue(0)),
      path: v.pipe(path, v.minLength(2)),
      streets: v.optional(v.array(text)),
    }),
  }),
  v.check((o) => o.mode === o.route.mode),
)
export type LookupDraft =
  | { mode: 'transit'; routes: Result[]; preference: Preference; directBatch: boolean }
  | { mode: RoadMode; route: RoadRoute }
const lookupSchema = v.union([transit, road])
export function decodeLookup(value: unknown): LookupDraft | undefined {
  const parsed = v.safeParse(lookupSchema, value)
  if (!parsed.success) return
  const data = parsed.output
  if (data.mode === 'transit') {
    const j = data.routes[0].journey
    if (
      !data.routes.every(
        (r) =>
          r.journey.source === j.source &&
          samePoint(r.journey.from, j.from) &&
          samePoint(r.journey.to, j.to),
      )
    )
      return
  }
  return data
}

// The small index is read on focus. Geometry and candidate stop lists load on an explicit open.
const row = v.object({
  id: v.pipe(text, v.startsWith('preview-')),
  mode: v.picklist(['transit', 'walk', 'car']),
  from: point,
  to: point,
  opened: epoch,
  lastArrival: epoch,
  viewOrder: number,
  dismissed: v.boolean(),
  // Corrections only. Geometry and station names stay in the full snapshot.
  revisions: v.optional(v.array(v.object({ id: text, checkedAt: epoch, changes: v.array(change) }))),
  detour: v.optional(text),
})
export type Lookup = v.InferOutput<typeof row>
export const limit = 5
export function decodeIndex(raw: unknown): Lookup[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, limit).flatMap((item) => {
    const parsed = v.safeParse(row, item)
    return parsed.success ? [parsed.output] : []
  })
}
export function endpoints(draft: LookupDraft) {
  const { from, to } = draft.mode === 'transit' ? draft.routes[0].journey : draft.route
  return { from, to }
}
export function describeLookup(
  id: string,
  draft: LookupDraft,
  opened: number,
  viewOrder: number,
  detour?: string,
): Lookup {
  const lastArrival =
    draft.mode === 'transit'
      ? Math.max(
          ...draft.routes.map((r) => tripState(r.journey, opened, undefined, r.changes).lastArrival),
        )
      : opened + draft.route.duration * 1000
  return {
    id,
    mode: draft.mode,
    opened,
    viewOrder,
    ...endpoints(draft),
    lastArrival,
    dismissed: false,
    detour,
  }
}
export function lookupExpired(row: Lookup, now: number, mode: Cleanup) {
  return shouldClean({ ...row, pinned: false, changes: [] }, now, mode)
}
export function sameLookup(a: Lookup, b: Lookup) {
  return a.mode === b.mode && a.detour === b.detour && samePoint(a.from, b.from) && samePoint(a.to, b.to)
}
// For history grouping only. This is not the identity check that authorises
// live forecasts. Ignore the response order, walking estimates and request IDs.
export function sameDepartures(a: Result[], b: Result[]) {
  const stop = (point: Point) => point.id || [point.lat, point.lon]
  const service = ({ journey }: Result) =>
    JSON.stringify(
      journey.legs
        .filter((leg) => leg.mode !== 'walk')
        .map((leg) => [
          leg.mode,
          leg.route,
          leg.tripId,
          leg.start,
          leg.end,
          stop(leg.from),
          stop(leg.to),
        ]),
    )
  const left = new Set(a.map(service)),
    right = new Set(b.map(service))
  return left.size === right.size && [...left].every((key) => right.has(key))
}
type History = Pick<Library, 'lookups' | 'history' | 'meta'>
export function headlineLookup(lib: History) {
  const latest = lib.lookups.find((item) => !item.detour)
  const lastTrip = lib.history[0]
  if (!latest || (lastTrip && latest.viewOrder <= (lib.meta[lastTrip.id]?.viewOrder ?? 0))) return
  return latest
}
export function recentAddresses(lib: History & Pick<Library, 'favorites'>, opposite?: Point) {
  const all = [
    ...lib.lookups,
    ...lib.history.map((j) => ({ from: j.from, to: j.to, viewOrder: lib.meta[j.id]?.viewOrder ?? 0 })),
  ]
  const found: Point[] = []
  for (const item of all.sort((a, b) => b.viewOrder - a.viewOrder)) {
    for (const p of [item.to, item.from]) {
      if (
        !p.name ||
        /^(我的位置|上次定位|当前位置|地图选点)|^-?\d+\.\d+,/.test(p.name) ||
        samePoint(p, opposite) ||
        lib.favorites.some((f) => samePoint(f.point, p)) ||
        found.some((o) => samePoint(o, p))
      )
        continue
      found.push(p)
    }
  }
  return found
}
export function lookupLabel(mode: Lookup['mode']) {
  return mode === 'transit'
    ? tr('Transit', '公交方案')
    : mode === 'car'
      ? tr('Drive', '驾车路线')
      : tr('Walk', '步行路线')
}
export function lookupTime(when: number, now: number) {
  const mins = Math.floor((now - when) / 60000)
  if (mins < 1) return tr('Just now', '刚刚')
  return mins < 60 ? mins + tr(' min ago', ' 分钟前') : day(when) + ' ' + time(when)
}

export type CaptureLookup = (
  detour?: string,
) => (draft: LookupDraft, signal: AbortSignal) => Promise<string | undefined>
