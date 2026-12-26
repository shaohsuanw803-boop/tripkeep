import { tr } from './language.ts'
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, X } from 'lucide-react'
import type { Change, Journey, Result } from './types.ts'
import { isFresh } from './utils.ts'
import { RideBubble } from './RideBubble.tsx'
import { face } from './stopNames.ts'
import { lineLabel, checkVehicles } from './live.ts'

import { waitingLegs, type WaitingRequest } from './waitingIntent.ts'
import {
  readBoard,
  chooseAtStop,
  exampleBoard,
  asRemaining,
  boardHint,
  canSwitch,
  boardRides,
  confirmedBoarding,
} from './waiting.ts'
import { stopBoard, refresh } from './api.ts'
import { DEMO_NOW } from './demo.ts'
import './waiting.css'

const exampleTime = DEMO_NOW + 26 * 60_000
type Board = ReturnType<typeof readBoard>
type Props = {
  j: Journey
  changes: Change[]
  online: boolean
  canQuery: boolean
  ask: WaitingRequest
  initial?: number
  now: number
  pick: (option: Result) => void
  saved: Result[]
  pace?: number
  victoria?: boolean
}
export function WaitingPanel({
  j,
  changes,
  online,
  canQuery,
  ask,
  initial,
  now,
  pick,
  saved,
  pace,
  victoria,
}: Props) {
  const at = waitingLegs(j, ask)
  const demo = j.source === 'demo'
  const [index, setIndex] = useState(initial ?? (at.length === 1 ? at[0] : undefined))
  const [board, setBoard] = useState<Board>()
  const [tick, setTick] = useState(now)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const controller = useRef<AbortController | undefined>(undefined)
  const clock = () => (demo ? exampleTime : Date.now())
  const current = demo ? exampleTime : Math.max(now, tick, Date.now())
  function check(i: number) {
    const id = j.legs[i]?.from.id
    if (!id || controller.current || !at.includes(i) || ask.unclear || (!demo && (!canQuery || !online)))
      return
    setIndex(i)
    setBoard(undefined)
    setError('')
    if (demo) {
      setBoard(exampleBoard(j, i, exampleTime))
      return
    }
    const c = new AbortController()
    controller.current = c
    setPending(true)
    stopBoard(id, AbortSignal.any([c.signal, AbortSignal.timeout(6500)]))
      .then(async ({ value, checkedAt }) => {
        if (c.signal.aborted || document.hidden) return
        const data = readBoard(value, checkedAt)
        if (victoria) {
          const candidates = boardRides(data, j.legs[i], checkedAt, ask)
          try {
            data.official = await checkVehicles(j, candidates, c.signal)
          } catch {
            // Preserve the timetable if official updates are unavailable.
            data.official = undefined
          }
          if (c.signal.aborted || document.hidden) return
        }
        setTick(Date.now())
        setBoard(data)
      })
      .catch(() => {
        if (!c.signal.aborted)
          setError(tr('Couldn’t verify this stop. Check the display.', '没能核对这站的车，请看站牌。'))
      })
      .finally(() => {
        if (!c.signal.aborted) {
          controller.current = undefined
          setPending(false)
        }
      })
  }
  useEffect(() => {
    // A card seeded by an explicit “查同站其他车” gesture may use that one grant.
    // A plain question or a model interpretation never grants network access.
    if (index !== undefined && (demo || (initial !== undefined && !document.hidden))) check(index)
    const cancel = () => {
      if (!document.hidden && navigator.onLine) return
      controller.current?.abort()
      controller.current = undefined
      setPending(false)
      setBoard(undefined)
      setError(tr('Refresh to check the latest times.', '请重新核对最新车况。'))
    }
    if (!demo) {
      window.addEventListener('offline', cancel)
      document.addEventListener('visibilitychange', cancel)
    }
    return () => {
      controller.current?.abort()
      controller.current = undefined
      window.removeEventListener('offline', cancel)
      document.removeEventListener('visibilitychange', cancel)
    }
  }, [])
  useEffect(() => {
    if (!board || demo) return
    const timer = window.setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [board, demo])
  const station = index !== undefined && at.includes(index) ? j.legs[index] : undefined
  const open = demo || (canQuery && online)
  const resultAt = (timestamp: number) => {
    if (!open || index === undefined || !board || !station) return
    const alt = chooseAtStop(j, index, changes, board, timestamp, ask)
    if (!alt) return
    // A feed uses its source timestamp. A later HTTP receipt cannot clear a fresh closure.
    for (const r of saved)
      for (const c of r.changes) {
        const ride = r.journey.legs[c.index]
        if (
          ride?.tripId !== alt.ride.tripId ||
          ride.from.id !== alt.ride.from.id ||
          ride.to.id !== alt.ride.to.id
        )
          continue
        const v = c.status === 'unknown' ? c.previous : c
        if (
          v &&
          isFresh(v, timestamp) &&
          (v.status === 'cancelled' ||
            v.status === 'skipped' ||
            (v.platform && v.platform !== alt.ride.platform))
        )
          return
        if (c.checkedAt < board.checkedAt) continue
        if (
          c.status !== 'updated' ||
          (c.platform && c.platform !== alt.ride.platform) ||
          (c.start !== undefined && c.start !== alt.departure) ||
          (c.end !== undefined && c.end !== alt.arrival)
        )
          return
      }
    return alt
  }
  const alt = resultAt(current)
  const route = ask.line ? ask.line + tr('', ' 路') : tr('other services', '其他车')
  const expired = board && current - board.checkedAt > 90_000
  const action = alt && index !== undefined && canSwitch(alt, current)
  const latest = useRef(resultAt)
  useEffect(() => {
    latest.current = resultAt
  })
  const choose = async () => {
    if (index === undefined || !alt || document.hidden || controller.current) return
    const current = resultAt(clock())
    const next =
      current && current.ride.tripId === alt.ride.tripId
        ? asRemaining(j, index, current, clock())
        : undefined
    if (!next) {
      setBoard(undefined)
      setError(tr('Times changed. Check again.', '预报已变化，请重新查同站车辆。'))
      return
    }
    if (demo) {
      pick(next)
      return
    }
    // The stop board does not always include downstream alerts. Recheck the
    // chosen trip once on tap before saving any change to the current screen.
    const c = new AbortController()
    controller.current = c
    setPending(true)
    try {
      const limit = AbortSignal.any([c.signal, AbortSignal.timeout(5500)])
      const [[fromTrip], official] = await Promise.all([
        refresh(next.journey, limit),
        victoria ? checkVehicles(next.journey, [alt.ride], limit) : undefined,
      ])
      const report = alt.ride.tripId ? official?.get(alt.ride.tripId) : undefined
      const verified = confirmedBoarding(fromTrip, report, alt.verifiedAt !== undefined)
      if (document.hidden || c.signal.aborted) return
      const fresh = latest.current(clock())
      if (
        !fresh ||
        fresh.ride.tripId !== alt.ride.tripId ||
        !canSwitch(fresh, clock()) ||
        !verified ||
        verified.status !== 'updated' ||
        verified.start !== alt.departure ||
        verified.end !== alt.arrival ||
        (verified.platform && verified.platform !== alt.ride.platform)
      ) {
        setBoard(undefined)
        setError(
          verified?.status === 'cancelled'
            ? tr('Service cancelled. Check again.', '这班车已取消，请重新核对。')
            : verified?.status === 'skipped'
              ? tr('This service skips your stop. Check again.', '这班车不停靠所选站，请重新核对。')
              : tr('Service changed. Check again.', '班次信息已变化，请重新核对。'),
        )
        return
      }
      pick({ ...next, changes: [verified] })
    } catch {
      if (!c.signal.aborted) {
        setBoard(undefined)
        setError(
          tr(
            'Couldn’t verify this service. Your original trip is saved.',
            '暂时无法确认这班车，已保留原行程。',
          ),
        )
      }
    } finally {
      if (!c.signal.aborted) {
        controller.current = undefined
        setPending(false)
      }
    }
  }
  const prompt = ask.unclear
    ? ask.reason === 'place'
      ? tr(
          'Only the original boarding stop can be checked. Search again if you changed stops.',
          '只能核对原行程的上车站。换了站牌，请重新查路。',
        )
      : ask.reason === 'number'
        ? tr('Give a route number, like “Can I take the 72?”', '请说车号，例如「72 路能坐吗」。')
        : tr(
            'Include the route and direction, like “Can I take the 72 towards Melbourne University?”',
            '请说清车号和方向，例如「72 路往 Melbourne University，能坐吗」。',
          )
    : !at.length
      ? ask.stop || ask.mode
        ? tr(
            'Wrong stop or service type. Check where you board.',
            '站牌或车型与原行程不符，请核对上车站。',
          )
        : tr(
            'That service isn’t on your trip. Check the route number.',
            '原行程里没有这班车。请先核对你在等哪一班。',
          )
      : !open
        ? !online
          ? tr('Offline. Check the stop sign and direction.', '当前离线，请核对站牌和车头方向。')
          : tr('Stop data is unavailable.', '暂时没有在线站牌数据。')
        : !station
          ? tr('Which stop are you at?', '你在哪一站等车？')
          : !station.from.id || !station.to.id
            ? tr('Missing stop ID. Alternatives unavailable.', '站牌编号缺失，无法核对其他车。')
            : pending
              ? tr('Checking other services…', '正在核对同站车辆…')
              : error
                ? error
                : board && !alt
                  ? expired
                    ? tr('Estimate expired. Check again.', '预报已过期，请重新查同站车辆。')
                    : ask.line
                      ? tr('Couldn’t verify that ', '未能核实 ') +
                        route +
                        (ask.direction ? tr(' towards ', ' 往 ') + ask.direction : '') +
                        tr(' serves your original stop. Check the sign.', ' 停靠原下车站，请看站牌。')
                      : tr(
                          'No other service reaches your stop in the next 15 minutes.',
                          '未来 15 分钟内，未找到同站开往原下车站的其他班次。',
                        )
                  : ''
  const ready = open && !pending && !ask.unclear && !!at.length && !alt
  return (
    <div className={'islandAnswer agentAnswer waitAnswer' + (alt ? ' hasRide' : '')}>
      <div aria-live="polite" aria-atomic="true">
        {alt && station ? (
          <RideBubble
            key={alt.ride.tripId}
            alt={alt}
            j={j}
            changes={changes}
            now={current}
            pace={pace}
            action={!!action}
            pending={pending}
            choose={choose}
          />
        ) : (
          <>
            <h3>{station ? face(station, 'from').title : prompt}</h3>
            {prompt && station ? (
              <p>{prompt}</p>
            ) : (
              station && (
                <p>
                  {tr('Check ', '查')}
                  {route}
                  {tr(' to ', '是否到')} {face(station, 'to').title}
                </p>
              )
            )}
          </>
        )}
      </div>
      {ready &&
        (index === undefined ? at : [index]).map((i) => {
          const l = j.legs[i]
          if (!l?.from.id || !l.to.id) return null
          return (
            <button key={i} type="button" className="agentCTA checkLine" onClick={() => check(i)}>
              {index === undefined ? (
                <>
                  <span>
                    {lineLabel(l)} · {l.from.name}
                  </span>
                  <ChevronRight size={16} />
                </>
              ) : board || error ? (
                tr('Check again', '重新核对')
              ) : ask.line ? (
                tr('Check ', '核对 ') + route
              ) : (
                tr('Other services', '查同站其他车')
              )}
            </button>
          )
        })}
    </div>
  )
}

export function WaitHint({
  j,
  changes,
  now,
  onCheck,
}: {
  j: Journey
  changes: Change[]
  now: number
  onCheck: (index: number) => void
}) {
  const index = boardHint(j, changes, now)
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())
  if (index === undefined) return null
  const l = j.legs[index]
  const key = 'wait-v22-' + j.id + '-' + index
  try {
    if (j.source === 'live' && sessionStorage.getItem(key)) return null
  } catch {
    /* local state also works without storage */
  }
  if (dismissed.has(key)) return null
  const status = changes.find((c) => c.index === index)
  const disrupted = status && ['skipped', 'cancelled'].includes(status.status)
  const close = () => {
    setDismissed((prev) => new Set([...prev, key]))
    try {
      if (j.source === 'live') sessionStorage.setItem(key, '1')
    } catch {
      /* no browser storage */
    }
  }
  return (
    <div className="stillWaiting">
      <button
        className="waitOpen"
        onClick={() => {
          onCheck(index)
        }}
        title={
          j.source === 'demo'
            ? tr('Demo · Other services', '演示 · 查同站其他车')
            : tr('Check departures at ', '向 Transitous 查询 ') +
              l.from.name +
              tr(' with Transitous', ' 的发车信息')
        }
      >
        <img width={30} height={30} alt="" src="./green-cat.svg" />
        <span>
          {disrupted
            ? lineLabel(l) + tr(' has changed', ' 有变动')
            : tr('Waiting for ', '还在等 ') + lineLabel(l) + tr('?', '？')}
          <b>{tr('Other services', '查同站其他车')}</b>
        </span>
      </button>
      <button
        className="waitHide"
        aria-label={tr('Dismiss waiting tip', '收起等车提示')}
        onClick={close}
      >
        <X size={17} />
      </button>
    </div>
  )
}
