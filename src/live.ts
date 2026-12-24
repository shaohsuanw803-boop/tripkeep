import { tr, english } from './language.ts'
import * as v from 'valibot'
import { validVicRide } from './serviceIdentity.ts'
import { day, isFresh, modeName, time, routeLabel } from './utils.ts'
import type { Journey, Change, Leg } from './types.ts'
import { featuresPath, updatesPath, isProvider, type Provider } from './cloudContract.ts'
const min = 60_000
export const localHost = () =>
  typeof location !== 'undefined' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
export type Features = { ai?: Provider; victoria: boolean; speech?: 'qianwen-cn' }
export async function localFeatures(signal: AbortSignal): Promise<Features> {
  if (!localHost()) return { victoria: false }
  const r = await fetch(featuresPath, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(1800)]),
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
  })
  if (!r.ok || !r.headers.get('content-type')?.includes('application/json')) return { victoria: false }
  const f = await r.json()
  return {
    ai: isProvider(f?.ai) ? f.ai : undefined,
    victoria: f?.victoria === true,
    ...(f?.ai === 'qianwen-cn' && f?.speech === 'qianwen-cn' ? { speech: 'qianwen-cn' as const } : {}),
  }
}
export function lineLabel(l: Leg) {
  if (english) return routeLabel(l)
  return /^[0-9]{1,4}[a-z]?$/iu.test(l.route) ? l.route + tr('', ' 路') : l.route || modeName[l.mode]
}
export function watchPayload(j: Journey, now: number) {
  const rides = j.legs.flatMap((l, index) => {
    const { tripId, mode, start, end } = l
    if (
      j.source !== 'live' ||
      mode === 'walk' ||
      !tripId ||
      start > now + 30 * min ||
      end < now - 30 * min
    )
      return []
    const fromId = l.from.id,
      toId = l.to.id
    if (!fromId || !toId || !validVicRide({ mode, start, end, tripId, fromId, toId })) return []
    if (l.stops.some((s) => s.id === fromId || s.id === toId)) return []
    return [{ index, mode, tripId, fromId, toId, start, end }]
  })
  return { rides: rides.slice(0, 8) }
}
const millis = v.pipe(v.number(), v.safeInteger())
const observation = v.strictObject({
  index: millis,
  status: v.picklist(['updated', 'cancelled', 'skipped', 'unknown']),
  checkedAt: millis,
  start: v.optional(millis),
  end: v.optional(millis),
})
export function freshObservations(j: Journey, raw: unknown, now: number): Change[] {
  if (!Array.isArray(raw) || raw.length > 8) return []
  const parsed = raw.flatMap((r) => {
    const c = v.safeParse(observation, r)
    return c.success ? [c.output] : []
  })
  return parsed.filter((c) => {
    const l = j.legs[c.index]
    if (
      !l ||
      l.mode === 'walk' ||
      !isFresh(c, now) ||
      parsed.some((o) => o !== c && o.index === c.index)
    )
      return false
    if (c.status !== 'updated') return c.start === undefined && c.end === undefined
    if (c.start === undefined && c.end === undefined) return false
    if (
      (c.start !== undefined && Math.abs(c.start - l.start) > 6 * 60 * min) ||
      (c.end !== undefined && Math.abs(c.end - l.end) > 6 * 60 * min)
    )
      return false
    return c.start === undefined || c.end === undefined || c.start < c.end
  })
}
export type LiveReport = {
  key: string
  text: string
  score: number
  shift?: number
  correctionOnly?: boolean
}
// A return to the timetable matters only after a passenger heard a different
// time. Keep it as a quiet candidate until a matching receipt is found locally.
export function reportsFor(j: Journey, changes: Change[], now: number) {
  const events = changes.flatMap((c): LiveReport[] => {
    const l = j.legs[c.index]
    if (!l || l.mode === 'walk' || !isFresh(c, now) || c.status === 'unknown') return []
    const label = lineLabel(l)
    const key = j.id + ':' + c.index + ':'
    if (c.status === 'cancelled' || c.status === 'skipped')
      return [
        {
          score: 3,
          key: key + c.status,
          text:
            label +
            (c.status === 'cancelled'
              ? tr(' was cancelled', ' 这班已取消')
              : tr(' won’t stop here', ' 不停靠所选站点')),
        },
      ]
    const leave = c.start !== undefined && c.start >= now
    const when = leave ? c.start : c.end
    if (!when || when < now) return []
    const shift = Math.trunc((when - (leave ? l.start : l.end)) / min)
    const stamp = (day(when) === day(now) ? '' : day(when) + ' ') + time(when)
    const correctionOnly = shift === 0 || shift === 1
    if (!leave && correctionOnly) return []
    if (!leave && c.start !== undefined && Math.abs(shift - Math.trunc((c.start - l.start) / min)) < 2)
      return []
    return [
      {
        score: leave ? 2 : 1,
        key: key + (leave ? 'departure' : 'arrival'),
        shift,
        correctionOnly,
        text: english
          ? label +
            (leave ? ' departs at ' : ' arrives at ') +
            stamp +
            (shift === 0
              ? ' · On time'
              : ' · ' + Math.abs(shift) + ' min ' + (shift < 0 ? 'early' : 'late'))
          : correctionOnly
            ? label +
              (shift === 0 ? tr(' back to ', ' 改回 ') : tr(' now expected at ', ' 现预计 ')) +
              stamp +
              tr(' departure', ' 发车')
            : label +
              tr(' expected at ', ' 预计 ') +
              stamp +
              (leave ? tr(' departure', ' 发车') : tr(' at your stop', ' 到下车站')) +
              tr(' · ', '，比原定') +
              (shift < 0 ? tr('early by ', '提前 ') : tr('late by ', '晚 ')) +
              Math.abs(shift) +
              tr(' min', ' 分钟'),
      },
    ]
  })
  return events.sort(
    (a, b) => b.score - a.score || Number(!!a.correctionOnly) - Number(!!b.correctionOnly),
  )
}
export function reportFor(j: Journey, changes: Change[], now: number) {
  return reportsFor(j, changes, now).find((r) => !r.correctionOnly)
}
export function spokenUpdate(report: LiveReport, prior?: number) {
  if (!report.correctionOnly || report.shift === undefined) return report.text
  if (prior === undefined) return
  const delta = report.shift - prior
  return (
    report.text +
    tr(' · ', '，比上次预报') +
    (delta < 0 ? tr('earlier by ', '早 ') : tr('later by ', '晚 ')) +
    Math.abs(delta) +
    tr(' min than last update', ' 分钟')
  )
}

// Match the tapped station's timetable with the same local Victoria cache
// as the followed service. This path has no coordinates or destination label.
export async function checkVehicles(j: Journey, legs: Leg[], signal: AbortSignal) {
  const lookup = { ...j, legs }
  const payload = watchPayload(lookup, Date.now())
  const byTrip = new Map<string, Change>()
  if (!payload.rides.length || signal.aborted) return byTrip
  const result = await fetch(updatesPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    referrerPolicy: 'strict-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(3700)]),
    body: JSON.stringify(payload),
  })
  if (!result.ok) throw new Error(tr('Can’t verify this service', '无法核对班次'))
  const current = freshObservations(lookup, await result.json(), Date.now())
  for (const change of current) {
    const token = payload.rides.find((r) => r.index === change.index)?.tripId
    if (token) byTrip.set(token, change)
  }
  signal.throwIfAborted()
  return byTrip
}
