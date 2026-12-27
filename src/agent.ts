import { tr } from './language.ts'
import { planner, type Action, type GoalFacts } from 'goap-solver'
import {
  blocksTripAction,
  extractPreference,
  travelWords,
  recallMode,
  type DirectionChoice,
  type Recall,
} from './utterance.ts'
import { aliasKey, type Favorite } from './favorites.ts'
import { readShortcut, samePoint } from './shortcuts.ts'
import { tripQuestion } from './tripQuestion.ts'
import { rank, paceForService, type Preference, type Option } from './ranking.ts'
import { endpoints, lookupLabel, sameLookup, type Lookup, type LookupDraft } from './lookup.ts'
import { isNameOfPlace } from './placeNames.ts'
import { sameService } from './identity.ts'
import { choicesWithEvidence, selectedTrips, type Evidence } from './candidates.ts'
import type { Journey, Point, Result } from './types.ts'

export type Goal =
  | { type: 'resume'; mode: Recall }
  | { type: 'question'; question: string; target?: Point; unresolved?: string }
  | { type: 'recommend'; preference?: DirectionChoice; pair?: { from: string; to: string } }
export function goalFrom(raw: string, favorites: Favorite[]): Goal | undefined {
  const text = raw.trim().normalize('NFKC')
  if (!text || text.length > 256 || /[\r\n]/.test(text)) return
  if (favorites.some((f) => aliasKey(f.label) === aliasKey(text)) || blocksTripAction(text)) return
  const mode = recallMode(text)
  if (mode) return { type: 'resume', mode }
  const request = extractPreference(travelWords(text))
  if (request.invalid) return
  if (request.request && request.preference) {
    // Only an exact pair can bypass the editor. A correction, missing start or
    // ambiguous campus must go through the ordinary confirmation screen.
    const pair = readShortcut(request.request, favorites, 1)
    if (pair.kind === 'pair')
      return {
        type: 'recommend',
        preference: request.preference,
        pair: { from: pair.origin.id, to: pair.destination.id },
      }
  }

  if (request.request === '' && !request.invalid)
    return { type: 'recommend', preference: request.preference }
  if (
    /^(?:能|可以)?(?:请|帮我|给我)?(?:查一下|查看|查下)?(?:(?:上次|刚才)(?:查的|的)?(?:公交方案|方案|路线)?[ ,]*)?(?:有没有|有|还有|能不能换成|看看|想看|有没有更|哪条|哪一条|哪个|能不能|我要|只看|要|可以|帮我挑)?(?:条|一条|一班|班|更|个)?(?:不换车|直达|不用换乘|不换乘)(?:的|的车|车|的线路|的方案|可以坐)?[吗呢吧]?[?。!]*$/u.test(
      text,
    )
  )
    return { type: 'recommend', preference: { mode: 'direct' } }
  if (!tripQuestion(text)) return
  // An explicit saved destination has to match the trip in question. Do not silently
  // substitute an earlier trip if the latest search has not selected a service.
  const target = text.match(
    /(?:去|前往|回)(.{1,36}?)(?:的?那(?:趟|班|条|次)|的(?:车|公交|路线|行程))/u,
  )?.[1]
  if (target) {
    const match = favorites.find((f) => aliasKey(f.label) === aliasKey(target))
    const suffix = text.replace(
      /^.*?(?:的?那(?:趟|班|条|次)(?:车|路线|行程)?|的(?:车|公交|路线|行程))[ ,]*/u,
      '',
    )
    return {
      type: 'question',
      question: tripQuestion(suffix) ? suffix : text,
      target: match?.point,
      unresolved: match ? undefined : target,
    }
  }
  // A "change trains" phrase can be part of a new destination instruction.
  if (
    request.preference ||
    /(?:从.+(?:到|去|回|前往)|(?:去|前往|送我到|带我到|回到)[^哪几]|回家|\b(?:from .+ to|go to|take me to)\b)/iu.test(
      text,
    )
  )
    return
  return { type: 'question', question: raw.trim() }
}

type Batch = { routes: Result[]; lookupId?: string; directBatch?: boolean }
type Endpoints = Pick<Journey, 'from' | 'to'>
export type Permit = Endpoints & { id: string; preference: Preference }
export type Environment = {
  now: number
  clock?: () => number
  current?: Result
  currentViewOrder?: number
  authorized?: { id: string; pace: number }
  latest?: Lookup
  lookups?: Lookup[]
  candidates?: Result[]
  originals?: Evidence
  favorites: Favorite[]
  preference: Preference
  online: boolean
  read: (id: string) => Promise<LookupDraft | undefined>
  query?: (from: Point, to: Point, preference: Preference) => Promise<Batch>
  signal?: AbortSignal
}
type Outcome =
  | { kind: 'trip'; trip: Journey; question?: string }
  | { kind: 'lookup'; row: Lookup; draft: LookupDraft; question?: string }
  | {
      kind: 'suggest'
      best: Option
      savedId?: string
      batch: Batch
      preference: Preference
      source: 'saved' | 'new'
    }
  | { kind: 'confirm'; permit: Permit; goal: Extract<Goal, { type: 'recommend' }> }
  | { kind: 'notice'; message: string }
export type Decision = Outcome & { trace: string[] }
const sameRoute = (a: Endpoints, b: Endpoints) => samePoint(a.from, b.from) && samePoint(a.to, b.to)
const usable = (results: Result[], target: Endpoints) =>
  results.filter((row) => sameRoute(row.journey, target))
// Use the same evidence policy as the results list and apply the pace grant to
// one service only. UI revalidation calls this function again immediately on tap.
export function evaluateBatch(batch: Batch, preference: Preference, env: Environment) {
  const saved = selectedTrips(env.originals ?? (env.current ? [env.current] : []))
  const current = (r: Result) =>
    env.current?.journey.id === r.journey.id
      ? env.current
      : saved.find((item) => item.journey.id === r.journey.id)
  const routes = choicesWithEvidence(batch.routes, null, env.originals ?? saved).map((r) =>
    r.journey.source === 'demo' ? (current(r) ?? r) : r,
  )
  const grant =
    env.authorized && env.current && env.authorized.id === env.current.journey.id
      ? paceForService(routes, env.current.journey, env.authorized.pace)
      : undefined
  const best = rank(routes, preference, env.clock?.() ?? env.now, grant).best
  if (!best) return
  const j = best.r.journey
  const savedId = saved.find((s) => s.journey.id === j.id || sameService(s.journey, j))?.journey.id
  return { best, savedId, batch: { ...batch, routes } }
}
// An API grant comes from one button gesture, for the displayed pair of endpoints and
// the displayed preference only. No destination, model output or text can grant it.
function permitted(
  permit: Permit | undefined,
  subject: Endpoints & { id: string },
  preference: Preference,
) {
  return (
    !!permit &&
    permit.id === subject.id &&
    (['from', 'to'] as const).every(
      (side) => permit[side].lat === subject[side].lat && permit[side].lon === subject[side].lon,
    ) &&
    permit.preference.mode === preference.mode &&
    permit.preference.tolerance === preference.tolerance
  )
}

// A bounded goal-oriented action planner. The solver predicts a path from the facts.
// Execute one tool, observe its real return value, discard the predicted tail, then replan.
// Each source can be read once. Failures do not enable network access or write a selection.
export async function runAgent(goal: Goal, env: Environment, permit?: Permit): Promise<Decision> {
  const trace: string[] = []
  const finish = (o: Outcome): Decision => ({ ...o, trace })
  const note = (message: string) => finish({ kind: 'notice', message })
  const stop = tr('Cancelled.', '已停止这次操作。')
  if (env.signal?.aborted) return note(stop)
  const pick = goal.type === 'recommend'
  const pair = pick ? goal.pair : undefined
  const requestMode = goal.type === 'resume' ? goal.mode : 'latest'
  let row = env.latest
  const trip = env.current?.journey
  if (requestMode === 'service' || requestMode === 'transit') {
    const preview =
      row?.mode === 'transit' ? row : env.lookups?.find((r) => r.mode === 'transit' && !r.detour)
    row =
      trip && (!row || !preview || preview.viewOrder <= (env.currentViewOrder ?? 0))
        ? undefined
        : preview
  } else if (requestMode !== 'latest' && requestMode !== row?.mode) {
    row = env.lookups?.find((r) => r.mode === requestMode && !r.detour)
  }
  let subject: (Endpoints & { id: string }) | undefined = row ?? trip
  if (pair) {
    const from = env.favorites.find((f) => f.id === pair.from)
    const to = env.favorites.find((f) => f.id === pair.to)
    if (!from || !to || samePoint(from.point, to.point))
      return note(
        tr(
          'Saved places changed. Choose both locations again.',
          '收藏地点已变更，请重新选择起点和终点。',
        ),
      )
    subject = { id: 'pair-' + from.id + '-' + to.id, from: from.point, to: to.point }
    row = undefined
  }
  if (!subject)
    return note(
      tr('Nothing to resume yet. Search for a route first.', '还没有可恢复的路线。先查一条路线。'),
    )
  if (!row && (requestMode === 'walk' || requestMode === 'car'))
    return note(tr('No saved route for ', '没有保存过') + lookupLabel(requestMode) + tr('.', '。'))
  if (
    goal.type === 'question' &&
    ((goal.unresolved && !isNameOfPlace(goal.unresolved, subject.to.name)) ||
      (goal.target && !samePoint(goal.target, subject.to)))
  )
    return note(
      tr(
        'Destination mismatch. Choose the right trip in Recent trips.',
        '这趟行程的终点不匹配。请从最近行程选择要问的那一趟。',
      ),
    )
  const question = goal.type === 'question' ? goal.question : undefined
  const currentOptions = usable(env.candidates ?? [], subject)
  const saved = selectedTrips(env.originals ?? (env.current ? [env.current] : []))
  const originalOptions = usable(saved, subject).filter(
    (r) => !currentOptions.some((c) => c.journey.id === r.journey.id),
  )
  const context = subject
  const sameBatch =
    pick && row?.mode !== 'transit'
      ? env.lookups?.find(
          (x) => x.mode === 'transit' && sameRoute(x, context) && (!x.detour || x.detour === trip?.id),
        )
      : undefined
  const cache = pick ? (row?.mode === 'transit' ? row : sameBatch) : row
  let batch: Batch | undefined
  let pref: Preference | undefined
  let source: 'saved' | 'new' = 'saved'
  const used = new Set<string>()
  // A single eligible service is not enough to decide "earliest" or "fewest
  // transfers". Gather the finite, matching local sources before ranking them.
  const complete = { session: true, archive: true, cached: true }
  const facts: GoalFacts = {
    options: false,
    preference: false,
    ready: false,
    journey: false,
    preview: false,
    session: !currentOptions.length,
    archive: !originalOptions.length,
    cached: !cache,
  }
  const previewOwners = new Map<string, string>()
  function gather(routes: Result[], snapshot?: { lookupId: string; directBatch: boolean }) {
    const seen = new Set(batch?.routes.map((r) => r.journey.id))
    if (snapshot) {
      for (const { journey } of routes) {
        if (!previewOwners.has(journey.id)) previewOwners.set(journey.id, snapshot.lookupId)
      }
    }
    batch = {
      routes: [...(batch?.routes ?? []), ...routes.filter((r) => !seen.has(r.journey.id))],
      lookupId: batch?.lookupId ?? snapshot?.lookupId,
      directBatch: !!snapshot?.directBatch && !batch?.routes.length,
    }
    facts.options = batch.routes.length > 0
  }
  const target: GoalFacts = pick ? { ready: true } : row ? { preview: true } : { journey: true }
  for (let i = 0; i < 8; i++) {
    if (env.signal?.aborted) return note(stop)
    // Only eligible capabilities are exposed to the planner. There is no general fetch,
    // GPS, delete, subscription, or settings tool.
    const tools: Action[] = []
    function add(name: string, preconditions: GoalFacts, effects: GoalFacts, priority = 0) {
      if (!used.has(name)) tools.push({ name, preconditions, effects, priority })
    }
    if (pick) {
      add('preferences', {}, { preference: true }, 8)
      if (currentOptions.length) add('session', { session: false }, { session: true, options: true }, 7)
      if (originalOptions.length)
        add('saved-services', { archive: false }, { archive: true, options: true }, 4)
      if (pref && env.query && env.online && permitted(permit, subject, pref))
        add('route', { ...complete, preference: true, options: false }, { options: true }, 0)
      add('rank', { ...complete, options: true, preference: true }, { ready: true })
    } else if (!row && trip) add('original', {}, { journey: true })
    if (cache) add('read-query', { cached: false }, { options: true, cached: true, preview: true }, 6)
    // If nothing local can satisfy the goal, preferences are still needed to
    // describe an exact, consent-gated query. A declined request ends here.
    const solution =
      planner(facts, target, tools) ??
      (pick && !pref ? planner(facts, { preference: true }, tools) : null)
    const next = solution?.[0]?.name
    if (!next) {
      if (!pick || !pref)
        return note(
          tr(
            'Original trip unavailable. Choose another from Recent trips.',
            '找不到原记录，请在最近行程中重新选择。',
          ),
        )
      if (permit && !permitted(permit, subject, pref))
        return note(
          tr('Your places or preferences changed. Check again.', '起终点或偏好已变更，请重新确认。'),
        )
      if (!env.online)
        return note(
          tr(
            'No match in saved options. Reconnect to search again.',
            '已保存的方案中没有符合条件的班次。联网后可以重新查路。',
          ),
        )
      if (!env.query)
        return note(
          pref.mode === 'direct'
            ? tr('No direct service among your saved options.', '已存方案里没有可乘的直达车。')
            : tr('No matching service among your saved options.', '已存方案里没有符合条件的车次。'),
        )
      if (used.has('route'))
        return note(
          pref.mode === 'direct'
            ? tr('No direct service found.', '本次查询没有找到可乘的直达车。')
            : tr('No services match this request.', '本次查询没有找到符合条件的车次。'),
        )
      return finish({
        kind: 'confirm',
        goal,
        permit: { id: subject.id, from: subject.from, to: subject.to, preference: pref },
      })
    }
    trace.push(next)
    if (next !== 'rank') used.add(next)
    switch (next) {
      case 'preferences': {
        if (!pick) return note(stop)
        pref = { ...env.preference, ...goal.preference }
        facts.preference = true
        break
      }
      case 'original':
        if (!trip) return note(stop)
        return finish({ kind: 'trip', trip, question })
      case 'read-query': {
        if (!cache) return note(stop)
        let draft: LookupDraft | undefined
        try {
          draft = await env.read(cache.id)
        } catch {
          return note(
            tr('Can’t read local trips. Try again later.', '本机记录暂时无法读取，请稍后再试。'),
          )
        }
        if (env.signal?.aborted) return note(stop)
        if (!draft || draft.mode !== cache.mode || !sameRoute(cache, endpoints(draft)))
          return note(
            tr('Search expired or removed. Try again.', '这次查询已过期或被删除，请重新查路。'),
          )
        if (!pick) {
          if (question && draft.mode !== 'transit')
            return note(
              tr('Your last search was ', '上次查的是') +
                lookupLabel(draft.mode) +
                tr(
                  '. Open a transit trip from Recent trips to ask about a service.',
                  '，没有公交班次。请从最近行程选择要问的那一趟。',
                ),
            )
          return finish({ kind: 'lookup', row: cache, draft, question })
        }
        if (draft.mode !== 'transit') return note(stop)
        gather(usable(draft.routes, subject), { lookupId: cache.id, directBatch: draft.directBatch })
        // Only an explicit recommendation compares departure sets. Resuming
        // or asking about the original search must keep that exact snapshot.
        const earlier = env.lookups?.find(
          (r) => r.id !== cache.id && r.viewOrder < cache.viewOrder && sameLookup(r, cache),
        )
        if (earlier) {
          const prior = await env.read(earlier.id).catch(() => undefined)
          if (env.signal?.aborted) return note(stop)
          if (prior?.mode === 'transit' && sameRoute(earlier, endpoints(prior)))
            gather(usable(prior.routes, subject), {
              lookupId: earlier.id,
              directBatch: prior.directBatch,
            })
        }
        facts.cached = true
        break
      }
      case 'session':
        gather(currentOptions)
        facts.session = true
        break
      case 'saved-services':
        gather(originalOptions)
        facts.archive = true
        break
      case 'route':
        if (!pref || !env.query || !permitted(permit, subject, pref) || !env.online) return note(stop)
        try {
          const response = await env.query(subject.from, subject.to, pref)
          if (env.signal?.aborted) return note(stop)
          source = 'new'
          batch = { ...response, routes: usable(response.routes, subject) }
          facts.options = batch.routes.length > 0
        } catch {
          return note(
            env.signal?.aborted
              ? stop
              : tr(
                  'Search failed. Your original trip is still here.',
                  '这次查路没有成功，原行程仍然保留。',
                ),
          )
        }
        break
      case 'rank': {
        if (!batch || !pref) return note(stop)
        const result = evaluateBatch(batch, pref, env)
        if (result) {
          // Selecting a service from another source must not consume an unrelated preview.
          if (source === 'saved') result.batch.lookupId = previewOwners.get(result.best.r.journey.id)
          return finish({ kind: 'suggest', ...result, preference: pref, source })
        }
        // e.g. the cached direct tram is cancelled. Remove that evidence from the
        // action state instead of trusting the planner's optimistic effect.
        facts.options = false
        break
      }
      default:
        return note(stop)
    }
  }
  return note(
    tr(
      'No suitable service found. Try a new search from your original trip.',
      '没有找到合适的班次，可从原行程重新查路。',
    ),
  )
}
