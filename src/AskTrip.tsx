import { tr } from './language.ts'
import { useState } from 'react'
import { ArrowUp, ChevronDown, Footprints, RefreshCw } from 'lucide-react'
import { answerTrip, type TripAnswer } from './tripAnswers.ts'
import type { Change, Journey, Point } from './types.ts'
import { day, modeName, routeLabel, time, transport } from './utils.ts'
import { VoiceControl } from './VoiceControl'
import './ask-trip.css'
import type { SearchOrigin } from './searchOrigin.ts'
import { useDiscovery, type ChooseIdea } from './CatIdeas.tsx'
import { shortCommand } from './hybrid.ts'
import { useTripAgent, type AgentHost } from './AgentCard.tsx'

type Props = {
  origin: SearchOrigin
  chooseIdea: ChooseIdea
  agent: AgentHost
  journey: Journey
  changes: Change[]
  now: number
  pace?: number
  protectedUntil?: number
  onWalk: (from: Point, to: Point) => void
  onRefresh: () => void
  busy: boolean
  demo: boolean
  initialQuestion?: string
  confirmedIndex?: number
}

const basisLabel = {
  schedule: tr('Original timetable', '原班计划'),
  live: tr('Service update', '原班更新'),
  hypothetical: tr('What if', '假设推算'),
  unknown: tr('Check status', '车况待核实'),
  guide: tr('About this trip', '仅查本趟行程'),
}

function prompts(rides: Journey['legs'], question: string, answer?: TripAnswer) {
  if (answer?.basis === 'guide') {
    return [
      rides.length > 1
        ? tr('Where do I change?', '在哪换乘？')
        : tr('How long is the final walk?', '下车后走多久？'),
    ]
  }
  if (!answer && rides.length > 2)
    return [tr('How many changes?', '换几次车？'), tr('Where do I change?', '在哪换乘？')]
  if (!answer)
    return rides.length > 1
      ? [tr('Where do I change?', '在哪换乘？'), tr('Can I make my connection?', '换乘来得及吗？')]
      : [tr('Where do I get off?', '在哪下车？'), tr('Which direction?', '坐哪边？')]
  if (
    rides.length > 2 &&
    answer.lines?.length &&
    answer.basis === 'schedule' &&
    /\b(?:change|transfer|switch)\b/i.test(question)
  ) {
    return [tr('Where do I get off?', '在哪下车？'), tr('How many stops?', '一共几站？')]
  }
  const walk = tr('Can I walk from the transfer stop?', '从换乘站走到终点呢？')
  if (answer.basis === 'hypothetical') return [walk, tr('How late is it now?', '现在实际晚了多久？')]
  const next = [
    tr('Which platform?', '几号站台？'),
    tr('How long is the final walk?', '下车后走多久？'),
    tr('Where do I get off?', '在哪下车？'),
  ]
  if (rides.length > 1 && answer.action !== 'walk') {
    const source =
      rides.length === 2 && rides[0].mode !== rides[1].mode
        ? modeName[rides[0].mode].toLowerCase()
        : tr('first service', '上一班')
    next.unshift(tr('What if the ', '如果') + source + tr(' is 6 minutes late?', '晚 6 分钟呢？'), walk)
  }
  return next.filter((text) => text !== question).slice(0, 2)
}

export function AskTrip({
  origin,
  chooseIdea,
  agent,
  journey,
  changes,
  now,
  pace,
  protectedUntil,
  onWalk,
  onRefresh,
  busy,
  initialQuestion = '',
  confirmedIndex,
}: Props) {
  const action = useTripAgent(agent, initialQuestion, confirmedIndex)
  const ideas = useDiscovery(agent.env.favorites, origin, chooseIdea)
  const [draft, setDraft] = useState(initialQuestion.trim())
  const [asked, setAsked] = useState<{ text: string; legIndex?: number }>({ text: draft })
  // Derive the answer again when the clock, updates or walking pace change.
  const answer = asked.text
    ? answerTrip(asked.text, journey, changes, now, {
        pace,
        protectedUntil,
        legIndex: asked.legIndex,
      })
    : undefined
  const visible = !ideas.panel && !action.panel && draft.trim() === asked.text ? answer : undefined
  const rides = transport(journey)
  const first = rides[0]
  const promptsForTrip = prompts(rides, asked.text, visible)
  const walkFrom = visible?.legIndex === undefined ? undefined : journey.legs[visible.legIndex]?.to

  function ask(value: string) {
    const text = shortCommand(value.trim(), agent.env.favorites)
    if (!text) return
    ideas.clear()
    const response = ideas.ask(value.trim())
    setDraft(response ?? text)
    if (response !== undefined) {
      action.reset()
      return
    }
    if (action.start(text, true)) return
    setAsked({ text, legIndex: answer?.legIndex ?? asked.legIndex })
  }

  return (
    <section className="askTrip">
      <form
        className="askField islandBar"
        onSubmit={(event) => {
          event.preventDefault()
          ask(draft)
        }}
      >
        <input
          aria-label={tr('Ask about this trip', '关于这趟行程的问题')}
          value={draft}
          maxLength={240}
          onChange={(event) => {
            ideas.clear()
            action.reset()
            setDraft(event.target.value)
          }}
          onFocus={(event) => {
            if (visible || action.panel || ideas.panel) event.currentTarget.select()
          }}
          placeholder={
            rides.length > 1
              ? tr('Where do I change?', '在哪换乘？')
              : tr('Where do I get off?', '在哪下车？')
          }
          enterKeyHint="send"
          autoComplete="off"
        />
        {!draft.trim() || visible || action.panel || ideas.panel ? (
          <VoiceControl
            mixed={agent.mixedSpeech}
            extended
            onText={ask}
            onStart={() => {
              ideas.clear()
              action.reset()
              setDraft('')
            }}
            hints={[
              tr('I’m still waiting', '我还在等车'),
              tr('Other services here', '同站还有别的车吗'),
              ...rides.map((l) => l.route + tr(' service', ' 路')),
              ...promptsForTrip,
              tr('Which platform', '几号站台'),
              tr('How many stops', '还有几站'),
              tr('Where do I change', '在哪换乘'),
              tr('Where do I get off', '在哪下车'),
            ]}
          />
        ) : (
          <button
            type="submit"
            className="islandSend"
            aria-label={tr('Ask', '提问')}
            disabled={!draft.trim()}
          >
            <ArrowUp size={20} strokeWidth={2.5} />
          </button>
        )}
      </form>

      {ideas.panel ?? action.panel}
      {!ideas.panel && !action.panel && !draft.trim() && (
        <button
          type="button"
          className="smallWait"
          onClick={() => ask(tr('I’m still waiting', '我还在等车'))}
        >
          {tr('Still waiting? Check other services', '还在等车，看看同站其他车')}
        </button>
      )}
      {visible && (
        <div className="islandAnswer" aria-live="polite" aria-atomic="true">
          <article className="answerCard" data-basis={visible.basis}>
            <div className="askBasis">
              {basisLabel[visible.basis]}
              {first && (
                <span className="askBrief">
                  {day(first.start) === day(now) ? '' : day(first.start) + ' '}
                  {time(first.start)} · {routeLabel(first)}
                </span>
              )}
            </div>
            <h3>{visible.title}</h3>
            <p>{visible.summary ?? visible.detail}</p>
            {visible.lines?.length ? (
              <details
                key={asked.text}
                className={'answerMath' + (visible.summary ? ' timingMath' : '')}
              >
                <summary>
                  {visible.summary
                    ? tr('Timing details', '时间明细')
                    : visible.basis === 'guide'
                      ? tr('Original trip', '查看原行程')
                      : tr('Show legs', '查看分段')}
                  <ChevronDown size={14} />
                </summary>
                {visible.summary && <p>{visible.detail}</p>}
                <dl>
                  {visible.lines.map(({ label, value }, i) => (
                    <div key={i}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            ) : null}
            {visible.action === 'walk' && walkFrom && (
              <button
                type="button"
                className="primary askAction"
                onClick={() => onWalk(walkFrom, journey.to)}
              >
                <Footprints size={17} />
                {tr('See walking route', '看步行路线')}
              </button>
            )}
            {visible.action === 'refresh' && (
              <button type="button" className="secondary askAction" disabled={busy} onClick={onRefresh}>
                <RefreshCw size={17} className={busy ? 'spin' : ''} />
                {busy ? tr('Refreshing', '刷新中') : tr('Refresh', '刷新车况')}
              </button>
            )}
          </article>
          {!visible.action && (
            <div className="askPrompts">
              {promptsForTrip.slice(0, 1).map((text) => (
                <button type="button" key={text} onClick={() => ask(text)}>
                  {text}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
