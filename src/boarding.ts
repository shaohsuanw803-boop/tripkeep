import { tr, english } from './language.ts'
import type { assess } from './risk.ts'
import type { Journey, Change } from './types.ts'
import { time, day, modeName, isFresh, DEFAULT_PACE } from './utils.ts'
import { melbourneDay } from './retention.ts'

export function boardingCopy(j: Journey, a: ReturnType<typeof assess>) {
  if (a.finalRideArrival !== undefined) {
    const at =
      (melbourneDay(a.finalRideArrival) > melbourneDay(j.legs[0].start)
        ? tr('Next day ', '次日 ')
        : '') + time(a.finalRideArrival)
    return {
      headline: tr('If on board, get off at ', '若已上车，预计 ') + at + tr('', ' 到达下车站'),
      stop: j.legs[a.legIndex].to.name,
    }
  }
  const b = a.boarding
  if (!b || a.margin === null) return { headline: a.reason }
  const leg = j.legs[a.legIndex]
  const where = leg.mode === 'bus' ? tr('stop', '车站') : tr('platform', '站台')
  const line =
    leg.route && /^\d+[a-z]?$/i.test(leg.route) && leg.mode !== 'train'
      ? english
        ? modeName[leg.mode] + ' ' + leg.route
        : leg.route + ' 路' + modeName[leg.mode]
      : [leg.route, modeName[leg.mode]].filter(Boolean).join(' ')
  const ready =
    (melbourneDay(b.readyAt) > melbourneDay(b.base) ? tr('Next day ', '次日 ') : '') + time(b.readyAt)
  const departure =
    (melbourneDay(b.departsAt) > melbourneDay(b.base) ? tr('Next day ', '次日 ') : '') +
    time(b.departsAt)
  const times = english
    ? 'Reach the ' + where + ' at ' + ready + ' · Departs ' + departure
    : '预计 ' + ready + ' 到' + where + ' · ' + departure + ' 发车'
  const startPoint =
    time(b.base) +
    (b.transfer
      ? b.alreadyAtTransfer
        ? tr(' leave transfer stop', ' 从换乘站出发')
        : tr(' get off', ' 下车')
      : tr(' leave origin', ' 从起点出发'))
  const explanation =
    startPoint +
    tr(' · Walk ', '，步行 ') +
    a.walkMin +
    tr(' min and allow ', ' 分钟，预留 ') +
    b.entryMin +
    tr(' min to enter.', ' 分钟进站。')
  // No GPS is required here. State the start of the walk instead of assuming progress.
  const context = !b.transfer ? tr('Boarding', '上车') : tr('Connection', '换乘')
  const headline =
    a.level === 'miss'
      ? tr(b.transfer ? 'Not enough time to change' : 'Not enough time to board', context + '时间不足')
      : a.level === 'tight'
        ? tr(b.transfer ? 'Tight connection' : 'Limited time to board', context + '时间紧')
        : ''
  const service = b.transfer ? line + ' · ' : tr('From your start · ', '按起点估算 · ')
  // Use whole available minutes, consistent with assess(). Only suggest a walking rate
  // within the selected walking pace and the default cap. Never extrapolate missing metres.
  const available = Math.floor((b.departsAt - b.base) / 60000) - b.entryMin
  const metres = b.distance === undefined ? 0 : Math.ceil(b.distance)
  if (a.level === 'tight' && available > 0 && metres > 0) {
    const kph = Math.ceil((metres * 36) / (available * 60)) / 10
    if (kph >= 0.1 && kph <= Math.min(b.walkingPace, DEFAULT_PACE) * 3.6) {
      return {
        headline,
        service: service + departure + tr(' departure', ' 发车'),
        timing:
          available +
          tr(' min to walk ', ' 分钟走 ') +
          metres +
          tr(' m · Pace ', ' 米 · 参考步速 ') +
          kph.toFixed(1) +
          tr(' km/h', ' 公里/小时'),
        detail:
          startPoint +
          tr(' · Arrive by ', '，') +
          (melbourneDay(b.base + available * 60000) > melbourneDay(b.base)
            ? tr('Next day ', '次日 ')
            : '') +
          time(b.base + available * 60000) +
          tr(' · Allow ', ' 前走完，预留 ') +
          b.entryMin +
          tr(' min to enter.', ' 分钟进站。'),
        referenceKph: kph,
      }
    }
  }
  return {
    headline,
    service: b.transfer ? line : headline ? tr('From your start', '按起点估算') : undefined,
    timing: times,
    detail: explanation,
  }
}

// Identify a departure by the first vehicle, never the start of the access walk.
// The scheduled time stays visible if an observation moves the service past midnight.
export function firstDeparture(j: Journey, changes: Change[], now: number) {
  const index = j.legs.findIndex((l) => l.mode !== 'walk')
  const leg = j.legs[index]
  const scheduled = leg?.start ?? j.legs[0].start
  const c = changes.find((c) => c.index === index && c.status === 'updated' && isFresh(c, now))
  const updated =
    c?.start !== undefined && c.start !== scheduled && c.start <= (c.end ?? leg.end)
      ? c.start
      : undefined
  const label = (stamp: number) =>
    (melbourneDay(stamp) !== melbourneDay(now) ? day(stamp) + ' ' : '') + time(stamp)
  return {
    scheduled,
    updated,
    original:
      (updated !== undefined ? tr('Scheduled ', '原定 ') : '') +
      label(scheduled) +
      tr(' departure', ' 发车'),
    forecast:
      updated !== undefined
        ? tr('Expected ', '预计 ') + label(updated) + tr(' departure', ' 发车')
        : undefined,
  }
}
