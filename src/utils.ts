import { tr, displayName, english } from './language.ts'
import type { Journey, Leg, Mode, Point, Change } from './types.ts'
const zone = 'Australia/Melbourne'
const clock = new Intl.DateTimeFormat('en-AU', {
  timeZone: zone,
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
})
const date = new Intl.DateTimeFormat(tr('en-AU', 'zh-CN'), {
  timeZone: zone,
  month: 'long',
  day: 'numeric',
})
export const time = (stamp: number) => clock.format(stamp)
export const day = (stamp: number) => date.format(stamp)
export const minutes = (ms: number) => Math.max(0, Math.round(ms / 60000))
export const duration = (j: Journey) => minutes(j.legs.at(-1)!.end - j.legs[0].start)
export function tripLength(total: number) {
  const h = Math.floor(total / 60)
  const m = total % 60
  if (!h) return total + tr(' min', ' 分钟')
  return h + tr(' h', ' 小时') + (m ? ' ' + m + tr(' min', ' 分钟') : '')
}

// Scheduled time between vehicles includes the walk. Don't present it as a
// live wait or change the provider's route order based on a local guess.
export function longConnection(previous: Leg | undefined, next: Leg) {
  if (!previous || next.start - previous.end < 60 * 60_000) return ''
  const gap = tripLength(minutes(next.start - previous.end))
  return tr(gap + ' between services', '两班车间隔 ' + gap)
}

export const DEFAULT_PACE = 1.25
export function walkingMinutesAt(l: Leg, speed: number) {
  return l.distance > 0 && Number.isFinite(l.distance)
    ? l.distance / speed / 60
    : Math.max(0, l.end - l.start) / 60000
}
// Use the same accumulated rounding as the boarding check for adjacent footpaths.
// A per-trip speed is transient. No personalized time is stored with the journey.
export function walkingPlan(j: Journey, pace?: number) {
  const personal = pace !== undefined && pace >= 0.5 && pace <= 2.5
  let chunk = 0,
    tail = 0,
    previous = 0,
    total = 0
  const steps = j.legs.map((l) => {
    if (l.mode !== 'walk') {
      chunk = 0
      tail = 0
      previous = 0
      return 0
    }
    chunk += personal ? walkingMinutesAt(l, pace) : minutes(l.end - l.start)
    const rounded = Math.ceil(chunk)
    const value = rounded - previous
    previous = rounded
    total += value
    tail += value
    return value
  })
  return { total, steps, tail, personal }
}
export const walks = (j: Journey, pace?: number) => walkingPlan(j, pace).total
export const transport = (j: Journey) => j.legs.filter((l) => l.mode !== 'walk')
export const color: Record<Mode, string> = {
  train: '#1b2620',
  tram: '#08784b',
  bus: '#8d510e',
  walk: '#5e7066',
}
export function routeLabel(leg: Pick<Leg, 'mode' | 'route'>) {
  if (english && leg.mode === 'train' && leg.route) {
    return /\bline$/i.test(leg.route) ? leg.route : leg.route + ' line'
  }
  return [modeName[leg.mode], leg.route].filter(Boolean).join(' ')
}
export const modeName: Record<Mode, string> = {
  train: tr('Train', '火车'),
  tram: tr('Tram', '电车'),
  bus: tr('Bus', '公交'),
  walk: tr('Walk', '步行'),
}
export const coords = (p: Point): [number, number] => [p.lon, p.lat]
export const line = (leg: Leg) => (leg.path.length >= 2 ? leg.path : [coords(leg.from), coords(leg.to)])
export function short(name: string) {
  return displayName(name)
    .replace(/^(Stop |The )/i, '')
    .replace(/\s+Station(\/.*)?$/i, '')
    .split(' (')[0]
}
export const FRESH_MS = 90_000
export const isFresh = (c: Pick<Change, 'checkedAt'>, now: number) =>
  now >= c.checkedAt && now - c.checkedAt <= FRESH_MS
export function parsePoint(value: string): Point | undefined {
  const m = value.trim().match(/^(-?\d{1,3}\.\d+)\s*[,，]\s*(\d{1,3}\.\d+)$/)
  if (!m || +m[1] < -38.7 || +m[1] > -37.2 || +m[2] < 144 || +m[2] > 146.2) return
  return { lat: +m[1], lon: +m[2], name: value.trim() }
}

export const overnight = (j: Journey, arrival = j.legs.at(-1)!.end) =>
  day(j.legs[0].start) !== day(arrival)
export const conflictingSchedule = (j: Journey) =>
  j.legs.some((leg, i) => i > 0 && leg.start < j.legs[i - 1].end - 1000)
export function walkingExplanation(j: Journey, pace?: number) {
  const shown = walkingPlan(j, pace)
  if (shown.personal) return { shown }
  const estimate = walkingPlan(j, DEFAULT_PACE)
  const differs = shown.steps.some((n, i) => n !== estimate.steps[i])
  return { shown, estimate: differs ? estimate : undefined }
}
