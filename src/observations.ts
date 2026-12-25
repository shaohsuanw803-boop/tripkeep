import { tr } from './language.ts'
import { platformInfo } from './platform.ts'
import type { Change, Journey, Observation } from './types.ts'
import { isFresh, time, day, modeName } from './utils.ts'

const MINUTE = 60_000
export function eventLabel(j: Journey, c: Observation) {
  const leg = j.legs[c.index]
  if (!leg || leg.mode === 'walk') return
  if (c.status === 'cancelled') return tr('Cancelled', '已取消')
  if (c.status === 'skipped') return tr('Skipping your stop', '不停靠所选站')
  if (c.status !== 'updated') return
  const start = c.start === undefined ? 0 : c.start - leg.start
  const end = c.end === undefined ? 0 : c.end - leg.end
  // A small positive drift is visible while fresh. If the feed withdraws
  // that forecast, don't turn it into a lasting disruption warning. An
  // earlier service, changed platform or larger arrival shift still matters.
  const significant = (ms: number) => ms <= -MINUTE || ms >= 2 * MINUTE
  const departure = significant(start)
  const delta = departure ? start : end
  if (!significant(delta)) {
    const platform = platformInfo(leg, c, c.checkedAt)
    if (platform.changed)
      return (
        (leg.mode === 'train' ? tr('Platform', '站台') : tr('Stop', '站牌')) +
        tr(' changed to ', '变更为 ') +
        platform.current
      )
    return
  }
  const event = departure ? tr('Departure', '发车') : tr('Arrival', '到站')
  return (
    event +
    (delta < 0 ? tr(' early by ', '提前 ') : tr(' delayed by ', '晚点 ')) +
    Math.trunc(Math.abs(delta) / MINUTE) +
    tr(' min', ' 分钟')
  )
}
// A failed request is evidence of uncertainty. Keep at most one dated observation
// per affected ride. It can never be used as an ETA, a recommendation or a new alert.
export function preserveEvidence(j: Journey, previous: Change[], incoming: Change[], now: number) {
  if (j.source !== 'live' || !previous.length) return incoming
  const byIndex = new Map(incoming.map((c) => [c.index, c]))
  for (const prior of previous) {
    // Source timestamps and HTTP receipt timestamps are not interchangeable.
    // A fresh closure from the other source cannot be cleared by a cached estimate.
    const next = byIndex.get(prior.index)
    if (!isFresh(prior, now)) continue
    if (prior.origin === 'victoria' && next?.origin === 'victoria') {
      // A slower manual response may finish after the next foreground poll.
      if (prior.checkedAt >= next.checkedAt) byIndex.set(prior.index, prior)
      continue
    }
    if (prior.origin === next?.origin || next?.status === 'cancelled' || next?.status === 'skipped')
      continue
    if (
      prior.status === 'cancelled' ||
      prior.status === 'skipped' ||
      (prior.origin === 'victoria' && prior.status === 'updated' && next?.status === 'updated')
    )
      byIndex.set(prior.index, prior)
  }
  for (const prior of previous) {
    const observed = prior.status === 'unknown' ? prior.previous : prior
    if (
      !observed ||
      !Number.isFinite(observed.checkedAt) ||
      observed.checkedAt > now ||
      !eventLabel(j, observed)
    )
      continue
    const next = byIndex.get(prior.index)
    if (next && isFresh(next, now) && (next.status === 'cancelled' || next.status === 'skipped'))
      continue
    // The planner records HTTP receipt time. A verified feed can be stamped
    // several seconds earlier even though it is the first direct observation.
    if (
      prior.origin !== 'victoria' &&
      observed.status === 'updated' &&
      next?.origin === 'victoria' &&
      next.status === 'updated' &&
      isFresh(next, now)
    )
      continue
    if (
      next &&
      next.status !== 'unknown' &&
      next.checkedAt >= observed.checkedAt &&
      next.checkedAt <= now
    )
      continue
    const { index, status, checkedAt, start, end, platform, scheduledPlatform } = observed
    byIndex.set(index, {
      index,
      status: 'unknown',
      checkedAt: next?.checkedAt ?? now,
      previous: {
        index,
        status,
        checkedAt,
        start,
        end,
        ...(platform && { platform }),
        ...(scheduledPlatform && { scheduledPlatform }),
      },
    })
  }
  // A new prediction can update the clock without saying anything about a
  // platform change. Retain at most one old platform with its own timestamp.
  for (const prior of previous) {
    const { index } = prior
    const next = byIndex.get(index)
    const leg = j.legs[index]
    if (
      !leg ||
      next?.platform ||
      next?.previous?.platform ||
      next?.status === 'cancelled' ||
      next?.status === 'skipped'
    )
      continue
    const info = platformInfo(leg, prior, now)
    const platform = info.current ?? info.lastKnown
    if (!platform || platform === info.original || info.checkedAt === undefined) continue
    byIndex.set(index, {
      ...(next ?? { index, status: 'unknown', checkedAt: now }),
      lastPlatform: { platform, checkedAt: info.checkedAt, scheduledPlatform: info.original },
    })
  }
  // An arrival-only message cannot update the timestamp of an earlier departure.
  for (const prior of previous) {
    const next = byIndex.get(prior.index)
    if (!next || next.status === 'cancelled' || next.status === 'skipped' || next.start !== undefined)
      continue
    const old = prior.status === 'updated' ? prior : prior.previous
    const past =
      old?.status === 'updated' && old.start !== undefined
        ? { start: old.start, checkedAt: old.checkedAt }
        : prior.lastDeparture
    if (!past || past.checkedAt > now || past.start <= past.checkedAt || now - past.start > 15 * MINUTE)
      continue
    if (next.previous?.start === past.start) continue
    byIndex.set(prior.index, { ...next, lastDeparture: past })
  }
  return [...byIndex.values()].sort((a, b) => a.index - b.index)
}
// History and the map resume card must present the same last known disruption.
export function tripWarning(j: Journey, changes: Change[], now: number) {
  const fresh = changes.filter((c) => isFresh(c, now))
  if (fresh.some((c) => c.status === 'cancelled')) return tr('Service cancelled', '有车次取消')
  if (fresh.some((c) => c.status === 'skipped')) return tr('Stop skipped', '有站点跳停')
  return lastWarning(j, changes, now)
}

export function lastWarning(j: Journey, changes: Change[], now: number) {
  if (j.source !== 'live') return
  const candidates = changes.flatMap((c) => {
    const seen = c.status === 'unknown' ? c.previous : !isFresh(c, now) ? c : undefined
    if (!seen || seen.checkedAt > now || !Number.isFinite(seen.checkedAt) || !eventLabel(j, seen))
      return []
    return [seen]
  })
  const c = candidates.sort(
    (a, b) =>
      Number(a.status === 'updated') - Number(b.status === 'updated') || b.checkedAt - a.checkedAt,
  )[0]
  if (!c) return
  const l = j.legs[c.index],
    when = (day(c.checkedAt) === day(now) ? '' : day(c.checkedAt) + ' ') + time(c.checkedAt)
  return (
    tr('At ', '上次 ') +
    when +
    tr(' · ', ' 显示') +
    [modeName[l.mode], l.route].filter(Boolean).join(' ') +
    ' ' +
    eventLabel(j, c) +
    tr(' · Check for updates.', '，当前待核实。')
  )
}
