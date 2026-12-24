import { tr } from './language.ts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, CarFront, Footprints, LoaderCircle, TrainFront } from 'lucide-react'
import { accessGaps, roadPlan, type RoadMode, type RoadRoute } from './road.ts'
import type { CaptureLookup, Lookup } from './lookup.ts'
import { historyPoint, endpointLabels } from './places.ts'
import { day, time } from './utils.ts'
import { roadSample } from './roadSamples.ts'
import type { Point, Result } from './types.ts'
import type { Preference } from './ranking.ts'
import './road-preview.css'

export type TravelMode = 'transit' | RoadMode
// An open result list belongs to this comparison, not to a persisted road trip.
export type TransitView = {
  results: Result[]
  extra: Result[] | null
  directOnly: boolean
  pref: Preference
  lookupId?: string
  savedAt?: number
  replayedAt?: number
  privatePicks: boolean[]
  tramOnly: boolean
  question?: string
}
export type RoadPreview = {
  transit?: TransitView
  from: Point
  to: Point
  mode: RoadMode
  result?: RoadRoute
  error?: string
  lookupId?: string
  replayedAt?: number
}

const modes = [
  ['transit', TrainFront, tr('Transit', '公交')],
  ['car', CarFront, tr('Drive', '驾车')],
  ['walk', Footprints, tr('Walk', '步行')],
] as const

export function TransportTabs({
  mode,
  onMode,
}: {
  mode: TravelMode
  onMode: (mode: TravelMode) => void
}) {
  return (
    <div className="transportTabs" role="group" aria-label={tr('Travel mode', '出行方式')}>
      {modes.map(([id, Icon, label]) => (
        <button key={id} type="button" aria-pressed={id === mode} onClick={() => onMode(id)}>
          <Icon size={18} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  )
}

export function useRoadPreview(demo: boolean, capture: CaptureLookup) {
  const [road, setRoad] = useState<RoadPreview>()
  const active = useRef<AbortController | undefined>(undefined)
  const cancel = useCallback(() => {
    active.current?.abort()
    active.current = undefined
  }, [])
  useEffect(() => cancel, [cancel])
  const closeRoad = useCallback(() => {
    cancel()
    setRoad(undefined)
  }, [cancel])

  // A preview is independent of the saved transit service. Only a user action starts a request.
  const showRoad = useCallback(
    (from: Point, to: Point, mode: RoadMode, detour?: string, transit?: TransitView) => {
      cancel()
      const controller = new AbortController()
      active.current = controller
      const choice = { from: { ...from }, to: { ...to }, mode, transit }
      setRoad(choice)
      const save = capture(detour)
      async function finish(outcome: Pick<RoadPreview, 'result' | 'error'>) {
        if (controller.signal.aborted || active.current !== controller) return
        const lookupId = outcome.result
          ? await save({ mode, route: outcome.result }, controller.signal)
          : undefined
        if (controller.signal.aborted || active.current !== controller) return
        active.current = undefined
        setRoad({ ...choice, ...outcome, lookupId })
      }
      async function load() {
        try {
          if (demo) return finish({ result: roadSample(choice.from, choice.to, mode) })
          if (!import.meta.env.VITE_PROJECT_CONTACT)
            throw new Error(
              tr(
                'Online search is unavailable. Try a demo route.',
                '此版本未开启在线查询，可先体验演示路线。',
              ),
            )
          if (navigator.onLine === false)
            throw new Error(tr('Offline. Reconnect to search again.', '当前离线，联网后可重新查询。'))
          const result = await roadPlan(choice.from, choice.to, mode, controller.signal)
          finish({ result })
        } catch (e) {
          finish({
            error:
              e instanceof Error
                ? e.message
                : tr('Couldn’t find a route. Try again.', '道路查询失败，请稍后重试。'),
          })
        }
      }
      void load()
    },
    [cancel, demo, capture],
  )
  const restoreRoad = useCallback(
    (route: RoadRoute, row: Lookup) => {
      cancel()
      setRoad({
        mode: route.mode,
        from: historyPoint(route.from)!,
        to: historyPoint(route.to)!,
        result: route,
        lookupId: row.id,
        replayedAt: row.opened,
      })
    },
    [cancel],
  )
  return { road, showRoad, closeRoad, restoreRoad }
}

type SummaryProps = {
  road: RoadPreview
  demo: boolean
  hasOriginal: boolean
  onBack: () => void
  onTransit: () => void
  onRoad: (mode: RoadMode) => void
}

function distanceLabel(metres: number) {
  if (metres < 1000) return Math.max(1, Math.round(metres)) + tr(' m', ' 米')
  return Number((metres / 1000).toFixed(metres < 10000 ? 2 : 1)) + tr(' km', ' 公里')
}

export function RoadSummary({ road, demo, hasOriginal, onBack, onTransit, onRoad }: SummaryProps) {
  const { mode, from, to, result, error } = road
  const gaps = result ? accessGaps(result) : []
  const label = mode === 'car' ? tr('Drive', '驾车') : tr('Walk', '步行')
  function change(next: TravelMode) {
    if (next === 'transit') onTransit()
    else if (next !== mode || error) onRoad(next)
  }
  return (
    <section className="roadSummary plannerScroll" aria-label={label + tr(' route preview', '路线预览')}>
      <button type="button" className="link backLink" onClick={onBack}>
        <ArrowLeft size={16} aria-hidden />
        {hasOriginal
          ? tr('Back to original trip', '返回原班次')
          : tr('Edit start and destination', '编辑起终点')}
      </button>
      <h3>{endpointLabels(from, to).join(' → ')}</h3>
      <TransportTabs mode={mode} onMode={change} />
      <div className="roadStatus" role="status" aria-atomic="true">
        {result ? (
          <div className="roadFigures">
            <span>{tr('Est.', '预计')}</span>
            <strong>
              {Math.ceil(result.duration / 60)} {tr('min', '分钟')}
            </strong>
            <span>{distanceLabel(result.distance)}</span>
          </div>
        ) : error ? (
          <p className="roadProblem">{error}</p>
        ) : (
          <p className="roadPending">
            <LoaderCircle aria-hidden size={17} className="spin" />
            {mode === 'car'
              ? tr('Finding a driving route…', '正在查询驾车路线…')
              : tr('Finding a walking route…', '正在查询步行路线…')}
          </p>
        )}
      </div>
      {result?.streets?.length ? (
        <p className="roadVia">
          {tr('Via', '途经')} {result.streets.join(' · ')}
        </p>
      ) : null}
      {result && (
        <p className="roadBasis">
          {gaps.length
            ? tr('Dotted line · ', '灰色虚线是') +
              gaps
                .map(
                  (g) =>
                    g.label +
                    tr(' is about ', '到道路的直线距离约 ') +
                    g.metres +
                    tr(' m from the road', ' 米'),
                )
                .join(tr(', ', '、')) +
              tr('. ', '。')
            : tr('Start and destination matched to nearby roads. ', '起终点已匹配附近道路。')}
          {mode === 'car' && tr('Live traffic is excluded.', '未计实时路况。')}
        </p>
      )}
      <p className="roadContext">
        {road.replayedAt
          ? (demo ? tr('Demo · ', '演示 · ') : '') +
            day(road.replayedAt) +
            ' ' +
            time(road.replayedAt) +
            tr(' search', ' 查询')
          : demo
            ? tr('Sample route', '真实路网样本')
            : road.lookupId
              ? tr('Saved in Recent trips', '已存到最近行程')
              : tr('Route preview', '路线预览')}
      </p>
    </section>
  )
}
