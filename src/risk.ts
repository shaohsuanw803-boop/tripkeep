import { tr } from './language.ts'
import { distance as geoDistance } from '@turf/distance'
import { isFresh, modeName, walkingMinutesAt, DEFAULT_PACE } from './utils.ts'
import { lastKnownArrival } from './retention.ts'
import type { Change, Journey } from './types.ts'

type Assessment = {
  level: 'ok' | 'tight' | 'miss' | 'cancelled' | 'skipped' | 'unknown' | 'ended'
  margin: number | null
  walkMin: number
  legIndex: number
  reason: string
  finalRideArrival?: number
  boarding?: {
    base: number
    readyAt: number
    departsAt: number
    transfer: boolean
    alreadyAtTransfer: boolean
    entryMin: number
    distance?: number
    walkingPace: number
  }
}

const MINUTE = 60_000
export const ENTRY_MIN = 1
const isWalking = (speed: number) => speed >= 0.5 && speed <= 2.5

/** The caller verifies trip identity. Missing changes mean timetable only. */
export function assess(
  journey: Journey,
  changes: Change[],
  now: number,
  pace?: number,
  protectedUntil?: number,
  targetIndex?: number,
): Assessment {
  const speed = pace !== undefined && isWalking(pace) ? pace : DEFAULT_PACE
  const latest = new Map<number, Change>()
  for (const change of changes) {
    const previous = latest.get(change.index)
    if (!previous || change.checkedAt >= previous.checkedAt) latest.set(change.index, change)
  }

  // Sum adjacent walks before rounding. Scheduled gaps include waiting time.
  let walk = 0
  let distance = 0
  const rides = journey.legs.flatMap((leg, legIndex) => {
    if (leg.mode === 'walk') {
      walk += walkingMinutesAt(leg, speed)
      distance += Number.isFinite(leg.distance) && leg.distance > 0 ? leg.distance : Number.NaN
      return []
    }
    const change = latest.get(legIndex)
    const status = change && !isFresh(change, now) ? 'unknown' : change?.status
    const prediction = status === 'updated' ? change : undefined
    const start = prediction?.start ?? leg.start
    const end = prediction?.end ?? leg.end
    // Preserve a one-sided update for retention. Never infer the missing event or
    // assess a connection using an arrival that precedes this ride's departure.
    const conflict = prediction !== undefined && start > end
    const ride = {
      legIndex,
      walkMin: Math.ceil(walk),
      distance: Number.isFinite(distance) && distance > 0 ? distance : undefined,
      status: conflict ? 'unknown' : status,
      conflict,
      start,
      end,
    }
    walk = 0
    distance = 0
    return [ride]
  })

  const last = rides.at(-1)
  const end = last ? last.end + walk * MINUTE : journey.legs.at(-1)?.end
  const empty = { margin: null, walkMin: 0, legIndex: targetIndex ?? last?.legIndex ?? -1 }
  if (end !== undefined && now >= end && !rides.some((ride) => ride.conflict)) {
    const horizon = Math.max(protectedUntil ?? 0, lastKnownArrival(journey, changes, now))
    if (now < horizon) {
      const late = horizon > (journey.legs.at(-1)?.end ?? horizon)
      return {
        ...empty,
        level: 'unknown',
        reason: late
          ? tr('Previous delay. Arrival time unavailable.', '曾有延误，暂时无法确认到达时间')
          : tr(
              'Estimated walk complete. Scheduled arrival is later.',
              '步行估算已结束，原定到达时间还没到',
            ),
      }
    }
    return {
      ...empty,
      level: 'ended',
      reason: tr(
        'Arrival time has passed. Your saved route is available.',
        '预计到达时间已过，仍可查看原路线',
      ),
    }
  }
  if (!last) return { ...empty, level: 'unknown', reason: tr('No upcoming service', '当前没有待乘班次') }

  for (const level of ['cancelled', 'skipped', 'unknown'] as const) {
    const affected = rides.find((ride) => ride.status === level)
    if (!affected) continue
    const { legIndex, walkMin } = affected
    const reason = {
      cancelled: tr('Service cancelled. Check alternatives.', '该班次已取消，请查看其他班次'),
      skipped: tr(
        'This service skips your stop. Check the stop sign.',
        '该班次不停靠所选站，请核对站点',
      ),
      unknown: affected.conflict
        ? tr('Times conflict. Refresh to check.', '发车与到站时间冲突，请刷新核对')
        : tr('Service status unknown. Refresh to check.', '无法确认最新车况，请刷新核对'),
    }[level]
    const affectedLeg = journey.legs[legIndex]
    return {
      level,
      margin: null,
      walkMin,
      legIndex,
      reason: reason.replace(
        tr('This service', '该班次'),
        modeName[affectedLeg.mode] + ' ' + affectedLeg.route + ' ',
      ),
    }
  }

  // The itinerary needs the tightest connection. A question can instead name
  // one boarding leg. Keep its preceding ride and walk in the same assessment.
  // A departure time passing provides no evidence that the user boarded.
  let critical: Assessment | undefined
  for (const [i, ride] of rides.entries()) {
    const { start, legIndex, walkMin } = ride
    if (targetIndex !== undefined && legIndex !== targetIndex) continue
    const previous = rides[i - 1]
    // A past connection can be skipped only if the inbound ride, walk and entry
    // could have reached it. The clock alone cannot repair a broken transfer.
    if (start <= now && (!previous || previous.end + (walkMin + ENTRY_MIN) * MINUTE <= start)) continue
    const base = previous ? Math.max(now, previous.end) : now
    const margin = Math.floor((start - base) / MINUTE) - walkMin - ENTRY_MIN
    if (critical && critical.margin !== null && margin >= critical.margin) continue
    const level = margin < 0 ? 'miss' : margin <= 2 ? 'tight' : 'ok'
    const condition = !previous
      ? tr('Leaving your start now', '若现在从起点出发')
      : previous.end <= now
        ? tr('Leaving your transfer stop now', '若现在从换乘站出发')
        : tr('Arriving on time', '若按预计时间到站')
    const message = {
      miss: tr('Not enough time', '时间不足'),
      tight: tr('Time is tight', '时间紧'),
      ok: tr('At the planned pace', '按计划步行'),
    }[level]
    critical = {
      level,
      margin,
      walkMin,
      legIndex,
      reason: condition + tr(' · ', '，') + message,
      boarding: {
        base,
        readyAt: base + (walkMin + ENTRY_MIN) * MINUTE,
        departsAt: start,
        transfer: !!previous,
        alreadyAtTransfer: !!previous && previous.end <= now,
        entryMin: ENTRY_MIN,
        distance: ride.distance,
        walkingPace: speed,
      },
    }
  }
  if (critical) return critical
  const predicted = empty.legIndex === last.legIndex ? latest.get(last.legIndex)?.end : undefined
  return {
    ...empty,
    level: 'unknown',
    reason: tr('Departure time has passed. Are you on board?', '发车时间已过，请确认是否已上车'),
    // The forecast belongs to the vehicle. A departed bus does not prove boarding.
    finalRideArrival:
      last.status === 'updated' && predicted !== undefined && predicted > now ? predicted : undefined,
  }
}

/** Stable across minute-to-minute fluctuations within the same severity. */
export function alertKey(journey: Journey, assessment: ReturnType<typeof assess>): string | null {
  const { level, legIndex } = assessment
  if (level === 'ok' || level === 'ended' || level === 'unknown') return null
  return journey.id + ':' + legIndex + ':' + level
}

function metres(a: GeolocationCoordinates, b: GeolocationCoordinates) {
  return geoDistance([a.longitude, a.latitude], [b.longitude, b.latitude], { units: 'meters' })
}

/** Caller obtains per-journey consent. No coordinates or samples are persisted. */
export function startPace(
  onReady: (speed: number) => void,
  onError: (message: string) => void,
): () => void {
  const unavailable = tr('Location lost. Measurement stopped.', '无法获取位置，已停止测速')
  const timeout = tr(
    'Not enough steady walking data. Measurement stopped.',
    '未获得足够的稳定步行数据，已停止测速',
  )
  const hidden = tr('App in background. Measurement stopped.', '页面离开前台，已停止测速')
  const geo = globalThis.navigator?.geolocation
  if (!geo || !globalThis.document || document.hidden) {
    onError(!geo ? unavailable : hidden)
    return () => {}
  }

  let active = true
  let watchId: number | undefined
  let anchor: GeolocationPosition | undefined
  let travelled = 0
  let elapsed = 0
  let samples = 0
  const timer = setTimeout(() => fail(timeout), 90_000)

  function stop() {
    if (!active) return
    active = false
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', visibility)
    globalThis.removeEventListener?.('pagehide', leave)
    anchor = undefined
    if (watchId !== undefined) geo.clearWatch(watchId)
  }
  function fail(message: string) {
    if (!active) return
    stop()
    onError(message)
  }
  function leave() {
    fail(hidden)
  }
  function visibility() {
    if (document.hidden) leave()
  }

  function capture(position: GeolocationPosition) {
    if (!active) return
    if (document.hidden) return leave()
    const { coords, timestamp } = position
    const { accuracy, latitude, longitude, speed } = coords
    if (
      !Number.isFinite(timestamp) ||
      !(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) ||
      !(accuracy > 0 && accuracy <= 12) ||
      (speed != null && !isWalking(speed))
    ) {
      anchor = undefined
      return
    }
    if (!anchor) {
      anchor = position
      return
    }
    // Displacement must exceed the GPS uncertainty, even without native speed.
    const seconds = (timestamp - anchor.timestamp) / 1000
    if (seconds < 8) return
    const distance = metres(anchor.coords, coords)
    const threshold = Math.max(6, 1.25 * Math.max(accuracy, anchor.coords.accuracy))
    if (seconds > 25 || distance / seconds > 2.5) {
      anchor = undefined
      return
    }
    if (distance < threshold || !isWalking(distance / seconds)) return
    anchor = position
    travelled += distance
    elapsed += seconds
    if (++samples === 3) {
      stop()
      onReady(Math.round((100 * travelled) / elapsed) / 100)
    }
  }

  document.addEventListener('visibilitychange', visibility)
  globalThis.addEventListener?.('pagehide', leave)
  try {
    watchId = geo.watchPosition(
      capture,
      (error) => {
        fail(
          error.code === 1
            ? tr('No location permission. Measurement stopped.', '未获得定位权限，已停止测速')
            : error.code === 3
              ? timeout
              : unavailable,
        )
      },
      { maximumAge: 0, enableHighAccuracy: true, timeout: 30_000 },
    )
    if (!active) geo.clearWatch(watchId)
  } catch {
    fail(unavailable)
  }
  return stop
}
