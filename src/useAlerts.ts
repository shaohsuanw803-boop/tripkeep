import { tr } from './language.ts'
import { useEffect, useRef } from 'react'
import { alertKey, type assess } from './risk.ts'
import { boardingCopy } from './boarding.ts'
import { isFresh, modeName } from './utils.ts'
import { reportsFor, spokenUpdate, type LiveReport } from './live.ts'
import { claimAlert } from './store.ts'
import type { Change, Journey } from './types.ts'

export function useAlerts(
  j: Journey,
  changes: Change[],
  now: number,
  assessment: ReturnType<typeof assess>,
  active: boolean,
  visible: boolean,
  message: (t: string) => void,
  speak?: (t: string) => void,
  replay = false,
) {
  const demo = j.source === 'demo'
  // Changes never mutate the saved journey. Suppress the baseline and repeated events.
  const baseline = useRef<string | null>(null)
  const delayMs = (c: Change) =>
    Math.max((c.start ?? 0) - j.legs[c.index].start, (c.end ?? 0) - j.legs[c.index].end)
  const delay = changes.find((c) => isFresh(c, now) && c.status === 'updated' && delayMs(c) >= 300_000)
  // The replay starts mid-journey. Only announce changes made by the replay clock.
  // A trip starting on a platform has no walk to hurry up. The changing
  // departure stays visible, without an extra voice alert for walking zero metres.
  const noWalk = assessment.walkMin === 0 && assessment.boarding && !assessment.boarding.transfer
  const danger = replay || noWalk ? null : alertKey(j, assessment)
  const reports = !demo || replay ? reportsFor(j, changes, now) : []
  const queue: LiveReport[] = replay ? reports.filter((r) => !r.correctionOnly) : reports
  if (danger && !reports.some((r) => !r.correctionOnly)) {
    queue.push({ key: danger, score: 0, text: boardingCopy(j, assessment).headline })
  } else if (
    demo &&
    !replay &&
    delay &&
    (assessment.level === 'ok' || assessment.finalRideArrival !== undefined)
  ) {
    const leg = j.legs[delay.index]
    queue.push({
      key: j.id + ':' + delay.index + ':delay',
      score: 0,
      text:
        [modeName[leg.mode], leg.route].filter(Boolean).join(' ') +
        tr(' delayed by ', ' 晚点 ') +
        Math.round(delayMs(delay) / 60_000) +
        tr(' min', ' 分钟'),
    })
  }
  // A preview may already contain the planner's prediction. When a rider
  // switches on alerts, a matching direct Transport Victoria confirmation
  // should still be heard once. Keep the same receipt key across sources
  // and polls so an already-announced prediction cannot be repeated.
  const official = changes
    .filter((c) => c.origin === 'victoria' && isFresh(c, now))
    .map((c) => j.id + ':' + c.index + ':')
  const signature = queue
    .map(
      (r) =>
        r.key +
        '/' +
        (r.shift ?? '') +
        (official.some((key) => r.key.startsWith(key)) ? '/confirmed' : ''),
    )
    .join('|')
  const immediate =
    queue.some((r) => r.score > 0 && !r.correctionOnly) ||
    ['skipped', 'cancelled'].includes(assessment.level)
  useEffect(() => {
    if (!active || !visible) return
    if (!signature) {
      baseline.current = null
      return
    }
    if (signature === baseline.current) return
    let valid = true
    const id = window.setTimeout(
      async () => {
        if (!valid || document.hidden) return
        const changes: string[] = []
        // A previously announced delay on leg one must not hide a new alert for leg two.
        for (const item of queue) {
          if (!valid || document.hidden) return
          const receipt = replay
            ? { prior: undefined }
            : await claimAlert(j.id, item.key, item.shift, item.correctionOnly).catch(() => undefined)
          if (!receipt) continue
          const text = spokenUpdate(item, receipt.prior)
          if (text) changes.push(text)
          if (changes.length === 2 || (item.correctionOnly && text)) break
        }
        if (!valid || document.hidden) return
        baseline.current = signature
        if (changes.length) {
          const label =
            (demo ? tr('Demo alert · ', '模拟提醒 · ') : tr('Trip alert · ', '行程提醒 · ')) +
            changes.join('。')
          message(label)
          speak?.(label)
        }
      },
      immediate ? 80 : demo ? 1200 : 250,
    )
    return () => {
      valid = false
      clearTimeout(id)
    }
  }, [active, signature, immediate, j.id, demo, visible, replay])
  return () => {
    baseline.current = signature
  }
}
