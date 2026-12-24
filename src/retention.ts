import { preserveEvidence } from './observations.ts'
import type { Change, Journey } from './types.ts'

export type Cleanup = 'daily' | 'manual'
export type TripState = {
  pinned: boolean
  opened: number
  viewOrder?: number
  lastArrival: number
  changes: Change[]
}
const DAY = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Australia/Melbourne',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
export const melbourneDay = (stamp: number) => DAY.format(stamp)
export const GRACE_MS = 2 * 60 * 60 * 1000

// Retention can outlive the prediction. Never present this upper bound as a live ETA.
export function lastKnownArrival(j: Journey, changes: Change[], now: number) {
  const scheduled = j.legs.at(-1)?.end ?? j.savedAt
  let maxDelay = 0
  for (const c of changes) {
    const leg = j.legs[c.index]
    if (!leg || !Number.isFinite(c.checkedAt) || c.checkedAt > now || c.status !== 'updated') continue
    if (c.end !== undefined && Number.isFinite(c.end)) maxDelay = Math.max(maxDelay, c.end - leg.end)
    if (c.start !== undefined && Number.isFinite(c.start))
      maxDelay = Math.max(maxDelay, c.start - leg.start)
  }
  return scheduled + maxDelay
}

export function tripState(j: Journey, now: number, before?: TripState, changes?: Change[]): TripState {
  // A user may keep the results open for over 90 seconds before first preview.
  // Old delays can extend retention only. A future observation is never evidence.
  const known =
    changes === undefined
      ? (before?.changes ?? [])
      : preserveEvidence(j, before?.changes ?? [], changes, now)
  const opened = before?.opened ?? now
  return {
    opened,
    viewOrder: before?.viewOrder,
    pinned: before?.pinned ?? false,
    lastArrival:
      j.source === 'demo' ? opened : Math.max(before?.lastArrival ?? 0, lastKnownArrival(j, known, now)),
    changes: known,
  }
}

export function shouldClean(meta: TripState, now: number, mode: Cleanup) {
  if (
    mode === 'manual' ||
    meta.pinned ||
    !Number.isFinite(meta.lastArrival) ||
    !Number.isFinite(meta.opened)
  )
    return false
  const horizon = Math.max(meta.opened, meta.lastArrival)
  return now >= horizon + GRACE_MS && melbourneDay(now) > melbourneDay(horizon)
}
