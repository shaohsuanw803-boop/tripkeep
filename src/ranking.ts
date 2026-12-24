import { tr } from './language.ts'
import { sameService } from './identity.ts'
import { firstDeparture } from './boarding.ts'
import { isFresh, modeName, transport, walks, conflictingSchedule, walkingPlan } from './utils.ts'
import { assess } from './risk.ts'
import type { Journey, Result } from './types.ts'

export const modes = {
  early: tr('Earliest arrival', '早到优先'),
  fewer: tr('Fewer changes', '少换乘'),
  direct: tr('Direct only', '只看直达'),
} as const
export const tolerances = [0, 5, 10, 15, 20, 30] as const
export type Preference = { mode: keyof typeof modes; tolerance: (typeof tolerances)[number] }
export const defaultPreference: Preference = { mode: 'fewer', tolerance: 10 }
export function parsePreference(value: unknown): Preference {
  const p = value as Partial<Preference> | null
  if (
    !p ||
    !p.mode ||
    !Object.hasOwn(modes, p.mode) ||
    p.tolerance === undefined ||
    !tolerances.includes(p.tolerance)
  )
    return defaultPreference
  return { mode: p.mode, tolerance: p.tolerance }
}

export function serviceName(j: Journey) {
  return transport(j)
    .map((l) => [modeName[l.mode], l.route].filter(Boolean).join(' '))
    .join(' → ')
}

/** The last known alighting time plus only the walk after the final ride.
 * A personal pace changes the active trip, never the stored plan or another result. */
export function destinationEstimate({ journey: j, changes }: Result, now: number, pace?: number) {
  const index = j.legs.findLastIndex((l) => l.mode !== 'walk')
  if (index < 0) return
  const c = changes.find((x) => x.index === index)
  if (c && (!isFresh(c, now) || c.status !== 'updated')) return
  const finalRide = j.legs[index]
  const egress = walkingPlan(j, pace)
  if (c?.end === undefined && !egress.personal) return
  const alight = c?.end ?? finalRide.end
  if (alight < (c?.start ?? finalRide.start)) return
  if (egress.personal) return alight + egress.tail * 60000
  // 0.2 preserved the routed walking timestamps, which already included delays.
  // Use durations for those records without rewriting their original snapshot.
  const after =
    j.source === 'live' && !j.timeBasis
      ? j.legs.slice(index + 1).reduce((sum, l) => sum + Math.max(0, l.end - l.start), 0)
      : j.legs.at(-1)!.end - finalRide.end
  return alight + after
}
export function option(r: Result, now: number, pace?: number) {
  const { journey: j, changes } = r
  const rides = transport(j)
  const first = j.legs.indexOf(rides[0])
  const firstService = firstDeparture(j, changes, now)
  const prediction = destinationEstimate(r, now, pace)
  const arrival = prediction ?? j.legs.at(-1)!.end
  const risk = assess(j, changes, now, pace)
  const departure = firstService.updated ?? firstService.scheduled
  let warning = ''
  if (!rides.length) warning = tr('No transit leg', '没有公共交通段')
  else if (risk.level === 'cancelled') warning = tr('Service cancelled', '班次已取消')
  else if (risk.level === 'skipped') warning = tr('Stop skipped', '站点跳停')
  else if (risk.level === 'ended') warning = tr('Expected arrival has passed', '预计到达时间已过')
  else if (departure <= now) warning = tr('First departure has passed', '首班发车时间已过')
  else if (risk.level === 'unknown') warning = tr('Check service status', '车况待核实')
  else if (conflictingSchedule(j)) warning = tr('Timetable conflict', '原时刻不衔接')
  else if (risk.level === 'miss')
    warning =
      risk.legIndex === first
        ? tr('Too late to board', '上车时间不足')
        : tr('Not enough time to change', '换乘时间不足')
  return {
    r,
    arrival,
    predicted: prediction !== undefined,
    firstService,
    transfers: rides.length - 1,
    walk: walks(j, pace),
    personal: pace !== undefined,
    warning,
    caution:
      !warning && risk.level === 'tight'
        ? risk.boarding?.transfer
          ? tr('Tight connection', '换乘时间紧')
          : tr('Time is tight', '上车时间紧')
        : '',
  }
}

export type Option = ReturnType<typeof option>
const earliest = (a: Option, b: Option) =>
  a.arrival - b.arrival || a.transfers - b.transfers || a.walk - b.walk
const fewer = (a: Option, b: Option) => a.transfers - b.transfers || earliest(a, b)

// Only order the current batch. The selected plan and its subscription never change here.
// New searches may assign a fresh response ID to an identical scheduled service.
// Carry over an authorized pace only when the full feed/service identity agrees.
export function paceForService(results: Result[], original: Journey, pace?: number) {
  if (!pace) return
  const row = results.find((r) => r.journey.id === original.id || sameService(original, r.journey))
  if (row) return { id: row.journey.id, pace }
}
export function rank(
  results: Result[],
  pref: Preference,
  now: number,
  authorized?: { id: string; pace?: number },
) {
  const all = results
    .map((r) => option(r, now, authorized?.id === r.journey.id ? authorized.pace : undefined))
    .sort(earliest)
  const usable = all.filter((x) => !x.warning)
  const fastest = usable.at(0)
  const within = (x: Option) => !!fastest && x.arrival - fastest.arrival <= pref.tolerance * 60_000
  const direct = usable.find((x) => x.transfers === 0)
  const ordered =
    pref.mode === 'direct'
      ? usable.filter((x) => x.transfers === 0)
      : pref.mode === 'fewer'
        ? [...usable.filter(within).sort(fewer), ...usable.filter((x) => !within(x))]
        : usable
  const warnings = all.filter((x) => x.warning && (pref.mode !== 'direct' || x.transfers === 0))
  return { ordered, warnings, fastest, direct, best: ordered.at(0), all }
}

// Compare two ETAs for this trip only. A change in walking time is not a service delay.
export function arrivalBreakdown(result: Result, now: number, pace?: number) {
  if (pace === undefined) return
  const j = result.journey
  const index = j.legs.findLastIndex((l) => l.mode !== 'walk')
  if (index < 0) return
  const last = j.legs[index],
    update = result.changes.find((c) => c.index === index)
  const adjusted = destinationEstimate(result, now, pace)
  if (adjusted === undefined) return
  const vehicle = (update?.end ?? last.end) - last.end
  const tail = j.legs.slice(index + 1).reduce((sum, l) => sum + l.end - l.start, 0)
  const walk = adjusted - (update?.end ?? last.end) - tail
  if (walk === 0) return
  const duration = (ms: number) =>
    Math.abs(ms) < 60_000
      ? tr('under 1 min', '不到 1 分钟')
      : Math.round(Math.abs(ms) / 60_000) + tr(' min', ' 分钟')
  const line = modeName[transport(j).at(-1)!.mode]
  const part =
    vehicle === 0
      ? tr('At your pace', '按本趟步速')
      : line +
        (vehicle > 0 ? tr(' arrives later by ', '晚到 ') : tr(' arrives earlier by ', '早到 ')) +
        duration(vehicle)
  return (
    part +
    tr('. The final walk takes ', '，下车后步行') +
    (walk > 0 ? tr('an extra ', '多用 ') : tr('less time by ', '少用 ')) +
    duration(walk) +
    tr('.', '。')
  )
}
