import { tr, changeCount } from './language.ts'
import { ChevronRight, Footprints } from 'lucide-react'
import { vehicles } from './MapView.tsx'
import {
  time,
  duration,
  transport,
  routeLabel,
  overnight,
  color,
  tripLength,
  longConnection,
} from './utils.ts'
import { modes, tolerances, type Option, type Preference } from './ranking.ts'

// The planner works without configuring anything. Advanced defaults live in Settings only.
export function Preferences({ saved, save }: { saved: Preference; save: (p: Preference) => void }) {
  return (
    <div className="defaultOrder">
      <label>
        {tr('Sort by', '路线排序')}
        <select
          aria-label={tr('Sort routes by', '路线排序')}
          value={saved.mode}
          onChange={(e) => save({ ...saved, mode: e.target.value as Preference['mode'] })}
        >
          {(Object.keys(modes) as (keyof typeof modes)[]).map((mode) => (
            <option key={mode} value={mode}>
              {modes[mode]}
            </option>
          ))}
        </select>
      </label>
      {saved.mode === 'fewer' ? (
        <label>
          {tr('Allow an extra', '少换乘可多用')}
          <select
            aria-label={tr('Latest acceptable arrival in minutes', '最多晚到几分钟')}
            value={saved.tolerance}
            onChange={(e) =>
              save({ ...saved, tolerance: Number(e.target.value) as Preference['tolerance'] })
            }
          >
            {tolerances.map((n) => (
              <option value={n} key={n}>
                {n} {tr(' min', '分钟')}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="muted">
          {saved.mode === 'direct'
            ? tr('One service, with walking at either end.', '只坐一趟车，可含首末步行。')
            : tr('Shows the earliest arrival first.', '到达目的地越早，排得越靠前。')}
        </p>
      )}
    </div>
  )
}

export function RouteRow({
  active,
  onClick,
  item,
  best,
  inspect,
}: {
  active?: boolean
  onClick: () => void
  item: Option
  best?: boolean
  inspect?: (id?: string) => void
}) {
  const j = item.r.journey
  const { warning, transfers: count } = item
  const rides = transport(j)
  const gap = rides.map((l, i) => longConnection(rides[i - 1], l)).find(Boolean)
  const arrival = j.legs.at(-1)!.end
  const estimate = warning ? undefined : item.arrival
  const displayEnd = estimate ?? arrival
  const total =
    displayEnd !== arrival
      ? Math.max(0, Math.round((displayEnd - j.legs[0].start) / 60000))
      : duration(j)
  return (
    <button
      type="button"
      className={
        'routeRow ' +
        (active ? 'selected ' : '') +
        (best ? 'recommended ' : '') +
        (warning ? 'affected' : '')
      }
      onClick={onClick}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') inspect?.(j.id)
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') inspect?.()
      }}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) inspect?.(j.id)
      }}
      onBlur={() => inspect?.()}
      aria-current={active ? 'true' : undefined}
    >
      <div className="rowTime">
        <span>
          {overnight(j, displayEnd) && <small>{tr('Next day ', '次日')} </small>}
          {time(displayEnd)}{' '}
          <small>
            {warning || (j.source === 'live' && !item.predicted)
              ? tr('Scheduled', '原定到达')
              : displayEnd !== arrival
                ? tr('Expected', '预计到达')
                : tr('Arrival', '到达')}
          </small>
        </span>
        <strong className={count === 0 ? 'nonstop' : ''}>
          {count === 0 ? tr('Direct', '直达') : changeCount(count)}
        </strong>
        {active ? (
          <b className="rowTag">{tr('Selected', '当前')}</b>
        ) : (
          best && !gap && <b className="rowTag">{tr('Best', '推荐')}</b>
        )}
      </div>
      <div className="routes">
        {rides.map((l, i) => {
          const Icon = l.mode === 'walk' ? Footprints : vehicles[l.mode]
          return (
            <span
              key={i}
              style={{
                color: l.mode === 'tram' ? '#007050' : l.mode === 'bus' ? '#ab460a' : color[l.mode],
              }}
            >
              {i > 0 && <ChevronRight size={14} color="#738374" />}
              <Icon size={16} />
              {routeLabel(l)}
            </span>
          )
        })}
      </div>

      <div className="meta">
        {item.firstService.forecast || warning
          ? item.firstService.original
          : item.firstService.original.replace(/发车$/, tr('board', '上车'))}{' '}
        <span>·</span> {tr(' ', '全程')} {tripLength(total)} <span>·</span> {tr('Walk', '步行')}{' '}
        {item.walk} {tr('min', '分钟')}
        {item.personal && <span>{tr('Your pace', '本趟步速')}</span>}
        {gap && !warning && (
          <span className="caution">
            {tr('Scheduled · ', '原定 · ')}
            {gap}
          </span>
        )}
        {item.caution && <span className="caution">{item.caution}</span>}
      </div>
      {item.firstService.forecast && (
        <div className="late">
          {item.firstService.forecast}
          {displayEnd !== arrival && (
            <>
              {' '}
              {tr('· Scheduled arrival ', '· 原定')} {overnight(j) ? tr('next day ', '次日 ') : ''}
              {time(arrival)} {tr('', '到')}
            </>
          )}
        </div>
      )}
      {!item.firstService.forecast && displayEnd !== arrival && (
        <div className="late scheduleNote">
          {tr('Scheduled arrival ', '原定')} {overnight(j) ? tr('next day ', '次日 ') : ''}
          {time(arrival)} {tr('', '到')}
        </div>
      )}
      {warning && (
        <div className="late">
          {warning} {tr('· View original', '· 查看原计划')}
        </div>
      )}
    </button>
  )
}
