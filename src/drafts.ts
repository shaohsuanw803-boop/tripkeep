import { demoMode } from './scope.ts'
import type { Draft } from './Planner.tsx'
import { parsePreference } from './ranking.ts'
import { historyPoint } from './places.ts'
const key = 'tripkeep-draft-return'
type Drafts = { owner?: string; exploring?: boolean; query?: Draft; edit?: Draft }
export function stashForDemo(drafts: Drafts) {
  if (demoMode) return
  try {
    sessionStorage.setItem(key, JSON.stringify(drafts))
  } catch {
    /* an independent demo still works without session storage */
  }
}
function checked(value?: Draft): Draft | undefined {
  if (
    !value ||
    !Array.isArray(value.fields) ||
    !Array.isArray(value.points) ||
    value.points.length !== 2 ||
    value.fields.length !== 2
  )
    return
  if (
    value.fields.some((f) => typeof f !== 'string') ||
    value.points.some(
      (p) =>
        p != null && (typeof p.name !== 'string' || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)),
    )
  )
    return
  const points = value.points.map((p) => historyPoint(p ?? undefined))
  return {
    focused: value.focused === 1 ? 1 : 0,
    mode: value.mode === 'walk' || value.mode === 'car' ? value.mode : 'transit',
    fields: value.fields.map((f, i) => points[i]?.name ?? f),
    points,
    // Older hand-offs do not identify which selected points came from favorites.
    privatePicks: points.map(
      (point, i) => !!point && (!Array.isArray(value.privatePicks) || value.privatePicks[i] !== false),
    ),
    pref: parsePreference(value.pref),
    saved: parsePreference(value.saved),
  }
}
// One hand-off in the current tab. No draft table or automatic saving while typing.
export function takeAfterDemo(owner?: string): Drafts {
  if (demoMode) return {}
  try {
    const raw = sessionStorage.getItem(key)
    sessionStorage.removeItem(key)
    const drafts: Drafts = JSON.parse(raw ?? 'null')
    if (!drafts || drafts.owner !== owner) return {}
    return {
      exploring: drafts.exploring === true,
      query: checked(drafts.query),
      edit: checked(drafts.edit),
    }
  } catch {
    return {}
  }
}
