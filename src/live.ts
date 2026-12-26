import { tr, english } from './language.ts'
import * as v from 'valibot'
import { validVicRide } from './serviceIdentity.ts'
import { face } from './stopNames.ts'
import { day, isFresh, modeName, time, routeLabel } from './utils.ts'
import type { Journey, Change, Leg } from './types.ts'
import {
  featuresPath,
  updatesPath,
  pollAfterHeader,
  isProvider,
  type Provider,
} from './cloudContract.ts'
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
// Only the current rides go over the wire. The next window is local scheduling state.
export function watchSchedule(j: Journey, now: number) {
  let nextEntry = Infinity
  const rides = j.legs.flatMap((l, index) => {
    const { tripId, mode, start, end } = l
    if (j.source !== 'live' || mode === 'walk' || !tripId || end < now - 30 * min) return []
    const fromId = l.from.id,
      toId = l.to.id
    if (!fromId || !toId || !validVicRide({ mode, start, end, tripId, fromId, toId })) return []
    if (l.stops.some((s) => s.id === fromId || s.id === toId)) return []
    const opens = start - 30 * min
    if (opens > now) {
      nextEntry = Math.min(nextEntry, opens)
      return []
    }
    return [{ index, mode, tripId, fromId, toId, start, end }]
  })
  return { payload: { rides: rides.slice(0, 8) }, nextEntry }
}
export function watchPayload(j: Journey, now: number) {
  return watchSchedule(j, now).payload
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
    const quiet = (shift: number) => shift === 0 || shift === 1
    function timed(leave: boolean, when: number, shift: number): LiveReport {
      const stamp = (day(when) === day(now) ? '' : day(when) + ' ') + time(when)
      const correctionOnly = quiet(shift)
      const what = leave ? ' 发车' : ' 到下车站'
      return {
        score: leave ? 2 : 1,
        key: key + (leave ? 'departure' : 'arrival'),
        shift,
        correctionOnly,
        text: english
          ? label +
            (leave ? ' departs at ' : ' reaches ' + face(l, 'to').title + ' at ') +
            stamp +
            (shift === 0
              ? ' · On time'
              : ' · ' + Math.abs(shift) + ' min ' + (shift < 0 ? 'early' : 'late'))
          : correctionOnly
            ? label + (shift === 0 ? ' 改回 ' : ' 现预计 ') + stamp + what
            : label +
              ' 预计 ' +
              stamp +
              what +
              '，比原定' +
              (shift < 0 ? '提前 ' : '晚 ') +
              Math.abs(shift) +
              ' 分钟',
      }
    }

    const corrections: LiveReport[] = []
    const boarding = c.start !== undefined ? Math.trunc((c.start - l.start) / min) : undefined
    if (c.start !== undefined && c.start >= now && boarding !== undefined) {
      const departure = timed(true, c.start, boarding)
      if (!departure.correctionOnly) return [departure]
      corrections.push(departure)
    }
    if (c.end !== undefined && c.end >= now) {
      const shift = Math.trunc((c.end - l.end) / min)
      // Once aboard, do not repeat the same significant shift at alighting.
      // A quiet boarding estimate never suppresses a changed arrival time.
      const covered = boarding !== undefined && !quiet(boarding) && Math.abs(shift - boarding) < 2
      const arrival = timed(false, c.end, shift)
      if (!arrival.correctionOnly) return covered ? [] : [arrival, ...corrections]
      corrections.push(arrival)
    }
    return corrections
  })
  // A correction can end the spoken queue, so deliver new disruptions first.
  return events.sort(
    (a, b) => Number(!!a.correctionOnly) - Number(!!b.correctionOnly) || b.score - a.score,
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

// Coalesce identical foreground and manual reads only while outstanding. The
// server owns the time-limited feed cache. Reusing a response never extends it.
type InFlight = {
  controller: AbortController
  users: number
  response: ReturnType<typeof requestFeed>
}
const reads = new Map<string, InFlight>()
async function requestFeed(body: string, signal: AbortSignal) {
  const response = await fetch(updatesPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    referrerPolicy: 'strict-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    body,
  })
  const hint = response.headers.get(response.ok ? pollAfterHeader : 'Retry-After')
  const ms = hint && /^\d+$/u.test(hint) ? Number(hint) * 1000 : 0
  // Ignore missing or out-of-range hints rather than overflowing a browser timer.
  const pollAfter = ms > 0 && ms <= 2_147_483_647 ? ms : undefined
  return { ok: response.ok, raw: response.ok ? await response.json() : undefined, pollAfter }
}

export async function readVictoria(
  journey: Journey,
  payload: ReturnType<typeof watchPayload>,
  signal: AbortSignal,
  onPollAfter?: (milliseconds: number) => void,
): Promise<Change[]> {
  signal.throwIfAborted()
  if (!localHost() || journey.source !== 'live' || !payload.rides.length) return []
  const key = JSON.stringify(payload)
  let entry = reads.get(key)
  if (!entry) {
    const controller = new AbortController()
    entry = { controller, users: 0, response: requestFeed(key, controller.signal) }
    reads.set(key, entry)
  }
  entry.users++
  let abort!: () => void
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    const { ok, raw, pollAfter } = await Promise.race([entry.response, cancelled])
    signal.throwIfAborted()
    // Notify each remaining reader independently, including a poll sharing a manual refresh.
    if (pollAfter !== undefined) onPollAfter?.(pollAfter)
    if (!ok) throw new Error(tr('Can’t verify this service', '无法核对班次'))
    return freshObservations(journey, raw, Date.now())
      .filter((c) => payload.rides.some((ride) => ride.index === c.index))
      .map((c) => ({ ...c, origin: 'victoria' }))
  } finally {
    signal.removeEventListener('abort', abort)
    if (--entry.users === 0) {
      reads.delete(key)
      entry.controller.abort()
    }
  }
}

// Match the tapped station's timetable with the same local Victoria cache
// as the followed service. This path has no coordinates or destination label.
export async function checkVehicles(j: Journey, legs: Leg[], signal: AbortSignal) {
  const lookup = { ...j, legs }
  const payload = watchPayload(lookup, Date.now())
  const byTrip = new Map<string, Change>()
  if (!payload.rides.length || signal.aborted) return byTrip
  const current = await readVictoria(
    lookup,
    payload,
    AbortSignal.any([signal, AbortSignal.timeout(3700)]),
  )
  for (const change of current) {
    const token = payload.rides.find((r) => r.index === change.index)?.tripId
    if (token) byTrip.set(token, change)
  }
  signal.throwIfAborted()
  return byTrip
}
