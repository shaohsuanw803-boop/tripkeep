import { tr, english, displayName, changeCount } from './language.ts'
import { platformInfo, platformLabel } from './platform.ts'
import { stopLabel, signNumber } from './stopNames.ts'
import {
  matchingRides,
  namedServiceTarget,
  tripQuestion,
  type Ride,
  type Question,
} from './tripQuestion.ts'
import { isNameOfPlace } from './placeNames.ts'
import { assess } from './risk.ts'
import { destinationEstimate } from './ranking.ts'
import {
  day,
  duration,
  tripLength,
  longConnection,
  isFresh,
  minutes,
  modeName,
  short,
  time,
  walkingPlan,
} from './utils.ts'
import type { Change, Journey } from './types.ts'

export type TripAnswerContext = { pace?: number; legIndex?: number; protectedUntil?: number }
export type TripAnswer = {
  title: string
  detail: string
  summary?: string
  lines?: Array<{ label: string; value: string }>
  /** Journey.legs index. For a walk preview start at this ride's alighting stop. */
  legIndex?: number
  action?: 'refresh' | 'walk'
  basis: 'schedule' | 'live' | 'hypothetical' | 'unknown' | 'guide'
}

const minute = 60_000
export function looksLikeTripQuestion(question: string): boolean {
  return !!tripQuestion(question)
}

function service({ leg }: Ride) {
  if (/^\d+[a-z]?$/i.test(leg.route) && leg.mode !== 'train')
    return english ? modeName[leg.mode] + ' ' + leg.route : leg.route + ' 路' + modeName[leg.mode]
  return [leg.route, modeName[leg.mode]].filter(Boolean).join(' ')
}

function guide(title: string, rides: Ride[]): TripAnswer {
  return {
    title,
    basis: 'guide',
    detail: rides.length
      ? tr(
          'Ask about a route or a leg, like “Where do I get off the first service?”',
          '用线路名或第几段乘车来问，例如「第一段在哪下车？」',
        )
      : tr('Select a transit trip first.', '请先选一趟公交行程。'),
    lines: rides.map((r) => ({
      label: tr('Leg ', '第 ') + (r.order + 1) + tr(' · ', ' 段 · ') + service(r),
      value:
        time(r.leg.start) + ' · ' + r.leg.from.name + (r.leg.direction ? ' → ' + r.leg.direction : ''),
    })),
  }
}

function distance(j: Journey, first: number, end: number) {
  const walks = j.legs.slice(first, end)
  if (!walks.length || walks.some((l) => !Number.isFinite(l.distance) || l.distance <= 0)) return ''
  return Math.ceil(walks.reduce((s, l) => s + l.distance, 0)) + tr(' m, ', ' 米，')
}

function delayLabel(ms: number) {
  if (!ms) return tr('On time', '按原定时刻')
  const absolute = Math.abs(ms)
  const duration = absolute < minute ? tr('under 1', '不到 1') : minutes(absolute)
  return (
    (ms > 0 ? tr('Delayed by ', '晚点 ') : tr('Early by ', '提前 ')) + duration + tr(' min', ' 分钟')
  )
}

// Resolve every explicit reference before using the last answer as context.
// A delayed source and a named connection must be adjacent in this journey.
function selectRides(
  q: Question,
  rides: Ride[],
  focusIndex: number | undefined,
  origin: string,
): { target?: Ride; previous?: Ride; relevant: Ride[] } | TripAnswer {
  const { intent, text } = q
  const transfer = intent === 'connection' || intent === 'transfer'
  let matches = matchingRides(text, rides, intent === 'alight' || intent === 'arrival' ? 'to' : 'from')
  if (intent === 'connection' && q.delay === undefined) {
    const from = text.match(/从(.+?)(?:出发|走|赶|还?来得及)|\b(?:from|leave) (.+?)(?: now\b|[?.]|$)/)
    const place = (from?.[1] ?? from?.[2])?.trim()
    if (place && !/^(?:换乘站|the transfer stop)$/.test(place)) {
      const known = ['起点', '原起点', 'the origin', 'the start', 'now', origin, short(origin)]
      if (!known.some((s) => !s.localeCompare(place, 'en', { sensitivity: 'base' }))) {
        return {
          basis: 'guide',
          title: tr('Check your starting point', '请先确认出发地'),
          detail:
            tr('This estimate starts at ', '只能从原起点 ') +
            origin +
            tr('. Your current location is unknown.', ' 估算。无法确认你现在的位置。'),
        }
      }
      if (matches?.length && matches[0] !== rides[0])
        return guide(
          tr('Check the first service from your original start', '从原起点出发，需先核对第一班车'),
          rides,
        )
      matches ??= [rides[0]]
    }
    if (/现在出发|现在走|从起点|leave now/.test(text)) matches ??= [rides[0]]
  }
  if (intent === 'arrival') {
    const endpoint = /终点|目的地|destination/.test(text)
    const namedPlace = !matches?.length && /^(?:几点|什么时候|何时)到/.test(text)
    const stop = /到站|下车站|到哪站|它|这班|那班/.test(text)
    if ((endpoint && matches?.length !== 0) || (!stop && (!matches || namedPlace)))
      return { relevant: rides }
  }
  const source = q.prior ? matchingRides(q.prior, rides) : undefined
  for (const set of [matches, source]) {
    if (!set) continue
    if (!set.length) return guide(tr('No matching service on this trip', '原班里没有匹配的车次'), rides)
    if (set.length > 1) return guide(tr('Which leg do you mean?', '你指的是哪一段？'), set)
  }
  const focus = rides.find((r) => r.index === focusIndex)
  let target = matches?.[0]
  if (source) {
    const next = rides[source[0].order + 1]
    if (!next || (target && target !== next))
      return guide(tr('Check the next service', '请核对要换乘的下一班车'), rides)
    target = next
  }
  if (!target && intent === 'lastWalk') target = rides.at(-1)
  if (intent === 'walk') {
    if (q.followUp && (!focus || focus.order === 0))
      return {
        basis: 'guide',
        title:
          rides.length > 1
            ? tr('Walk from the transfer stop?', '想从换乘站开始走吗？')
            : tr('This trip is direct', '这趟车直达，没有换乘站'),
        detail:
          rides.length > 1
            ? tr('Ask “Where do I change?” to check the stop.', '先问「在哪换乘？」核对下车站。')
            : tr('Try “How long is the final walk?”', '可以问「下车后走多久？」。'),
      }
    const options = rides.slice(0, -1)
    target ??= (focus && rides[focus.order - 1]) || (options.length === 1 ? options[0] : undefined)
    if (!options.length || target === rides.at(-1))
      return guide(tr('No more changes on this trip', '这趟车没有后续换乘站'), rides)
    if (!target) return guide(tr('Which stop will you walk from?', '从哪一段的下车站开始走？'), options)
  }
  if (
    !target &&
    intent === 'connection' &&
    q.delay === undefined &&
    !q.prior &&
    !/换|转|接|transfer|connection|change/.test(text)
  ) {
    if (!focus && rides.length > 1)
      return guide(tr('Which service do you mean?', '你想核对哪一班车？'), rides)
    target = focus ?? rides[0]
  }
  if (!target && transfer) {
    target = focus && focus.order > 0 ? focus : rides.length === 2 ? rides[1] : undefined
    if (!target && rides.length > 2) {
      // A general request for the transfer stops covers every change.
      // A timing or feasibility question still needs a specific connection.
      if (english && intent === 'transfer' && !q.prior) return { relevant: rides }
      return guide(tr('Which connection?', '你要换乘哪一段？'), rides.slice(1))
    }
  }
  if (!target && !focus && (intent === 'board' || intent === 'departure')) target = rides[0]
  if (!target && intent === 'arrival' && !focus) target = rides.at(-1)
  const overview =
    intent === 'transfers' ||
    (intent === 'status' && !/这班|那班|这趟|那趟|它|\b(?:it|this|that)\b/.test(text))
  target ??= (overview ? undefined : focus) ?? (rides.length === 1 ? rides[0] : undefined)

  const previous = target && transfer ? rides[target.order - 1] : undefined
  const relevant = target ? (previous ? [previous, target] : [target]) : rides
  return { target, previous, relevant }
}

// Historical evidence and retention horizons are never current predictions.
// A failed refresh takes precedence over a once-valid observation.
function observations(changes: Change[], now: number) {
  const latest = new Map<number, Change>()
  for (const c of changes) {
    const prior = latest.get(c.index)
    if (!prior || c.checkedAt >= prior.checkedAt) latest.set(c.index, c)
  }
  const change = (r: Ride) => latest.get(r.index)
  const stamp = (t: number) => (day(t) === day(now) ? '' : day(t) + ' ') + time(t)
  const unknown = (r: Ride, reason?: string): TripAnswer => {
    const c = change(r)
    const expired = c && c.checkedAt < now && !isFresh(c, now)
    return {
      basis: 'unknown',
      action: 'refresh',
      legIndex: r.index,
      title: expired
        ? tr('Last update expired', '上次车况已过期')
        : tr('Can’t verify ', '暂时无法确认') + service(r) + tr(' right now', '车况'),
      detail:
        reason ??
        service(r) +
          tr(' was due at ', ' 原定 ') +
          stamp(r.leg.start) +
          tr('. Refresh this service.', ' 发车。请刷新原班车况。'),
    }
  }

  const check = (r: Ride) => {
    const c = change(r)
    if (!c) return
    if (!isFresh(c, now) || c.status !== 'updated') return unknown(r)
    const start = c.start ?? r.leg.start
    const end = c.end ?? r.leg.end
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end)
      return unknown(r, tr('Times conflict. Refresh to check.', '发车与到站时间冲突，请刷新核对。'))
  }
  function disruption(relevant: Ride[]): TripAnswer | undefined {
    for (const status of ['cancelled', 'skipped'] as const) {
      const blocked = relevant.find((r) => {
        const c = change(r)
        return c && isFresh(c, now) && c.status === status
      })
      if (blocked)
        return {
          title:
            service(blocked) +
            (status === 'cancelled'
              ? tr(' cancelled', ' 已取消')
              : tr(' skips this stop', ' 不停靠所选站')),
          detail:
            tr('Check other services. Your original trip was from ', '请核对其他班次。原计划从 ') +
            blocked.leg.from.name +
            tr(' to ', ' 到 ') +
            blocked.leg.to.name +
            tr('. ', '。'),
          legIndex: blocked.index,
          basis: 'live',
        }
    }
  }
  return { change, stamp, check, unknown, disruption }
}

function serviceStatus(
  text: string,
  rides: Ride[],
  evidence: ReturnType<typeof observations>,
): TripAnswer {
  const { change, stamp, unknown } = evidence
  const lines = []
  const starts = /发车|出发|开车|\b(?:departure|departing)\b/.test(text)
  const ends = /到站|抵达|到达|\b(?:arrival|arriving)\b/.test(text)
  for (const r of rides) {
    const c = change(r)
    if (
      !c ||
      (starts && c.start === undefined) ||
      (ends && c.end === undefined) ||
      (c.start === undefined && c.end === undefined)
    )
      return unknown(r)
    for (const key of ['start', 'end'] as const) {
      const t = c[key]
      if (t === undefined) continue
      lines.push({
        label: service(r) + (key === 'start' ? tr(' departure', ' 发车') : tr(' arrival', ' 到站')),
        value: stamp(t) + ' · ' + delayLabel(t - r.leg[key]),
      })
    }
  }
  return {
    title: tr('Service updates', '原班最新车况'),
    detail: tr(
      'Compared with the timetable. Check the stop display before boarding.',
      '与原定时刻对比，实际时间以站牌为准。',
    ),
    basis: 'live',
    lines,
    legIndex: rides.length === 1 ? rides[0].index : undefined,
  }
}

// A destination stated in a question must belong to this snapshot.
// Never offer a walk to another place or present an ETA for an unknown address.
function destinationInQuestion(q: Question, journey: Journey, rides: Ride[]): Question | TripAnswer {
  if (!['walk', 'lastWalk', 'arrival'].includes(q.intent)) {
    const target = namedServiceTarget([q.prior, q.text].filter(Boolean).join(' '))
    const stops = [journey.to, ...rides.flatMap(({ leg }) => [leg.to, ...leg.stops])]
    const headsign =
      target &&
      rides.some(({ leg }) =>
        [leg.route, leg.direction?.split(/ via /i)[0]].some((s) => s && isNameOfPlace(target, s)),
      )
    if (
      target &&
      !headsign &&
      !stops.some((p) => isNameOfPlace(target, p.name) || isNameOfPlace(target, short(p.name)))
    ) {
      return {
        basis: 'guide',
        title: tr('Can’t verify that destination', '无法确认这趟车去往该地点'),
        detail:
          tr('This trip ends at ', '原终点是 ') +
          displayName(journey.to.name) +
          tr('. Check your trip.', '。请先核对行程。'),
      }
    }
  }
  if (!['walk', 'lastWalk', 'arrival'].includes(q.intent)) return q
  const named = q.text.match(
    /(?:几点(?:钟)?|何时|什么时候|走|步行|下车后?)到\s*(.+?)$|(?:走|步行)去\s*(.+?)$|\b(?:get to|arrive(?:s)? (?:at|in)|walk(?:ing)?(?: from (?:the )?(?:transfer|interchange)(?: stop| station)?)? to) (.+?)$/,
  )
  const walkDestination =
    q.intent === 'arrival'
      ? undefined
      : (q.text.match(/(?:到|(?<!过)去)\s*(.+?)(?=(?:可以|能|还|需)?(?:直接|要)?(?:走|步行))/u)?.[1] ??
        q.text.match(
          /\bto (?!walk\b)(.+?)(?: from (?:the )?(?:transfer|interchange)(?: station| stop)?)?[?.!]*$/,
        )?.[1])
  const place = (walkDestination ?? named?.[1] ?? named?.[2] ?? named?.[3] ?? '')
    .replace(/[?!.。]+$/, '')
    .replace(/(?:还?要走多久|还?要走多远|还要多久)?[吗呢呀啊吧]?\s*$/, '')
    .trim()
  if (!place || /^(?:站|下车站|哪一?站|站台|哪里|哪儿|the stop|the station)$/.test(place)) return q
  const { name } = journey.to
  const school =
    /^(?:学校|校区|(?:the |my )?(?:school|university|campus))$/.test(place) &&
    /学校|大学|校区|\b(?:university|school|college|campus|tafe)\b/i.test(name)
  if (
    school ||
    /^(?:原?终点|目的地|(?:the |my )?destination|the end|there)$/.test(place) ||
    isNameOfPlace(place, name) ||
    isNameOfPlace(place, short(name))
  ) {
    return { ...q, text: q.text.replace(place, /\p{Script=Han}/u.test(q.text) ? '终点' : 'destination') }
  }
  if (
    q.intent === 'arrival' &&
    rides.some(({ leg }) => [leg.to.name, short(leg.to.name)].some((n) => isNameOfPlace(place, n)))
  )
    return q
  return {
    basis: 'guide',
    title: tr('Place not found on this trip', '无法从原行程确认这个地点'),
    detail:
      tr('This trip ends at ', '原终点是 ') +
      displayName(name) +
      tr('. Search again for a different destination.', '。要去其他地方，请重新查路。'),
  }
}

/** Read only the selected journey. No clock, location, history or provider access. */
export function answerTrip(
  question: string,
  journey: Journey,
  changes: Change[],
  now: number,
  context: TripAnswerContext = {},
): TripAnswer {
  const parsed = tripQuestion(question)
  const rides: Ride[] = []
  journey.legs.forEach((leg, index) => {
    if (leg.mode !== 'walk') rides.push({ leg, index, order: rides.length })
  })
  if (
    /昨[天早晚日]|前天|明天|明早|明晚|后天|[上下](?:周|星期|个?月)|\b(?:tomorrow|yesterday|(?:next|last) (?:week|month|night|\w+day))\b/.test(
      [parsed?.prior, parsed?.text ?? question.toLowerCase()].join(' '),
    )
  )
    return {
      basis: 'guide',
      title: tr('This answer covers the selected trip', '只能核对当前原班'),
      detail: tr('Search again for a different date.', '如需其他日期，请重新查询对应行程。'),
    }
  if (!parsed || !rides.length)
    return guide(
      tr('Ask about stops, changes or service updates', '可以问原班的站点、换乘和车况'),
      rides,
    )
  const q = destinationInQuestion(parsed, journey, rides)
  if ('basis' in q) return q
  if (q.intent === 'guide')
    return guide(
      tr('Ask about stops, changes or service updates', '可以问原班的站点、换乘和车况'),
      rides,
    )
  const { intent, text, delay } = q
  const selection = selectRides(q, rides, context.legIndex, journey.from.name)
  if ('basis' in selection) return selection
  const { target, previous, relevant } = selection
  const evidence = observations(changes, now)
  const { change, stamp, unknown } = evidence
  const disruption = evidence.disruption(relevant)
  if (disruption) return disruption

  // A static question can still use the stored stop order offline. For a
  // what-if calculation, both event times come from the original schedule.
  if (delay === undefined && ['status', 'departure', 'arrival', 'connection'].includes(intent)) {
    for (const r of relevant) {
      const error = evidence.check(r)
      if (error) return error
    }
  }
  if (intent === 'duration' || intent === 'walking' || intent === 'overview') {
    const walk = walkingPlan(journey, context.pace)
    const changes = changeCount(rides.length - 1)
    const durationText = tripLength(duration(journey))
    const walkText = walk.total + tr(' min walking', ' 分钟步行')
    const schedule = time(journey.legs[0].start) + ' → ' + time(journey.legs.at(-1)!.end)
    const destination = displayName(journey.to.name)
    const labels = rides.map(service).join(' → ')
    return {
      basis: 'schedule',
      title:
        intent === 'walking'
          ? walkText
          : intent === 'duration'
            ? durationText + ' · ' + changes
            : labels,
      detail:
        intent === 'walking'
          ? (walk.personal
              ? tr('At your selected pace', '按本趟授权步速')
              : tr('Across all walking legs', '所有步行段合计')) +
            ' · ' +
            changes
          : intent === 'duration'
            ? schedule + ' · ' + walkText
            : tr('To ', '前往 ') + destination + ' · ' + durationText + ' · ' + changes,
      lines: journey.legs.flatMap((leg, index) => {
        if (leg.mode === 'walk')
          return walk.steps[index]
            ? [
                {
                  label: walk.steps[index] + tr(' min walk', ' 分钟步行'),
                  value: displayName(leg.from.name) + ' → ' + displayName(leg.to.name),
                },
              ]
            : []
        if (intent === 'walking') return []
        const ride = rides.find((r) => r.index === index)!
        return [
          { label: time(leg.start) + ' · ' + service(ride), value: leg.from.name + ' → ' + leg.to.name },
        ]
      }),
    }
  }
  if (intent === 'status') return serviceStatus(text, relevant, evidence)
  if (intent === 'arrival' && !target) {
    const last = rides.at(-1)!
    const latest = relevant.flatMap((ride) => change(ride) ?? [])
    const result = { journey, changes: latest }
    const risk = assess(journey, latest, now, context.pace, context.protectedUntil)
    const scheduled = journey.legs.at(-1)!.end
    if (
      risk.level === 'miss' ||
      (risk.level === 'unknown' && !risk.finalRideArrival) ||
      risk.level === 'ended'
    ) {
      return {
        basis: 'unknown',
        title: tr('Arrival time unavailable', '无法确认到达时间'),
        detail:
          risk.reason +
          tr('. Destination · ', '。原终点为 ') +
          displayName(journey.to.name) +
          tr(', scheduled at ', '，原定 ') +
          stamp(scheduled) +
          tr('.', ' 到达。'),
      }
    }
    const forecast = destinationEstimate(result, now, context.pace)
    const tail = walkingPlan(journey, context.pace).tail
    const live = change(last)?.end !== undefined
    const prefix = risk.finalRideArrival ? tr('If on board, ', '若已上车，') : ''
    return {
      basis: live ? 'live' : 'schedule',
      title:
        prefix +
        (forecast === undefined ? tr('scheduled ', '原定 ') : tr('expected ', '预计 ')) +
        stamp(forecast ?? scheduled) +
        tr(' at your destination', ' 到达原终点'),
      detail:
        tr('Destination · ', '仅能核对原终点 ') +
        displayName(journey.to.name) +
        tr('. ', '。') +
        (tail
          ? tr('Includes a final walk of about ', '含下车后步行约 ') + tail + tr(' min.', ' 分钟。')
          : ''),
    }
  }
  if (
    rides.length === 1 &&
    (intent === 'transfer' ||
      (intent === 'connection' &&
        !q.prior &&
        delay === undefined &&
        /换乘|换车|转乘|转车|\b(?:transfer|change|connection)\b/.test(text)))
  ) {
    return {
      title: tr('Take ', '乘坐 ') + service(rides[0]) + tr(' direct', ' 直达，无需换乘'),
      detail: tr('Get off at ', '计划在 ') + rides[0].leg.to.name + tr('.', ' 下车。'),
      basis: 'schedule',
      legIndex: rides[0].index,
    }
  }
  if (english && !target && intent === 'transfer' && rides.length > 2) {
    const steps = walkingPlan(journey, context.pace).steps
    const transfers = rides.slice(1).map((next, i) => {
      const prev = rides[i]
      const walk = steps.slice(prev.index + 1, next.index).reduce((sum, n) => sum + n, 0)
      const gap = longConnection(prev.leg, next.leg)
      const off = stopLabel(prev.leg.to.name, prev.leg.mode)
      const board = stopLabel(next.leg.from.name, next.leg.mode)
      return {
        summary: i + 1 + '. ' + off + ' → ' + service(next) + (gap ? ' · ' + gap : ''),
        label: time(next.leg.start) + ' · ' + service(next),
        value:
          (walk ? 'Walk ' + walk + ' min to ' : 'Board at ') +
          board +
          (next.leg.direction ? ' · towards ' + next.leg.direction : ''),
      }
    })
    return {
      basis: 'schedule',
      title: changeCount(transfers.length) + ' · Get off at',
      detail: transfers.map((t) => t.summary).join('\n'),
      lines: transfers.map(({ label, value }) => ({ label, value })),
    }
  }
  if (intent === 'transfers') {
    return {
      title: changeCount(rides.length - 1, true),
      basis: 'schedule',
      detail: rides.map(service).join(' → ') + tr('. ', '。'),
    }
  }
  if (!target && intent === 'direction') {
    return {
      title: tr('Check the destination sign', '请核对车头方向'),
      basis: 'schedule',
      detail: tr(
        'Match the direction as well as the route number.',
        '仅凭线路号无法确认眼前这班车，请对照原班方向。',
      ),
      lines: rides.map((r) => ({
        label: service(r),
        value: r.leg.direction || tr('Direction unavailable', '未提供方向'),
      })),
    }
  }
  if (
    english &&
    intent === 'stops' &&
    !/还|剩|下一站|到哪里了|\b(?:left|remaining|more|next|until|passed|so far|to go)\b/iu.test(text)
  ) {
    const segments = target ? [target] : rides
    const count = (ride: Ride) =>
      ride.leg.stops.length + 1 + (ride.leg.stops.length ? ' stops' : ' stop')
    return {
      basis: 'schedule',
      legIndex: target?.index,
      title: target ? count(target) + ' on ' + service(target) : 'Stops on each service',
      detail: target
        ? 'Get off at ' + stopLabel(target.leg.to.name, target.leg.mode) + '.'
        : segments.map((r) => service(r) + ' · ' + count(r)).join(' → '),
      lines: segments.flatMap((r) =>
        [r.leg.from, ...r.leg.stops, r.leg.to].map((point, i) => ({
          label: !i ? 'Board' : i > r.leg.stops.length ? 'Get off' : 'Stop ' + i,
          value: stopLabel(point.name, r.leg.mode),
        })),
      ),
    }
  }
  if (english && !target && intent === 'alight' && rides.length > 1) {
    const last = rides.at(-1)!
    return {
      basis: 'schedule',
      title: 'Get off at ' + stopLabel(last.leg.to.name, last.leg.mode),
      detail: 'Leave ' + service(last) + ' here for ' + displayName(journey.to.name) + '.',
      lines: rides.map((r) => ({
        label: time(r.leg.end) + ' · ' + service(r),
        value: stopLabel(r.leg.to.name, r.leg.mode),
      })),
    }
  }
  if (!target && (intent === 'stops' || intent === 'alight')) {
    return {
      title:
        intent === 'stops'
          ? tr('Remaining stops unknown', '无法确认还剩几站')
          : tr('Your planned stop', '原计划的下车站'),
      basis: 'schedule',
      detail: tr(
        'There’s no live progress. Check your planned stop by route.',
        '没有乘车进度，可按线路核对计划下车站。',
      ),
      lines: rides.map((r) => ({ label: service(r), value: r.leg.to.name })),
    }
  }
  if (!target) return guide(tr('Which leg do you mean?', '你指的是哪一段？'), rides)
  const { index: legIndex, leg } = target
  const name = service(target)
  const scheduled = { basis: 'schedule' as const, legIndex }
  const direction = leg.direction
    ? tr('towards ', '开往 ') + leg.direction
    : tr('Direction unavailable', '原班未记录方向')
  const platform = platformInfo(leg, change(target), now)
  if (platform.blocked && ['board', 'transfer', 'direction', 'connection'].includes(intent))
    return unknown(target)
  const { original, current, changed, unverified, lastKnown } = platform
  const label = (value: string) => platformLabel(leg, value)
  const pending = !current && (lastKnown || unverified)
  const shown = pending
    ? undefined
    : (current ??
      original ??
      (english && leg.mode === 'tram' ? signNumber(leg.from.name, leg.mode) : undefined))
  const stop =
    changed && original && leg.from.name.endsWith('#' + original)
      ? leg.from.name.slice(0, -original.length - 1).trimEnd()
      : english && leg.mode === 'tram' && shown
        ? leg.from.name
            .replace(/^(?:stop\s+)?[a-z]?\d+[a-z]?\s*[-–]\s*(?=\p{L})/iu, '')
            .replace(/#\s*[a-z]?\d+[a-z]?\s*$/iu, '')
            .trim()
        : leg.from.name
  const start = stop + (shown && !stop.endsWith('#' + shown) ? ' · ' + label(shown) : '')
  const source: Pick<TripAnswer, 'basis' | 'action' | 'legIndex'> = {
    legIndex,
    basis: current ? 'live' : pending ? 'unknown' : 'schedule',
    ...(pending || platform.stale ? { action: 'refresh' } : {}),
  }
  let note =
    (changed || pending) && original ? tr('Scheduled ', '原定 ') + label(original) + tr('. ', '。') : ''
  if (lastKnown)
    note +=
      tr('Last shown · ', '上次显示 ') + label(lastKnown) + tr('. Check at the stop.', '，当前待核实。')
  else if (pending && unverified)
    note += tr('Recorded as ', '记录为 ') + label(unverified) + tr('. Check at the stop.', '，请核实。')
  switch (intent) {
    case 'walk':
      return {
        title: tr('Walk from ', '从 ') + short(target.leg.to.name) + tr('', ' 步行'),
        detail: target.leg.to.name + ' → ' + displayName(journey.to.name) + tr('. ', '。'),
        basis: 'schedule',
        legIndex: target.index,
        action: 'walk',
      }
    case 'board':
      return {
        ...source,
        title: shown ? label(shown) : stop,
        detail:
          (shown ? stop + ' · ' : '') +
          name +
          ' · ' +
          direction +
          tr('. ', '。') +
          note +
          (pending || shown
            ? ''
            : tr('Check the platform signs on site.', '原班没有提供站台号，请核对现场标识。')),
      }
    case 'direction':
      return {
        ...scheduled,
        title: name + ' · ' + direction,
        detail:
          tr('Board at ', '原定从 ') +
          stop +
          tr(
            '. Check the route number and direction on the destination sign.',
            ' 上车。仅凭线路号无法确认眼前这班车，请核对车头和站牌。',
          ),
      }
    case 'alight':
      return {
        ...scheduled,
        title: tr('Get off at ', '在 ') + stopLabel(leg.to.name, leg.mode) + tr('', ' 下车'),
        detail:
          name + ' · ' + direction + tr(' · due at ', '，原定 ') + stamp(leg.end) + tr('.', ' 到站。'),
      }
    case 'stops':
      return {
        ...scheduled,
        title: tr('Remaining stops unknown', '无法确认还剩几站'),
        detail:
          tr('No live progress. ', '没有乘车进度。') +
          name +
          tr(' · Planned stops', ' 保存的站序如下。'),
        lines: [leg.from, ...leg.stops, leg.to].map((p, i) => ({
          label: !i
            ? tr('Board', '上车')
            : i > leg.stops.length
              ? tr('Get off', '下车')
              : tr('Stop ', '途经 ') + i,
          value: stopLabel(p.name, leg.mode),
        })),
      }
    case 'lastWalk': {
      if (target !== rides.at(-1))
        return guide(
          tr(
            'You still need to change. Walk from that stop to the destination?',
            '这段下车后还要换乘，想从换乘站步行到终点吗？',
          ),
          rides,
        )
      const plan = walkingPlan(journey, context.pace)
      return {
        ...scheduled,
        title: plan.tail
          ? tr('Final walk · about ', '下车后步行约 ') + plan.tail + tr(' min', ' 分钟')
          : tr('No final walk listed', '原班未列出末段步行'),
        detail:
          tr('From ', '从 ') +
          leg.to.name +
          tr(' to ', ' 到 ') +
          displayName(journey.to.name) +
          tr('. ', '。') +
          (plan.tail
            ? distance(journey, legIndex + 1, journey.legs.length).replace(/ m, $/, ' m. ') +
              (plan.personal
                ? tr('Based on your pace.', '按本趟步速估算。')
                : tr('Based on the timetable.', '按原计划估算。'))
            : ''),
      }
    }
    case 'transfer': {
      if (!previous)
        return guide(tr('This is the first leg. No change needed.', '这是第一段乘车，无需换乘'), rides)
      const walk = walkingPlan(journey, context.pace)
        .steps.slice(previous.index + 1, legIndex)
        .reduce((s, n) => s + n, 0)
      const gap = longConnection(previous.leg, leg)
      const path = walk
        ? tr('Walk ', '步行 ') +
          distance(journey, previous.index + 1, legIndex).replace(/ m, $/, ' m · ') +
          tr('about ', '约 ') +
          walk +
          tr(' min. ', ' 分钟。')
        : ''
      return {
        ...source,
        title: tr('Get off at ', '在 ') + previous.leg.to.name + tr('', ' 下车'),
        detail:
          (gap
            ? tr('Scheduled · ', '原定 · ') +
              gap +
              ' (' +
              time(previous.leg.end) +
              ' → ' +
              time(leg.start) +
              tr('). ', ')。')
            : '') +
          path +
          tr('At ', '在 ') +
          start.replace(previous.leg.to.name + '/', '') +
          tr(', take ', ' 换乘 ') +
          name +
          tr(', ', '，') +
          direction +
          tr('. ', '。') +
          note,
      }
    }
    case 'departure':
    case 'arrival': {
      const key = intent === 'departure' ? 'start' : 'end'
      const event = intent === 'departure' ? tr('departure', '发车') : tr('arrival', '到站')
      const update = change(target)?.[key]
      if (update === undefined && /现在|实际|实时|最新|\b(?:now|actual|live)\b/.test(text))
        return unknown(target)
      return {
        basis: update === undefined ? 'schedule' : 'live',
        legIndex,
        title:
          name +
          (update === undefined ? tr(' scheduled ', ' 原定 ') : tr(' expected ', ' 预计 ')) +
          stamp(update ?? leg[key]) +
          ' ' +
          event,
        detail:
          (key === 'start' ? stop : leg.to.name) +
          (update === undefined
            ? tr('. ', '。')
            : tr(' · scheduled ', ' · 原定 ') + stamp(leg[key]) + tr('. ', '。')),
      }
    }
    case 'connection': {
      // Use the same boarding calculation as the itinerary. The hypothetical
      // arrival is a transient input and never replaces a stored observation.
      const updates = relevant.flatMap((r) => change(r) ?? [])
      const hypothetical = delay !== undefined
      if (hypothetical && !previous)
        return guide(tr('No such change on this trip', '原班没有这次换乘'), rides)
      const at = hypothetical ? journey.legs[0].start : now
      const inputs: Change[] =
        hypothetical && previous
          ? [
              {
                index: previous.index,
                status: 'updated',
                checkedAt: at,
                end: previous.leg.end + delay * minute,
              },
            ]
          : updates
      const { boarding, margin, walkMin } = assess(
        journey,
        inputs,
        at,
        context.pace,
        context.protectedUntil,
        legIndex,
      )
      if (!boarding || margin === null)
        return unknown(
          target,
          tr(
            'Departure has passed. Check whether you’re on board.',
            '原班发车时间已过，无法确认是否已上车。',
          ),
        )
      const { readyAt, departsAt, entryMin, base } = boarding
      const live =
        change(target)?.start !== undefined && (!previous || change(previous)?.end !== undefined)
      const pickup = previous ? previous.leg.to.name : displayName(journey.from.name)
      let detail =
        base > now
          ? tr('Assumes you get off at ', '若 ') +
            stamp(base) +
            tr(' at ', ' 在 ') +
            pickup +
            tr('. ', ' 下车。')
          : tr('Assumes you leave ', '若现在从 ') + pickup + tr(' now. ', ' 出发。')
      if (hypothetical && previous)
        detail =
          tr('Assumes ', '假设 ') +
          service(previous) +
          tr(' runs ', ' 晚 ') +
          delay +
          tr(' min late and ', ' 分钟，') +
          name +
          tr(' leaves on time.', ' 按时发车。')
      else if (!live)
        detail += tr('Missing live times use the timetable.', '未更新的时刻按原定计划估算。')
      const verdict = margin < 0 ? tr('Too late for ', '赶不上 ') : tr('On track for ', '预计能赶上 ')
      return {
        basis: hypothetical ? 'hypothetical' : live ? 'live' : 'schedule',
        legIndex,
        detail,
        title:
          margin === 0
            ? tr('Time is tight · ', '时间紧，') + stamp(departsAt) + tr(' ', ' 的 ') + name
            : verdict + stamp(departsAt) + tr(' ', ' 的 ') + name,
        summary:
          stamp(readyAt - entryMin * minute) +
          tr(' at the stop · ', ' 走到，') +
          stamp(readyAt) +
          tr(' on the platform. ', ' 到站台。') +
          (margin < 0
            ? tr('Late by ', '比发车晚 ') + Math.abs(margin) + tr(' min', ' 分钟')
            : margin === 0
              ? tr('Exactly at departure time', '正好是发车时间')
              : tr('Time before departure · ', '距发车还有 ') + margin + tr(' min', ' 分钟')),
        lines: [
          {
            label: tr('Walk ', '步行 ') + walkMin + tr(' min', ' 分钟'),
            value: stamp(readyAt - entryMin * minute) + tr(' finish', ' 走完'),
          },
          {
            label: tr('Allow ', '另留 ') + entryMin + tr(' min to enter', ' 分钟进站'),
            value: stamp(readyAt) + tr(' ready', ' 准备好'),
          },
          {
            label:
              margin < 0
                ? tr('After departure', '比发车晚')
                : margin === 0
                  ? tr('At the platform', '到站时间')
                  : tr('Time before departure', '距发车还有'),
            value:
              margin === 0
                ? tr('At departure', '刚好是发车时间')
                : Math.abs(margin) + tr(' min', ' 分钟'),
          },
        ],
      }
    }
  }
}
