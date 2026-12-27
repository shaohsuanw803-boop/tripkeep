import type { Result } from './types.ts'
import { preserveEvidence } from './observations.ts'
import { sameService } from './identity.ts'

/** A completed check with no estimate is newer information too. Never use
 * the time of a click or a re-render to date an existing prediction. */
export function lastCheck({ journey, changes, checkedAt }: Result) {
  return Math.max(journey.savedAt, checkedAt ?? 0, ...changes.map((c) => c.checkedAt))
}

/** Resolve freshness before combining evidence. The same decision is made
 * when comparing, answering and rechecking inside the write transaction. */
export function newerEvidence(prior: Result, incoming: Result) {
  const before = lastCheck(prior)
  const at =
    incoming.checkedAt ??
    (incoming.changes.length
      ? Math.max(...incoming.changes.map((c) => c.checkedAt))
      : incoming.journey.savedAt)
  if (!Number.isFinite(at) || at <= before) return
  const original = new Map(prior.changes.map((c) => [c.index, c]))
  const changes = incoming.changes.flatMap((c) =>
    c.checkedAt > before ? c : (original.get(c.index) ?? []),
  )
  return { at, changes }
}

/** Keep the immutable timetable and the query's own ID. Selecting a candidate
 * resolves that temporary ID to the stored service during the transaction. */
function contextualize(incoming: Result, prior: Result): Result {
  const update = newerEvidence(prior, incoming)
  const changes = update
    ? preserveEvidence(prior.journey, prior.changes, update.changes, update.at)
    : prior.changes
  return {
    journey: { ...prior.journey, id: incoming.journey.id, savedAt: incoming.journey.savedAt },
    checkedAt: update?.at ?? lastCheck(prior),
    changes,
  }
}
export function choicesWithEvidence(primary: Result[], extra: Result[] | null, history: Result[]) {
  const merged: Result[] = []
  for (const candidate of [...primary, ...(extra ?? [])]) {
    const j = candidate.journey
    if (j.source === 'demo') {
      merged.push(candidate)
      continue
    }
    const match = history.find((h) => h.journey.id === j.id || sameService(h.journey, j))
    const next = match
      ? match.journey.id === j.id
        ? match
        : contextualize(candidate, match)
      : candidate
    const index = merged.findIndex((r) => r.journey.id === j.id || sameService(r.journey, j))
    if (index < 0) {
      merged.push(next)
      continue
    }
    // A separate direct-only request can refresh an outdated row from the first response.
    const prev = merged[index]
    const [old, latest] = prev.journey.savedAt > next.journey.savedAt ? [next, prev] : [prev, next]
    merged[index] = contextualize(latest, old)
  }
  return merged
}

// The two retained sets can overlap. Keep both immutable itineraries but
// do not turn a withdrawn forecast back into a current one on reopening.
// Only strict service identities can share observations across searches.
export function reconcilePreviews(earlier: Result[], current: Result[], now: number) {
  return earlier.map((saved) => {
    const match = current.find((r) => sameService(saved.journey, r.journey))
    if (!match) return saved
    const update = newerEvidence(saved, match)
    if (!update || update.at > now) return saved
    // A timetable-only check withdraws time estimates. A reported closure
    // still deserves a dated warning until it is explicitly resolved.
    const closures = saved.changes.filter(
      (c) => c.status === 'cancelled' || c.status === 'skipped' || c.status === 'unknown',
    )
    return {
      ...saved,
      checkedAt: update.at,
      changes: preserveEvidence(saved.journey, closures, update.changes, update.at),
    }
  })
}
