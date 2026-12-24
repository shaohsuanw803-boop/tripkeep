import { tr } from './language.ts'
import { ChevronDown, ArrowRight, Footprints, TrainFront, BusFront, TramFront } from 'lucide-react'
import { face } from './stopNames.ts'
import { platformInfo } from './platform.ts'
import { lineLabel } from './live.ts'
import { time, day, walkingPlan, isFresh, modeName } from './utils.ts'
import type { Journey, Leg, Change } from './types.ts'
import type { Alternative } from './waiting.ts'

function StopRow({
  leg,
  side,
  transfer = false,
}: {
  leg: Leg
  side: 'from' | 'to'
  transfer?: boolean
}) {
  const s = face(leg, side)
  return (
    <div className={'ridePoint ' + side} title={s.full}>
      <span className="rideAction">
        {side === 'from' ? tr('Board', '上车') : transfer ? tr('Change', '换乘') : tr('Get off', '下车')}
      </span>
      <span className="rideTitle" aria-label={s.full}>
        {s.title}
      </span>
      {s.number && <span className="sign">{s.number}</span>}
    </div>
  )
}
function Track({
  leg,
  known = true,
  transfer = false,
}: {
  leg: Leg
  known?: boolean
  transfer?: boolean
}) {
  const finish = face(leg, 'to')
  const showHead =
    leg.direction &&
    leg.direction
      .trim()
      .replace(/\s+Station$/iu, '')
      .toLowerCase() !== finish.title.toLowerCase()
  const count = leg.stops.length + 1
  const rideCount = tr('', '坐 ') + count + tr(count === 1 ? ' stop' : ' stops', ' 站')
  return (
    <>
      {showHead && (
        <div className="signDirection">
          {tr('Towards', '车头方向')} <b>{leg.direction}</b>
        </div>
      )}
      <div className="waitPath">
        <StopRow leg={leg} side="from" />
        <StopRow leg={leg} side="to" transfer={transfer} />
      </div>
      <details className="rideDetails">
        <summary
          aria-label={
            known
              ? tr('Ride ', '') + rideCount + tr(' · Show stops', '，查看沿途站名')
              : tr('Show stops', '查看站点')
          }
        >
          {known ? rideCount : tr('Stops', '站点')}{' '}
          <ChevronDown size={14} strokeWidth={2.3} aria-hidden />
        </summary>
        <div className="viaBlock">
          <div className="viaHead">
            {known
              ? leg.stops.length
                ? tr('Intermediate stops · ', '中途停 ') + leg.stops.length + tr('', ' 站')
                : tr('Get off at the next stop', '下一站下车')
              : tr('Some stops unavailable', '沿途站点未齐')}
          </div>
          {leg.stops.length > 0 && (
            <ol>
              {leg.stops.map((s, i) => (
                <li key={i}>{s.name}</li>
              ))}
            </ol>
          )}
        </div>
      </details>
    </>
  )
}
function Line({ leg }: { leg: Leg }) {
  const Icon = leg.mode === 'train' ? TrainFront : leg.mode === 'bus' ? BusFront : TramFront
  return (
    <span className="rideBadge">
      <Icon size={16} strokeWidth={2.1} aria-hidden />
      <span>{lineLabel(leg)}</span>
    </span>
  )
}

export function RideBubble({
  alt,
  j,
  changes,
  now,
  action,
  pending,
  choose,
  pace,
}: {
  alt: Alternative
  j: Journey
  changes: Change[]
  now: number
  action: boolean
  pending: boolean
  choose: () => void
  pace?: number
}) {
  const stamp = (v: number) => (day(v) !== day(now) ? day(v) + ' ' : '') + time(v)
  const walking = walkingPlan(j, pace)
  const stops = j.legs.flatMap((leg, i) => (i > alt.index && leg.mode !== 'walk' ? [{ leg, i }] : []))
  const leg = alt.ride
  const arrival = alt.arrival ?? leg.end
  const final = arrival + walking.tail * 60_000
  const validEnd = arrival > (alt.departure ?? leg.start)
  const freshAt = (index: number) =>
    changes.find((c) => c.index === index && c.status === 'updated' && isFresh(c, now))
  // Carry timings only as far as the timetable supports. Don't offer
  // boarding instructions for a connection known to be broken.
  const transfers = stops.map(({ leg: next, i }, position) => {
    const previous = position === 0 ? alt.index : stops[position - 1].i
    const inboundForecast = position === 0 ? alt.arrival : freshAt(previous)?.end
    const inbound = inboundForecast ?? (position === 0 ? leg.end : j.legs[previous].end)
    const walk = walking.steps.slice(previous + 1, i).reduce((a, v) => a + v, 0)
    const track = platformInfo(
      next,
      changes.find((c) => c.index === i),
      now,
    )
    const fresh = freshAt(i)?.start
    const depart = fresh ?? next.start
    const alert = track.blocked
      ? tr('Service changed. Search again.', '班次有变，请重新查路')
      : track.changed || track.unverified || (track.lastKnown && track.lastKnown !== next.platform)
        ? tr('Check the transfer platform', '请核对换乘站台')
        : !validEnd || depart <= now || inbound + walk * 60_000 >= depart
          ? tr('Check departures', '需另查班次')
          : ''
    return { i, leg: next, walk, inbound, inboundForecast, depart, fresh, alert }
  })
  const stopAt = transfers.findIndex((c) => !!c.alert)
  const interrupted = stopAt !== -1
  const connections = interrupted ? transfers.slice(0, stopAt + 1) : transfers
  const lastStop = stops.at(-1)
  const showPlan =
    lastStop &&
    !interrupted &&
    !alt.generalNotice &&
    !changes.some(
      (c) =>
        c.index > alt.index &&
        (c.status !== 'updated' ||
          (c.end !== undefined && c.end !== j.legs[c.index]?.end) ||
          (c.start !== undefined && c.start !== j.legs[c.index]?.start)),
    )
  const advisory = alt.generalNotice
    ? tr('Service notice', '有运营公告')
    : !alt.departure
      ? tr('Timetable only', '仅有时刻表')
      : alt.last && !action
        ? tr('Time is tight', '发车时间紧')
        : ''
  return (
    <>
      <section className="rideStrip">
        <h3 className="rideHeadline">
          <Line leg={leg} />
          <span className="rideDeparture">
            {alt.departure ? tr('Leaves ', '') : tr('Scheduled ', '原定 ')}
            <time>{stamp(alt.departure ?? leg.start)}</time>
            {tr('', ' 发车')}
          </span>
        </h3>
        <Track leg={leg} known={alt.stopCountKnown} transfer={!alt.last} />
      </section>
      {connections.map(
        ({ leg: next, i, walk, inbound, inboundForecast, depart, fresh, alert }, position) => (
          <div className="changeSteps" key={i}>
            <div className="transferWalk">
              <Footprints size={14} aria-hidden />
              {inbound > now && (
                <span>
                  {inboundForecast ? tr('Due', '预计') : tr('Scheduled', '计划')} {stamp(inbound)}
                  {tr('', ' 到站')}
                </span>
              )}
              {walk
                ? tr('Walk ', '步行 ') + walk + tr(' min to change', ' 分钟换乘')
                : tr('Change to ', '换乘') + modeName[next.mode]}
            </div>
            <section className="rideStrip nextRide">
              <h3 className="rideHeadline">
                <Line leg={next} />
                <span className="rideDeparture">
                  {alert ||
                    (fresh ? tr('Leaves ', '预计 ') : tr('Scheduled ', '原定 ')) +
                      stamp(depart) +
                      tr('', ' 发车')}
                </span>
              </h3>
              {!alert && <Track leg={next} transfer={position < stops.length - 1} />}
            </section>
          </div>
        ),
      )}
      <div className="rideFoot">
        <div className="rideEnd">
          {alt.last && validEnd && (
            <span className="rideETA">
              {alt.arrival ? tr('Expected arrival', '预计') : tr('Scheduled arrival', '计划')}{' '}
              <time>{stamp(final)}</time>
              {tr('', ' 到')}
            </span>
          )}
          {showPlan && (
            <span className="ridePlanned">
              {tr('Scheduled arrival', '原计划')} {stamp(lastStop.leg.end + walking.tail * 60_000)}
              {tr('', ' 到')}
            </span>
          )}
          {!interrupted && walking.tail > 0 && (
            <span className="rideWalk">
              <Footprints size={13} strokeWidth={2} aria-hidden />
              {tr('Final walk', '下车后步行')} {walking.tail} {tr('min', '分钟')}
            </span>
          )}
        </div>
        {advisory ? (
          <div className="rideAlert">
            {advisory}
            <span>{tr('Check stop sign', '请核对站牌')}</span>
          </div>
        ) : !alt.last && !interrupted ? (
          <div className="rideAlert">{tr('Check connection', '请核对换乘班次')}</div>
        ) : null}
        {action && (
          <button type="button" className="boardAction" disabled={pending} onClick={choose}>
            {pending ? tr('Checking…', '核对中…') : tr('Switch to ', '改乘 ') + lineLabel(leg)}
            <ArrowRight size={16} aria-hidden />
          </button>
        )}
      </div>
    </>
  )
}
