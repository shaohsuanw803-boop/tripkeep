import { tr, savedLabel, changeCount, english } from './language.ts'
import { useEffect, useRef, useState } from 'react'
import {
  evaluateBatch,
  goalFrom,
  runAgent,
  type Decision,
  type Goal,
  type Environment,
  type Permit,
} from './agent.ts'
import { blocksTripAction } from './utterance.ts'
import { selectedTrips } from './candidates.ts'
import { plan } from './api.ts'
import { type CaptureLookup } from './lookup.ts'
import { endpointLabels, locationLabel } from './places.ts'
import { samePoint } from './shortcuts.ts'
import { modes, option, serviceName, type Preference } from './ranking.ts'
import { day, time, minutes } from './utils.ts'
import './agent-card.css'
import { WaitingPanel } from './WaitingPanel.tsx'
import { cloudDraft, interpretDraft, requestInterpretation, unavailable, type Draft } from './hybrid.ts'
import { waitingIntent, type WaitingRequest } from './waitingIntent.ts'
import { type Provider } from './cloudContract.ts'
import type { Result } from './types.ts'
import { plannerInput } from './plannerInput.ts'
import { routeRequest, asksForHelp, type RouteRequest } from './routeRequest.ts'
import { aliasKey } from './favorites.ts'

type Suggestion = Extract<Decision, { kind: 'suggest' }>
type Opened = Extract<Decision, { kind: 'lookup' | 'trip' }>
export type AgentHost = {
  env: Omit<Environment, 'signal' | 'query'>
  ai?: Provider
  mixedSpeech?: boolean
  victoria?: boolean
  route: (text: string) => void
  onward: (r: Result) => void
  capture: CaptureLookup
  canQuery: boolean
  active?: string
  open: (d: Opened) => void
  pick: (d: Suggestion) => void
}

const preferenceLabel = (p: Preference) =>
  p.mode === 'fewer'
    ? p.tolerance
      ? tr('Fewer changes · up to ', '少换乘 · 最多晚到 ') + p.tolerance + tr(' min later', ' 分钟')
      : tr('Fewer changes for the same arrival time', '同一时间到，优先少换乘')
    : modes[p.mode]

function SuggestionCard({
  data,
  host,
  choose,
}: {
  data: Suggestion
  host: AgentHost
  choose: (d?: Suggestion) => void
}) {
  const { preference, batch, source } = data
  const { now, originals, lookups } = host.env
  const eligible = () => {
    if (batch.lookupId && !lookups?.some((l) => l.id === batch.lookupId)) return
    if (data.savedId && !selectedTrips(originals ?? []).some((r) => r.journey.id === data.savedId))
      return
    const result = evaluateBatch(batch, preference, host.env)
    if (!result || result.best.r.journey.id !== data.best.r.journey.id) return
    return { ...data, ...result }
  }
  const current = eligible()
  if (!current)
    return (
      <p className="guideNotice" role="status">
        {tr('Routes have changed. Please ask again.', '方案已变化，请再问一次。')}
      </p>
    )
  const { best } = current
  const journey = best.r.journey
  const active = host.active ? host.env.current?.journey : undefined
  const otherRoute =
    !active || !samePoint(active.from, journey.from) || !samePoint(active.to, journey.to)
  const comparison =
    active && !otherRoute && host.env.current
      ? option(host.env.current, now, host.env.authorized?.pace)
      : undefined
  const diff =
    comparison && !comparison.warning && host.active !== (current.savedId ?? journey.id)
      ? best.arrival - comparison.arrival
      : 0
  const isCurrent = host.active === (current.savedId ?? journey.id)
  const updateCurrent =
    isCurrent &&
    journey.id !== host.active &&
    best.r.changes.some(
      (c) =>
        c.checkedAt > (host.env.current?.changes.find((old) => old.index === c.index)?.checkedAt ?? 0),
    )
  const start = best.firstService.updated ?? best.firstService.scheduled
  const stamp = (when: number) => (day(when) === day(now) ? '' : day(when) + ' ') + time(when)
  const sourceLabel =
    journey.source === 'demo'
      ? ''
      : source === 'saved'
        ? tr('Saved · ', '已存方案 · ')
        : tr('New · ', '新查方案 · ')
  return (
    <div className="islandAnswer agentAnswer">
      <div role="status">
        <small>
          {sourceLabel}
          {preferenceLabel(preference)}
        </small>
        <h3>
          {serviceName(journey)} · {best.transfers ? changeCount(best.transfers) : tr('Direct', '直达')}
        </h3>
        {otherRoute && <p>{endpointLabels(journey.from, journey.to).join(' → ')}</p>}
        <p>
          {english ? (
            <>
              Departs {stamp(start)} · {best.predicted ? 'Due' : 'Arrives'} {stamp(best.arrival)}
            </>
          ) : (
            <>
              {stamp(start)} 上车 · {stamp(best.arrival)} {best.predicted ? '预计到达' : '计划到达'}
            </>
          )}
        </p>
        {minutes(Math.abs(diff)) > 0 && (
          <p>
            {english ? (
              <>
                Arrive {minutes(Math.abs(diff))} min {diff > 0 ? 'later' : 'earlier'}
              </>
            ) : (
              <>
                比原方案{diff > 0 ? '晚' : '早'}到 {minutes(Math.abs(diff))} 分钟
              </>
            )}
          </p>
        )}
        {best.caution && <p className="agentCaution">{best.caution}</p>}
      </div>
      {isCurrent && !updateCurrent ? (
        <p className="agentCurrent">{tr('You’re already on this plan', '当前已选这趟车')}</p>
      ) : (
        <button
          className="agentCTA"
          type="button"
          onClick={() => {
            // Recheck time and cancellation evidence at the instant the rider selects it.
            choose(eligible())
          }}
        >
          {updateCurrent
            ? tr('Refresh live times', '更新这趟车况')
            : tr('Choose this trip', '选这趟并查看')}
        </button>
      )}
    </div>
  )
}

// Only a final transcript or a submitted sentence starts a plan. Editing, closing or
// starting over cancels pending work, including a confirmed provider request.
export function useTripAgent(host: AgentHost, initialQuestion = '', confirmedIndex?: number) {
  const request = useRef<AbortController | undefined>(undefined)
  const [answer, setAnswer] = useState<Decision>()
  const [directions, setDirections] = useState<{ input: string; draft: RouteRequest }>()
  const [busy, setBusy] = useState(false)
  useEffect(() => () => request.current?.abort(), [])
  const [cloud, setCloud] = useState<{ draft: Draft; value: unknown; provider: Provider }>()
  const [thinking, setThinking] = useState(false)
  const [pendingPlaces, setPendingPlaces] = useState('')
  const [waiting, setWaiting] = useState<WaitingRequest | undefined>(() =>
    confirmedIndex !== undefined ? {} : initialQuestion ? waitingIntent(initialQuestion) : undefined,
  )
  const [explicit, setExplicit] = useState(confirmedIndex)
  useEffect(() => {
    const hide = () => {
      if (document.hidden || !navigator.onLine) {
        request.current?.abort()
        request.current = undefined
        setThinking(false)
        setBusy(false)
        setCloud(undefined)
      }
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('offline', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('offline', hide)
    }
  }, [])
  async function interpret(draft: Draft, provider: Provider) {
    const c = new AbortController()
    request.current = c
    setThinking(true)
    setPendingPlaces('')
    const patience = setTimeout(() => {
      if (!c.signal.aborted && request.current === c)
        setPendingPlaces(draft.slots.map((s) => savedLabel(s.label)).join(' · '))
    }, 800)
    try {
      const value = await requestInterpretation(provider, draft, c.signal)
      if (!c.signal.aborted && !document.hidden) setCloud({ draft, value, provider })
    } catch (error) {
      if (!c.signal.aborted)
        notice(
          (error as Error).name === 'TimeoutError'
            ? tr('The AI timed out. Try a place name or route number.', '云端超时。请直接说地名或车号。')
            : tr(
                'The AI is unavailable. Try a place name or route number.',
                '云端暂不可用。请直接说地名或车号。',
              ),
        )
    } finally {
      clearTimeout(patience)
      if (request.current === c) {
        request.current = undefined
        setThinking(false)
      }
    }
  }
  function reset() {
    setDirections(undefined)
    setCloud(undefined)
    setThinking(false)
    setWaiting(undefined)
    setExplicit(undefined)
    request.current?.abort()
    request.current = undefined
    setAnswer(undefined)
    setBusy(false)
  }
  function notice(message: string) {
    setAnswer({ kind: 'notice', message, trace: [] })
  }
  async function perform(goal: Goal, permit?: Permit) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    if (permit) {
      setBusy(true)
      setAnswer(undefined)
    }
    const env: Environment = { ...host.env, signal }
    if (host.canQuery)
      env.query = async (from, to, preference) => {
        const current = env.current?.journey
        const parent =
          current && samePoint(current.from, from) && samePoint(current.to, to) ? current.id : undefined
        const save = host.capture(parent)
        const directBatch = preference.mode === 'direct'
        const routes = await plan(from, to, signal, directBatch)
        const lookupId =
          routes.length && !signal.aborted
            ? await save({ mode: 'transit', routes, preference, directBatch }, signal)
            : undefined
        return { routes, lookupId, directBatch }
      }
    try {
      const d = await runAgent(goal, env, permit)
      if (signal.aborted) return
      if (d.kind === 'trip' || d.kind === 'lookup') host.open(d)
      else setAnswer(d)
    } catch {
      if (!signal.aborted)
        notice(
          tr(
            'Couldn’t process this request. Your original trip is saved.',
            '暂时无法处理这次请求，原行程仍保留。',
          ),
        )
    } finally {
      if (!signal.aborted) {
        setBusy(false)
        request.current = undefined
      }
    }
  }
  function start(input: string, trip = false, allowCloud = true) {
    reset()
    const exact = host.env.favorites.some((f) => aliasKey(f.label) === aliasKey(input))
    if (!exact && asksForHelp(input)) {
      notice(
        trip
          ? tr(
              'I can check this trip. Try “Where do I change?” or “How long does it take?”',
              '我可以查看这趟车。试试问「在哪换乘？」或「全程多久？」',
            )
          : tr(
              'I can plan a trip anywhere in Melbourne. Try “How do I get from Fitzroy to St Kilda?”',
              '我可以帮你规划墨尔本的行程。试试「从 Fitzroy 到 St Kilda 怎么去？」',
            ),
      )
      return true
    }
    const at = exact ? undefined : waitingIntent(input)
    if (at) {
      if (trip) setWaiting(at)
      else if (host.env.latest || host.env.current) void perform({ type: 'question', question: input })
      else
        notice(
          tr(
            'Select a transit trip to check other services at your stop.',
            '先选一趟公交，再查同站其他车。',
          ),
        )
      return true
    }
    if (!exact && host.canQuery) {
      const draft = routeRequest(input, host.env.favorites)
      if (draft) {
        // Keep single-tap local shortcuts, including the campus chooser.
        const existing = plannerInput(input, host.env.favorites, 1, false)
        if (!['choose', 'place', 'pair'].includes(existing.kind)) {
          setDirections({ input, draft })
          return true
        }
      }
    }
    const goal = goalFrom(input, host.env.favorites)
    if (!goal) {
      if (blocksTripAction(input)) {
        notice(
          tr(
            'Trip unchanged. Name a destination or ask “Where do I change?”',
            '未更改行程。请直接说目的地，或问「在哪换乘」。',
          ),
        )
        return true
      }
      if (trip) {
        const entry = plannerInput(input, host.env.favorites, 1, false)
        if (['choose', 'pair', 'place'].includes(entry.kind)) {
          host.route(input)
          return true
        }
      }
      if (allowCloud && host.ai && host.env.online && !document.hidden) {
        const draft = cloudDraft(input, host.env.favorites, trip)
        if (draft) {
          void interpret(draft, host.ai)
          return true
        }
      }
      if (
        !exact &&
        !trip &&
        (/^(?:why|when|where|how|who|what|which|can|could|should|would|is|will|are|does|do you)\b/iu.test(
          input,
        ) ||
          /[?？]$/u.test(input))
      ) {
        notice(
          tr(
            'Try “From Carlton to St Kilda” or ask about a trip you’ve opened.',
            '试试「从 Carlton 到 St Kilda」，也可以问已打开的行程。',
          ),
        )
        return true
      }
      return false
    }
    if (goal.type === 'question' && !host.env.latest && !host.env.current) {
      notice(
        tr(
          'Choose a route first. I can then check its stops, arrival time and connections.',
          '先选一趟车，再问站点、到达时间和换乘。',
        ),
      )
      return true
    }
    if (trip && goal.type === 'question' && !goal.target && !goal.unresolved) return false
    void perform(goal)
    return true
  }
  function choose(data?: Suggestion) {
    if (!data) return notice(tr('Routes have changed. Please ask again.', '方案已变化，请再问一次。'))
    host.pick(data)
  }
  let panel
  if (waiting && host.env.current && host.active === host.env.current.journey.id) {
    panel = (
      <WaitingPanel
        key={host.active + JSON.stringify(waiting)}
        j={host.env.current.journey}
        changes={host.env.current.changes}
        online={host.env.online}
        canQuery={host.canQuery}
        ask={waiting}
        victoria={host.victoria}
        pace={host.env.authorized?.id === host.active ? host.env.authorized?.pace : undefined}
        initial={explicit}
        now={host.env.now}
        pick={host.onward}
        saved={selectedTrips(host.env.originals ?? [])}
      />
    )
  } else if (directions) {
    const { from, to, mode } = directions.draft
    panel = (
      <div className="islandAnswer agentAnswer routeReply">
        <div role="status">
          <small>
            {mode === 'walk'
              ? tr('Walk', '步行')
              : mode === 'car'
                ? tr('Drive', '驾车')
                : tr('Public transport', '公共交通')}
          </small>
          <h3>
            {from ? savedLabel(from) + ' → ' + savedLabel(to) : tr('To ', '前往 ') + savedLabel(to)}
          </h3>
          <p>
            {from
              ? tr('Check both places before I look up routes.', '请先核对两个地点。')
              : tr('Where would you like to start?', '你想从哪里出发？')}
          </p>
        </div>
        <button type="button" className="agentCTA" onClick={() => host.route(directions.input)}>
          {from ? tr('Check places', '核对地点') : tr('Choose start', '选择起点')}
        </button>
      </div>
    )
  } else if (thinking) {
    panel = (
      <p className="guideNotice" role="status">
        {pendingPlaces
          ? tr('Checking · ', '正在核对 · ') + pendingPlaces
          : tr('Checking your request…', '正在理解这句话…')}
      </p>
    )
  } else if (cloud) {
    const proposal =
      cloud.provider === host.ai && host.env.online
        ? interpretDraft(cloud.draft, cloud.value, host.env.favorites)
        : undefined
    panel = proposal ? (
      <div className="islandAnswer agentAnswer">
        <div role="status">
          <small>{tr('AI suggestion · Check before continuing', '云端识别 · 请核对')}</small>
          <h3>{proposal.name}</h3>
        </div>
        <button
          className="agentCTA"
          type="button"
          onClick={() => {
            reset()
            if (proposal.kind === 'route') {
              host.route(proposal.text)
              return
            }
            if (!start(proposal.text, false, false)) notice(unavailable)
          }}
        >
          {proposal.kind === 'route' ? tr('Check places', '核对地点') : tr('Show result', '查看结果')}
        </button>
      </div>
    ) : (
      <p className="guideNotice" role="status">
        {unavailable}
      </p>
    )
  } else if (busy)
    panel = (
      <p role="status" className="guideNotice">
        {tr('Finding transit options…', '正在查公交路线…')}
      </p>
    )
  else if (answer?.kind === 'notice')
    panel = (
      <p role="status" className="guideNotice">
        {answer.message}
      </p>
    )
  else if (answer?.kind === 'suggest')
    panel = <SuggestionCard data={answer} host={host} choose={choose} />
  else if (answer?.kind === 'confirm') {
    const { goal, permit } = answer
    const { from, to, preference } = permit
    const direct = preference.mode === 'direct'
    const label = (p: typeof from) => [locationLabel(p.name), p.detail].filter(Boolean).join(' · ')
    panel = (
      <div className="islandAnswer agentAnswer">
        <div role="status">
          <small>{preferenceLabel(preference)}</small>
          <h3>
            {direct
              ? tr('No direct service in the saved results', '原方案里没有可乘的直达车')
              : tr('No suitable service in the saved results', '原方案里没有合适的车次')}
          </h3>
          <p>
            {label(from)} → {label(to)}
          </p>
          <p>
            {tr('This sends both locations to Transitous.', '确认后将起终点坐标发送给 Transitous。')}
          </p>
        </div>
        <button
          type="button"
          className="agentCTA"
          disabled={!host.env.online}
          onClick={() => {
            if (!request.current) void perform(goal, permit)
          }}
        >
          {host.env.online
            ? direct
              ? tr('Find direct services', '查直达路线')
              : tr('Find transit options', '查公交路线')
            : tr('Connect to search', '联网后可查询')}
        </button>
      </div>
    )
  }
  return { start, reset, panel, busy }
}
