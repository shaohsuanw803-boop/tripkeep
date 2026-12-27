import { plan } from './api.ts'
import { choicesWithEvidence } from './candidates.ts'
import { tr } from './language.ts'
import type { CaptureLookup } from './lookup.ts'
import { landmarks } from './places.ts'
import type { Preference } from './ranking.ts'
import { isDemoCross } from './roadSamples.ts'
import { samePoint } from './shortcuts.ts'
import type { Journey, Point, Result } from './types.ts'

/** The result set and its history identity travel together. An empty extra
 * list means we already tried a direct search and found no other services. */
export type TransitBatch = {
  results: Result[]
  extra: Result[] | null
  directOnly: boolean
  lookupId?: string
  savedAt?: number
  replayedAt?: number
}

// This view can round-trip through Drive or Walk, but is never saved to disk.
export type TransitView = TransitBatch & {
  pref: Preference
  privatePicks: boolean[]
  tramOnly: boolean
  question?: string
}

type Search = {
  from: Point
  to: Point
  signal: AbortSignal
  base?: Journey
  preference: Preference
  direct: boolean
  tramOnly?: boolean
  supplement?: TransitBatch
  sample?: Result[]
}

/** Reserve the history position before the network call. A superseded request
 * must not show results, even when it was cancelled while saving a preview. */
export async function searchTransit(
  { from, to, signal, base, preference, direct, tramOnly, supplement, sample }: Search,
  capture: CaptureLookup,
  route = plan,
): Promise<TransitBatch | undefined> {
  if (signal.aborted) return
  if (Math.abs(from.lat - to.lat) + Math.abs(from.lon - to.lon) < 0.0001)
    throw new Error(tr('Choose two places farther apart.', '起点和终点太近，请选择不同地点'))
  if (sample && (!isDemoCross(from) || !samePoint(to, landmarks[1])))
    throw new Error(
      tr(
        'The demo goes from Southern Cross to the University of Melbourne. Swap the stops.',
        '演示路线仅从 Southern Cross 到墨尔本大学，请交换起终点。',
      ),
    )

  const record = capture(
    base && samePoint(base.from, from) && samePoint(base.to, to) ? base.id : undefined,
  )
  const routes = sample ?? (await route(from, to, signal, direct, tramOnly ? 'TRAM' : undefined))
  if (signal.aborted) return
  const batch: TransitBatch = supplement
    ? { ...supplement, extra: routes }
    : { results: routes, directOnly: direct, extra: null }
  if (!routes.length) return batch

  const directBatch = direct && !supplement
  const mode = directBatch
    ? 'direct'
    : !direct && preference.mode === 'direct'
      ? 'fewer'
      : preference.mode
  const lookupId = await record(
    {
      mode: 'transit',
      routes: supplement ? choicesWithEvidence(supplement.results, routes, []) : routes,
      preference: { ...preference, mode },
      directBatch,
    },
    signal,
  )
  if (signal.aborted) return
  return { ...batch, lookupId, savedAt: Date.now(), replayedAt: undefined }
}
