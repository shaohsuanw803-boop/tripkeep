import { english } from './language.ts'
import type { Change, Leg } from './types.ts'
import { isFresh } from './utils.ts'

export type PlatformInfo = {
  original?: string
  current?: string
  lastKnown?: string
  unverified?: string
  checkedAt?: number
  changed: boolean
  stale: boolean
  blocked: boolean
}

export function platformName(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const name = value.trim()
  if (name && !/^(?:unknown|null|undefined|n\/a|-)$/i.test(name)) return name
}

export function platformLabel(leg: Leg, value: string): string {
  const name = platformName(value)
  if (!name || leg.mode === 'walk') return ''
  if (!/^\d+[a-z]?$/i.test(name)) return name
  if (english) return (leg.mode === 'train' ? 'Platform ' : 'Stop ') + name
  return name + (leg.mode === 'train' ? ' 号站台' : ' 号站牌')
}

/** Pass the matching leg's latest observation, including an expired or failed one. */
export function platformInfo(leg: Leg, change: Change | undefined, now: number): PlatformInfo {
  const info: PlatformInfo = { stale: false, changed: false, blocked: false }
  if (leg.mode === 'walk') return info
  const observation = change?.status === 'unknown' ? change.previous : change
  if (change) info.stale = change.status === 'unknown' || !isFresh(change, now)
  if (observation?.status === 'cancelled' || observation?.status === 'skipped') {
    info.blocked = true
    return info
  }
  const saved = platformName(leg.platform)
  if (leg.platformSource !== 'unverified') info.original = saved
  else info.unverified = saved
  const prior = !observation?.platform ? change?.lastPlatform : undefined
  const report = prior ?? (observation?.status === 'updated' ? observation : undefined)
  if (!report || !Number.isFinite(report.checkedAt) || report.checkedAt > now) return info
  const planned = platformName(report.scheduledPlatform)
  if (planned && !info.original) {
    info.original = planned
    info.unverified = undefined
  }
  const reported = platformName(report.platform)
  if (!reported) return info
  info.checkedAt = report.checkedAt
  if (prior || info.stale || (observation?.start ?? leg.start) > (observation?.end ?? leg.end)) {
    info.stale = true
    info.lastKnown = reported
  } else {
    info.current = reported
    info.changed = !!info.original && reported !== info.original
  }
  return info
}
