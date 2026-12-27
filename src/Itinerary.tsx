import { tr, english, displayName, changeCount } from './language.ts'
import type { Lookup } from './TripStatus.tsx'
import { lastWarning } from './observations.ts'
import { locationLabel } from './places.ts'
import { boardingCopy } from './boarding.ts'
import { boardHint, pastDeparture } from './waiting.ts'
import { lineLabel, localHost } from './live.ts'
import { useState } from 'react'
import {
  ChevronDown,
  Footprints,
  Dot,
  MapPin,
  CircleAlert,
  ChevronRight,
  Clock3,
  Bell,
  BellRing,
} from 'lucide-react'
import { vehicles } from './MapView.tsx'
import {
  time,
  minutes,
  duration,
  tripLength,
  longConnection,
  walkingExplanation,
  transport,
  color,
  modeName,
  routeLabel,
  short,
  isFresh,
  overnight,
  conflictingSchedule,
} from './utils.ts'
import { platformInfo, platformLabel } from './platform.ts'
import { stopLabel } from './stopNames.ts'
import type { Journey, Change, Point, Leg } from './types.ts'
import type { assess } from './risk.ts'
import { destinationEstimate, arrivalBreakdown } from './ranking.ts'

type Props = {
  j: Journey
  changes: Change[]
  now: number
  pace?: number
  showPace: () => void
  onFocus: (p: Point) => void
  active: boolean
  toggle: () => void
  ask: boolean
  skip: () => void
  risk: ReturnType<typeof assess>
  measuring: boolean
  recovered: boolean
  lookup: Lookup
  savedLabel: string
  status: React.ReactNode
  monitor?: string
  checking?: boolean
  waiting?: React.ReactNode
  fallbackAction?: { label: string; open: () => void }
}
function stopPlatform(leg: Leg, change: Change | undefined, now: number) {
  const p = platformInfo(leg, change, now)
  if (p.blocked) return ''
  const label = (value: string) => platformLabel(leg, value)
  if (p.changed && p.current && p.original)
    return (
      tr('Now ', '改到 ') + label(p.current) + tr(' (was ', '（原 ') + label(p.original) + tr(')', '）')
    )
  if (p.lastKnown && p.stale)
    return tr('Last reported ', '上次 ') + label(p.lastKnown) + tr(' · Check', ' · 待核实')
  if (p.unverified && !p.current)
    return tr('Recorded ', '记录 ') + label(p.unverified) + tr(' · Check', ' · 待核实')
  const place = p.current || p.original
  if (!place || leg.from.name.endsWith('#' + place)) return ''
  return (
    (!p.current && leg.platformSource === 'scheduled' ? tr('Scheduled ', '原定 ') : '') + label(place)
  )
}
export default function Itinerary({
  j,
  changes,
  now,
  pace,
  showPace,
  onFocus,
  active,
  toggle,
  ask,
  skip,
  risk,
  measuring,
  recovered,
  lookup,
  savedLabel,
  status,
  monitor,
  checking,
  waiting,
  fallbackAction,
}: Props) {
  const [open, setOpen] = useState<number[]>([])
  const rides = transport(j),
    first = j.legs[0],
    last = j.legs.at(-1)!
  const current = changes.filter((c) => isFresh(c, now))
  const isDemo = j.source === 'demo'
  const leg = j.legs[risk.legIndex]
  const plannedOnly =
    !isDemo &&
    rides.some((l) => !current.some((c) => c.index === j.legs.indexOf(l) && c.start !== undefined))
  const { shown: walking, estimate: byPace } = walkingExplanation(j, pace)
  const reminder = lastWarning(j, changes, now)
  const enRoute = risk.finalRideArrival !== undefined
  const estimate = destinationEstimate({ journey: j, changes }, now, pace)
  const revised =
    estimate !== undefined &&
    Math.abs(estimate - last.end) >= 60_000 &&
    (enRoute || !['unknown', 'cancelled', 'skipped', 'miss'].includes(risk.level))
  const urgent = ['tight', 'miss', 'cancelled', 'skipped'].includes(risk.level)
  const waitIndex = active && !urgent ? boardHint(j, changes, now) : undefined
  const entry = changes.find((c) => c.index === waitIndex)
  const lastKnown = pastDeparture(entry)
  const overdue =
    waitIndex !== undefined && lastKnown && !isFresh(lastKnown, now)
      ? { label: lineLabel(j.legs[waitIndex]), departure: lastKnown.start }
      : undefined
  const displayEnd = revised ? estimate : last.end
  const details = revised ? arrivalBreakdown({ journey: j, changes }, now, pace) : undefined
  const copy = boardingCopy(j, risk)
  const headline =
    risk.level === 'unknown' && lookup !== 'ready'
      ? lookup === 'offline'
        ? tr('Reconnect for live updates', '联网后可核对车况')
        : tr('Service updates unavailable', '未配置在线查询，车况待核实')
      : copy.headline
  const showTail = walking.tail > 0 && !['miss', 'cancelled', 'skipped'].includes(risk.level)
  const margin = risk.margin
  const routine = risk.level === 'ok' && !enRoute && !reminder && !conflictingSchedule(j)
  const quickTiming = risk.level === 'tight' && !!copy.timing && !!risk.boarding
  const atPlatform = risk.walkMin === 0 && !!risk.boarding && !risk.boarding.transfer
  const warning =
    atPlatform && risk.boarding && ['tight', 'miss'].includes(risk.level) ? (
      <div className={'risk ' + risk.level} role="status">
        <Clock3 size={17} />
        <span>
          {risk.level === 'tight'
            ? tr('Departs in ', '距预计发车 ') +
              Math.floor((risk.boarding.departsAt - now) / 60000) +
              tr(' min', ' 分钟')
            : tr('Departs in under a minute', '距预计发车不足 1 分钟')}{' '}
          {tr('· Check the destination sign', '· 请核对车头方向')}
        </span>
      </div>
    ) : (
      <div className={'risk ' + risk.level} role="status">
        {risk.level === 'ok' || risk.level === 'ended' || risk.level === 'unknown' ? (
          <Clock3 />
        ) : (
          <CircleAlert />
        )}
        <div>
          {!quickTiming && (headline || copy.service) && (
            <div className="timingTitle">
              {headline && <strong>{headline}</strong>}
              {copy.service && <span>{copy.service}</span>}
            </div>
          )}
          {copy.timing ? (
            <details
              className={'boardingTimes' + (quickTiming ? ' compactTiming' : '')}
              key={j.id + '-' + risk.legIndex}
              onToggle={(e) => {
                const block = e.currentTarget
                if (block.open) block.scrollIntoView({ block: 'nearest', inline: 'nearest' })
              }}
            >
              <summary>
                {quickTiming ? (
                  <>
                    <strong>{headline}</strong>
                    <span>
                      {tr('Walk', '步行约')} {risk.walkMin} {tr('min ·', '分钟 · 剩')}{' '}
                      {risk.boarding!.entryMin + (margin ?? 0)} {tr('min to board', '分钟进站')}
                    </span>
                  </>
                ) : (
                  copy.timing
                )}
                <ChevronDown size={13} aria-hidden />
              </summary>
              {quickTiming && (
                <p>
                  {copy.service} · {copy.timing}
                </p>
              )}
              <p>{copy.detail}</p>
            </details>
          ) : leg && !(reminder && risk.level === 'unknown') ? (
            <p>{copy.stop ?? leg.from.name}</p>
          ) : null}
          {reminder && <p className="pastWarning">{reminder}</p>}
          {conflictingSchedule(j) ? (
            <small>
              {tr('Times conflict. Refresh service updates.', '原时刻不衔接，请核对最新车况。')}
            </small>
          ) : (
            margin !== null &&
            plannedOnly && <small>{tr('Some times are scheduled', '部分时间按原定时刻估算')}</small>
          )}
          {fallbackAction && (
            <button className="resolveTrip" onClick={fallbackAction.open}>
              {fallbackAction.label}
              <ChevronRight size={15} />
            </button>
          )}
        </div>
      </div>
    )
  const title =
    revised || enRoute
      ? tr('Expected arrival', '预计到达')
      : (!isDemo && estimate === undefined) ||
          ['miss', 'skipped', 'cancelled', 'ended', 'unknown'].includes(risk.level)
        ? tr('Scheduled arrival', '原定到达')
        : tr('Arrival', '到达')
  return (
    <>
      <div className="headline">
        <div>
          {overdue ? (
            <>
              <h1 className="waitingTitle">
                {overdue.label}{' '}
                {checking ? tr('· Original trip', '· 原行程') : tr('No new estimate', '暂无新预测')}
              </h1>
              <div className="waitingLast">
                {tr('Last estimate', '上次预计')} {time(overdue.departure)} {tr('', '发车')}
              </div>
            </>
          ) : (
            <>
              <h1>
                {overnight(j, displayEnd) && <small>{tr('Next day', '次日')}</small>}
                {time(displayEnd)} <small>{title}</small>
                {recovered && (
                  <span className="recoveryLabel" role="status">
                    {tr('Trip restored', '已恢复原路线')}
                  </span>
                )}
              </h1>
              <div className="totals">
                <b>{rides.length === 1 ? tr('Direct', '直达') : changeCount(rides.length - 1)}</b>
                <Dot /> {tr('Total', '全程')}{' '}
                {tripLength(revised ? minutes(displayEnd - first.start) : duration(j))}
                <Dot /> {byPace ? tr('Planned walk', '计划步行') : tr('Walk', '步行')} {walking.total}{' '}
                {tr('min', '分钟')}
              </div>
            </>
          )}
        </div>
        {(active || risk.level !== 'ended') && (
          <button
            className="bellButton"
            disabled={risk.level === 'ended' && !active}
            onClick={toggle}
            aria-pressed={active}
            aria-label={
              active
                ? tr('Stop alerts for this trip', '关闭这趟提醒')
                : risk.level === 'ended'
                  ? tr('Arrival time has passed', '预计到达时间已过')
                  : tr('Get alerts for this trip', '开启这趟提醒')
            }
            title={
              active
                ? tr('Stop alerts for this trip', '关闭这趟提醒')
                : tr('In-app alerts, no location needed', '应用内提醒，不需要定位')
            }
          >
            {active ? <BellRing size={17} /> : <Bell size={17} />}
            {active && (
              <span>{isDemo || monitor ? tr('Alerts on', '已开提醒') : tr('Following', '已关注')}</span>
            )}
          </button>
        )}
      </div>
      {!overdue && revised && (
        <div className="revised" role="status">
          {tr('Scheduled arrival', '原定')} {overnight(j) ? tr('next day ', '次日 ') : ''}
          {time(last.end)} {tr('', '到达')}
          <span>
            {english ? '' : estimate > last.end ? '晚 ' : '早 '}
            {Math.floor(Math.abs(estimate - last.end) / 60_000)}{' '}
            {tr(estimate > last.end ? 'min late' : 'min early', '分钟')}
          </span>
        </div>
      )}
      {!overdue && details && <p className="explainDelay">{details}</p>}
      {waiting}
      {urgent && warning}
      <section className="rideSummary" aria-label={tr('Boarding and arrival', '上车和下车')}>
        {rides.map((l, n) => {
          if (l.mode === 'walk') return null
          const i = j.legs.indexOf(l)
          const Vehicle = vehicles[l.mode]
          const reading = current.find((c) => c.index === i)
          const disrupted =
            reading?.status === 'cancelled'
              ? tr('Cancelled', '已取消')
              : reading?.status === 'skipped'
                ? tr('Skipped', '跳站')
                : ''
          const info =
            reading?.status === 'updated' && (reading.start ?? l.start) <= (reading.end ?? l.end)
              ? reading
              : undefined
          const gap = longConnection(rides[n - 1], l)
          const transfer = n
            ? walking.steps.slice(j.legs.indexOf(rides[n - 1]) + 1, i).reduce((a, b) => a + b, 0)
            : 0
          const platform = stopPlatform(
            l,
            changes.find((c) => c.index === i),
            now,
          )
          // Two adjacent stops can be less than a minute apart. Preserve the
          // supplied seconds only when the minute labels would look identical.
          const precise =
            info?.start !== undefined &&
            info.end !== undefined &&
            info.start < info.end &&
            time(info.start) === time(info.end)
          const station = (p: Point, action: string, scheduled: number, forecast?: number) => {
            // A stale departure does not invalidate a current arrival on the same ride.
            const official = info?.origin === 'victoria'
            const sourceLabel = official
              ? forecast !== undefined
                ? tr('Live', '实时')
                : tr('Sched.', '原定')
              : undefined
            const shifted =
              forecast !== undefined &&
              (time(forecast) !== time(scheduled) || overnight(j, forecast) !== overnight(j, scheduled))
            const display = forecast ?? scheduled
            const seconds =
              precise && forecast !== undefined
                ? ':' + String(new Date(display).getUTCSeconds()).padStart(2, '0')
                : ''
            const when =
              (overnight(j, display) ? tr('Next day ', '次日 ') : '') + time(display) + seconds
            return (
              <button
                type="button"
                className={precise ? 'stopCue preciseStop' : 'stopCue'}
                title={p.name + tr(' · Show on map', ' · 在地图上查看')}
                onClick={() => onFocus(p)}
                aria-label={
                  (disrupted ? tr('Scheduled ', '原计划，') + disrupted + tr(', ', '，') : '') +
                  action +
                  tr(' stop ', '站 ') +
                  p.name +
                  (shifted
                    ? tr(' · scheduled ', '，原定 ') + time(scheduled) + tr(' · expected ', '，预计 ')
                    : tr(', ', '，')) +
                  when +
                  (sourceLabel ? ' · ' + sourceLabel : '') +
                  tr(' · Show on map', '，在地图上查看')
                }
              >
                <span className="stopClock">
                  {sourceLabel && (
                    <small className={forecast === undefined ? 'clockTimetable' : 'clockLive'}>
                      {sourceLabel}
                    </small>
                  )}
                  {shifted && <s>{time(scheduled)}</s>}
                  {disrupted ? (
                    <del>{when}</del>
                  ) : overdue && i === waitIndex && !sourceLabel && forecast === undefined ? (
                    <>
                      <small title={tr('Scheduled', '原定')}>{tr('Sched.', '原定')}</small>
                      <strong>{when}</strong>
                    </>
                  ) : (
                    <strong>{when}</strong>
                  )}
                </span>
                <span className="stopPath" aria-hidden>
                  <i />
                </span>
                <span className="stopAction">{action}</span>
                <b>{stopLabel(p.name, l.mode)}</b>
              </button>
            )
          }
          return (
            <div
              className={'rideGroup' + (disrupted ? ' disrupted' : '')}
              key={i}
              style={{ '--ride': color[l.mode] } as React.CSSProperties}
            >
              {n > 0 && (
                <p className="transferNote">
                  {transfer > 0
                    ? tr('Walk ', '步行 ') + transfer + tr(' min to change', ' 分钟换乘')
                    : tr('Change', '换乘')}
                  {gap && (
                    <>
                      <br />
                      {tr('Scheduled · ', '原定 · ')}
                      {gap}
                    </>
                  )}
                  <span className="nextLine">{routeLabel(l)}</span>
                </p>
              )}
              <div className="routeBand">
                <span className="serviceSummary">
                  <Vehicle size={17} />
                  {routeLabel(l)}
                </span>
                {disrupted && (
                  <span className="serviceIssue">
                    {tr('Original ·', '原计划 ·')} {disrupted}
                  </span>
                )}
                {platform && <span className="platformName">{platform}</span>}
                {l.direction && (
                  <span className="serviceDirection">
                    {tr('towards', '往')} {l.direction}
                  </span>
                )}
              </div>
              {station(l.from, tr('Board', '上车'), l.start, info?.start)}
              {station(l.to, tr('Get off', '下车'), l.end, info?.end)}
            </div>
          )
        })}
      </section>
      {!overdue && !urgent && !routine && warning}
      {byPace && !english && (
        <p className="walkingBasis">
          {tr('At your standard pace, total walking time is ', '按默认步速估算，共需步行')}{' '}
          {byPace.total} {tr('min.', '分钟。')}
        </p>
      )}
      {active && (
        <div className="activeInfo">
          {!isDemo && !monitor && lookup === 'ready' ? (
            <span>
              {tr('Manual refresh only', '仅手动刷新')}
              {localHost() && (
                <>
                  {' '}
                  ·{' '}
                  <a
                    href={english ? '/api/tripkeep/connect#vic' : '/api/tripkeep/connect?lang=zh#vic'}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {tr('Connect Victoria', '连接维州车况')}
                  </a>
                </>
              )}
            </span>
          ) : (
            <span>
              {monitor ??
                (isDemo
                  ? tr('Demo alerts while the app is open', '只在应用内提醒模拟变化')
                  : tr('Updates paused', '车况更新暂停'))}{' '}
              {tr('· No location needed', '· 无需定位')}
            </span>
          )}
          {ask && (
            <div className="optionalPace">
              <span>
                {isDemo
                  ? tr('Try a demo pace?', '这趟用模拟步速？')
                  : tr('Use your walking pace?', '这趟用个人步速？')}
              </span>
              <button className="link" onClick={showPace}>
                {isDemo ? tr('Try it', '体验步速') : tr('Review permissions', '了解授权')}
              </button>
              <button onClick={skip}>{tr('Skip', '这次不用')}</button>
            </div>
          )}
        </div>
      )}

      {(measuring || pace) && (
        <button className="paceLink" onClick={showPace}>
          <Footprints size={15} />
          {measuring ? tr('Measuring…', '测量中…') : tr('Pace ', '步速 ') + pace!.toFixed(2) + ' m/s'}
          <ChevronRight size={14} />
        </button>
      )}
      {status}
      <details
        className="fullSteps"
        onToggle={(event) => {
          const el = event.currentTarget
          if (el.open) el.scrollIntoView({ block: 'start', inline: 'nearest' })
        }}
      >
        <summary>
          <span>
            {showTail
              ? tr('Final walk · ', '下车后步行 ') +
                walking.tail +
                tr(' min', ' 分钟') +
                (rides.some((l) => l.stops.length)
                  ? tr(' · Stops', ' · 沿途站点')
                  : tr(' · Details', ' · 详情'))
              : tr('Walks and stops', '步行与沿途站点')}
          </span>
          {savedLabel && (
            <span className="saveStatus" role="status">
              {savedLabel}
            </span>
          )}
          <ChevronDown size={17} />
        </summary>
        {routine && warning}
        <div className="journeyTimeline">
          {j.legs.map((l, i) => {
            const change = current.find((c) => c.index === i),
              walk = l.mode === 'walk',
              Icon = l.mode === 'walk' ? Footprints : vehicles[l.mode]
            const previous = j.legs[i - 1],
              lastStop = l.to.name
            const arrival = change?.end,
              departure = change?.start
            const shift = departure !== undefined ? (departure - l.start) / 60000 : 0
            const alight = current.find((c) => c.index === i - 1 && c.status === 'updated')?.end
            const platform = stopPlatform(
              l,
              changes.find((c) => c.index === i),
              now,
            )
            const cancelled = change?.status === 'cancelled' || change?.status === 'skipped'
            if (walk)
              return (
                <div className="walking" key={i}>
                  <span className="stepTime">
                    {time(previous?.end ?? l.start)}
                    {alight !== undefined && time(alight) !== time(previous?.end ?? l.start) && (
                      <small>{time(alight)}</small>
                    )}
                  </span>
                  <div className="track walkTrack">
                    <Footprints size={16} />
                  </div>
                  <button className="walkText" onClick={() => onFocus(l.from)} title={l.direction}>
                    {i === 0 && <b>{short(locationLabel(j.from.name))}</b>}
                    {i > 0 && previous?.mode !== 'walk' && <b>{previous.to.name}</b>}
                    <span>
                      {byPace && byPace.steps[i] !== walking.steps[i]
                        ? tr('Planned walk', '计划步行')
                        : tr('Walk', '步行')}{' '}
                      {walking.steps[i]} {tr('min', '分钟')}
                      {byPace && byPace.steps[i] !== walking.steps[i] && (
                        <>
                          {' '}
                          {tr('· Standard pace', '· 默认步速约')} {byPace.steps[i]} {tr('min', '分钟')}
                        </>
                      )}
                      {l.distance > 0 ? ' · ' + Math.round(l.distance) + tr(' m', ' 米') : ''}
                    </span>
                  </button>
                </div>
              )
            return (
              <div key={i} className="ride" style={{ '--ride': color[l.mode] } as React.CSSProperties}>
                <span className="stepTime">
                  {departure !== undefined && time(departure) !== time(l.start) && !cancelled ? (
                    <>
                      <s aria-label={tr('Scheduled ', '原定 ') + time(l.start)}>{time(l.start)}</s>
                      <strong>{time(departure!)}</strong>
                    </>
                  ) : (
                    time(l.start)
                  )}
                </span>
                <div className="track rideTrack">
                  <span />
                </div>
                <div className="rideContent">
                  <button className="stopName" onClick={() => onFocus(l.from)}>
                    {l.from.name}
                  </button>
                  <div className="lineInfo">
                    <span className="lineChip">
                      <Icon size={15} />
                      {l.route || modeName[l.mode]}
                    </span>
                    {platform && <span>{platform}</span>}
                    {cancelled ? (
                      <b className="disrupt">
                        {change.status === 'cancelled'
                          ? tr('Cancelled', '已取消')
                          : tr('Stop skipped', '跳站')}
                      </b>
                    ) : (
                      Math.abs(shift) >= 1 && (
                        <span className="departureShift">
                          {shift > 0 ? tr('Delayed by', '晚点') : tr('Early by', '提前')}{' '}
                          {Math.trunc(Math.abs(shift))} {tr('min', '分钟发车')}
                        </span>
                      )
                    )}
                  </div>
                  <p className="rideDir">
                    {modeName[l.mode]}
                    {l.direction ? tr(' · towards ', ' · 往 ') + l.direction : ''}
                  </p>
                  <button
                    className="showStops"
                    aria-expanded={open.includes(i)}
                    onClick={() =>
                      setOpen((old) => (old.includes(i) ? old.filter((n) => n !== i) : [...old, i]))
                    }
                  >
                    {l.stops.length + 1} {tr(l.stops.length ? 'stops ·' : 'stop ·', '站 ·')}{' '}
                    {minutes(l.end - l.start)} {tr('min', '分钟')}
                    <ChevronDown size={14} />
                  </button>
                  {open.includes(i) && (
                    <div className="stopList">
                      {[...l.stops, l.to].map((s, n) => (
                        <button key={n} onClick={() => onFocus(s)}>
                          {n + 1}. {s.name}
                        </button>
                      ))}
                      <small>
                        {tr('Scheduled', '原定')} {time(l.end)} {tr('', '到达')}
                        {arrival !== undefined
                          ? ' · ' +
                            (isDemo ? tr('Demo', '模拟') : tr('Expected', '预计')) +
                            ' ' +
                            time(arrival)
                          : ''}
                      </small>
                    </div>
                  )}
                  {arrival !== undefined && time(arrival) !== time(l.end) && (
                    <div className="late">
                      {tr('Expected', '预计')} {overnight(j, arrival) ? tr('next day ', '次日 ') : ''}
                      {time(arrival)} {tr(' · scheduled', '到达 · 原定')} {time(l.end)}
                    </div>
                  )}
                  {j.legs[i + 1]?.mode !== 'walk' && i !== j.legs.length - 1 && (
                    <button className="stopName" onClick={() => onFocus(l.to)}>
                      {lastStop}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
          <div className="arrival">
            <span className="stepTime">
              {time(last.end)}
              {revised && <small>{time(estimate)}</small>}
            </span>
            <div className="track">
              <MapPin size={20} fill="#ef543e" color="white" />
            </div>
            <button className="stopName" onClick={() => onFocus(j.to)}>
              {locationLabel(j.to.name)}
            </button>
          </div>
        </div>
        <p className="footnote">
          {isDemo
            ? tr('Sample route and times for demo only.', '示例路线与班次仅用于演示。')
            : tr(
                'Local time · Scheduled unless marked as expected.',
                '当地时间 · 未标预计的到发时间为原定时刻。',
              )}{' '}
          {tr('Tap a stop to see it on the map.', '选择站名可在地图上定位。')}
        </p>
      </details>
    </>
  )
}
