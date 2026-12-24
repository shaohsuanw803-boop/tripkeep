import type { Result } from './types.ts'
import { preserveEvidence } from './observations.ts'
import { sameService } from './identity.ts'

/** Combine only precisely identified services. Keep the new query's ID until the
 * passenger selects it. Saving then resolves the canonical ID in a transaction.
 * This keeps opening the comparison read-only, even when history already exists. */
function contextualize(incoming: Result, prior: Result): Result {
  const at = incoming.journey.savedAt
  const checked = Math.max(0, ...prior.changes.map((c) => c.checkedAt))
  const changes =
    checked > at ? prior.changes : preserveEvidence(prior.journey, prior.changes, incoming.changes, at)
  return { journey: { ...prior.journey, id: incoming.journey.id, savedAt: at }, changes }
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
